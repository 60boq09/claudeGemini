import {
  countSignificantDecimals,
  decodeTextFile,
  encodeReplacementBytes,
  formatDecimal,
  isEncodingPreserved,
  parseStrictNumber,
  spliceBytes,
  trimAcWhitespace,
  trimAcWhitespaceBounds,
} from './codec';
import {
  BYTE_PATCH_PRIORITY,
  type ByteReplacement,
  type DecodedTextFile,
  type GearsOverride,
  type IniFieldPatch,
  type IniKeySpan,
  type IniLineInfo,
  type IniParsedDocument,
  type IniSectionSpan,
  type IniVectorPartSpan,
} from './types';

export const MAX_FORWARD_GEARS = 16;
export const MAX_EDITABLE_TEXT_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_EDITABLE_TEXT_LINES = 100_000;

export function createUnsupportedDecodedText(): DecodedTextFile {
  return {
    encoding: 'unsupported',
    hasBom: false,
    isPureAscii: false,
    contentByteOffset: 0,
    text: '',
    charToByte: new Int32Array([0]),
    majorityEol: '\n',
    hasTrailingNewline: false,
  };
}

export class PatchVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PatchVerificationError';
  }
}

/**
 * Checks whether a value string contains characters forbidden in standard Assetto Corsa INI values.
 */
export function hasForbiddenIniValueChars(val: string): boolean {
  if (val.includes(';') || val.includes('[') || val.includes(']') || val.includes('\r') || val.includes('\n')) {
    return true;
  }
  // Reject '//' anywhere in value
  if (val.includes('//')) {
    return true;
  }
  return false;
}

/**
 * Finds the start index of an INI comment on a line (';' or '//' not immediately preceded by ':').
 * Matches actools IniFile.cs Normal mode.
 */
export function findIniCommentStart(lineText: string): number {
  for (let i = 0; i < lineText.length; i++) {
    const ch = lineText[i];
    if (ch === ';') {
      return i;
    }
    if (ch === '/' && i + 1 < lineText.length && lineText[i + 1] === '/') {
      if (i === 0 || lineText[i - 1] !== ':') {
        return i;
      }
    }
  }
  return lineText.length;
}

function parseVector3Parts(
  codePart: string,
  valStartRel: number,
  valEndRel: number,
  lineStartChar: number,
  charToByte: Int32Array
): [IniVectorPartSpan, IniVectorPartSpan, IniVectorPartSpan] | undefined {
  const commaPositions: number[] = [];
  for (let i = valStartRel; i < valEndRel; i++) {
    if (codePart[i] === ',') commaPositions.push(i);
  }
  if (commaPositions.length !== 2) return undefined;

  const ranges: Array<[number, number]> = [
    [valStartRel, commaPositions[0]],
    [commaPositions[0] + 1, commaPositions[1]],
    [commaPositions[1] + 1, valEndRel],
  ];

  const parts: IniVectorPartSpan[] = [];
  for (const [s, e] of ranges) {
    const b = trimAcWhitespaceBounds(codePart, s, e);
    const raw = codePart.slice(b.start, b.end);
    if (parseStrictNumber(raw) === null) return undefined;
    parts.push({
      raw,
      byteStart: charToByte[lineStartChar + b.start],
      byteEnd: charToByte[lineStartChar + b.end],
    });
  }
  return [parts[0], parts[1], parts[2]];
}

/**
 * Parses raw INI bytes with comment-first parsing, last-wins duplicate sections/keys,
 * and exact byte spans for format-preserving patching.
 */
