import { decodeTextFile, parseStrictNumber } from './codec';
import { inspectDrivetrainGears, MAX_FORWARD_GEARS } from './iniPatcher';
import { getLutEffectiveRows, isLutEditMatchingDocument } from './lutPatcher';
import { applyFilePatches } from './patchApplier';
import {
  EDITABLE_INI_FILES,
  formatFileNumberForUi,
  getEffectiveIniRawValue,
  matchParamDefForTarget,
  MAX_ABS_NUMERIC_VALUE,
} from './schema';
import type {
  CarDataset,
  DiffEntry,
  FilePatches,
  FilePreviewModel,
  IniParsedDocument,
  LutParsedDocument,
  ParamDef,
} from './types';

export type { DiffEntry, FilePreviewModel };

function formatValueForDiffDisplay(def: ParamDef | null, raw: string): string {
  if (!def) return raw;
  if (def.kind === 'vector3') {
    return `[${raw}] ${def.unitUi}`.trim();
  }
  if (def.kind === 'boolean01') {
    return raw === '1' ? 'ON (1)' : raw === '0' ? 'OFF (0)' : raw;
  }
  if (def.kind === 'enum' || def.kind === 'string') {
    return raw;
  }
  const num = parseStrictNumber(raw);
  if (num === null || !Number.isFinite(num) || Math.abs(num) >= MAX_ABS_NUMERIC_VALUE) return raw;
  try {
    const uiStr = formatFileNumberForUi(def, num, raw);
    return def.unitUi ? `${uiStr} ${def.unitUi}` : uiStr;
  } catch {
    return raw;
  }
}

/**
 * Builds structured diff entries for all edited INI keys, gear count/line changes, and LUT changes.
 */
