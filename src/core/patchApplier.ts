import { parseIniBytes, patchIniBytes, verifyPatchedIni } from './iniPatcher';
import {
  isLutEditMatchingDocument,
  parseLutBytes,
  patchLutBytes,
  resolvePowerCurveFile,
  verifyPatchedLut,
  type PowerCurveResolution,
} from './lutPatcher';
import { EDITABLE_INI_FILES } from './schema';
import type {
  CarDataset,
  FilePatches,
  IniParsedDocument,
  LutParsedDocument,
} from './types';

export interface ParsedWorkspaceDocs {
  parsedInis: Map<string, IniParsedDocument>;
  powerCurveResolution: PowerCurveResolution | null;
  parsedLut: LutParsedDocument | null;
}

/**
 * Parses all editable INI files present in the dataset plus the resolved POWER_CURVE LUT file.
 */
export function parseWorkspaceDocuments(dataset: CarDataset): ParsedWorkspaceDocs {
  const parsedInis = new Map<string, IniParsedDocument>();
  for (const fileName of EDITABLE_INI_FILES) {
    const entry = dataset.files.get(fileName);
    if (entry) {
      parsedInis.set(fileName, parseIniBytes(fileName, entry.bytes));
    }
  }

  const engineDoc = parsedInis.get('engine.ini');
  const powerCurveResolution = resolvePowerCurveFile(dataset.files, engineDoc);
  let parsedLut: LutParsedDocument | null = null;
  if (powerCurveResolution.resolvedPath) {
    const lutEntry = dataset.files.get(powerCurveResolution.resolvedPath);
    if (lutEntry) {
      parsedLut = parseLutBytes(powerCurveResolution.resolvedPath, lutEntry.bytes);
    }
  }

  return {
    parsedInis,
    powerCurveResolution,
    parsedLut,
  };
}

export interface AppliedFileResult {
  normalizedPath: string;
  originalPath: string;
  bytes: Uint8Array;
  changed: boolean;
  eofNewlineException?: boolean;
  lutReconstructed?: boolean;
}

export interface ApplyFilePatchesResult {
  /** normalizedPath -> AppliedFileResult (covers EVERY file in dataset) */
  files: Map<string, AppliedFileResult>;
  changedFiles: string[];
}

function hasAnyIniPatches(
  sectionMap: Record<string, Record<string, unknown>> | undefined
): boolean {
  if (!sectionMap) return false;
  for (const sec of Object.keys(sectionMap)) {
    if (!Object.hasOwn(sectionMap, sec)) continue;
    const keys = sectionMap[sec];
    if (keys && Object.keys(keys).length > 0) return true;
  }
  return false;
}

/**
 * Applies all INI, gear count, and LUT patches onto a CarDataset with mandatory NFR-05
 * pre-export self-verification (`verifyPatchedIni` / `verifyPatchedLut`).
 * Unedited files are passed through untouched (100% byte-identical).
 */
export function applyFilePatches(
  dataset: CarDataset,
  filePatches: FilePatches,
  existingDocs?: {
    parsedInis?: Map<string, IniParsedDocument>;
    parsedLut?: LutParsedDocument | null;
  }
): ApplyFilePatchesResult {
  const files = new Map<string, AppliedFileResult>();
  const changedFiles: string[] = [];

  for (const [normPath, entry] of dataset.files) {
    const iniSecMap = filePatches.iniValues[normPath];
    const hasIniEdit = hasAnyIniPatches(iniSecMap);
    const gearsOverride =
      normPath === 'drivetrain.ini' ? filePatches.gearsOverride : undefined;
    const isTargetLut = isLutEditMatchingDocument(filePatches.lutEdit, normPath);

    if (hasIniEdit || gearsOverride) {
      const origDoc =
        existingDocs?.parsedInis?.get(normPath) ?? parseIniBytes(normPath, entry.bytes);
      const patched = patchIniBytes(entry.bytes, origDoc, iniSecMap, gearsOverride);
      verifyPatchedIni(entry.bytes, origDoc, iniSecMap, gearsOverride, patched);

      files.set(normPath, {
        normalizedPath: normPath,
        originalPath: entry.originalPath,
        bytes: patched.bytes,
        changed: patched.changed,
        eofNewlineException: patched.eofNewlineException,
      });
      if (patched.changed) {
        changedFiles.push(normPath);
      }
      continue;
    }

    if (isTargetLut && filePatches.lutEdit) {
      const origLut =
        existingDocs?.parsedLut && existingDocs.parsedLut.fileName === normPath
          ? existingDocs.parsedLut
          : parseLutBytes(normPath, entry.bytes);
      const patched = patchLutBytes(entry.bytes, origLut, filePatches.lutEdit);
      verifyPatchedLut(entry.bytes, origLut, filePatches.lutEdit, patched);

      files.set(normPath, {
        normalizedPath: normPath,
        originalPath: entry.originalPath,
        bytes: patched.bytes,
        changed: patched.changed,
        lutReconstructed: patched.reconstructed,
      });
      if (patched.changed) {
        changedFiles.push(normPath);
      }
      continue;
    }

    // Untouched file: zero decoding / zero copying mutation
    files.set(normPath, {
      normalizedPath: normPath,
      originalPath: entry.originalPath,
      bytes: entry.bytes,
      changed: false,
    });
  }

  return { files, changedFiles };
}