export function parseIniBytes(fileName: string, bytes: Uint8Array): IniParsedDocument {
  const emptyDoc = (decoded: DecodedTextFile): IniParsedDocument => ({
    fileName,
    decoded,
    lines: [],
    sections: [],
    activeEntries: new Map(),
    allEntriesInActiveSection: new Map(),
    duplicateSections: [],
    duplicateKeys: [],
  });

  if (bytes.length > MAX_EDITABLE_TEXT_BYTES) {
    return emptyDoc(createUnsupportedDecodedText());
  }

  const decoded = decodeTextFile(bytes);
  const lines: IniLineInfo[] = [];
  const sections: IniSectionSpan[] = [];
  const activeEntries = new Map<string, Map<string, IniKeySpan>>();
  const allEntriesInActiveSection = new Map<string, Map<string, IniKeySpan[]>>();
  const duplicateSections: string[] = [];
  const duplicateKeys: Array<{ section: string; key: string }> = [];

  if (decoded.encoding === 'unsupported') {
    return emptyDoc(decoded);
  }

  const { text, charToByte } = decoded;
  let lineStartChar = 0;
  let lineIndex = 0;
  let currentSection = '';

  while (lineStartChar <= text.length) {
    // When file ends with '\n', do not emit a phantom trailing empty line
    if (lineStartChar === text.length && text.length > 0 && text.charCodeAt(text.length - 1) === 0x0a) {
      break;
    }
    if (lineIndex >= MAX_EDITABLE_TEXT_LINES) {
      return emptyDoc(createUnsupportedDecodedText());
    }

    const lfIdx = text.indexOf('\n', lineStartChar);
    const hasLf = lfIdx !== -1;
    const isCrlf = hasLf && lfIdx > lineStartChar && text.charCodeAt(lfIdx - 1) === 0x0d;
    const lineContentEndChar = hasLf ? (isCrlf ? lfIdx - 1 : lfIdx) : text.length;
    const lineEndChar = hasLf ? lfIdx + 1 : text.length;
    const lineEol = hasLf ? (isCrlf ? '\r\n' : '\n') : null;

    const lineByteStart = charToByte[lineStartChar];
    const lineContentByteEnd = charToByte[lineContentEndChar];
    const lineByteEnd = charToByte[lineEndChar];

    lines.push({
      lineIndex,
      byteStart: lineByteStart,
      byteEnd: lineByteEnd,
      contentByteEnd: lineContentByteEnd,
      eol: lineEol,
    });

    const lineText = text.slice(lineStartChar, lineContentEndChar);
    const commentStart = findIniCommentStart(lineText);
    const codePart = lineText.slice(0, commentStart);
    const commentText =
      commentStart < lineText.length
        ? trimAcWhitespace(
            lineText[commentStart] === ';'
              ? lineText.slice(commentStart + 1)
              : lineText.slice(commentStart + 2)
          )
        : '';

    const codeBounds = trimAcWhitespaceBounds(codePart);
    if (codeBounds.end > codeBounds.start) {
      const trimmedCode = codePart.slice(codeBounds.start, codeBounds.end);

      // Section header: [NAME] (section name is NOT trimmed inside brackets per IniFile.cs)
      if (trimmedCode.length >= 3 && trimmedCode[0] === '[' && trimmedCode[trimmedCode.length - 1] === ']') {
        const secName = trimmedCode.slice(1, -1);
        sections.push({
          name: secName,
          lineIndex,
          byteStart: lineByteStart,
          byteEnd: lineByteEnd,
        });
        if (activeEntries.has(secName)) {
          duplicateSections.push(secName);
        }
        // Duplicate section replaces previous section entirely (last-wins per IniFile.cs)
        activeEntries.set(secName, new Map());
        allEntriesInActiveSection.set(secName, new Map());
        currentSection = secName;
      } else if (currentSection !== '') {
        // Key-value line inside a section (keys before first section are ignored per IniFile.cs)
        const eqIdx = codePart.indexOf('=');
        if (eqIdx !== -1) {
          const keyBounds = trimAcWhitespaceBounds(codePart, 0, eqIdx);
          if (keyBounds.end > keyBounds.start) {
            const key = codePart.slice(keyBounds.start, keyBounds.end);
            const eqGapBefore = codePart.slice(keyBounds.end, eqIdx);

            const valBounds = trimAcWhitespaceBounds(codePart, eqIdx + 1, codePart.length);
            const isEmptyValue = valBounds.start === valBounds.end;

            // Empty value rule (KEY= ;c -> KEY=val ;c): whitespace belongs to trailing gap
            const eqGapAfter = isEmptyValue ? '' : codePart.slice(eqIdx + 1, valBounds.start);
            const valByteStart = isEmptyValue
              ? charToByte[lineStartChar + eqIdx + 1]
              : charToByte[lineStartChar + valBounds.start];
            const valByteEnd = isEmptyValue
              ? valByteStart
              : charToByte[lineStartChar + valBounds.end];
            const rawValue = isEmptyValue ? '' : codePart.slice(valBounds.start, valBounds.end);

            const vectorParts = isEmptyValue
              ? undefined
              : parseVector3Parts(codePart, valBounds.start, valBounds.end, lineStartChar, charToByte);

            const span: IniKeySpan = {
              section: currentSection,
              key,
              rawValue,
              comment: commentText,
              lineIndex,
              lineByteStart,
              lineByteEnd,
              lineContentByteEnd,
              lineEol,
              eqGapBefore,
              eqGapAfter,
              valByteStart,
              valByteEnd,
              vectorParts,
            };

            const secMap = activeEntries.get(currentSection)!;
            const allMap = allEntriesInActiveSection.get(currentSection)!;
            if (secMap.has(key)) {
              duplicateKeys.push({ section: currentSection, key });
            }
            secMap.set(key, span);
            const list = allMap.get(key) ?? [];
            list.push(span);
            allMap.set(key, list);
          }
        }
      }
    }

    lineIndex++;
    if (!hasLf) break;
    lineStartChar = lineEndChar;
  }

  return {
    fileName,
    decoded,
    lines,
    sections,
    activeEntries,
    allEntriesInActiveSection,
    duplicateSections,
    duplicateKeys,
  };
}