export function buildDiffEntries(params: {
  parsedInis: Map<string, IniParsedDocument>;
  parsedLut: LutParsedDocument | null;
  filePatches: FilePatches;
}): DiffEntry[] {
  const { parsedInis, parsedLut, filePatches } = params;
  const entries: DiffEntry[] = [];

  // 1. INI key diffs (deterministic order by EDITABLE_INI_FILES, then remaining keys)
  const fileOrder = [
    ...EDITABLE_INI_FILES,
    ...Object.keys(filePatches.iniValues).filter(
      (f) => !(EDITABLE_INI_FILES as readonly string[]).includes(f)
    ),
  ];

  for (const file of fileOrder) {
    const secMap = filePatches.iniValues[file];
    if (!secMap) continue;
    const doc = parsedInis.get(file);

    for (const section of Object.keys(secMap)) {
      if (!Object.hasOwn(secMap, section)) continue;
      const keyMap = secMap[section];
      if (!keyMap) continue;

      for (const key of Object.keys(keyMap)) {
        if (!Object.hasOwn(keyMap, key)) continue;
        const patch = keyMap[key];
        const span = doc?.activeEntries.get(section)?.get(key);
        if (!span) continue;

        const afterRaw = getEffectiveIniRawValue(span, patch) ?? span.rawValue;
        if (afterRaw === span.rawValue) continue;

        const def = matchParamDefForTarget(file, section, key, parsedInis);
        const labelJa =
          def?.id === 'dt.gear_n'
            ? `${key.replace('GEAR_', '')} 速ギア比 (${key})`
            : def?.labelJa ?? `${section}.${key}`;

        entries.push({
          kind: 'ini-key',
          file,
          section,
          key,
          labelJa,
          beforeRaw: span.rawValue,
          afterRaw,
          beforeDisplay: formatValueForDiffDisplay(def, span.rawValue),
          afterDisplay: formatValueForDiffDisplay(def, afterRaw),
        });
      }
    }
  }

  // 2. Drivetrain gearsOverride diffs
  const dtDoc = parsedInis.get('drivetrain.ini');
  if (dtDoc && filePatches.gearsOverride) {
    const struct = inspectDrivetrainGears(dtDoc);
    if (
      struct.hasCount &&
      !struct.hasMissingGearNumbers &&
      !struct.hasExtraGearNumbers &&
      struct.baseCount !== null
    ) {
      const { count, addedGears } = filePatches.gearsOverride;
      if (count !== struct.baseCount) {
        entries.push({
          kind: 'gear-count',
          file: 'drivetrain.ini',
          beforeCount: struct.baseCount,
          afterCount: count,
        });
      }

      if (count < struct.baseCount) {
        // Check whether any deleted line is the EOF line without trailing newline
        const gearsAll = dtDoc.allEntriesInActiveSection.get('GEARS');
        let deletesEofNoNewline = false;
        const lastLine = dtDoc.lines[dtDoc.lines.length - 1];
        if (lastLine && lastLine.eol === null && gearsAll) {
          for (let k = count + 1; k <= struct.baseCount; k++) {
            const spans = gearsAll.get(`GEAR_${k}`) ?? [];
            if (spans.some((s) => s.lineIndex === lastLine.lineIndex)) {
              deletesEofNoNewline = true;
            }
          }
        }

        for (let k = count + 1; k <= struct.baseCount; k++) {
          const span = dtDoc.activeEntries.get('GEARS')?.get(`GEAR_${k}`);
          entries.push({
            kind: 'gear-line',
            file: 'drivetrain.ini',
            action: 'deleted',
            gearNumber: k,
            beforeRaw: span?.rawValue,
            eofNewlineException:
              deletesEofNoNewline && k === struct.baseCount ? true : undefined,
          });
        }
      } else if (count > struct.baseCount) {
        const anchorSpan = dtDoc.activeEntries.get('GEARS')?.get(`GEAR_${struct.baseCount}`) ??
          dtDoc.activeEntries.get('GEARS')?.get('COUNT');
        const anchorNoNewline = anchorSpan?.lineEol === null;

        const cappedCount = Math.min(count, MAX_FORWARD_GEARS);
        for (let k = struct.baseCount + 1; k <= cappedCount; k++) {
          entries.push({
            kind: 'gear-line',
            file: 'drivetrain.ini',
            action: 'added',
            gearNumber: k,
            afterRaw: addedGears[k] ?? '(未入力)',
            eofNewlineException:
              anchorNoNewline && k === struct.baseCount + 1 ? true : undefined,
          });
        }
      }
    }
  }

  // 3. LUT diffs
  if (parsedLut && isLutEditMatchingDocument(filePatches.lutEdit, parsedLut)) {
    const lutEdit = filePatches.lutEdit!;
    const effectiveRows = getLutEffectiveRows(parsedLut, lutEdit);

    if (lutEdit.mode === 'reconstruct') {
      const isIdenticalToBase =
        lutEdit.drivetrainLossPct == null &&
        effectiveRows.length === parsedLut.rows.length &&
        effectiveRows.every(
          (r, i) => r.x === parsedLut.rows[i].rawX && r.y === parsedLut.rows[i].rawY
        );
      if (!isIdenticalToBase) {
        entries.push({
          kind: 'lut-reconstruct-table',
          file: parsedLut.fileName,
          beforeRows: parsedLut.rows.map((r) => ({ x: r.rawX, y: r.rawY })),
          afterRows: effectiveRows,
          droppedCommentsCount: parsedLut.interRowCommentCount + parsedLut.inlineCommentCount,
          droppedBlankOrMalformedCount:
            parsedLut.interRowBlankCount + parsedLut.malformedLines.length,
          drivetrainLossPct: lutEdit.drivetrainLossPct ?? null,
        });
      }
    } else {
      // row-patch mode
      if (lutEdit.drivetrainLossPct != null) {
        entries.push({
          kind: 'lut-loss-meta',
          file: parsedLut.fileName,
          drivetrainLossPct: lutEdit.drivetrainLossPct,
        });
      }
      for (let i = 0; i < parsedLut.rows.length; i++) {
        const orig = parsedLut.rows[i];
        const eff = effectiveRows[i];
        if (!eff) continue;
        if (eff.x !== orig.rawX || eff.y !== orig.rawY) {
          entries.push({
            kind: 'lut-row',
            file: parsedLut.fileName,
            rowIndex: i,
            beforeX: orig.rawX,
            beforeY: orig.rawY,
            afterX: eff.x,
            afterY: eff.y,
          });
        }
      }
    }
  }

  return entries;
}

/**
 * Generates CP932-safe text previews and raw byte blobs for editable files (for Review/Export tab).
 * Safely catches PatchVerificationError or validation blocks by letting callers guard on blockingErrors.
 */
export function buildFilePreviews(params: {
  dataset: CarDataset;
  parsedInis: Map<string, IniParsedDocument>;
  parsedLut: LutParsedDocument | null;
  filePatches: FilePatches;
}): FilePreviewModel[] {
  const { dataset, parsedInis, parsedLut, filePatches } = params;
  const applied = applyFilePatches(dataset, filePatches, { parsedInis, parsedLut });

  const targetFiles = new Set<string>(EDITABLE_INI_FILES);
  if (parsedLut) {
    targetFiles.add(parsedLut.fileName);
  }
  for (const ch of applied.changedFiles) {
    targetFiles.add(ch);
  }

  const previews: FilePreviewModel[] = [];
  for (const file of targetFiles) {
    const appliedEntry = applied.files.get(file);
    if (!appliedEntry) continue;
    const decoded = decodeTextFile(appliedEntry.bytes);
    previews.push({
      file,
      encoding: decoded.encoding,
      hasBom: decoded.hasBom,
      majorityEol: decoded.majorityEol,
      hasTrailingNewline: decoded.hasTrailingNewline,
      bytes: appliedEntry.bytes,
      previewText: decoded.encoding === 'unsupported' ? null : decoded.text,
      changed: appliedEntry.changed,
    });
  }

  return previews;
}
