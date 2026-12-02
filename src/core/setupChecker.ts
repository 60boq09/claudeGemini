import { parseStrictNumber, trimAcWhitespace } from './codec';
import { parseIniBytes } from './iniPatcher';
import {
  getDefaultCompoundIndex,
  getEffectiveIniRawValue,
  resolveFuelSection,
} from './schema';
import type {
  CarDataset,
  FilePatches,
  IniParsedDocument,
  ParamContext,
  SetupCheckItem,
  SetupCheckResult,
} from './types';

const EPSILON = 1e-6;

interface SetupRule {
  sourceFile: string;
  sourceSection: string;
  sourceKey: string;
  labelJa: string;
  setupSections: string[];
  scale: number;
  unit: string;
}

const EXCLUDED_MANUAL_SECTIONS = [
  'BRAKE_POWER_MULT',
  'TOE_OUT_LF',
  'TOE_OUT_RF',
  'TOE_OUT_LR',
  'TOE_OUT_RR',
  'SPRING_RATE_LF',
  'SPRING_RATE_RF',
  'SPRING_RATE_LR',
  'SPRING_RATE_RR',
  'ROD_LENGTH_LF',
  'ROD_LENGTH_RF',
  'ROD_LENGTH_LR',
  'ROD_LENGTH_RR',
];

function isShowClicksEnabled(setupDoc: IniParsedDocument, setupSection: string): string | null {
  const secMap = setupDoc.activeEntries.get(setupSection);
  if (!secMap) return null;
  const scSpan = secMap.get('SHOW_CLICKS');
  if (!scSpan) return null;
  const raw = trimAcWhitespace(scSpan.rawValue);
  const num = parseStrictNumber(raw);
  if (num !== null) {
    return num !== 0 ? raw : null;
  }
  // Non-numeric non-empty value treated cautiously as clicks enabled
  return raw !== '' ? raw : null;
}

/**
 * Read-only consistency check against setup.ini MIN..MAX ranges (FR-05-2).
 * Never blocks export; separates newly out-of-range user edits from pre-existing base data anomalies.
 */