export interface GearSectionInspect {
  hasCount: boolean;
  baseCount: number;
  hasMissingGearNumbers: boolean;
  hasExtraGearNumbers: boolean;
  existingGearNumbers: number[];
}

export function inspectDrivetrainGears(doc: IniParsedDocument): GearSectionInspect {
  const gearsMap = doc.activeEntries.get('GEARS');
  if (!gearsMap) {
    return {
      hasCount: false,
      baseCount: 0,
      hasMissingGearNumbers: false,
      hasExtraGearNumbers: false,
      existingGearNumbers: [],
    };
  }
  const countSpan = gearsMap.get('COUNT');
  const parsedCount = countSpan ? parseStrictNumber(countSpan.rawValue) : null;
  if (
    parsedCount === null ||
    !Number.isInteger(parsedCount) ||
    parsedCount < 1 ||
    parsedCount > MAX_FORWARD_GEARS
  ) {
    return {
      hasCount: false,
      baseCount: 0,
      hasMissingGearNumbers: false,
      hasExtraGearNumbers: false,
      existingGearNumbers: [],
    };
  }
  const existingGearNumbers: number[] = [];
  for (const key of gearsMap.keys()) {
    const m = key.match(/^GEAR_(\d+)$/);
    if (m) {
      existingGearNumbers.push(Number.parseInt(m[1], 10));
    }
  }
  existingGearNumbers.sort((a, b) => a - b);

  let hasMissingGearNumbers = false;
  for (let k = 1; k <= parsedCount; k++) {
    if (!gearsMap.has(`GEAR_${k}`)) {
      hasMissingGearNumbers = true;
      break;
    }
  }
  const hasExtraGearNumbers = existingGearNumbers.some((k) => k > parsedCount);
  return {
    hasCount: true,
    baseCount: parsedCount,
    hasMissingGearNumbers,
    hasExtraGearNumbers,
    existingGearNumbers,
  };
}

export interface IniPatchResult {
  bytes: Uint8Array;
  changed: boolean;
  eofNewlineException: boolean;
  patchedLineIndices: Set<number>;
  deletedLineIndices: Set<number>;
  addedGearNumbers: number[];
  deletedGearNumbers: number[];
  insertAnchorLineIndex: number | null;
  eofModifiedLineIndex: number | null;
}

