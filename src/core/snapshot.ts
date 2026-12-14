import {
  countSignificantDecimals,
  formatDecimal,
  parseStrictNumber,
  trimAcWhitespace,
} from './codec';
import { hasForbiddenIniValueChars, inspectDrivetrainGears, MAX_FORWARD_GEARS } from './iniPatcher';
import { normalizeLutEdit } from './lutPatcher';
import { normalizeNfcPath, validateDataRelativePath } from './paths';
import {
  MAX_ABS_NUMERIC_VALUE,
  matchParamDefForTarget,
} from './schema';
import { checkHardRange, resolveParamDisplayLabel } from './validator';
import type {
  CarDataset,
  FilePatches,
  GearsOverride,
  IniFieldPatch,
  IniParsedDocument,
  LutEditPatch,
  LutParsedDocument,
  LutPointRaw,
  LutRowEdit,
  SnapshotExportJson,
  StoredSnapshot,
} from './types';

export const MAX_SNAPSHOT_BYTES = 1 * 1024 * 1024; // 1 MB
export const MAX_SNAPSHOT_FILE_HASHES = 500;
export const MAX_SNAPSHOT_LUT_ROWS = 1000;

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const ISO_8601_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const NON_NEG_INT_KEY_RE = /^\d+$/;
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const EXPECTED_TOP_KEYS = [
  'schemaVersion',
  'baseHash',
  'fileHashes',
  'name',
  'memo',
  'updatedAt',
  'filePatches',
] as const;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function hasNonAscii(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) > 0x7f) return true;
  }
  return false;
}

/**
 * Recursively checks any parsed JSON value for prototype pollution keys using Object.getOwnPropertyNames.
 */
function containsDangerousKeys(value: unknown, depth = 0): boolean {
  if (depth > 32) return true;
  if (Array.isArray(value)) {
    for (const item of value) {
      if (containsDangerousKeys(item, depth + 1)) return true;
    }
    return false;
  }
  if (isPlainObject(value)) {
    const names = Object.getOwnPropertyNames(value);
    for (const key of names) {
      if (DANGEROUS_KEYS.has(key)) return true;
      if (containsDangerousKeys(value[key], depth + 1)) return true;
    }
  }
  return false;
}

function cloneFilePatchesClean(patches: FilePatches): FilePatches {
  const iniValues: Record<string, Record<string, Record<string, IniFieldPatch>>> =
    Object.create(null);
  for (const file of Object.keys(patches.iniValues)) {
    if (!Object.hasOwn(patches.iniValues, file)) continue;
    const secSrc = patches.iniValues[file];
    const secDst: Record<string, Record<string, IniFieldPatch>> = Object.create(null);
    let secHasKeys = false;
    for (const sec of Object.keys(secSrc)) {
      if (!Object.hasOwn(secSrc, sec)) continue;
      const keySrc = secSrc[sec];
      const keyDst: Record<string, IniFieldPatch> = Object.create(null);
      let keyHasItems = false;
      for (const k of Object.keys(keySrc)) {
        if (!Object.hasOwn(keySrc, k)) continue;
        const val = keySrc[k];
        if (typeof val === 'string') {
          keyDst[k] = val;
        } else {
          keyDst[k] = { kind: 'vector3', parts: [val.parts[0], val.parts[1], val.parts[2]] };
        }
        keyHasItems = true;
      }
      if (keyHasItems) {
        secDst[sec] = keyDst;
        secHasKeys = true;
      }
    }
    if (secHasKeys) {
      iniValues[file] = secDst;
    }
  }

  const out: FilePatches = { iniValues };
  if (patches.gearsOverride) {
    const addedGears: Record<number, string> = Object.create(null);
    for (const k of Object.keys(patches.gearsOverride.addedGears)) {
      if (!Object.hasOwn(patches.gearsOverride.addedGears, k)) continue;
      addedGears[Number(k)] = patches.gearsOverride.addedGears[Number(k)];
    }
    out.gearsOverride = {
      count: patches.gearsOverride.count,
      addedGears,
    };
  }
  if (patches.lutEdit) {
    const le: LutEditPatch = {
      fileName: patches.lutEdit.fileName,
      mode: patches.lutEdit.mode,
      drivetrainLossPct: patches.lutEdit.drivetrainLossPct ?? null,
    };
    if (patches.lutEdit.mode === 'row-patch' && patches.lutEdit.rowEdits) {
      const re: Record<number, LutRowEdit> = Object.create(null);
      for (const k of Object.keys(patches.lutEdit.rowEdits)) {
        if (!Object.hasOwn(patches.lutEdit.rowEdits, k)) continue;
        const idx = Number(k);
        const item = patches.lutEdit.rowEdits[idx];
        re[idx] = {
          ...(item.x !== undefined ? { x: item.x } : {}),
          ...(item.y !== undefined ? { y: item.y } : {}),
        };
      }
      le.rowEdits = re;
    } else if (patches.lutEdit.mode === 'reconstruct' && patches.lutEdit.reconstructedRows) {
      le.reconstructedRows = patches.lutEdit.reconstructedRows.map((r) => ({ x: r.x, y: r.y }));
    }
    out.lutEdit = le;
  }
  return out;
}

/**
 * Builds a clean SnapshotExportJson strictly omitting internal StoredSnapshot.id and base file bytes.
 */