export function runSetupConsistencyCheck(params: {
  dataset: CarDataset;
  parsedInis: Map<string, IniParsedDocument>;
  filePatches: FilePatches;
}): SetupCheckResult {
  const { dataset, parsedInis, filePatches } = params;
  const setupEntry = dataset.files.get('setup.ini');
  if (!setupEntry) {
    return { hasSetupIni: false, items: [], notes: [] };
  }

  const setupDoc = parseIniBytes('setup.ini', setupEntry.bytes);
  if (setupDoc.decoded.encoding === 'unsupported') {
    return {
      hasSetupIni: true,
      items: [],
      notes: ['setup.ini は未対応の文字コードのため参考チェックをスキップしました。'],
    };
  }

  const items: SetupCheckItem[] = [];
  const notes: string[] = [];

  if (setupDoc.duplicateSections.length > 0) {
    const uniq = Array.from(new Set(setupDoc.duplicateSections));
    notes.push(
      `setup.ini に重複セクション（${uniq.map((s) => `[${s}]`).join(', ')}）が存在します。AC 仕様に合わせ後方のセクションを基準に判定しています。`
    );
  }

  const tyresDoc = parsedInis.get('tyres.ini');
  const defaultCompIdx = getDefaultCompoundIndex(tyresDoc);
  const defaultTyreF = defaultCompIdx === 0 ? 'FRONT' : `FRONT_${defaultCompIdx}`;
  const defaultTyreR = defaultCompIdx === 0 ? 'REAR' : `REAR_${defaultCompIdx}`;
  const ctx: ParamContext = { parsedInis, selectedCompoundIndex: defaultCompIdx };
  const fuelSection = resolveFuelSection(ctx, 'FUEL');

  const rules: SetupRule[] = [
    {
      sourceFile: 'suspensions.ini',
      sourceSection: 'ARB',
      sourceKey: 'FRONT',
      labelJa: 'フロント ARB 剛性',
      setupSections: ['ARB_FRONT'],
      scale: 1,
      unit: 'N/m',
    },
    {
      sourceFile: 'suspensions.ini',
      sourceSection: 'ARB',
      sourceKey: 'REAR',
      labelJa: 'リア ARB 剛性',
      setupSections: ['ARB_REAR'],
      scale: 1,
      unit: 'N/m',
    },
    {
      sourceFile: 'suspensions.ini',
      sourceSection: 'FRONT',
      sourceKey: 'STATIC_CAMBER',
      labelJa: 'フロント 静的キャンバー角',
      setupSections: ['CAMBER_LF', 'CAMBER_RF'],
      scale: 1,
      unit: 'deg',
    },
    {
      sourceFile: 'suspensions.ini',
      sourceSection: 'REAR',
      sourceKey: 'STATIC_CAMBER',
      labelJa: 'リア 静的キャンバー角',
      setupSections: ['CAMBER_LR', 'CAMBER_RR'],
      scale: 1,
      unit: 'deg',
    },
    {
      sourceFile: 'suspensions.ini',
      sourceSection: 'FRONT',
      sourceKey: 'DAMP_BUMP',
      labelJa: 'フロント 低速バンプ減衰',
      setupSections: ['DAMP_BUMP_LF', 'DAMP_BUMP_RF'],
      scale: 1,
      unit: 'N·s/m',
    },
    {
      sourceFile: 'suspensions.ini',
      sourceSection: 'REAR',
      sourceKey: 'DAMP_BUMP',
      labelJa: 'リア 低速バンプ減衰',
      setupSections: ['DAMP_BUMP_LR', 'DAMP_BUMP_RR'],
      scale: 1,
      unit: 'N·s/m',
    },
    {
      sourceFile: 'suspensions.ini',
      sourceSection: 'FRONT',
      sourceKey: 'DAMP_REBOUND',
      labelJa: 'フロント 低速リバウンド減衰',
      setupSections: ['DAMP_REBOUND_LF', 'DAMP_REBOUND_RF'],
      scale: 1,
      unit: 'N·s/m',
    },
    {
      sourceFile: 'suspensions.ini',
      sourceSection: 'REAR',
      sourceKey: 'DAMP_REBOUND',
      labelJa: 'リア 低速リバウンド減衰',
      setupSections: ['DAMP_REBOUND_LR', 'DAMP_REBOUND_RR'],
      scale: 1,
      unit: 'N·s/m',
    },
    {
      sourceFile: 'suspensions.ini',
      sourceSection: 'FRONT',
      sourceKey: 'DAMP_FAST_BUMP',
      labelJa: 'フロント 高速バンプ減衰',
      setupSections: ['DAMP_FAST_BUMP_LF', 'DAMP_FAST_BUMP_RF'],
      scale: 1,
      unit: 'N·s/m',
    },
    {
      sourceFile: 'suspensions.ini',
      sourceSection: 'REAR',
      sourceKey: 'DAMP_FAST_BUMP',
      labelJa: 'リア 高速バンプ減衰',
      setupSections: ['DAMP_FAST_BUMP_LR', 'DAMP_FAST_BUMP_RR'],
      scale: 1,
      unit: 'N·s/m',
    },
    {
      sourceFile: 'suspensions.ini',
      sourceSection: 'FRONT',
      sourceKey: 'DAMP_FAST_REBOUND',
      labelJa: 'フロント 高速リバウンド減衰',
      setupSections: ['DAMP_FAST_REBOUND_LF', 'DAMP_FAST_REBOUND_RF'],
      scale: 1,
      unit: 'N·s/m',
    },
    {
      sourceFile: 'suspensions.ini',
      sourceSection: 'REAR',
      sourceKey: 'DAMP_FAST_REBOUND',
      labelJa: 'リア 高速リバウンド減衰',
      setupSections: ['DAMP_FAST_REBOUND_LR', 'DAMP_FAST_REBOUND_RR'],
      scale: 1,
      unit: 'N·s/m',
    },
    {
      sourceFile: 'tyres.ini',
      sourceSection: defaultTyreF,
      sourceKey: 'PRESSURE_STATIC',
      labelJa: 'フロント 初期空気圧（既定コンパウンド）',
      setupSections: ['PRESSURE_LF', 'PRESSURE_RF'],
      scale: 1,
      unit: 'psi',
    },
    {
      sourceFile: 'tyres.ini',
      sourceSection: defaultTyreR,
      sourceKey: 'PRESSURE_STATIC',
      labelJa: 'リア 初期空気圧（既定コンパウンド）',
      setupSections: ['PRESSURE_LR', 'PRESSURE_RR'],
      scale: 1,
      unit: 'psi',
    },
    {
      sourceFile: 'brakes.ini',
      sourceSection: 'DATA',
      sourceKey: 'FRONT_SHARE',
      labelJa: 'ブレーキ前後配分（フロント %）',
      setupSections: ['FRONT_BIAS'],
      scale: 100,
      unit: '%',
    },
    {
      sourceFile: 'car.ini',
      sourceSection: fuelSection,
      sourceKey: 'FUEL',
      labelJa: '初期燃料量',
      setupSections: ['FUEL'],
      scale: 1,
      unit: 'L',
    },
  ];

  const skippedClicksSections: string[] = [];
  let itemSeq = 0;

  for (const rule of rules) {
    const srcDoc = parsedInis.get(rule.sourceFile);
    if (!srcDoc || srcDoc.decoded.encoding === 'unsupported') continue;
    const span = srcDoc.activeEntries.get(rule.sourceSection)?.get(rule.sourceKey);
    if (!span) continue;

    const patch = filePatches.iniValues[rule.sourceFile]?.[rule.sourceSection]?.[rule.sourceKey];
    const effectiveRaw = getEffectiveIniRawValue(span, patch);
    if (effectiveRaw === undefined) continue;
    const effectiveNum = parseStrictNumber(effectiveRaw);
    if (effectiveNum === null) continue;

    const baseNum = parseStrictNumber(span.rawValue);
    const compareVal = effectiveNum * rule.scale;
    const baseCompareVal = baseNum !== null ? baseNum * rule.scale : null;
    const isEdited = patch !== undefined;

    for (const setupSec of rule.setupSections) {
      const secMap = setupDoc.activeEntries.get(setupSec);
      if (!secMap) continue;

      const clicksVal = isShowClicksEnabled(setupDoc, setupSec);
      if (clicksVal !== null) {
        skippedClicksSections.push(`[${setupSec}]`);
        continue;
      }

      const minRaw = secMap.get('MIN')?.rawValue;
      const maxRaw = secMap.get('MAX')?.rawValue;
      if (minRaw === undefined || maxRaw === undefined) continue;

      const minVal = parseStrictNumber(minRaw);
      const maxVal = parseStrictNumber(maxRaw);
      if (minVal === null || maxVal === null) continue;

      const currentOut = compareVal < minVal - EPSILON || compareVal > maxVal + EPSILON;
      if (currentOut) {
        const baseWasOut =
          baseCompareVal !== null &&
          (baseCompareVal < minVal - EPSILON || baseCompareVal > maxVal + EPSILON);
        items.push({
          id: `setup-${++itemSeq}`,
          category: isEdited && !baseWasOut ? 'changed-out-of-range' : 'base-out-of-range',
          sourceFile: rule.sourceFile,
          sourceSection: rule.sourceSection,
          sourceKey: rule.sourceKey,
          labelJa: rule.labelJa,
          setupSection: setupSec,
          currentValue: compareVal,
          setupMin: minVal,
          setupMax: maxVal,
          unit: rule.unit,
          messageJa: `参考チェック：setup.ini [${setupSec}] の設定範囲（${minVal}〜${maxVal} ${rule.unit}）外のため、AC ゲーム内で反映されない・上書きされる可能性があります（実車確認推奨）。`,
        });
      }
    }
  }

  if (skippedClicksSections.length > 0) {
    notes.push(
      `クリック表示（SHOW_CLICKS≠0）のため自動比較対象外（手動確認推奨）：${skippedClicksSections.join(', ')}`
    );
  }

  const presentManualExcluded = EXCLUDED_MANUAL_SECTIONS.filter((sec) =>
    setupDoc.activeEntries.has(sec)
  );
  if (presentManualExcluded.length > 0) {
    notes.push(
      `setup.ini 内の換算規則未確定・別単位項目（${presentManualExcluded.map((s) => `[${s}]`).join(', ')}）は誤警告防止のため自動比較対象外です（必要に応じて手動確認してください）。`
    );
  }

  return {
    hasSetupIni: true,
    items,
    notes,
  };
}