/**
 * Applies INI field patches (and optional drivetrain.ini gearsOverride) non-destructively at the byte level.
 */
export function patchIniBytes(
  originalBytes: Uint8Array,
  doc: IniParsedDocument,
  sectionPatches: Record<string, Record<string, IniFieldPatch>> | undefined,
  gearsOverride?: GearsOverride
): IniPatchResult {
  const patchedLineIndices = new Set<number>();
  const deletedLineIndices = new Set<number>();
  const addedGearNumbers: number[] = [];
  const deletedGearNumbers: number[] = [];
  let eofNewlineException = false;
  let insertAnchorLineIndex: number | null = null;
  let eofModifiedLineIndex: number | null = null;

  if (doc.decoded.encoding === 'unsupported') {
    return {
      bytes: originalBytes.slice(),
      changed: false,
      eofNewlineException,
      patchedLineIndices,
      deletedLineIndices,
      addedGearNumbers,
      deletedGearNumbers,
      insertAnchorLineIndex,
      eofModifiedLineIndex,
    };
  }

  const replacements: ByteReplacement[] = [];
  const encoding = doc.decoded.encoding;

  // Determine deleted gear lines first so we do not emit conflicting value replacements on deleted lines
  const deletedGearKeySet = new Set<string>();
  const gearInfo = doc.fileName === 'drivetrain.ini' ? inspectDrivetrainGears(doc) : null;
  const activeGearsOverride =
    gearsOverride &&
    gearInfo?.hasCount &&
    !gearInfo.hasMissingGearNumbers &&
    !gearInfo.hasExtraGearNumbers
      ? gearsOverride
      : undefined;

  if (activeGearsOverride) {
    const allGearMap = doc.allEntriesInActiveSection.get('GEARS');
    const gearsMap = doc.activeEntries.get('GEARS')!;
    const countSpan = gearsMap.get('COUNT')!;

    // Patch COUNT
    const countStr = String(activeGearsOverride.count);
    if (countStr !== countSpan.rawValue) {
      replacements.push({
        byteStart: countSpan.valByteStart,
        byteEnd: countSpan.valByteEnd,
        priority:
          countSpan.valByteStart === countSpan.valByteEnd
            ? BYTE_PATCH_PRIORITY.EMPTY_VALUE_INSERT
            : BYTE_PATCH_PRIORITY.VALUE_OR_LINE_REPLACE,
        replacement: encodeReplacementBytes(countStr, encoding),
      });
      patchedLineIndices.add(countSpan.lineIndex);
    }

    // Collect ALL occurrences of GEAR_k (k > count) inside active [GEARS] section
    if (allGearMap) {
      const linesToDelete: IniKeySpan[] = [];
      for (const [key, spans] of allGearMap.entries()) {
        const m = key.match(/^GEAR_(\d+)$/);
        if (!m) continue;
        const k = Number.parseInt(m[1], 10);
        if (k > activeGearsOverride.count) {
          deletedGearKeySet.add(key);
          deletedGearNumbers.push(k);
          for (const sp of spans) {
            linesToDelete.push(sp);
            deletedLineIndices.add(sp.lineIndex);
          }
        }
      }
      deletedGearNumbers.sort((a, b) => a - b);

      if (linesToDelete.length > 0) {
        linesToDelete.sort((a, b) => a.lineIndex - b.lineIndex);
        // Merge contiguous line index ranges
        const blocks: Array<{ startIdx: number; endIdx: number }> = [];
        for (const sp of linesToDelete) {
          const last = blocks[blocks.length - 1];
          if (last && sp.lineIndex === last.endIdx + 1) {
            last.endIdx = sp.lineIndex;
          } else if (!last || sp.lineIndex !== last.endIdx) {
            blocks.push({ startIdx: sp.lineIndex, endIdx: sp.lineIndex });
          }
        }

        const lastFileLineIdx = doc.lines.length - 1;
        for (const blk of blocks) {
          const firstLine = doc.lines[blk.startIdx];
          const lastLine = doc.lines[blk.endIdx];
          let delStart = firstLine.byteStart;
          const delEnd = lastLine.byteEnd;

          // Symmetric EOF no-trailing-newline deletion exception:
          // If deleting the final line with eol === null, also strip preceding surviving line's EOL
          if (blk.endIdx === lastFileLineIdx && lastLine.eol === null && blk.startIdx > 0) {
            const prevLine = doc.lines[blk.startIdx - 1];
            if (prevLine.eol !== null) {
              delStart = prevLine.contentByteEnd;
              eofNewlineException = true;
              eofModifiedLineIndex = prevLine.lineIndex;
            }
          }

          replacements.push({
            byteStart: delStart,
            byteEnd: delEnd,
            priority: BYTE_PATCH_PRIORITY.VALUE_OR_LINE_REPLACE,
            replacement: new Uint8Array(0),
          });
        }
      }
    }

    // Added GEAR_k (k <= count, not existing in active [GEARS])
    const toAdd: Array<{ k: number; val: string }> = [];
    for (let k = 1; k <= activeGearsOverride.count; k++) {
      const key = `GEAR_${k}`;
      if (!gearsMap.has(key)) {
        const val = activeGearsOverride.addedGears[k];
        if (val !== undefined && val !== '') {
          if (hasForbiddenIniValueChars(val)) {
            throw new Error(`GEAR_${k} に禁止文字が含まれています。`);
          }
          toAdd.push({ k, val });
          addedGearNumbers.push(k);
        }
      }
    }

    if (toAdd.length > 0) {
      // Anchor = highest surviving existing GEAR_j (j <= count), fallback to COUNT
      let anchor: IniKeySpan = countSpan;
      let highestJ = 0;
      for (const [key, sp] of gearsMap.entries()) {
        const m = key.match(/^GEAR_(\d+)$/);
        if (!m) continue;
        const j = Number.parseInt(m[1], 10);
        if (j <= activeGearsOverride.count && j > highestJ && !deletedLineIndices.has(sp.lineIndex)) {
          highestJ = j;
          anchor = sp;
        }
      }

      insertAnchorLineIndex = anchor.lineIndex;
      const eqStr = `${anchor.eqGapBefore}=${anchor.eqGapAfter}`;
      const newLineTexts = toAdd.map(({ k, val }) => `GEAR_${k}${eqStr}${val}`);
      let insertText: string;

      if (anchor.lineEol !== null) {
        insertText = newLineTexts.map((l) => `${l}${anchor.lineEol}`).join('');
      } else {
        // Anchor is final line with no trailing newline -> prepend majorityEol, keep no trailing newline
        const eol = doc.decoded.majorityEol;
        insertText = `${eol}${newLineTexts.join(eol)}`;
        eofNewlineException = true;
        eofModifiedLineIndex = anchor.lineIndex;
      }

      replacements.push({
        byteStart: anchor.lineByteEnd,
        byteEnd: anchor.lineByteEnd,
        priority: BYTE_PATCH_PRIORITY.TRAILING_LINE_APPEND,
        replacement: encodeReplacementBytes(insertText, encoding),
      });
    }
  }

  // Regular INI key patches
  if (sectionPatches) {
    for (const sectionName of Object.keys(sectionPatches)) {
      if (!Object.hasOwn(sectionPatches, sectionName)) continue;
      const keyMap = sectionPatches[sectionName];
      const docSec = doc.activeEntries.get(sectionName);
      if (!docSec || !keyMap) continue;

      for (const keyName of Object.keys(keyMap)) {
        if (!Object.hasOwn(keyMap, keyName)) continue;
        // COUNT is exclusively managed by gearsOverride; deleted gears are skipped
        if (doc.fileName === 'drivetrain.ini' && sectionName === 'GEARS') {
          if (keyName === 'COUNT' || deletedGearKeySet.has(keyName)) continue;
        }

        const span = docSec.get(keyName);
        if (!span) continue; // Non-append principle (FR-02-2)

        const patch = keyMap[keyName];
        if (typeof patch === 'string') {
          if (hasForbiddenIniValueChars(patch)) {
            throw new Error(`[${sectionName}] ${keyName} に禁止文字が含まれています。`);
          }
          if (patch === span.rawValue) continue;
          replacements.push({
            byteStart: span.valByteStart,
            byteEnd: span.valByteEnd,
            priority:
              span.valByteStart === span.valByteEnd
                ? BYTE_PATCH_PRIORITY.EMPTY_VALUE_INSERT
                : BYTE_PATCH_PRIORITY.VALUE_OR_LINE_REPLACE,
            replacement: encodeReplacementBytes(patch, encoding),
          });
          patchedLineIndices.add(span.lineIndex);
        } else if (patch && patch.kind === 'vector3') {
          if (!span.vectorParts) continue;
          let anyPartChanged = false;
          for (let idx = 0; idx < 3; idx++) {
            const nextVal = patch.parts[idx];
            if (nextVal === null) continue;
            if (hasForbiddenIniValueChars(nextVal)) {
              throw new Error(`[${sectionName}] ${keyName}[${idx}] に禁止文字が含まれています。`);
            }
            const partSpan = span.vectorParts[idx];
            if (nextVal === partSpan.raw) continue;
            replacements.push({
              byteStart: partSpan.byteStart,
              byteEnd: partSpan.byteEnd,
              priority: BYTE_PATCH_PRIORITY.VALUE_OR_LINE_REPLACE,
              replacement: encodeReplacementBytes(nextVal, encoding),
            });
            anyPartChanged = true;
          }
          if (anyPartChanged) {
            patchedLineIndices.add(span.lineIndex);
          }
        }
      }
    }
  }

  const outBytes = spliceBytes(originalBytes, replacements, encoding);
  return {
    bytes: outBytes,
    changed: replacements.length > 0,
    eofNewlineException,
    patchedLineIndices,
    deletedLineIndices,
    addedGearNumbers,
    deletedGearNumbers,
    insertAnchorLineIndex,
    eofModifiedLineIndex,
  };
}

