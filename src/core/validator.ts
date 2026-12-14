import { parseStrictNumber, trimAcWhitespace } from './codec';
import { hasForbiddenIniValueChars, inspectDrivetrainGears, MAX_FORWARD_GEARS } from './iniPatcher';
import { getLutEffectiveRows, isLutEditMatchingDocument, resolvePowerCurveFile } from './lutPatcher';
import {
  EDITABLE_INI_FILES,
  MAX_ABS_NUMERIC_VALUE,
  PARAM_DEFS,
  detectTyreCompounds,
  formatFileNumberForUi,
  getEffectiveIniRawValue,
  resolveFuelSection,
} from './schema';
import type {
  CarDataset,
  FilePatches,
  IniFieldPatch,
  IniParsedDocument,
  LutParsedDocument,
  ParamContext,
  ParamDef,
  ValidationIssue,
} from './types';

function hasNonAscii(str: string): boolean {
  for (let i = 0; i < str.length; i++) {
    if (str.charCodeAt(i) > 0x7f) return true;
  }
  return false;
}

function formatUiValueWithUnit(def: ParamDef, fileVal: number): string {
  const uiVal = def.toUi ? def.toUi(fileVal) : fileVal;
  const uiStr =
    !Number.isFinite(uiVal) || Math.abs(uiVal) >= MAX_ABS_NUMERIC_VALUE
      ? String(uiVal)
      : formatFileNumberForUi(def, fileVal);
  return def.unitUi ? `${uiStr} ${def.unitUi}` : uiStr;
}

export function resolveParamDisplayLabel(def: ParamDef, keyOverride?: string): string {
  const actualKey = keyOverride ?? def.key;
  if (def.id === 'dt.gear_n') {
    const m = /^GEAR_([1-9]\d*)$/.exec(actualKey);
    if (m) return `${m[1]} 速ギア比`;
  }
  return def.labelJa;
}

export function checkHardRange(def: ParamDef, val: number, keyOverride?: string): string | null {
  const actualKey = keyOverride ?? def.key;
  const labelJa = resolveParamDisplayLabel(def, actualKey);
  if (def.hardMin !== undefined) {
    if (def.hardMinExclusive ? val <= def.hardMin : val < def.hardMin) {
      const op = def.hardMinExclusive ? 'より大きい' : '以上の';
      return `${labelJa} (${actualKey}) は ${formatUiValueWithUnit(def, def.hardMin)}${op}値である必要があります（現在: ${formatUiValueWithUnit(def, val)}）。`;
    }
  }
  if (def.hardMax !== undefined) {
    if (def.hardMaxExclusive ? val >= def.hardMax : val > def.hardMax) {
      const op = def.hardMaxExclusive ? '未満の' : '以下の';
      return `${labelJa} (${actualKey}) は ${formatUiValueWithUnit(def, def.hardMax)}${op}値である必要があります（現在: ${formatUiValueWithUnit(def, val)}）。`;
    }
  }
  return null;
}

function checkSoftRange(def: ParamDef, val: number, keyOverride?: string): string | null {
  const actualKey = keyOverride ?? def.key;
  const labelJa = resolveParamDisplayLabel(def, actualKey);
  const unitSuffix = def.unitUi ? ` ${def.unitUi}` : '';
  if (def.softMin !== undefined && val < def.softMin) {
    const minStr = formatFileNumberForUi(def, def.softMin);
    const maxStr = def.softMax !== undefined ? formatFileNumberForUi(def, def.softMax) : '∞';
    return `${labelJa} (${actualKey}) が FSAE 車両の一般的な範囲（${minStr}〜${maxStr}${unitSuffix}）を下回っています（現在: ${formatUiValueWithUnit(def, val)}）。`;
  }
  if (def.softMax !== undefined && val > def.softMax) {
    const minStr = def.softMin !== undefined ? formatFileNumberForUi(def, def.softMin) : '-∞';
    const maxStr = formatFileNumberForUi(def, def.softMax);
    return `${labelJa} (${actualKey}) が FSAE 車両の一般的な範囲（${minStr}〜${maxStr}${unitSuffix}）を上回っています（現在: ${formatUiValueWithUnit(def, val)}）。`;
  }
  return null;
}

export interface ExternalLutCheckResult {
  sourceFile: string;
  sourceSection: string;
  sourceKey: string;
  declaredRef: string;
  resolvedPath: string | null;
  caseMismatch: boolean;
}

/**
 * Checks external .lut file references declared in engine.ini (POWER_CURVE) and tyres.ini
 * (WEAR_CURVE, PERFORMANCE_CURVE, and any *_CURVE referencing a .lut file).
 */