export function createSnapshotExportJson(params: {
  baseHash: string;
  fileHashes: Map<string, string> | Record<string, string>;
  name: string;
  memo: string;
  updatedAt?: string;
  filePatches: FilePatches;
}): SnapshotExportJson {
  const fileHashesObj: Record<string, string> = Object.create(null);
  if (params.fileHashes instanceof Map) {
    const sortedKeys = Array.from(params.fileHashes.keys()).sort();
    for (const k of sortedKeys) {
      fileHashesObj[k] = params.fileHashes.get(k)!;
    }
  } else {
    const sortedKeys = Object.keys(params.fileHashes).sort();
    for (const k of sortedKeys) {
      if (!Object.hasOwn(params.fileHashes, k)) continue;
      fileHashesObj[k] = params.fileHashes[k];
    }
  }

  return {
    schemaVersion: 1,
    baseHash: params.baseHash,
    fileHashes: fileHashesObj,
    name: params.name.trim().slice(0, 100) || '無題スナップショット',
    memo: params.memo.slice(0, 1000),
    updatedAt: params.updatedAt ?? new Date().toISOString(),
    filePatches: cloneFilePatchesClean(params.filePatches),
  };
}

/**
 * Converts a StoredSnapshot into SnapshotExportJson explicitly stripping `id`.
 */
export function stripStoredSnapshotForExport(stored: StoredSnapshot): SnapshotExportJson {
  return createSnapshotExportJson({
    baseHash: stored.baseHash,
    fileHashes: stored.fileHashes,
    name: stored.name,
    memo: stored.memo,
    updatedAt: stored.updatedAt,
    filePatches: stored.filePatches,
  });
}

export function serializeSnapshotExportJson(snapshot: SnapshotExportJson): string {
  // Always pass through createSnapshotExportJson to guarantee exact 7 keys and no `id`
  const clean = createSnapshotExportJson(snapshot);
  return JSON.stringify(clean, null, 2);
}

export interface SnapshotItemReport {
  target: string;
  descriptionJa: string;
  reasonJa?: string;
}

export interface SnapshotEvaluation {
  snapshot: SnapshotExportJson;
  evaluatedBaseHash: string;
  baseHashMatches: boolean;
  applicableItems: SnapshotItemReport[];
  inapplicableItems: SnapshotItemReport[];
  /** Clean patches ready to apply (with drivetrainLossPct preserved if present) */
  applicablePatches: FilePatches;
  /** True when drivetrainLossPct is set AND target LUT hash differs from current base (double-deduction risk) */
  requiresDoubleLossGuard: boolean;
  doubleLossWarningJa: string | null;
  /** Helper to construct final FilePatches respecting user's double-loss guard choice */
  buildFinalPatches: (applyDrivetrainLoss: boolean) => FilePatches;
}

export type SnapshotImportResult =
  | { ok: true; evaluation: SnapshotEvaluation }
  | { ok: false; errorJa: string };

/**
 * Strictly parses, validates structure/security, and classifies applicability of a snapshot JSON
 * against the currently loaded CarDataset (Design §4.6 & AC-06-3).
 */