/**
 * Computes the formatted decimal string for an INI numeric value using
 * Math.max(originalDecimals, schemaDecimals) and checks for No-Op.
 */
export function formatIniNumericForSpan(
  span: IniKeySpan,
  nextFileValue: number,
  schemaDecimals: number
): { formatted: string; isNoOp: boolean; digits: number } {
  const origDecimals = countSignificantDecimals(span.rawValue);
  const digits = Math.max(origDecimals, schemaDecimals);
  const formatted = formatDecimal(nextFileValue, digits);
  const origNum = parseStrictNumber(span.rawValue);
  const isNoOp = origNum !== null && formatDecimal(origNum, digits) === formatted;
  return { formatted, isNoOp, digits };
}

/**
 * Pre-export self-verification (NFR-05 safety net):
 * Re-parses patched INI bytes and asserts every expected key value matches verbatim
 * and no unexpected lines were altered.
 */
export function verifyPatchedIni(
  originalBytes: Uint8Array,
  origDoc: IniParsedDocument,
  sectionPatches: Record<string, Record<string, IniFieldPatch>> | undefined,
  gearsOverride: GearsOverride | undefined,
  result: IniPatchResult
): void {
  if (!result.changed) {
    if (result.bytes.byteLength !== originalBytes.byteLength) {
      throw new PatchVerificationError(`${origDoc.fileName}: 無変更のはずですがバイト長が変化しました。`);
    }
    for (let i = 0; i < originalBytes.byteLength; i++) {
      if (originalBytes[i] !== result.bytes[i]) {
        throw new PatchVerificationError(`${origDoc.fileName}: 無変更のはずですがバイト ${i} が変化しました。`);
      }
    }
    return;
  }

  const reparsed = parseIniBytes(origDoc.fileName, result.bytes);
  if (!isEncodingPreserved(origDoc.decoded, reparsed.decoded)) {
    throw new PatchVerificationError(
      `${origDoc.fileName}: エンコーディングまたは BOM が変化しました。`
    );
  }
  if (reparsed.decoded.hasTrailingNewline !== origDoc.decoded.hasTrailingNewline) {
    throw new PatchVerificationError(
      `${origDoc.fileName}: 末尾改行の有無が変化しました。`
    );
  }

  // Verify patched scalar/vector3 keys
  if (sectionPatches) {
    for (const sec of Object.keys(sectionPatches)) {
      if (!Object.hasOwn(sectionPatches, sec)) continue;
      const keyMap = sectionPatches[sec];
      for (const key of Object.keys(keyMap)) {
        if (!Object.hasOwn(keyMap, key)) continue;
        if (origDoc.fileName === 'drivetrain.ini' && sec === 'GEARS') {
          if (key === 'COUNT') continue;
          const m = key.match(/^GEAR_(\d+)$/);
          if (m && result.deletedGearNumbers.includes(Number.parseInt(m[1], 10))) continue;
        }
        const origSpan = origDoc.activeEntries.get(sec)?.get(key);
        if (!origSpan) continue;
        const newSpan = reparsed.activeEntries.get(sec)?.get(key);
        if (!newSpan) {
          throw new PatchVerificationError(`${origDoc.fileName}: [${sec}] ${key} が再パースで消失しました。`);
        }
        const patch = keyMap[key];
        if (typeof patch === 'string') {
          if (newSpan.rawValue !== patch) {
            throw new PatchVerificationError(
              `${origDoc.fileName}: [${sec}] ${key} の検証不一致 (期待: "${patch}", 実際: "${newSpan.rawValue}")`
            );
          }
        } else if (patch.kind === 'vector3' && origSpan.vectorParts) {
          if (!newSpan.vectorParts) {
            throw new PatchVerificationError(`${origDoc.fileName}: [${sec}] ${key} の vector3 形式が破損しました。`);
          }
          for (let i = 0; i < 3; i++) {
            const expected = patch.parts[i] ?? origSpan.vectorParts[i].raw;
            if (newSpan.vectorParts[i].raw !== expected) {
              throw new PatchVerificationError(
                `${origDoc.fileName}: [${sec}] ${key}[${i}] の検証不一致 (期待: "${expected}", 実際: "${newSpan.vectorParts[i].raw}")`
              );
            }
          }
        }
      }
    }
  }

  // Verify gearsOverride
  if (origDoc.fileName === 'drivetrain.ini' && gearsOverride) {
    const gearsMap = reparsed.activeEntries.get('GEARS');
    const origGearInfo = inspectDrivetrainGears(origDoc);
    if (origGearInfo.hasCount && !origGearInfo.hasMissingGearNumbers && !origGearInfo.hasExtraGearNumbers) {
      if (gearsMap?.get('COUNT')?.rawValue !== String(gearsOverride.count)) {
        throw new PatchVerificationError(`drivetrain.ini: COUNT の検証不一致`);
      }
      for (const k of result.deletedGearNumbers) {
        if (gearsMap?.has(`GEAR_${k}`)) {
          throw new PatchVerificationError(`drivetrain.ini: 削除対象 GEAR_${k} が残存しています。`);
        }
      }
      for (const k of result.addedGearNumbers) {
        const expected = gearsOverride.addedGears[k];
        if (gearsMap?.get(`GEAR_${k}`)?.rawValue !== expected) {
          throw new PatchVerificationError(`drivetrain.ini: 追加 GEAR_${k} の検証不一致`);
        }
      }
    }
  }

  // Verify line count invariant: newLines = origLines - deleted + added
  const expectedLineCount =
    origDoc.lines.length - result.deletedLineIndices.size + result.addedGearNumbers.length;
  if (reparsed.lines.length !== expectedLineCount) {
    throw new PatchVerificationError(
      `${origDoc.fileName}: 行数不一致 (期待: ${expectedLineCount}, 実際: ${reparsed.lines.length})`
    );
  }

  // Build lineIndex -> IniKeySpan maps for verifying prefix/suffix bytes of patched lines
  const origSpanByLine = new Map<number, IniKeySpan>();
  for (const secMap of origDoc.activeEntries.values()) {
    for (const sp of secMap.values()) {
      origSpanByLine.set(sp.lineIndex, sp);
    }
  }
  const newSpanByLine = new Map<number, IniKeySpan>();
  for (const secMap of reparsed.activeEntries.values()) {
    for (const sp of secMap.values()) {
      newSpanByLine.set(sp.lineIndex, sp);
    }
  }

  const assertBytesEqual = (a: Uint8Array, b: Uint8Array, msg: string) => {
    if (a.byteLength !== b.byteLength) {
      throw new PatchVerificationError(msg);
    }
    for (let i = 0; i < a.byteLength; i++) {
      if (a[i] !== b[i]) {
        throw new PatchVerificationError(msg);
      }
    }
  };

  // Always verify 100% byte equality on EVERY untouched surviving line AND prefix/suffix of patched lines
  let newIdx = 0;
  for (let origIdx = 0; origIdx < origDoc.lines.length; origIdx++) {
    if (result.deletedLineIndices.has(origIdx)) {
      continue;
    }
    const oLine = origDoc.lines[origIdx];
    const nLine = reparsed.lines[newIdx];
    if (!nLine) {
      throw new PatchVerificationError(`${origDoc.fileName}: 行マッピング不整合 (orig=${origIdx + 1})`);
    }

    const useContentOnly = origIdx === result.eofModifiedLineIndex;
    const oEnd = useContentOnly ? oLine.contentByteEnd : oLine.byteEnd;
    const nEnd = useContentOnly ? nLine.contentByteEnd : nLine.byteEnd;

    if (!result.patchedLineIndices.has(origIdx)) {
      assertBytesEqual(
        originalBytes.subarray(oLine.byteStart, oEnd),
        result.bytes.subarray(nLine.byteStart, nEnd),
        `${origDoc.fileName}: 未編集行 ${origIdx + 1} のバイトが変化しました。`
      );
    } else {
      const oSpan = origSpanByLine.get(origIdx);
      const nSpan = newSpanByLine.get(newIdx);
      if (oSpan && nSpan) {
        if (nSpan.valByteStart === nSpan.valByteEnd) {
          // Empty-value result: patched line equals original prefix + original suffix verbatim
          const oPrefix = originalBytes.subarray(oLine.byteStart, oSpan.valByteStart);
          const oSuffix = originalBytes.subarray(oSpan.valByteEnd, oEnd);
          const expectedLine = new Uint8Array(oPrefix.byteLength + oSuffix.byteLength);
          expectedLine.set(oPrefix, 0);
          expectedLine.set(oSuffix, oPrefix.byteLength);
          assertBytesEqual(
            expectedLine,
            result.bytes.subarray(nLine.byteStart, nEnd),
            `${origDoc.fileName}: 編集行 ${origIdx + 1} のキー/空白/コメント部が変化しました。`
          );
        } else {
          assertBytesEqual(
            originalBytes.subarray(oLine.byteStart, oSpan.valByteStart),
            result.bytes.subarray(nLine.byteStart, nSpan.valByteStart),
            `${origDoc.fileName}: 編集行 ${origIdx + 1} のキー/区切り空白が変化しました。`
          );
          assertBytesEqual(
            originalBytes.subarray(oSpan.valByteEnd, oEnd),
            result.bytes.subarray(nSpan.valByteEnd, nEnd),
            `${origDoc.fileName}: 編集行 ${origIdx + 1} のコメント/改行が変化しました。`
          );
        }
      }
    }

    newIdx += 1;
    if (result.insertAnchorLineIndex === origIdx && result.addedGearNumbers.length > 0) {
      newIdx += result.addedGearNumbers.length;
    }
  }
  if (newIdx !== reparsed.lines.length) {
    throw new PatchVerificationError(`${origDoc.fileName}: 検証後の終端行マッピングが一致しません。`);
  }
}