export function checkExternalLutReferences(
  dataset: CarDataset,
  parsedInis: Map<string, IniParsedDocument>
): ExternalLutCheckResult[] {
  const results: ExternalLutCheckResult[] = [];
  const lowerMap = new Map<string, string>();
  for (const normPath of dataset.files.keys()) {
    const lower = normPath.toLowerCase();
    if (!lowerMap.has(lower)) {
      lowerMap.set(lower, normPath);
    }
  }

  // 1. engine.ini POWER_CURVE
  const engineDoc = parsedInis.get('engine.ini');
  if (engineDoc && engineDoc.decoded.encoding !== 'unsupported') {
    const pc = resolvePowerCurveFile(dataset.files, engineDoc);
    results.push({
      sourceFile: 'engine.ini',
      sourceSection: 'HEADER',
      sourceKey: 'POWER_CURVE',
      declaredRef: pc.expectedName,
      resolvedPath: pc.resolvedPath,
      caseMismatch: pc.caseMismatch,
    });
  }

  // 2. tyres.ini WEAR_CURVE / PERFORMANCE_CURVE / other *_CURVE ending in .lut
  const tyresDoc = parsedInis.get('tyres.ini');
  if (tyresDoc && tyresDoc.decoded.encoding !== 'unsupported') {
    for (const [secName, keyMap] of tyresDoc.activeEntries) {
      for (const [keyName, span] of keyMap) {
        const raw = trimAcWhitespace(span.rawValue);
        if (!raw) continue;
        const isCurveKey =
          keyName === 'WEAR_CURVE' ||
          keyName === 'PERFORMANCE_CURVE' ||
          (keyName.endsWith('_CURVE') && raw.toLowerCase().endsWith('.lut'));
        if (!isCurveKey) continue;

        const cleanRef = raw.replace(/\\/g, '/');
        if (dataset.files.has(cleanRef)) {
          results.push({
            sourceFile: 'tyres.ini',
            sourceSection: secName,
            sourceKey: keyName,
            declaredRef: raw,
            resolvedPath: cleanRef,
            caseMismatch: false,
          });
        } else {
          const ci = lowerMap.get(cleanRef.toLowerCase()) ?? null;
          results.push({
            sourceFile: 'tyres.ini',
            sourceSection: secName,
            sourceKey: keyName,
            declaredRef: raw,
            resolvedPath: ci,
            caseMismatch: ci !== null,
          });
        }
      }
    }
  }

  return results;
}

const MAX_DUPLICATE_WARNINGS_PER_FILE = 20;

interface CachedBaseStructuralCheck {
  parsedInis: Map<string, IniParsedDocument>;
  structuralIssues: Array<Omit<ValidationIssue, 'id'>>;
  externalLutChecks: ExternalLutCheckResult[];
}

const baseStructuralCache = new WeakMap<CarDataset, CachedBaseStructuralCheck>();

export interface ValidationResult {
  issues: ValidationIssue[];
  /** True when at least one user-edit error exists (blocks ZIP export per AC-05-1) */
  hasBlockingErrors: boolean;
  blockingErrors: ValidationIssue[];
  userWarnings: ValidationIssue[];
  baseWarnings: ValidationIssue[];
  externalLutChecks: ExternalLutCheckResult[];
}