export function parseAndEvaluateSnapshotJson(
  rawInput: string | Uint8Array,
  current: {
    dataset: CarDataset;
    parsedInis: Map<string, IniParsedDocument>;
    parsedLut: LutParsedDocument | null;
  }
): SnapshotImportResult {
  // 1. 1 MB byte size limit
  let text: string;
  if (rawInput instanceof Uint8Array) {
    if (rawInput.byteLength > MAX_SNAPSHOT_BYTES) {
      return {
        ok: false,
        errorJa: 'スナップショット JSON のサイズが上限（1 MB）を超えています。',
      };
    }
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(rawInput);
    } catch {
      return { ok: false, errorJa: 'スナップショット JSON は有効な UTF-8 テキストである必要があります。' };
    }
  } else {
    const byteLen = new TextEncoder().encode(rawInput).byteLength;
    if (byteLen > MAX_SNAPSHOT_BYTES) {
      return {
        ok: false,
        errorJa: 'スナップショット JSON のサイズが上限（1 MB）を超えています。',
      };
    }
    text = rawInput;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, errorJa: 'JSON 形式が正しくありません。構文を確認してください。' };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, errorJa: 'スナップショット JSON のルートはオブジェクトである必要があります。' };
  }

  // Prototype pollution defense across entire tree
  if (containsDangerousKeys(parsed)) {
    return {
      ok: false,
      errorJa: 'セキュリティ上許可されていないキー（__proto__ / constructor / prototype）が含まれています。',
    };
  }

  // 2. Exact 7 top-level keys check
  const topKeys = Object.keys(parsed);
  if (
    topKeys.length !== EXPECTED_TOP_KEYS.length ||
    !EXPECTED_TOP_KEYS.every((k) => Object.hasOwn(parsed, k))
  ) {
    return {
      ok: false,
      errorJa:
        'スナップショット JSON のトップレベルキー構成が仕様（7 キー完全一致）と一致しません。',
    };
  }

  // schemaVersion check
  const schemaVersion = parsed.schemaVersion;
  if (typeof schemaVersion !== 'number' || !Number.isInteger(schemaVersion)) {
    return { ok: false, errorJa: 'schemaVersion が不正です。' };
  }
  if (schemaVersion > 1) {
    return {
      ok: false,
      errorJa: `このアプリでは開けない新しい形式です（schemaVersion: ${schemaVersion}）。`,
    };
  }
  if (schemaVersion !== 1) {
    return { ok: false, errorJa: `未対応の schemaVersion (${schemaVersion}) です。` };
  }

  // baseHash
  if (typeof parsed.baseHash !== 'string' || !SHA256_HEX_RE.test(parsed.baseHash)) {
    return { ok: false, errorJa: 'baseHash が有効な SHA-256（64 文字小文字 hex）ではありません。' };
  }

  // name / memo / updatedAt
  if (typeof parsed.name !== 'string' || parsed.name.length < 1 || parsed.name.length > 100) {
    return { ok: false, errorJa: 'name は 1〜100 文字の文字列である必要があります。' };
  }
  if (typeof parsed.memo !== 'string' || parsed.memo.length > 1000) {
    return { ok: false, errorJa: 'memo は 0〜1,000 文字の文字列である必要があります。' };
  }
  if (
    typeof parsed.updatedAt !== 'string' ||
    !ISO_8601_RE.test(parsed.updatedAt) ||
    Number.isNaN(Date.parse(parsed.updatedAt))
  ) {
    return { ok: false, errorJa: 'updatedAt が有効な ISO 8601 日時ではありません。' };
  }

  // fileHashes
  if (!isPlainObject(parsed.fileHashes)) {
    return { ok: false, errorJa: 'fileHashes はオブジェクトである必要があります。' };
  }
  const fhKeys = Object.keys(parsed.fileHashes);
  if (fhKeys.length > MAX_SNAPSHOT_FILE_HASHES) {
    return {
      ok: false,
      errorJa: `fileHashes のエントリ数が上限（${MAX_SNAPSHOT_FILE_HASHES} 件）を超えています。`,
    };
  }
  const cleanFileHashes: Record<string, string> = Object.create(null);
  for (const k of fhKeys) {
    if (!Object.hasOwn(parsed.fileHashes, k)) continue;
    const pathRes = validateDataRelativePath(k);
    if (!pathRes.ok || normalizeNfcPath(pathRes.posixPath) !== k) {
      return { ok: false, errorJa: `fileHashes に不正な相対パス "${k}" が含まれています。` };
    }
    const v = parsed.fileHashes[k];
    if (typeof v !== 'string' || !SHA256_HEX_RE.test(v)) {
      return { ok: false, errorJa: `fileHashes["${k}"] が有効な SHA-256 ハッシュではありません。` };
    }
    cleanFileHashes[k] = v;
  }

  // 3. filePatches structural validation
  const rawPatches = parsed.filePatches;
  if (!isPlainObject(rawPatches)) {
    return { ok: false, errorJa: 'filePatches はオブジェクトである必要があります。' };
  }
  const allowedPatchKeys = new Set(['iniValues', 'gearsOverride', 'lutEdit']);
  for (const k of Object.keys(rawPatches)) {
    if (!allowedPatchKeys.has(k)) {
      return { ok: false, errorJa: `filePatches に未知のキー "${k}" が含まれています。` };
    }
  }
  if (!isPlainObject(rawPatches.iniValues)) {
    return { ok: false, errorJa: 'filePatches.iniValues はオブジェクトである必要があります。' };
  }

  const applicableItems: SnapshotItemReport[] = [];
  const inapplicableItems: SnapshotItemReport[] = [];

  const applicableIni: Record<string, Record<string, Record<string, IniFieldPatch>>> =
    Object.create(null);
  const parsedSnapshotIni: Record<string, Record<string, Record<string, IniFieldPatch>>> =
    Object.create(null);

  // Validate gearsOverride first so we know effective gear count for cross-check with iniValues
  let parsedGearsOverride: GearsOverride | undefined;
  let applicableGearsOverride: GearsOverride | undefined;

  if (rawPatches.gearsOverride !== undefined) {
    if (!isPlainObject(rawPatches.gearsOverride)) {
      return { ok: false, errorJa: 'filePatches.gearsOverride はオブジェクトである必要があります。' };
    }
    for (const k of Object.keys(rawPatches.gearsOverride)) {
      if (k !== 'count' && k !== 'addedGears') {
        return { ok: false, errorJa: `gearsOverride に未知のキー "${k}" が含まれています。` };
      }
    }
    const countVal = rawPatches.gearsOverride.count;
    const addedRaw = rawPatches.gearsOverride.addedGears;
    if (typeof countVal !== 'number' || !Number.isInteger(countVal) || countVal < 1) {
      return { ok: false, errorJa: 'gearsOverride.count は 1 以上の整数である必要があります。' };
    }
    if (!isPlainObject(addedRaw)) {
      return { ok: false, errorJa: 'gearsOverride.addedGears はオブジェクトである必要があります。' };
    }

    const parsedAdded: Record<number, string> = Object.create(null);
    for (const gk of Object.keys(addedRaw)) {
      if (!NON_NEG_INT_KEY_RE.test(gk)) {
        return { ok: false, errorJa: `gearsOverride.addedGears のキー "${gk}" が不正です。` };
      }
      const gv = addedRaw[gk];
      if (typeof gv !== 'string') {
        return { ok: false, errorJa: `gearsOverride.addedGears["${gk}"] は文字列である必要があります。` };
      }
      if (gv !== '') {
        parsedAdded[Number(gk)] = gv;
      }
    }
    parsedGearsOverride = { count: countVal, addedGears: parsedAdded };

    const dtDoc = current.parsedInis.get('drivetrain.ini');
    const gearStruct = dtDoc ? inspectDrivetrainGears(dtDoc) : null;
    if (
      !dtDoc ||
      dtDoc.decoded.encoding === 'unsupported' ||
      !gearStruct ||
      !gearStruct.hasCount ||
      gearStruct.hasMissingGearNumbers ||
      gearStruct.hasExtraGearNumbers ||
      gearStruct.baseCount === null
    ) {
      inapplicableItems.push({
        target: 'drivetrain.ini [GEARS] COUNT',
        descriptionJa: `ギア段数変更 (COUNT=${countVal})`,
        reasonJa: '現在のベース車両でギア段数変更がサポートされていません（drivetrain.ini 欠落・欠番・余剰ギアあり）。',
      });
    } else {
      const maxAllowed = Math.min(MAX_FORWARD_GEARS, Math.max(8, gearStruct.baseCount));
      if (countVal > maxAllowed) {
        inapplicableItems.push({
          target: 'drivetrain.ini [GEARS] COUNT',
          descriptionJa: `ギア段数変更 (COUNT=${countVal})`,
          reasonJa: `現在のベース車両の許容最大段数 (${maxAllowed}) を超えています。`,
        });
      } else {
        const cleanAdded: Record<number, string> = Object.create(null);
        for (const kStr of Object.keys(parsedAdded)) {
          const kNum = Number(kStr);
          const rawVal = parsedAdded[kNum];
          if (kNum <= gearStruct.baseCount || kNum > countVal) {
            inapplicableItems.push({
              target: `drivetrain.ini [GEARS] GEAR_${kNum}`,
              descriptionJa: `追加ギア GEAR_${kNum}=${rawVal}`,
              reasonJa: `現在の段数範囲 (${gearStruct.baseCount + 1}..${countVal}) 外のため適用不可です。`,
            });
            continue;
          }
          const num = parseStrictNumber(rawVal);
          if (
            hasForbiddenIniValueChars(rawVal) ||
            (dtDoc.decoded.encoding === 'shift_jis' && hasNonAscii(rawVal)) ||
            num === null ||
            num <= 0 ||
            Math.abs(num) >= MAX_ABS_NUMERIC_VALUE
          ) {
            inapplicableItems.push({
              target: `drivetrain.ini [GEARS] GEAR_${kNum}`,
              descriptionJa: `追加ギア GEAR_${kNum}=${rawVal}`,
              reasonJa: '正の有効な数値ではないか、禁止文字が含まれているため適用不可です。',
            });
            continue;
          }
          const normalizedGear = formatDecimal(num, Math.max(countSignificantDecimals(rawVal), 3));
          const roundedGearNum = Number(normalizedGear);
          if (!Number.isFinite(roundedGearNum) || roundedGearNum <= 0) {
            inapplicableItems.push({
              target: `drivetrain.ini [GEARS] GEAR_${kNum}`,
              descriptionJa: `追加ギア GEAR_${kNum}=${rawVal}`,
              reasonJa: `丸め後のギア比 (${normalizedGear}) が正の数値にならないため適用不可です。`,
            });
            continue;
          }
          cleanAdded[kNum] = normalizedGear;
          applicableItems.push({
            target: `drivetrain.ini [GEARS] GEAR_${kNum}`,
            descriptionJa: `追加ギア GEAR_${kNum} = ${normalizedGear}`,
          });
        }

        if (countVal !== gearStruct.baseCount || Object.keys(cleanAdded).length > 0) {
          applicableGearsOverride = { count: countVal, addedGears: cleanAdded };
          if (countVal !== gearStruct.baseCount) {
            applicableItems.push({
              target: 'drivetrain.ini [GEARS] COUNT',
              descriptionJa: `ギア段数 COUNT: ${gearStruct.baseCount} → ${countVal}`,
            });
          }
        }
      }
    }
  }

  // Determine effective gear count for validating iniValues GEAR_k consistency
  const dtDocBase = current.parsedInis.get('drivetrain.ini');
  const baseGearCount = dtDocBase ? inspectDrivetrainGears(dtDocBase).baseCount : null;
  const effectiveGearCount = applicableGearsOverride?.count ?? baseGearCount;

  // Validate iniValues entries
  for (const file of Object.keys(rawPatches.iniValues)) {
    if (!Object.hasOwn(rawPatches.iniValues, file)) continue;
    const rawSecMap = rawPatches.iniValues[file];
    if (!isPlainObject(rawSecMap)) {
      return { ok: false, errorJa: `iniValues["${file}"] はオブジェクトである必要があります。` };
    }
    const pathRes = validateDataRelativePath(file);
    if (!pathRes.ok || normalizeNfcPath(pathRes.posixPath) !== file) {
      return { ok: false, errorJa: `iniValues に不正なファイル名 "${file}" が含まれています。` };
    }

    parsedSnapshotIni[file] = Object.create(null);

    for (const section of Object.keys(rawSecMap)) {
      if (!Object.hasOwn(rawSecMap, section)) continue;
      const rawKeyMap = rawSecMap[section];
      if (!isPlainObject(rawKeyMap)) {
        return {
          ok: false,
          errorJa: `iniValues["${file}"]["${section}"] はオブジェクトである必要があります。`,
        };
      }
      parsedSnapshotIni[file][section] = Object.create(null);

      for (const key of Object.keys(rawKeyMap)) {
        if (!Object.hasOwn(rawKeyMap, key)) continue;
        const rawVal = rawKeyMap[key];

        // Structural validation of IniFieldPatch shape
        let typedPatch: IniFieldPatch;
        if (typeof rawVal === 'string') {
          typedPatch = rawVal;
        } else if (isPlainObject(rawVal)) {
          const keys = Object.keys(rawVal);
          if (
            keys.length !== 2 ||
            rawVal.kind !== 'vector3' ||
            !Array.isArray(rawVal.parts) ||
            rawVal.parts.length !== 3 ||
            !rawVal.parts.every((p) => p === null || typeof p === 'string')
          ) {
            return {
              ok: false,
              errorJa: `iniValues["${file}"]["${section}"]["${key}"] の vector3 形式が不正です。`,
            };
          }
          typedPatch = {
            kind: 'vector3',
            parts: [rawVal.parts[0], rawVal.parts[1], rawVal.parts[2]],
          };
        } else {
          return {
            ok: false,
            errorJa: `iniValues["${file}"]["${section}"]["${key}"] の値型が不正です。`,
          };
        }

        parsedSnapshotIni[file][section][key] = typedPatch;
        const targetLabel = `${file} [${section}] ${key}`;

        // Whitelist check via ParamDef
        const def = matchParamDefForTarget(file, section, key, current.parsedInis);
        if (!def) {
          inapplicableItems.push({
            target: targetLabel,
            descriptionJa: targetLabel,
            reasonJa: '編集許可ホワイトリスト（ParamDef）外のキーのため適用不可です。',
          });
          continue;
        }

        const displayLabel = resolveParamDisplayLabel(def, key);

        // Consistency check: GEAR_k > count
        if (file === 'drivetrain.ini' && section === 'GEARS') {
          const gm = /^GEAR_([1-9]\d*)$/.exec(key);
          if (gm && effectiveGearCount !== null && Number(gm[1]) > effectiveGearCount) {
            inapplicableItems.push({
              target: targetLabel,
              descriptionJa: `${displayLabel} (${key})`,
              reasonJa: `ギア段数 COUNT (${effectiveGearCount}) を超える矛盾パッチのため適用不可です。`,
            });
            continue;
          }
        }

        const doc = current.parsedInis.get(file);
        if (!doc || doc.decoded.encoding === 'unsupported') {
          inapplicableItems.push({
            target: targetLabel,
            descriptionJa: `${displayLabel} (${key})`,
            reasonJa: `現在のベース車両に ${file} が存在しないか未対応文字コードのため適用不可です。`,
          });
          continue;
        }

        const span = doc.activeEntries.get(section)?.get(key);
        if (!span) {
          inapplicableItems.push({
            target: targetLabel,
            descriptionJa: `${displayLabel} (${key})`,
            reasonJa: '現在のベース車両に該当セクション／キーが存在しないため適用不可です（非追記方針）。',
          });
          continue;
        }

        // Validate & normalize value semantics per ParamDef.kind (FR-06-4 / Design §4.6)
        let normalizedPatch: IniFieldPatch = typedPatch;
        let isNoOp = false;
        if (def.kind === 'vector3') {
          if (typeof typedPatch === 'string' || !span.vectorParts) {
            inapplicableItems.push({
              target: targetLabel,
              descriptionJa: `${displayLabel} (${key})`,
              reasonJa: '3 成分ベクトルとして形式が一致しないため適用不可です。',
            });
            continue;
          }
          let partErr: string | null = null;
          let hasAnyInputPart = false;
          let hasAnyEffectivePart = false;
          const normParts: [string | null, string | null, string | null] = [null, null, null];
          for (let i = 0; i < 3; i++) {
            const p = typedPatch.parts[i];
            if (p === null) continue;
            hasAnyInputPart = true;
            if (hasForbiddenIniValueChars(p)) {
              partErr = '禁止文字が含まれています。';
              break;
            }
            if (doc.decoded.encoding === 'shift_jis' && hasNonAscii(p)) {
              partErr = 'Shift-JIS ファイルに非 ASCII 文字は適用できません。';
              break;
            }
            const num = parseStrictNumber(p);
            if (num === null || Math.abs(num) >= MAX_ABS_NUMERIC_VALUE) {
              partErr = `成分値 "${p}" が有効な数値ではありません。`;
              break;
            }
            const rangeErr = checkHardRange(def, num, key);
            if (rangeErr) {
              partErr = rangeErr;
              break;
            }
            const origPartRaw = span.vectorParts[i].raw;
            const digits = Math.max(countSignificantDecimals(origPartRaw), def.schemaDecimals);
            const formatted = formatDecimal(num, digits);
            // R-b: Re-verify hard range on the rounded numeric value
            const roundedRangeErr = checkHardRange(def, Number(formatted), key);
            if (roundedRangeErr) {
              partErr = `${roundedRangeErr}（丸め後: ${formatted}）`;
              break;
            }
            // R-c: Skip No-Op component matching current base value at target precision
            const origPartNum = parseStrictNumber(origPartRaw);
            const formattedOrig =
              origPartNum !== null ? formatDecimal(origPartNum, digits) : trimAcWhitespace(origPartRaw);
            if (formatted === formattedOrig) {
              continue;
            }
            normParts[i] = formatted;
            hasAnyEffectivePart = true;
          }
          if (!hasAnyInputPart) {
            inapplicableItems.push({
              target: targetLabel,
              descriptionJa: `${displayLabel} (${key})`,
              reasonJa: '更新対象の成分が指定されていない空の vector3 パッチです。',
            });
            continue;
          }
          if (partErr) {
            inapplicableItems.push({
              target: targetLabel,
              descriptionJa: `${displayLabel} (${key})`,
              reasonJa: partErr,
            });
            continue;
          }
          if (!hasAnyEffectivePart) {
            isNoOp = true;
          } else {
            normalizedPatch = { kind: 'vector3', parts: normParts };
          }
        } else {
          if (typeof typedPatch !== 'string') {
            inapplicableItems.push({
              target: targetLabel,
              descriptionJa: `${displayLabel} (${key})`,
              reasonJa: 'スカラー項目に vector3 形式が指定されているため適用不可です。',
            });
            continue;
          }
          if (hasForbiddenIniValueChars(typedPatch)) {
            inapplicableItems.push({
              target: targetLabel,
              descriptionJa: `${displayLabel} (${key})`,
              reasonJa: '禁止文字（; // [ ] 改行）が含まれているため適用不可です。',
            });
            continue;
          }
          if (doc.decoded.encoding === 'shift_jis' && hasNonAscii(typedPatch)) {
            inapplicableItems.push({
              target: targetLabel,
              descriptionJa: `${displayLabel} (${key})`,
              reasonJa: 'Shift-JIS ファイルに非 ASCII 文字は適用できません。',
            });
            continue;
          }
          if (def.kind === 'number' || def.kind === 'integer') {
            const num = parseStrictNumber(typedPatch);
            if (num === null || Math.abs(num) >= MAX_ABS_NUMERIC_VALUE) {
              inapplicableItems.push({
                target: targetLabel,
                descriptionJa: `${displayLabel} (${key})`,
                reasonJa: `値 "${typedPatch}" が有効な数値ではありません。`,
              });
              continue;
            }
            const rangeErr = checkHardRange(def, num, key);
            if (rangeErr) {
              inapplicableItems.push({
                target: targetLabel,
                descriptionJa: `${displayLabel} (${key})`,
                reasonJa: rangeErr,
              });
              continue;
            }
            const baseNum = parseStrictNumber(span.rawValue);
            const strictInt = def.kind === 'integer' && (baseNum === null || Number.isInteger(baseNum));
            if (strictInt && !Number.isInteger(num)) {
              inapplicableItems.push({
                target: targetLabel,
                descriptionJa: `${displayLabel} (${key})`,
                reasonJa: `整数項目に小数 (${typedPatch}) が指定されているため適用不可です。`,
              });
              continue;
            }
            const digits = strictInt
              ? 0
              : Math.max(countSignificantDecimals(span.rawValue), def.schemaDecimals);
            const formatted = formatDecimal(num, digits);
            // R-b: Re-verify hard range after rounding
            const roundedRangeErr = checkHardRange(def, Number(formatted), key);
            if (roundedRangeErr) {
              inapplicableItems.push({
                target: targetLabel,
                descriptionJa: `${displayLabel} (${key})`,
                reasonJa: `${roundedRangeErr}（丸め後: ${formatted}）`,
              });
              continue;
            }
            // R-c: Skip No-Op when normalized value equals base value
            const formattedBase =
              baseNum !== null ? formatDecimal(baseNum, digits) : trimAcWhitespace(span.rawValue);
            if (formatted === formattedBase) {
              isNoOp = true;
            } else {
              normalizedPatch = formatted;
            }
          } else if (def.kind === 'boolean01') {
            const tr = trimAcWhitespace(typedPatch);
            if (tr !== '0' && tr !== '1') {
              inapplicableItems.push({
                target: targetLabel,
                descriptionJa: `${displayLabel} (${key})`,
                reasonJa: `真偽値項目に 0/1 以外の値 "${typedPatch}" が指定されています。`,
              });
              continue;
            }
            if (tr === trimAcWhitespace(span.rawValue)) {
              isNoOp = true;
            } else {
              normalizedPatch = tr;
            }
          } else if (def.kind === 'enum') {
            const tr = trimAcWhitespace(typedPatch);
            if (def.enumOptions && !def.enumOptions.some((o) => o.value === tr)) {
              inapplicableItems.push({
                target: targetLabel,
                descriptionJa: `${displayLabel} (${key})`,
                reasonJa: `未対応の選択肢 "${typedPatch}" が指定されています。`,
              });
              continue;
            }
            if (tr === trimAcWhitespace(span.rawValue)) {
              isNoOp = true;
            } else {
              normalizedPatch = tr;
            }
          } else {
            // string: trim AC whitespace to match INI re-parse invariant
            const tr = trimAcWhitespace(typedPatch);
            if (tr === trimAcWhitespace(span.rawValue)) {
              isNoOp = true;
            } else {
              normalizedPatch = tr;
            }
          }
        }

        if (isNoOp) {
          continue;
        }

        // Applicable!
        if (!applicableIni[file]) applicableIni[file] = Object.create(null);
        if (!applicableIni[file][section]) applicableIni[file][section] = Object.create(null);
        applicableIni[file][section][key] = normalizedPatch;
        applicableItems.push({
          target: targetLabel,
          descriptionJa:
            typeof normalizedPatch === 'string'
              ? `${displayLabel} (${key}): ${span.rawValue} → ${normalizedPatch}`
              : `${displayLabel} (${key}) ベクトル更新`,
        });
      }
    }
  }

  // 4. Validate lutEdit
  let parsedLutEdit: LutEditPatch | undefined;
  let applicableLutEdit: LutEditPatch | undefined;
  let requiresDoubleLossGuard = false;
  let doubleLossWarningJa: string | null = null;

  if (rawPatches.lutEdit !== undefined) {
    const rawLe = rawPatches.lutEdit;
    if (!isPlainObject(rawLe)) {
      return { ok: false, errorJa: 'filePatches.lutEdit はオブジェクトである必要があります。' };
    }
    const allowedLutKeys = new Set([
      'fileName',
      'mode',
      'rowEdits',
      'reconstructedRows',
      'drivetrainLossPct',
    ]);
    for (const k of Object.keys(rawLe)) {
      if (!allowedLutKeys.has(k)) {
        return { ok: false, errorJa: `lutEdit に未知のキー "${k}" が含まれています。` };
      }
    }
    if (typeof rawLe.fileName !== 'string') {
      return { ok: false, errorJa: 'lutEdit.fileName が不正です。' };
    }
    const lutPathRes = validateDataRelativePath(rawLe.fileName);
    if (!lutPathRes.ok || normalizeNfcPath(lutPathRes.posixPath) !== rawLe.fileName) {
      return { ok: false, errorJa: 'lutEdit.fileName が不正です。' };
    }
    if (rawLe.mode !== 'row-patch' && rawLe.mode !== 'reconstruct') {
      return { ok: false, errorJa: 'lutEdit.mode は "row-patch" または "reconstruct" である必要があります。' };
    }

    // Mutually exclusive check (§4.6)
    if (rawLe.mode === 'row-patch' && rawLe.reconstructedRows !== undefined) {
      return {
        ok: false,
        errorJa: 'lutEdit (row-patch) に reconstructedRows を併存させることはできません。',
      };
    }
    if (rawLe.mode === 'reconstruct' && rawLe.rowEdits !== undefined) {
      return {
        ok: false,
        errorJa: 'lutEdit (reconstruct) に rowEdits を併存させることはできません。',
      };
    }

    // drivetrainLossPct check
    let lossPct: number | null = null;
    if (rawLe.drivetrainLossPct !== undefined && rawLe.drivetrainLossPct !== null) {
      if (
        typeof rawLe.drivetrainLossPct !== 'number' ||
        !Number.isFinite(rawLe.drivetrainLossPct) ||
        rawLe.drivetrainLossPct <= 0 ||
        rawLe.drivetrainLossPct > 50
      ) {
        return {
          ok: false,
          errorJa: 'lutEdit.drivetrainLossPct は 0 より大きく 50 以下の数値（または null）である必要があります。',
        };
      }
      lossPct = rawLe.drivetrainLossPct;
    }

    const curLut = current.parsedLut;
    const curLutHash = curLut ? current.dataset.fileHashes.get(curLut.fileName) : undefined;
    const snapLutHash = cleanFileHashes[rawLe.fileName];
    const lutHashMatches =
      curLut !== null &&
      curLutHash !== undefined &&
      snapLutHash !== undefined &&
      curLutHash === snapLutHash;

    if (rawLe.mode === 'row-patch') {
      const parsedRowEdits: Record<number, LutRowEdit> = Object.create(null);
      if (rawLe.rowEdits !== undefined) {
        if (!isPlainObject(rawLe.rowEdits)) {
          return { ok: false, errorJa: 'lutEdit.rowEdits はオブジェクトである必要があります。' };
        }
        for (const rk of Object.keys(rawLe.rowEdits)) {
          if (!NON_NEG_INT_KEY_RE.test(rk)) {
            return { ok: false, errorJa: `lutEdit.rowEdits の行番号キー "${rk}" が不正です。` };
          }
          const rv = rawLe.rowEdits[rk];
          if (!isPlainObject(rv)) {
            return { ok: false, errorJa: `lutEdit.rowEdits["${rk}"] が不正です。` };
          }
          for (const field of Object.keys(rv)) {
            if (field !== 'x' && field !== 'y') {
              return { ok: false, errorJa: `lutEdit.rowEdits["${rk}"] に未知キー "${field}" があります。` };
            }
          }
          const entry: LutRowEdit = {};
          if (rv.x !== undefined) {
            if (typeof rv.x !== 'string' || hasForbiddenIniValueChars(rv.x) || rv.x.includes('|')) {
              return { ok: false, errorJa: `lutEdit.rowEdits["${rk}"].x が不正です。` };
            }
            const xn = parseStrictNumber(rv.x);
            if (xn === null || xn < 0 || Math.abs(xn) >= MAX_ABS_NUMERIC_VALUE) {
              return { ok: false, errorJa: `lutEdit.rowEdits["${rk}"].x ("${rv.x}") が有効な非負数値ではありません。` };
            }
            entry.x = formatDecimal(xn, Math.min(countSignificantDecimals(rv.x), 2));
          }
          if (rv.y !== undefined) {
            if (typeof rv.y !== 'string' || hasForbiddenIniValueChars(rv.y) || rv.y.includes('|')) {
              return { ok: false, errorJa: `lutEdit.rowEdits["${rk}"].y が不正です。` };
            }
            const yn = parseStrictNumber(rv.y);
            if (yn === null || yn < 0 || Math.abs(yn) >= MAX_ABS_NUMERIC_VALUE) {
              return { ok: false, errorJa: `lutEdit.rowEdits["${rk}"].y ("${rv.y}") が有効な非負数値ではありません。` };
            }
            entry.y = formatDecimal(yn, Math.max(countSignificantDecimals(rv.y), 2));
          }
          parsedRowEdits[Number(rk)] = entry;
        }
      }

      parsedLutEdit = {
        fileName: rawLe.fileName,
        mode: 'row-patch',
        rowEdits: parsedRowEdits,
        drivetrainLossPct: lossPct,
      };

      if (!curLut || curLut.decoded.encoding === 'unsupported') {
        inapplicableItems.push({
          target: rawLe.fileName,
          descriptionJa: `トルクカーブ (${rawLe.fileName}) 編集`,
          reasonJa: '現在のベース車両に編集可能な POWER_CURVE LUT ファイルが存在しません。',
        });
      } else {
        const renameNote =
          rawLe.fileName !== curLut.fileName
            ? `（適用先 LUT 変更: ${rawLe.fileName} → ${curLut.fileName}）`
            : '';
        const cleanRowEdits: Record<number, LutRowEdit> = Object.create(null);
        const rowKeys = Object.keys(parsedRowEdits);
        if (!lutHashMatches && rowKeys.length > 0) {
          // Row index drift guard (§4.6)
          inapplicableItems.push({
            target: `${rawLe.fileName} (行編集 ${rowKeys.length} 件)`,
            descriptionJa: `${rawLe.fileName} の行番号指定パッチ (${rowKeys.length} 行)`,
            reasonJa:
              'LUT ファイルのハッシュが現在ベースと一致しないため、行番号ずれ防止のため rowEdits は適用不可に隔離されました。',
          });
        } else {
          for (const rk of rowKeys) {
            const idx = Number(rk);
            if (idx >= curLut.rows.length) {
              inapplicableItems.push({
                target: `${rawLe.fileName} 行 ${idx + 1}`,
                descriptionJa: `${rawLe.fileName} 行 ${idx + 1} 編集`,
                reasonJa: `現在ベースの行数 (${curLut.rows.length}) を超えているため適用不可です。`,
              });
              continue;
            }
            cleanRowEdits[idx] = parsedRowEdits[idx];
            applicableItems.push({
              target: `${curLut.fileName} 行 ${idx + 1}`,
              descriptionJa: `トルクカーブ行 ${idx + 1} 更新${renameNote}`,
            });
          }
        }

        if (lossPct !== null) {
          if (!lutHashMatches) {
            requiresDoubleLossGuard = true;
            doubleLossWarningJa =
              '控除済みの書き出しデータをベースにしている可能性があります（二重控除防止）。駆動損失控除の再適用は既定 OFF となっています。';
          }
          applicableItems.push({
            target: `${curLut.fileName} (駆動損失控除)`,
            descriptionJa: `駆動損失控除 ${lossPct}%${renameNote}`,
          });
        }

        const candidate: LutEditPatch = {
          fileName: curLut.fileName,
          mode: 'row-patch',
          rowEdits: cleanRowEdits,
          drivetrainLossPct: lossPct,
        };
        applicableLutEdit = normalizeLutEdit(curLut, candidate);
      }
    } else {
      // reconstruct mode
      if (!Array.isArray(rawLe.reconstructedRows)) {
        return {
          ok: false,
          errorJa: 'lutEdit (reconstruct) には reconstructedRows 配列が必須です。',
        };
      }
      if (rawLe.reconstructedRows.length > MAX_SNAPSHOT_LUT_ROWS) {
        return {
          ok: false,
          errorJa: `lutEdit.reconstructedRows の行数が上限（${MAX_SNAPSHOT_LUT_ROWS} 行）を超えています。`,
        };
      }
      const parsedRows: LutPointRaw[] = [];
      for (let i = 0; i < rawLe.reconstructedRows.length; i++) {
        const row = rawLe.reconstructedRows[i];
        if (
          !isPlainObject(row) ||
          Object.keys(row).length !== 2 ||
          typeof row.x !== 'string' ||
          typeof row.y !== 'string'
        ) {
          return {
            ok: false,
            errorJa: `lutEdit.reconstructedRows[${i}] は { x: string, y: string } である必要があります。`,
          };
        }
        if (
          hasForbiddenIniValueChars(row.x) ||
          row.x.includes('|') ||
          hasForbiddenIniValueChars(row.y) ||
          row.y.includes('|')
        ) {
          return {
            ok: false,
            errorJa: `lutEdit.reconstructedRows[${i}] に禁止文字が含まれています。`,
          };
        }
        const xn = parseStrictNumber(row.x);
        const yn = parseStrictNumber(row.y);
        if (
          xn === null ||
          xn < 0 ||
          Math.abs(xn) >= MAX_ABS_NUMERIC_VALUE ||
          yn === null ||
          yn < 0 ||
          Math.abs(yn) >= MAX_ABS_NUMERIC_VALUE
        ) {
          return {
            ok: false,
            errorJa: `lutEdit.reconstructedRows[${i}] の値が有効な非負数値ではありません。`,
          };
        }
        parsedRows.push({
          x: formatDecimal(xn, Math.min(countSignificantDecimals(row.x), 2)),
          y: formatDecimal(yn, Math.max(countSignificantDecimals(row.y), 2)),
        });
      }

      parsedLutEdit = {
        fileName: rawLe.fileName,
        mode: 'reconstruct',
        reconstructedRows: parsedRows,
        drivetrainLossPct: lossPct,
      };

      if (!curLut || curLut.decoded.encoding === 'unsupported') {
        inapplicableItems.push({
          target: rawLe.fileName,
          descriptionJa: `トルクカーブ全体再構成 (${parsedRows.length} 行)`,
          reasonJa: '現在のベース車両に編集可能な POWER_CURVE LUT ファイルが存在しません。',
        });
      } else {
        if (lossPct !== null && !lutHashMatches) {
          requiresDoubleLossGuard = true;
          doubleLossWarningJa =
            '控除済みの書き出しデータをベースにしている可能性があります（二重控除防止）。駆動損失控除の再適用は既定 OFF となっています。';
        }
        applicableLutEdit = {
          fileName: curLut.fileName,
          mode: 'reconstruct',
          reconstructedRows: parsedRows,
          drivetrainLossPct: lossPct,
        };
        const renameNote =
          rawLe.fileName !== curLut.fileName
            ? `（適用先 LUT 変更: ${rawLe.fileName} → ${curLut.fileName}）`
            : '';
        applicableItems.push({
          target: curLut.fileName,
          descriptionJa: `トルクカーブ再構成（${parsedRows.length} 点${lossPct !== null ? `・駆動損失控除 ${lossPct}%` : ''}）${renameNote}`,
        });
      }
    }
  }

  const parsedSnapshot: SnapshotExportJson = {
    schemaVersion: 1,
    baseHash: parsed.baseHash,
    fileHashes: cleanFileHashes,
    name: parsed.name,
    memo: parsed.memo,
    updatedAt: parsed.updatedAt,
    filePatches: {
      iniValues: parsedSnapshotIni,
      ...(parsedGearsOverride ? { gearsOverride: parsedGearsOverride } : {}),
      ...(parsedLutEdit ? { lutEdit: parsedLutEdit } : {}),
    },
  };

  const applicablePatches: FilePatches = {
    iniValues: applicableIni,
    ...(applicableGearsOverride ? { gearsOverride: applicableGearsOverride } : {}),
    ...(applicableLutEdit ? { lutEdit: applicableLutEdit } : {}),
  };

  const buildFinalPatches = (applyDrivetrainLoss: boolean): FilePatches => {
    const cloned = cloneFilePatchesClean(applicablePatches);
    if (!applyDrivetrainLoss && cloned.lutEdit) {
      cloned.lutEdit.drivetrainLossPct = null;
      if (current.parsedLut && cloned.lutEdit.mode === 'row-patch') {
        cloned.lutEdit = normalizeLutEdit(current.parsedLut, cloned.lutEdit);
      }
    }
    return cloned;
  };

  return {
    ok: true,
    evaluation: {
      snapshot: parsedSnapshot,
      evaluatedBaseHash: current.dataset.baseHash,
      baseHashMatches: parsed.baseHash === current.dataset.baseHash,
      applicableItems,
      inapplicableItems,
      applicablePatches,
      requiresDoubleLossGuard,
      doubleLossWarningJa,
      buildFinalPatches,
    },
  };
}