export function validateWorkspace(params: {
  dataset: CarDataset;
  parsedInis: Map<string, IniParsedDocument>;
  parsedLut: LutParsedDocument | null;
  filePatches: FilePatches;
}): ValidationResult {
  const { dataset, parsedInis, parsedLut, filePatches } = params;
  const issues: ValidationIssue[] = [];
  let seq = 0;
  const push = (issue: Omit<ValidationIssue, 'id'>) => {
    issues.push({ ...issue, id: `v-${++seq}` });
  };

  // Include dataset load-time warnings (e.g. case-duplicate filenames, CP932 ZIP filenames)
  for (const lw of dataset.loadWarnings) {
    issues.push(lw);
  }

  // 1 & 2. Base structural checks (cached per dataset + parsedInis) & dynamic unsupported checks
  let cachedBase = baseStructuralCache.get(dataset);
  if (!cachedBase || cachedBase.parsedInis !== parsedInis) {
    const structuralIssues: Array<Omit<ValidationIssue, 'id'>> = [];
    for (const fileName of EDITABLE_INI_FILES) {
      const doc = parsedInis.get(fileName);
      if (!doc) {
        structuralIssues.push({
          severity: 'warning',
          origin: 'base-data',
          file: fileName,
          messageJa: `${fileName} が読み込んだデータ内に存在しません（該当項目は編集対象外となります）。`,
        });
        continue;
      }
      if (doc.decoded.encoding === 'unsupported') {
        continue;
      }
      const dupSecs = doc.duplicateSections;
      const secLimit = Math.min(dupSecs.length, MAX_DUPLICATE_WARNINGS_PER_FILE);
      for (let i = 0; i < secLimit; i++) {
        const dupSec = dupSecs[i];
        structuralIssues.push({
          severity: 'warning',
          origin: 'base-data',
          file: fileName,
          section: dupSec,
          messageJa: `${fileName} に重複セクション [${dupSec}] が存在します。AC 仕様に合わせ後方のセクションを有効として扱います。`,
        });
      }
      if (dupSecs.length > MAX_DUPLICATE_WARNINGS_PER_FILE) {
        structuralIssues.push({
          severity: 'warning',
          origin: 'base-data',
          file: fileName,
          messageJa: `${fileName} にほか ${dupSecs.length - MAX_DUPLICATE_WARNINGS_PER_FILE} 件の重複セクションが存在します（表示を省略しました）。`,
        });
      }

      const dupKeys = doc.duplicateKeys;
      const keyLimit = Math.min(dupKeys.length, MAX_DUPLICATE_WARNINGS_PER_FILE);
      for (let i = 0; i < keyLimit; i++) {
        const dupKey = dupKeys[i];
        structuralIssues.push({
          severity: 'warning',
          origin: 'base-data',
          file: fileName,
          section: dupKey.section,
          key: dupKey.key,
          messageJa: `${fileName} [${dupKey.section}] に重複キー ${dupKey.key} が存在します。後方の行を有効として扱います。`,
        });
      }
      if (dupKeys.length > MAX_DUPLICATE_WARNINGS_PER_FILE) {
        structuralIssues.push({
          severity: 'warning',
          origin: 'base-data',
          file: fileName,
          messageJa: `${fileName} にほか ${dupKeys.length - MAX_DUPLICATE_WARNINGS_PER_FILE} 件の重複キーが存在します（表示を省略しました）。`,
        });
      }
    }

    const externalLutChecks = checkExternalLutReferences(dataset, parsedInis);
    for (const ref of externalLutChecks) {
      if (ref.resolvedPath === null) {
        structuralIssues.push({
          severity: 'warning',
          origin: 'base-data',
          file: ref.sourceFile,
          section: ref.sourceSection,
          key: ref.sourceKey,
          messageJa: `${ref.sourceFile} [${ref.sourceSection}] ${ref.sourceKey} が参照する外部ファイル "${ref.declaredRef}" がデータ内に見つかりません。`,
        });
      } else if (ref.caseMismatch) {
        structuralIssues.push({
          severity: 'warning',
          origin: 'base-data',
          file: ref.sourceFile,
          section: ref.sourceSection,
          key: ref.sourceKey,
          messageJa: `${ref.sourceFile} [${ref.sourceSection}] ${ref.sourceKey} の参照名 "${ref.declaredRef}" と実ファイル名 "${ref.resolvedPath}" の大文字・小文字が一致していません。`,
        });
      }
    }

    cachedBase = { parsedInis, structuralIssues, externalLutChecks };
    baseStructuralCache.set(dataset, cachedBase);
  }

  for (const item of cachedBase.structuralIssues) {
    push(item);
  }
  const externalLutChecks = cachedBase.externalLutChecks;

  for (const fileName of EDITABLE_INI_FILES) {
    const doc = parsedInis.get(fileName);
    if (doc && doc.decoded.encoding === 'unsupported') {
      const hasEdits =
        Boolean(filePatches.iniValues[fileName]) &&
        Object.keys(filePatches.iniValues[fileName]).length > 0;
      push({
        severity: hasEdits ? 'error' : 'warning',
        origin: hasEdits ? 'user-edit' : 'base-data',
        file: fileName,
        messageJa: `${fileName} は未対応の文字コードまたはバイナリ形式のため編集できません（無編集のまま元バイト列を保持します）。`,
      });
    }
  }

  if (parsedLut && parsedLut.decoded.encoding === 'unsupported') {
    const hasLutEdit = isLutEditMatchingDocument(filePatches.lutEdit, parsedLut);
    push({
      severity: hasLutEdit ? 'error' : 'warning',
      origin: hasLutEdit ? 'user-edit' : 'base-data',
      file: parsedLut.fileName,
      messageJa: `${parsedLut.fileName} は未対応の文字コードのため編集できません（元バイト列をそのまま保持します）。`,
    });
  }

  // Helper to validate a single concrete (def, section, key) entry
  const validateScalarOrVector = (
    def: ParamDef,
    doc: IniParsedDocument,
    section: string,
    key: string
  ) => {
    const span = doc.activeEntries.get(section)?.get(key);
    if (!span) return;
    const patch: IniFieldPatch | undefined = filePatches.iniValues[def.file]?.[section]?.[key];
    const isEdited = patch !== undefined;

    if (def.kind === 'vector3') {
      if (!span.vectorParts) {
        push({
          severity: isEdited ? 'error' : 'warning',
          origin: isEdited ? 'user-edit' : 'base-data',
          file: def.file,
          section,
          key,
          messageJa: `${def.labelJa} (${key}) の元値を 3 成分ベクトルとして解析できないため編集できません。`,
        });
        return;
      }

      for (let idx = 0; idx < 3; idx++) {
        const partPatch =
          typeof patch === 'object' && patch.kind === 'vector3' ? patch.parts[idx] : null;
        const partEdited = partPatch !== null;
        const raw = partPatch ?? span.vectorParts[idx].raw;
        const axisLabel = def.vectorAxes?.[idx]?.labelJa ?? `成分${idx + 1}`;

        if (hasForbiddenIniValueChars(raw)) {
          push({
            severity: partEdited ? 'error' : 'warning',
            origin: partEdited ? 'user-edit' : 'base-data',
            file: def.file,
            section,
            key,
            messageJa: `${def.labelJa} ${axisLabel} に使用できない文字（; // [ ] 改行）が含まれています。`,
          });
          continue;
        }
        if (partEdited && doc.decoded.encoding === 'shift_jis' && hasNonAscii(raw)) {
          push({
            severity: 'error',
            origin: 'user-edit',
            file: def.file,
            section,
            key,
            messageJa: `${def.file} は Shift-JIS (CP932) ファイルのため、非 ASCII 文字は入力できません。`,
          });
          continue;
        }
        const num = parseStrictNumber(raw);
        if (num === null || Math.abs(num) >= MAX_ABS_NUMERIC_VALUE) {
          push({
            severity: partEdited ? 'error' : 'warning',
            origin: partEdited ? 'user-edit' : 'base-data',
            file: def.file,
            section,
            key,
            messageJa: `${def.labelJa} ${axisLabel} の値 "${raw}" は有効な数値ではありません。`,
          });
          continue;
        }
        const hardErr = checkHardRange(def, num, key);
        if (hardErr) {
          push({
            severity: partEdited ? 'error' : 'warning',
            origin: partEdited ? 'user-edit' : 'base-data',
            file: def.file,
            section,
            key,
            messageJa: `${def.labelJa} ${axisLabel}: ${hardErr}`,
          });
        } else {
          const softWarn = checkSoftRange(def, num, key);
          if (softWarn) {
            push({
              severity: 'warning',
              origin: partEdited ? 'user-edit' : 'base-data',
              file: def.file,
              section,
              key,
              messageJa: `${def.labelJa} ${axisLabel}: ${softWarn}`,
            });
          }
        }
      }
      return;
    }

    // Scalar kinds
    const labelJa = resolveParamDisplayLabel(def, key);
    const effectiveRaw = typeof patch === 'string' ? patch : span.rawValue;

    if (hasForbiddenIniValueChars(effectiveRaw)) {
      push({
        severity: isEdited ? 'error' : 'warning',
        origin: isEdited ? 'user-edit' : 'base-data',
        file: def.file,
        section,
        key,
        messageJa: `${labelJa} (${key}) に禁止文字（; // [ ] 改行）が含まれています。`,
      });
      return;
    }

    if (isEdited && doc.decoded.encoding === 'shift_jis' && hasNonAscii(effectiveRaw)) {
      push({
        severity: 'error',
        origin: 'user-edit',
        file: def.file,
        section,
        key,
        messageJa: `${def.file} は Shift-JIS (CP932) のため、${labelJa} に日本語などの非 ASCII 文字は入力できません。`,
      });
      return;
    }

    if (
      isEdited &&
      doc.decoded.encoding === 'utf-8' &&
      doc.decoded.isPureAscii &&
      hasNonAscii(effectiveRaw)
    ) {
      push({
        severity: 'warning',
        origin: 'user-edit',
        file: def.file,
        section,
        key,
        messageJa: `${def.file} は元々 ASCII 文字のみのファイルです。${labelJa} に非 ASCII 文字を入力すると環境により文字化けする可能性があります。`,
      });
    }

    if (isEdited && effectiveRaw !== trimAcWhitespace(effectiveRaw)) {
      push({
        severity: 'error',
        origin: 'user-edit',
        file: def.file,
        section,
        key,
        messageJa: `${labelJa} (${key}) の先頭・末尾の空白は INI パース仕様により保持されないため削除してください。`,
      });
      return;
    }

    if (def.kind === 'string') {
      if (effectiveRaw.includes(',')) {
        push({
          severity: 'warning',
          origin: isEdited ? 'user-edit' : 'base-data',
          file: def.file,
          section,
          key,
          messageJa: `${labelJa} (${key}) にカンマ (,) が含まれています。AC 標準パーサで区切り文字として誤解釈される恐れがあります。`,
        });
      }
      return;
    }

    if (def.kind === 'boolean01') {
      const trimmed = trimAcWhitespace(effectiveRaw);
      if (trimmed !== '0' && trimmed !== '1') {
        push({
          severity: isEdited ? 'error' : 'warning',
          origin: isEdited ? 'user-edit' : 'base-data',
          file: def.file,
          section,
          key,
          messageJa: `${labelJa} (${key}) は 0 または 1 である必要があります（現在: "${effectiveRaw}"）。`,
        });
      }
      return;
    }

    if (def.kind === 'enum') {
      const trimmed = trimAcWhitespace(effectiveRaw);
      if (def.enumOptions && !def.enumOptions.some((o) => o.value === trimmed)) {
        push({
          severity: isEdited ? 'error' : 'warning',
          origin: isEdited ? 'user-edit' : 'base-data',
          file: def.file,
          section,
          key,
          messageJa: `${labelJa} (${key}) の値 "${effectiveRaw}" は対応選択肢に含まれていません。`,
        });
      }
      return;
    }

    // Numeric / Integer
    const baseNum = parseStrictNumber(span.rawValue);
    if (baseNum === null) {
      push({
        severity: 'warning',
        origin: 'base-data',
        file: def.file,
        section,
        key,
        messageJa: `${def.file} [${section}] ${key} の元値 "${span.rawValue}" は不正な数値のため編集不可です。`,
      });
      if (!isEdited) return;
    } else if (def.kind === 'integer' && !Number.isInteger(baseNum)) {
      push({
        severity: 'warning',
        origin: 'base-data',
        file: def.file,
        section,
        key,
        messageJa: `${def.file} [${section}] ${key} は整数項目ですが元値が小数 (${span.rawValue}) のため、小数編集相当として扱います。`,
      });
    }

    const num = parseStrictNumber(effectiveRaw);
    if (num === null || Math.abs(num) >= MAX_ABS_NUMERIC_VALUE) {
      push({
        severity: isEdited ? 'error' : 'warning',
        origin: isEdited ? 'user-edit' : 'base-data',
        file: def.file,
        section,
        key,
        messageJa: `${labelJa} (${key}) の値 "${effectiveRaw}" は有効な数値ではありません。`,
      });
      return;
    }

    const hardErr = checkHardRange(def, num, key);
    if (hardErr) {
      push({
        severity: isEdited ? 'error' : 'warning',
        origin: isEdited ? 'user-edit' : 'base-data',
        file: def.file,
        section,
        key,
        messageJa: hardErr,
      });
    } else {
      const softWarn = checkSoftRange(def, num, key);
      if (softWarn) {
        push({
          severity: 'warning',
          origin: isEdited ? 'user-edit' : 'base-data',
          file: def.file,
          section,
          key,
          messageJa: softWarn,
        });
      }
    }
  };

  // 3. Validate all concrete parameters across all files & all tyre compounds
  const tyresDoc = parsedInis.get('tyres.ini');
  const compounds = detectTyreCompounds(tyresDoc);
  const defaultCtx: ParamContext = { parsedInis, selectedCompoundIndex: 0 };

  for (const def of PARAM_DEFS) {
    const doc = parsedInis.get(def.file);
    if (!doc || doc.decoded.encoding === 'unsupported') continue;

    if (def.file === 'tyres.ini') {
      for (const comp of compounds) {
        const compCtx: ParamContext = { parsedInis, selectedCompoundIndex: comp.index };
        const section = def.resolveSection(compCtx);
        if (!section) continue;
        validateScalarOrVector(def, doc, section, def.key);
      }
      continue;
    }

    const section = def.resolveSection(defaultCtx);
    if (!section) continue;

    if (def.id === 'dt.gear_n') {
      // Check active gears up to effective count (existing gears only; added gears checked in step 4)
      const gearStruct = inspectDrivetrainGears(doc);
      const effectiveCount = filePatches.gearsOverride?.count ?? gearStruct.baseCount;
      const gearsMap = doc.activeEntries.get('GEARS');
      if (gearsMap) {
        for (const k of gearsMap.keys()) {
          const m = /^GEAR_([1-9]\d*)$/.exec(k);
          if (!m) continue;
          const gearNum = Number(m[1]);
          if (effectiveCount !== null && gearNum > effectiveCount) continue;
          validateScalarOrVector(def, doc, section, k);
        }
      }
      continue;
    }

    validateScalarOrVector(def, doc, section, def.key);
  }

  // 4. Drivetrain GEARS structure & gearsOverride checks
  const dtDoc = parsedInis.get('drivetrain.ini');
  if (dtDoc && dtDoc.decoded.encoding !== 'unsupported') {
    const gearStruct = inspectDrivetrainGears(dtDoc);
    const canAdjust =
      gearStruct.hasCount && !gearStruct.hasMissingGearNumbers && !gearStruct.hasExtraGearNumbers;
    if (!canAdjust) {
      push({
        severity: filePatches.gearsOverride ? 'error' : 'warning',
        origin: filePatches.gearsOverride ? 'user-edit' : 'base-data',
        file: 'drivetrain.ini',
        section: 'GEARS',
        key: 'COUNT',
        messageJa: !gearStruct.hasCount
          ? 'drivetrain.ini [GEARS] に COUNT が定義されていないため、ギア段数変更は無効です。'
          : gearStruct.hasMissingGearNumbers
            ? 'drivetrain.ini [GEARS] の GEAR_1..COUNT に欠番があるため、ギア段数変更は無効です。'
            : `drivetrain.ini [GEARS] に COUNT (${gearStruct.baseCount}) を超える余剰ギア行が存在するため、ギア段数変更は無効です。`,
      });
    } else if (gearStruct.baseCount !== null && filePatches.gearsOverride) {
      const { count, addedGears } = filePatches.gearsOverride;
      const maxAllowed = Math.min(MAX_FORWARD_GEARS, Math.max(8, gearStruct.baseCount));
      if (!Number.isInteger(count) || count < 1 || count > maxAllowed) {
        push({
          severity: 'error',
          origin: 'user-edit',
          file: 'drivetrain.ini',
          section: 'GEARS',
          key: 'COUNT',
          messageJa: `ギア段数 COUNT は 1〜${maxAllowed} の整数である必要があります（現在: ${count}）。`,
        });
      }

      // Check unentered or invalid added gears (bounded to maxAllowed)
      const cappedCount = Math.min(count, maxAllowed);
      for (let k = gearStruct.baseCount + 1; k <= cappedCount; k++) {
        const raw = addedGears[k];
        if (raw === undefined || trimAcWhitespace(raw) === '') {
          push({
            severity: 'error',
            origin: 'user-edit',
            file: 'drivetrain.ini',
            section: 'GEARS',
            key: `GEAR_${k}`,
            messageJa: `追加された GEAR_${k} のギア比が未入力です。正の数値を入力してください。`,
          });
          continue;
        }
        if (hasForbiddenIniValueChars(raw)) {
          push({
            severity: 'error',
            origin: 'user-edit',
            file: 'drivetrain.ini',
            section: 'GEARS',
            key: `GEAR_${k}`,
            messageJa: `GEAR_${k} に禁止文字が含まれています。`,
          });
          continue;
        }
        if (raw !== trimAcWhitespace(raw)) {
          push({
            severity: 'error',
            origin: 'user-edit',
            file: 'drivetrain.ini',
            section: 'GEARS',
            key: `GEAR_${k}`,
            messageJa: `GEAR_${k} の先頭・末尾の空白を削除してください。`,
          });
          continue;
        }
        if (dtDoc.decoded.encoding === 'shift_jis' && hasNonAscii(raw)) {
          push({
            severity: 'error',
            origin: 'user-edit',
            file: 'drivetrain.ini',
            section: 'GEARS',
            key: `GEAR_${k}`,
            messageJa: `drivetrain.ini は Shift-JIS のため、GEAR_${k} に非 ASCII 文字は入力できません。`,
          });
          continue;
        }
        const num = parseStrictNumber(raw);
        if (num === null || num <= 0 || Math.abs(num) >= MAX_ABS_NUMERIC_VALUE) {
          push({
            severity: 'error',
            origin: 'user-edit',
            file: 'drivetrain.ini',
            section: 'GEARS',
            key: `GEAR_${k}`,
            messageJa: `GEAR_${k} のギア比は 0 より大きい数値である必要があります（現在: "${raw}"）。`,
          });
        } else if (num < 0.5 || num > 6.0) {
          push({
            severity: 'warning',
            origin: 'user-edit',
            file: 'drivetrain.ini',
            section: 'GEARS',
            key: `GEAR_${k}`,
            messageJa: `GEAR_${k} のギア比 (${num}) が一般的な範囲 (0.5〜6.0) を外れています。`,
          });
        }
      }

      // Check no orphaned GEAR_k > count in iniValues
      const gearPatches = filePatches.iniValues['drivetrain.ini']?.['GEARS'];
      if (gearPatches) {
        for (const k of Object.keys(gearPatches)) {
          const m = /^GEAR_([1-9]\d*)$/.exec(k);
          if (m && Number(m[1]) > count) {
            push({
              severity: 'error',
              origin: 'user-edit',
              file: 'drivetrain.ini',
              section: 'GEARS',
              key: k,
              messageJa: `現在のギア段数 COUNT (${count}) を超える ${k} の編集パッチが残っています。`,
            });
          }
        }
      }
    }
  }

  // 5. Cross-key validations (origin = 'user-edit' if ANY involved key was edited, else 'base-data')
  const readEffectiveAndEdited = (file: string, section: string, key: string) => {
    const doc = parsedInis.get(file);
    const span = doc?.activeEntries.get(section)?.get(key);
    if (!span) return { num: null, edited: false };
    const patch = filePatches.iniValues[file]?.[section]?.[key];
    const raw = getEffectiveIniRawValue(span, patch);
    return {
      num: raw !== undefined ? parseStrictNumber(raw) : null,
      edited: patch !== undefined,
    };
  };

  // 5a. FUEL <= MAX_FUEL
  const fuelSec = resolveFuelSection(defaultCtx, 'FUEL');
  const maxFuelSec = resolveFuelSection(defaultCtx, 'MAX_FUEL');
  const fuelInfo = readEffectiveAndEdited('car.ini', fuelSec, 'FUEL');
  const maxFuelInfo = readEffectiveAndEdited('car.ini', maxFuelSec, 'MAX_FUEL');
  if (fuelInfo.num !== null && maxFuelInfo.num !== null && fuelInfo.num > maxFuelInfo.num) {
    const anyEdited = fuelInfo.edited || maxFuelInfo.edited;
    push({
      severity: anyEdited ? 'error' : 'warning',
      origin: anyEdited ? 'user-edit' : 'base-data',
      file: 'car.ini',
      section: fuelSec,
      key: 'FUEL',
      messageJa: `初期燃料量 FUEL (${fuelInfo.num} L) が最大燃料容量 MAX_FUEL (${maxFuelInfo.num} L) を超えています。`,
    });
  }

  // 5b. LIMITER > MINIMUM
  const limInfo = readEffectiveAndEdited('engine.ini', 'ENGINE_DATA', 'LIMITER');
  const minInfo = readEffectiveAndEdited('engine.ini', 'ENGINE_DATA', 'MINIMUM');
  if (limInfo.num !== null && minInfo.num !== null && limInfo.num <= minInfo.num) {
    const anyEdited = limInfo.edited || minInfo.edited;
    push({
      severity: anyEdited ? 'error' : 'warning',
      origin: anyEdited ? 'user-edit' : 'base-data',
      file: 'engine.ini',
      section: 'ENGINE_DATA',
      key: 'LIMITER',
      messageJa: `レブリミット LIMITER (${limInfo.num} rpm) はアイドリング MINIMUM (${minInfo.num} rpm) より大きい必要があります。`,
    });
  }

  // 5c. Tyre RIM_RADIUS < RADIUS for every compound & axle
  for (const comp of compounds) {
    for (const sec of [comp.frontSection, comp.rearSection]) {
      const radInfo = readEffectiveAndEdited('tyres.ini', sec, 'RADIUS');
      const rimInfo = readEffectiveAndEdited('tyres.ini', sec, 'RIM_RADIUS');
      if (radInfo.num !== null && rimInfo.num !== null && rimInfo.num >= radInfo.num) {
        const anyEdited = radInfo.edited || rimInfo.edited;
        push({
          severity: anyEdited ? 'error' : 'warning',
          origin: anyEdited ? 'user-edit' : 'base-data',
          file: 'tyres.ini',
          section: sec,
          key: 'RIM_RADIUS',
          messageJa: `tyres.ini [${sec}] のリム半径 RIM_RADIUS (${rimInfo.num} m) がタイヤ半径 RADIUS (${radInfo.num} m) 以上になっています。`,
        });
      }
    }
  }

  // 6. LUT validations
  if (filePatches.lutEdit && !isLutEditMatchingDocument(filePatches.lutEdit, parsedLut)) {
    push({
      severity: 'error',
      origin: 'user-edit',
      file: filePatches.lutEdit.fileName,
      messageJa: `トルクカーブ編集対象 "${filePatches.lutEdit.fileName}" が現在のデータ (${parsedLut?.fileName ?? 'なし'}) と一致しないため適用できません。`,
    });
  } else if (parsedLut && parsedLut.decoded.encoding !== 'unsupported') {
    const lutEdit = isLutEditMatchingDocument(filePatches.lutEdit, parsedLut)
      ? filePatches.lutEdit
      : undefined;
    const isReconstruct = lutEdit?.mode === 'reconstruct';
    const hasAnyLutEdit = Boolean(lutEdit);

    // Drivetrain loss range check
    if (lutEdit?.drivetrainLossPct !== undefined && lutEdit.drivetrainLossPct !== null) {
      const pct = lutEdit.drivetrainLossPct;
      if (!Number.isFinite(pct) || pct <= 0 || pct > 50) {
        push({
          severity: 'error',
          origin: 'user-edit',
          file: parsedLut.fileName,
          messageJa: `駆動損失控除率は 0 より大きく 50% 以下の数値で指定してください（現在: ${pct}%）。`,
        });
      } else if (pct < 5 || pct > 25) {
        push({
          severity: 'warning',
          origin: 'user-edit',
          file: parsedLut.fileName,
          messageJa: `駆動損失控除率 (${pct}%) が一般的な範囲 (5〜25%) を外れています。`,
        });
      }
    }

    // Effective rows (with drivetrain loss applied) for final value checks
    const effectiveRows = getLutEffectiveRows(parsedLut, lutEdit);

    if (effectiveRows.length < 2) {
      push({
        severity: hasAnyLutEdit ? 'error' : 'warning',
        origin: hasAnyLutEdit ? 'user-edit' : 'base-data',
        file: parsedLut.fileName,
        messageJa: `トルクカーブ (${parsedLut.fileName}) は最低 2 点以上のデータが必要です（現在: ${effectiveRows.length} 点）。`,
      });
    } else if (effectiveRows.length > 1000) {
      push({
        severity: hasAnyLutEdit ? 'error' : 'warning',
        origin: hasAnyLutEdit ? 'user-edit' : 'base-data',
        file: parsedLut.fileName,
        messageJa: `トルクカーブ (${parsedLut.fileName}) の点数が上限（1,000 点）を超えています（現在: ${effectiveRows.length} 点）。`,
      });
    }

    const rpmOccurrences = new Map<number, number[]>();
    let maxRpm: number | null = null;
    let prevRpm: number | null = null;
    let nonMonotonicDetected = false;

    for (let i = 0; i < effectiveRows.length; i++) {
      const row = effectiveRows[i];
      const rowEdit = !isReconstruct ? lutEdit?.rowEdits?.[i] : undefined;
      const xEdited = isReconstruct || rowEdit?.x !== undefined;
      const yEdited =
        isReconstruct ||
        rowEdit?.y !== undefined ||
        (lutEdit?.drivetrainLossPct !== undefined && lutEdit.drivetrainLossPct !== null);

      // Check x (RPM)
      if (hasForbiddenIniValueChars(row.x) || row.x.includes('|')) {
        push({
          severity: xEdited ? 'error' : 'warning',
          origin: xEdited ? 'user-edit' : 'base-data',
          file: parsedLut.fileName,
          messageJa: `${parsedLut.fileName} 行 ${i + 1} の RPM に禁止文字が含まれています。`,
        });
      } else if (xEdited && parsedLut.decoded.encoding === 'shift_jis' && hasNonAscii(row.x)) {
        push({
          severity: 'error',
          origin: 'user-edit',
          file: parsedLut.fileName,
          messageJa: `${parsedLut.fileName} は Shift-JIS のため非 ASCII 文字は入力できません。`,
        });
      } else {
        const xNum = parseStrictNumber(row.x);
        if (xNum === null || xNum < 0 || Math.abs(xNum) >= MAX_ABS_NUMERIC_VALUE) {
          push({
            severity: xEdited ? 'error' : 'warning',
            origin: xEdited ? 'user-edit' : 'base-data',
            file: parsedLut.fileName,
            messageJa: `${parsedLut.fileName} 行 ${i + 1} の RPM ("${row.x}") は 0 以上の有効な数値である必要があります。`,
          });
        } else {
          const list = rpmOccurrences.get(xNum) ?? [];
          list.push(i);
          rpmOccurrences.set(xNum, list);

          if (maxRpm === null || xNum > maxRpm) maxRpm = xNum;
          if (prevRpm !== null && xNum < prevRpm) nonMonotonicDetected = true;
          prevRpm = xNum;

          if (xNum > 20000) {
            push({
              severity: 'warning',
              origin: xEdited ? 'user-edit' : 'base-data',
              file: parsedLut.fileName,
              messageJa: `${parsedLut.fileName} 行 ${i + 1} の RPM (${xNum}) が一般的な範囲 (0〜20000 rpm) を超えています。`,
            });
          }
        }
      }

      // Check y (Torque)
      if (hasForbiddenIniValueChars(row.y) || row.y.includes('|')) {
        push({
          severity: yEdited ? 'error' : 'warning',
          origin: yEdited ? 'user-edit' : 'base-data',
          file: parsedLut.fileName,
          messageJa: `${parsedLut.fileName} 行 ${i + 1} のトルク値に禁止文字が含まれています。`,
        });
      } else if (yEdited && parsedLut.decoded.encoding === 'shift_jis' && hasNonAscii(row.y)) {
        push({
          severity: 'error',
          origin: 'user-edit',
          file: parsedLut.fileName,
          messageJa: `${parsedLut.fileName} は Shift-JIS のため非 ASCII 文字は入力できません。`,
        });
      } else {
        const yNum = parseStrictNumber(row.y);
        if (yNum === null || yNum < 0 || Math.abs(yNum) >= MAX_ABS_NUMERIC_VALUE) {
          push({
            severity: yEdited ? 'error' : 'warning',
            origin: yEdited ? 'user-edit' : 'base-data',
            file: parsedLut.fileName,
            messageJa: `${parsedLut.fileName} 行 ${i + 1} のトルク ("${row.y}") は 0 以上の有効な数値である必要があります。`,
          });
        } else if (yNum > 500) {
          push({
            severity: 'warning',
            origin: yEdited ? 'user-edit' : 'base-data',
            file: parsedLut.fileName,
            messageJa: `${parsedLut.fileName} 行 ${i + 1} のトルク (${yNum} Nm) が一般的な範囲 (0〜500 Nm) を超えています。`,
          });
        }
      }
    }

    // Duplicate RPM check (§4.3 exact matrix):
    // - reconstruct mode: ALL duplicate RPMs are user-edit errors
    // - row-patch mode: ONLY duplicate groups where at least one row had its `x` edited are user-edit errors
    //   (y-only edits or drivetrainLossPct MUST NOT promote pre-existing duplicate RPMs to errors)
    for (const [rpm, indices] of rpmOccurrences) {
      if (indices.length < 2) continue;
      const involvesEditedX =
        isReconstruct || indices.some((idx) => lutEdit?.rowEdits?.[idx]?.x !== undefined);
      const rowNums = indices.map((idx) => idx + 1).join(', ');
      push({
        severity: involvesEditedX ? 'error' : 'warning',
        origin: involvesEditedX ? 'user-edit' : 'base-data',
        file: parsedLut.fileName,
        messageJa: `${parsedLut.fileName} に同一 RPM (${rpm} rpm) が重複しています（行 ${rowNums}）。${involvesEditedX ? '重複を解消してください。' : '（元データ由来）'}`,
      });
    }

    if (nonMonotonicDetected) {
      push({
        severity: 'warning',
        origin: hasAnyLutEdit ? 'user-edit' : 'base-data',
        file: parsedLut.fileName,
        messageJa: `${parsedLut.fileName} の RPM が昇順に並んでいません。「RPM 昇順に並び替え」または手動修正を推奨します。`,
      });
    }

    if (maxRpm !== null && limInfo.num !== null && maxRpm < limInfo.num) {
      const anyEdited = hasAnyLutEdit || limInfo.edited;
      push({
        severity: 'warning',
        origin: anyEdited ? 'user-edit' : 'base-data',
        file: parsedLut.fileName,
        messageJa: `${parsedLut.fileName} の最大回転数 (${maxRpm} rpm) がレブリミット LIMITER (${limInfo.num} rpm) を下回っています。`,
      });
    }
  }

  const blockingErrors = issues.filter((i) => i.origin === 'user-edit' && i.severity === 'error');
  const userWarnings = issues.filter(
    (i) => i.origin === 'user-edit' && i.severity !== 'error'
  );
  const baseWarnings = issues.filter((i) => i.origin === 'base-data');

  return {
    issues,
    hasBlockingErrors: blockingErrors.length > 0,
    blockingErrors,
    userWarnings,
    baseWarnings,
    externalLutChecks,
  };
}
