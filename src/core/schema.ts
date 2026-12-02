import {
  countSignificantDecimals,
  formatDecimal,
  parseStrictNumber,
  trimAcWhitespace,
} from './codec';
import type {
  IniFieldPatch,
  IniKeySpan,
  IniParsedDocument,
  ParamContext,
  ParamDef,
  TyreCompoundInfo,
  VectorAxisMeta,
} from './types';

export const EDITABLE_INI_FILES = [
  'car.ini',
  'suspensions.ini',
  'engine.ini',
  'drivetrain.ini',
  'tyres.ini',
  'brakes.ini',
] as const;

export const MAX_ABS_NUMERIC_VALUE = 1e15;

const mmToM = (mm: number): number => mm / 1000;
const mToMm = (m: number): number => m * 1000;
const pctToRatio = (pct: number): number => pct / 100;
const ratioToPct = (ratio: number): number => ratio * 100;
const nPerMmToNPerM = (v: number): number => v * 1000;
const nPerMToNPerMm = (v: number): number => v / 1000;

export function resolveFuelSection(ctx: ParamContext, key: string): string {
  const carDoc = ctx.parsedInis.get('car.ini');
  if (carDoc?.activeEntries.get('FUEL')?.has(key)) {
    return 'FUEL';
  }
  return 'GRAPHICS';
}

export function resolveTyreFrontSection(ctx: ParamContext): string {
  return ctx.selectedCompoundIndex === 0 ? 'FRONT' : `FRONT_${ctx.selectedCompoundIndex}`;
}

export function resolveTyreRearSection(ctx: ParamContext): string {
  return ctx.selectedCompoundIndex === 0 ? 'REAR' : `REAR_${ctx.selectedCompoundIndex}`;
}

export function detectTyreCompounds(tyresDoc: IniParsedDocument | undefined): TyreCompoundInfo[] {
  if (!tyresDoc || tyresDoc.decoded.encoding === 'unsupported') return [];

  const defaultIdxRaw = tyresDoc.activeEntries.get('COMPOUND_DEFAULT')?.get('INDEX')?.rawValue;
  const parsedDefault = defaultIdxRaw !== undefined ? parseStrictNumber(defaultIdxRaw) : null;
  const defaultIndex =
    parsedDefault !== null && Number.isInteger(parsedDefault) && parsedDefault >= 0
      ? parsedDefault
      : 0;

  const indices = new Set<number>();
  for (const sectionName of tyresDoc.activeEntries.keys()) {
    if (sectionName === 'FRONT' || sectionName === 'REAR') {
      indices.add(0);
    } else {
      const m = /^(?:FRONT|REAR)_([1-9]\d*)$/.exec(sectionName);
      if (m) {
        indices.add(Number(m[1]));
      }
    }
  }

  const sorted = Array.from(indices).sort((a, b) => a - b);
  return sorted.map((index) => {
    const frontSection = index === 0 ? 'FRONT' : `FRONT_${index}`;
    const rearSection = index === 0 ? 'REAR' : `REAR_${index}`;
    const thermalFrontSection = index === 0 ? 'THERMAL_FRONT' : `THERMAL_FRONT_${index}`;
    const thermalRearSection = index === 0 ? 'THERMAL_REAR' : `THERMAL_REAR_${index}`;

    const frontMap = tyresDoc.activeEntries.get(frontSection);
    const rearMap = tyresDoc.activeEntries.get(rearSection);
    const name =
      frontMap?.get('NAME')?.rawValue ||
      rearMap?.get('NAME')?.rawValue ||
      `コンパウンド ${index}`;
    const shortName =
      frontMap?.get('SHORT_NAME')?.rawValue ||
      rearMap?.get('SHORT_NAME')?.rawValue ||
      `C${index}`;

    return {
      index,
      frontSection,
      rearSection,
      name,
      shortName,
      isDefault: index === defaultIndex,
      thermalFrontSection: tyresDoc.activeEntries.has(thermalFrontSection)
        ? thermalFrontSection
        : undefined,
      thermalRearSection: tyresDoc.activeEntries.has(thermalRearSection)
        ? thermalRearSection
        : undefined,
    };
  });
}

export function getDefaultCompoundIndex(tyresDoc: IniParsedDocument | undefined): number {
  const compounds = detectTyreCompounds(tyresDoc);
  const found = compounds.find((c) => c.isDefault);
  if (found) return found.index;
  return compounds.length > 0 ? compounds[0].index : 0;
}

export function isSuspensionDwb(
  suspDoc: IniParsedDocument | undefined,
  axle: 'FRONT' | 'REAR'
): boolean {
  const typeRaw = suspDoc?.activeEntries.get(axle)?.get('TYPE')?.rawValue;
  return typeRaw !== undefined && trimAcWhitespace(typeRaw).toUpperCase() === 'DWB';
}

function makeDwbEnabledCheck(axle: 'FRONT' | 'REAR'): ParamDef['isEnabled'] {
  return (ctx) => {
    const suspDoc = ctx.parsedInis.get('suspensions.ini');
    if (!suspDoc) {
      return { enabled: false, reasonJa: 'suspensions.ini が存在しません。' };
    }
    const typeRaw = suspDoc.activeEntries.get(axle)?.get('TYPE')?.rawValue;
    if (typeRaw === undefined) {
      return {
        enabled: false,
        reasonJa: `[${axle}] の TYPE が未定義のため、DWB 3D 座標は編集対象外です。`,
      };
    }
    if (trimAcWhitespace(typeRaw).toUpperCase() !== 'DWB') {
      return {
        enabled: false,
        reasonJa: `[${axle}] は TYPE=${typeRaw}（非 DWB）のため、ダブルウィッシュボーン座標は非表示です。`,
      };
    }
    return { enabled: true };
  };
}

function makeHeaveEnabledCheck(section: 'HEAVE_FRONT' | 'HEAVE_REAR'): ParamDef['isEnabled'] {
  return (ctx) => {
    const suspDoc = ctx.parsedInis.get('suspensions.ini');
    if (!suspDoc?.activeEntries.has(section)) {
      return {
        enabled: false,
        reasonJa: `元ファイルに [${section}] セクションが存在しないため編集対象外です。`,
      };
    }
    return { enabled: true };
  };
}

const INERTIA_AXES: [VectorAxisMeta, VectorAxisMeta, VectorAxisMeta] = [
  { labelJa: '幅 W (X)', unitUi: 'm', unitFile: 'm' },
  { labelJa: '高さ H (Y)', unitUi: 'm', unitFile: 'm' },
  { labelJa: '長さ L (Z)', unitUi: 'm', unitFile: 'm' },
];

const COORD_3D_AXES: [VectorAxisMeta, VectorAxisMeta, VectorAxisMeta] = [
  { labelJa: 'X (左右)', unitUi: 'm', unitFile: 'm' },
  { labelJa: 'Y (上下)', unitUi: 'm', unitFile: 'm' },
  { labelJa: 'Z (前後)', unitUi: 'm', unitFile: 'm' },
];

function buildCornerSuspDefs(axle: 'FRONT' | 'REAR'): ParamDef[] {
  const prefix = axle === 'FRONT' ? 'susp.f' : 'susp.r';
  const axleJa = axle === 'FRONT' ? 'フロント' : 'リア';
  const groupBasic = axle === 'FRONT' ? 'フロント サスペンション' : 'リア サスペンション';
  const groupDamp = axle === 'FRONT' ? 'フロント ダンパー' : 'リア ダンパー';
  const groupDetail = axle === 'FRONT' ? 'フロント 詳細設定' : 'リア 詳細設定';
  const groupWb = axle === 'FRONT' ? 'フロント DWB ジオメトリ座標' : 'リア DWB ジオメトリ座標';
  const resolveSection = () => axle;
  const dwbCheck = makeDwbEnabledCheck(axle);

  const wbKeys: Array<[string, string, string]> = [
    ['wb_car_tf', 'WBCAR_TOP_FRONT', '車体側 アッパー前側ピボット (WBCAR_TOP_FRONT)'],
    ['wb_car_tr', 'WBCAR_TOP_REAR', '車体側 アッパー後側ピボット (WBCAR_TOP_REAR)'],
    ['wb_car_bf', 'WBCAR_BOTTOM_FRONT', '車体側 ロア前側ピボット (WBCAR_BOTTOM_FRONT)'],
    ['wb_car_br', 'WBCAR_BOTTOM_REAR', '車体側 ロア後側ピボット (WBCAR_BOTTOM_REAR)'],
    ['wb_tyre_t', 'WBTYRE_TOP', 'アップライト側 アッパーボールジョイント (WBTYRE_TOP)'],
    ['wb_tyre_b', 'WBTYRE_BOTTOM', 'アップライト側 ロアボールジョイント (WBTYRE_BOTTOM)'],
    ['wb_car_st', 'WBCAR_STEER', '車体側 タイロッド／トーリンク内側 (WBCAR_STEER)'],
    ['wb_tyre_st', 'WBTYRE_STEER', 'アップライト側 タイロッド／トーリンク外側 (WBTYRE_STEER)'],
  ];

  return [
    {
      id: `${prefix}_track`,
      tab: 'suspension',
      group: groupBasic,
      mode: 'easy',
      file: 'suspensions.ini',
      resolveSection,
      key: 'TRACK',
      kind: 'number',
      labelJa: `${axleJa} トレッド幅`,
      unitUi: 'mm',
      unitFile: 'm',
      toUi: mToMm,
      toFile: mmToM,
      schemaDecimals: 4,
      sliderMin: 950,
      sliderMax: 1500,
      step: 1,
      hardMin: 0,
      hardMinExclusive: true,
      softMin: 0.9,
      softMax: 1.6,
      tooltipJa: `${axleJa}左右タイヤ中心間の距離（トレッド幅）です。`,
    },
    {
      id: `${prefix}_spring`,
      tab: 'suspension',
      group: groupBasic,
      mode: 'easy',
      file: 'suspensions.ini',
      resolveSection,
      key: 'SPRING_RATE',
      kind: 'number',
      labelJa: `${axleJa} ホイールレート（バネ定数）`,
      unitUi: 'N/mm',
      unitFile: 'N/m',
      toUi: nPerMToNPerMm,
      toFile: nPerMmToNPerM,
      schemaDecimals: 1,
      sliderMin: 10,
      sliderMax: 150,
      step: 0.5,
      hardMin: 0,
      hardMinExclusive: true,
      softMin: 10000,
      softMax: 200000,
      tooltipJa:
        'AC の SPRING_RATE はコイル単体ではなくタイヤ接地点換算のホイールレート（N/m）です。コイル値から計算する場合は電卓補助を使ってください。',
    },
    {
      id: `${prefix}_rod`,
      tab: 'suspension',
      group: groupBasic,
      mode: 'easy',
      file: 'suspensions.ini',
      resolveSection,
      key: 'ROD_LENGTH',
      kind: 'number',
      labelJa: `${axleJa} プッシュロッド長（車高調整）`,
      unitUi: 'mm',
      unitFile: 'm',
      toUi: mToMm,
      toFile: mmToM,
      schemaDecimals: 4,
      sliderMin: -50,
      sliderMax: 50,
      step: 0.5,
      hardMin: -0.5,
      hardMax: 0.5,
      softMin: -0.1,
      softMax: 0.1,
      tooltipJa: '基準位置からの車高調整オフセット量です。',
      cautionJa: 'AC 標準コメント上は正で車高上昇・負で低下とされます（実車確認推奨）。',
    },
    {
      id: `${prefix}_camber`,
      tab: 'suspension',
      group: groupBasic,
      mode: 'easy',
      file: 'suspensions.ini',
      resolveSection,
      key: 'STATIC_CAMBER',
      kind: 'number',
      labelJa: `${axleJa} 静的キャンバー角`,
      unitUi: 'deg',
      unitFile: 'deg',
      schemaDecimals: 2,
      sliderMin: -5,
      sliderMax: 1,
      step: 0.1,
      hardMin: -15,
      hardMax: 15,
      softMin: -5,
      softMax: 1,
      tooltipJa: '静止状態のキャンバー角です。通常ネガティブキャンバーは負の値（例: -2.0 deg）を指定します。',
    },
    {
      id: `${prefix}_damp_bump`,
      tab: 'suspension',
      group: groupDamp,
      mode: 'easy',
      file: 'suspensions.ini',
      resolveSection,
      key: 'DAMP_BUMP',
      kind: 'number',
      labelJa: `${axleJa} 低速バンプ減衰`,
      unitUi: 'N·s/m',
      unitFile: 'N·s/m',
      schemaDecimals: 1,
      sliderMin: 0,
      sliderMax: 10000,
      step: 50,
      hardMin: 0,
      softMin: 0,
      softMax: 20000,
      tooltipJa: '縮み側（低速域）のホイール基準減衰係数です。ヒーブダンパー分担構成では 0 も許容されます。',
    },
    {
      id: `${prefix}_damp_rebound`,
      tab: 'suspension',
      group: groupDamp,
      mode: 'easy',
      file: 'suspensions.ini',
      resolveSection,
      key: 'DAMP_REBOUND',
      kind: 'number',
      labelJa: `${axleJa} 低速リバウンド減衰`,
      unitUi: 'N·s/m',
      unitFile: 'N·s/m',
      schemaDecimals: 1,
      sliderMin: 0,
      sliderMax: 10000,
      step: 50,
      hardMin: 0,
      softMin: 0,
      softMax: 20000,
      tooltipJa: '伸び側（低速域）のホイール基準減衰係数です。0 も許容されます。',
    },
    {
      id: `${prefix}_damp_fast_bump`,
      tab: 'suspension',
      group: groupDamp,
      mode: 'easy',
      file: 'suspensions.ini',
      resolveSection,
      key: 'DAMP_FAST_BUMP',
      kind: 'number',
      labelJa: `${axleJa} 高速バンプ減衰`,
      unitUi: 'N·s/m',
      unitFile: 'N·s/m',
      schemaDecimals: 1,
      sliderMin: 0,
      sliderMax: 10000,
      step: 50,
      hardMin: 0,
      softMin: 0,
      softMax: 20000,
      tooltipJa: '縁石乗り上げ等の高速縮み側の減衰係数です。0 も許容されます。',
    },
    {
      id: `${prefix}_damp_fast_rebound`,
      tab: 'suspension',
      group: groupDamp,
      mode: 'easy',
      file: 'suspensions.ini',
      resolveSection,
      key: 'DAMP_FAST_REBOUND',
      kind: 'number',
      labelJa: `${axleJa} 高速リバウンド減衰`,
      unitUi: 'N·s/m',
      unitFile: 'N·s/m',
      schemaDecimals: 1,
      sliderMin: 0,
      sliderMax: 10000,
      step: 50,
      hardMin: 0,
      softMin: 0,
      softMax: 20000,
      tooltipJa: '高速伸び側の減衰係数です。0 も許容されます。',
    },
    {
      id: `${prefix}_toe`,
      tab: 'suspension',
      group: groupDetail,
      mode: 'detail',
      file: 'suspensions.ini',
      resolveSection,
      key: 'TOE_OUT',
      kind: 'number',
      labelJa: `${axleJa} トー角設定値 (TOE_OUT)`,
      unitUi: 'mm',
      unitFile: 'm',
      toUi: mToMm,
      toFile: mmToM,
      schemaDecimals: 5,
      hardMin: -0.1,
      hardMax: 0.1,
      softMin: -0.01,
      softMax: 0.01,
      tooltipJa: 'タイロッド長さオフセットによる静的トー設定値です。',
      cautionJa:
        '符号（トーイン／トーアウト）の向きは一次資料間で解釈が分かれるため断定せず生値編集としています。AC ゲーム内で必ず実車確認してください。',
    },
    {
      id: `${prefix}_basey`,
      tab: 'suspension',
      group: groupDetail,
      mode: 'detail',
      file: 'suspensions.ini',
      resolveSection,
      key: 'BASEY',
      kind: 'number',
      labelJa: `${axleJa} 基準高さオフセット (BASEY)`,
      unitUi: 'm',
      unitFile: 'm',
      schemaDecimals: 4,
      hardMin: -1,
      hardMax: 1,
      softMin: -0.5,
      softMax: 0.5,
      tooltipJa: '重心高さ基準に関わるサスペンション基準オフセットです。',
      cautionJa:
        'CG 高さの算出式には Kunos コメント式 (Wheel Radius + BASEY) と別解釈が存在します（実車確認推奨）。',
    },
    {
      id: `${prefix}_hub`,
      tab: 'suspension',
      group: groupDetail,
      mode: 'detail',
      file: 'suspensions.ini',
      resolveSection,
      key: 'HUB_MASS',
      kind: 'number',
      labelJa: `${axleJa} 片輪ばね下質量`,
      unitUi: 'kg',
      unitFile: 'kg',
      schemaDecimals: 2,
      hardMin: 0,
      softMin: 2,
      softMax: 30,
      tooltipJa: 'タイヤ・ホイール・アップライト・ブレーキ等を含む片輪あたりのばね下質量です。',
    },
    {
      id: `${prefix}_prog`,
      tab: 'suspension',
      group: groupDetail,
      mode: 'detail',
      file: 'suspensions.ini',
      resolveSection,
      key: 'PROGRESSIVE_SPRING_RATE',
      kind: 'number',
      labelJa: `${axleJa} プログレッシブバネ係数`,
      unitUi: 'N/m/m',
      unitFile: 'N/m/m',
      schemaDecimals: 1,
      hardMin: 0,
      softMin: 0,
      softMax: 500000,
      tooltipJa: 'ストローク量に応じて増える非線形バネ係数です（線形バネの場合は 0）。',
    },
    {
      id: `${prefix}_bs_rate`,
      tab: 'suspension',
      group: groupDetail,
      mode: 'detail',
      file: 'suspensions.ini',
      resolveSection,
      key: 'BUMP_STOP_RATE',
      kind: 'number',
      labelJa: `${axleJa} バンプストッパー剛性`,
      unitUi: 'N/mm',
      unitFile: 'N/m',
      toUi: nPerMToNPerMm,
      toFile: nPerMmToNPerM,
      schemaDecimals: 1,
      hardMin: 0,
      softMin: 0,
      softMax: 500000,
      tooltipJa: 'バンプラバー接触時の追加バネレートです。',
    },
    {
      id: `${prefix}_bs_up`,
      tab: 'suspension',
      group: groupDetail,
      mode: 'detail',
      file: 'suspensions.ini',
      resolveSection,
      key: 'BUMPSTOP_UP',
      kind: 'number',
      labelJa: `${axleJa} バンプストッパー上限ストローク`,
      unitUi: 'mm',
      unitFile: 'm',
      toUi: mToMm,
      toFile: mmToM,
      schemaDecimals: 4,
      hardMin: 0,
      softMin: 0,
      softMax: 0.15,
      tooltipJa: '縮み側バンプストッパーが当たり始めるストローク量です。',
    },
    {
      id: `${prefix}_bs_dn`,
      tab: 'suspension',
      group: groupDetail,
      mode: 'detail',
      file: 'suspensions.ini',
      resolveSection,
      key: 'BUMPSTOP_DN',
      kind: 'number',
      labelJa: `${axleJa} リバウンドストッパー下限ストローク`,
      unitUi: 'mm',
      unitFile: 'm',
      toUi: mToMm,
      toFile: mmToM,
      schemaDecimals: 4,
      hardMin: 0,
      softMin: 0,
      softMax: 0.15,
      tooltipJa: '伸び側の最大ストローク制限距離です。',
    },
    {
      id: `${prefix}_packer`,
      tab: 'suspension',
      group: groupDetail,
      mode: 'detail',
      file: 'suspensions.ini',
      resolveSection,
      key: 'PACKER_RANGE',
      kind: 'number',
      labelJa: `${axleJa} パッカーレンジ`,
      unitUi: 'mm',
      unitFile: 'm',
      toUi: mToMm,
      toFile: mmToM,
      schemaDecimals: 4,
      hardMin: 0,
      softMin: 0,
      softMax: 0.2,
      tooltipJa: 'パッカー（シム）によるバンプストップ作動位置の距離です。',
    },
    {
      id: `${prefix}_thresh_bump`,
      tab: 'suspension',
      group: groupDetail,
      mode: 'detail',
      file: 'suspensions.ini',
      resolveSection,
      key: 'DAMP_FAST_BUMPTHRESHOLD',
      kind: 'number',
      labelJa: `${axleJa} 高速バンプ切替速度`,
      unitUi: 'm/s',
      unitFile: 'm/s',
      schemaDecimals: 4,
      hardMin: 0,
      softMin: 0,
      softMax: 0.5,
      tooltipJa: '低速バンプ減衰から高速バンプ減衰へ切り替わるピストン速度しきい値です。',
    },
    {
      id: `${prefix}_thresh_rebound`,
      tab: 'suspension',
      group: groupDetail,
      mode: 'detail',
      file: 'suspensions.ini',
      resolveSection,
      key: 'DAMP_FAST_REBOUNDTHRESHOLD',
      kind: 'number',
      labelJa: `${axleJa} 高速リバウンド切替速度`,
      unitUi: 'm/s',
      unitFile: 'm/s',
      schemaDecimals: 4,
      hardMin: 0,
      softMin: 0,
      softMax: 0.5,
      tooltipJa: '低速リバウンド減衰から高速リバウンド減衰へ切り替わる速度しきい値です。',
    },
    ...wbKeys.map(
      ([suffix, key, labelJa]): ParamDef => ({
        id: `${prefix}_${suffix}`,
        tab: 'suspension',
        group: groupWb,
        mode: 'detail',
        file: 'suspensions.ini',
        resolveSection,
        key,
        kind: 'vector3',
        labelJa: `${axleJa} ${labelJa}`,
        unitUi: 'm',
        unitFile: 'm',
        vectorAxes: COORD_3D_AXES,
        schemaDecimals: 4,
        hardMin: -3,
        hardMax: 3,
        softMin: -1.5,
        softMax: 1.5,
        isEnabled: dwbCheck,
        tooltipJa: `ダブルウィッシュボーン（DWB）の 3D ピボット座標 [X, Y, Z] (m) です。`,
      })
    ),
  ];
}

function buildHeaveSuspDefs(section: 'HEAVE_FRONT' | 'HEAVE_REAR'): ParamDef[] {
  const prefix = section === 'HEAVE_FRONT' ? 'susp.heave_f' : 'susp.heave_r';
  const axleJa = section === 'HEAVE_FRONT' ? 'フロント ヒーブ' : 'リア ヒーブ';
  const group = section === 'HEAVE_FRONT' ? 'フロント ヒーブ（3rd スプリング/ダンパー）' : 'リア ヒーブ（3rd スプリング/ダンパー）';
  const resolveSection = () => section;
  const isEnabled = makeHeaveEnabledCheck(section);

  return [
    {
      id: `${prefix}_rod`,
      tab: 'suspension',
      group,
      mode: 'detail',
      file: 'suspensions.ini',
      resolveSection,
      key: 'ROD_LENGTH',
      kind: 'number',
      labelJa: `${axleJa} ロッド長`,
      unitUi: 'mm',
      unitFile: 'm',
      toUi: mToMm,
      toFile: mmToM,
      schemaDecimals: 4,
      hardMin: -0.5,
      hardMax: 0.5,
      softMin: -0.1,
      softMax: 0.1,
      isEnabled,
      tooltipJa: 'ヒーブ側プリロード／車高オフセット長です。',
    },
    {
      id: `${prefix}_spring`,
      tab: 'suspension',
      group,
      mode: 'detail',
      file: 'suspensions.ini',
      resolveSection,
      key: 'SPRING_RATE',
      kind: 'number',
      labelJa: `${axleJa} バネ定数`,
      unitUi: 'N/mm',
      unitFile: 'N/m',
      toUi: nPerMToNPerMm,
      toFile: nPerMmToNPerM,
      schemaDecimals: 1,
      hardMin: 0,
      softMin: 0,
      softMax: 200000,
      isEnabled,
      tooltipJa: 'ヒーブ（3rd）スプリングの剛性です（ロールには効かずピッチ・上下動のみに作用）。',
    },
    {
      id: `${prefix}_prog`,
      tab: 'suspension',
      group,
      mode: 'detail',
      file: 'suspensions.ini',
      resolveSection,
      key: 'PROGRESSIVE_SPRING_RATE',
      kind: 'number',
      labelJa: `${axleJa} プログレッシブバネ係数`,
      unitUi: 'N/m/m',
      unitFile: 'N/m/m',
      schemaDecimals: 1,
      hardMin: 0,
      softMin: 0,
      softMax: 500000,
      isEnabled,
      tooltipJa: 'ヒーブスプリングの非線形バネ係数です。',
    },
    {
      id: `${prefix}_bs_rate`,
      tab: 'suspension',
      group,
      mode: 'detail',
      file: 'suspensions.ini',
      resolveSection,
      key: 'BUMP_STOP_RATE',
      kind: 'number',
      labelJa: `${axleJa} バンプストッパー剛性`,
      unitUi: 'N/mm',
      unitFile: 'N/m',
      toUi: nPerMToNPerMm,
      toFile: nPerMmToNPerM,
      schemaDecimals: 1,
      hardMin: 0,
      softMin: 0,
      softMax: 500000,
      isEnabled,
      tooltipJa: 'ヒーブ側バンプストッパー剛性です。',
    },
    {
      id: `${prefix}_bs_up`,
      tab: 'suspension',
      group,
      mode: 'detail',
      file: 'suspensions.ini',
      resolveSection,
      key: 'BUMPSTOP_UP',
      kind: 'number',
      labelJa: `${axleJa} バンプストッパー上限`,
      unitUi: 'mm',
      unitFile: 'm',
      toUi: mToMm,
      toFile: mmToM,
      schemaDecimals: 4,
      hardMin: 0,
      softMin: 0,
      softMax: 0.15,
      isEnabled,
      tooltipJa: 'ヒーブ縮み側バンプストッパー作動距離です。',
    },
    {
      id: `${prefix}_bs_dn`,
      tab: 'suspension',
      group,
      mode: 'detail',
      file: 'suspensions.ini',
      resolveSection,
      key: 'BUMPSTOP_DN',
      kind: 'number',
      labelJa: `${axleJa} リバウンドストッパー下限`,
      unitUi: 'mm',
      unitFile: 'm',
      toUi: mToMm,
      toFile: mmToM,
      schemaDecimals: 4,
      hardMin: 0,
      softMin: 0,
      softMax: 0.15,
      isEnabled,
      tooltipJa: 'ヒーブ伸び側ストッパー作動距離です。',
    },
    {
      id: `${prefix}_packer`,
      tab: 'suspension',
      group,
      mode: 'detail',
      file: 'suspensions.ini',
      resolveSection,
      key: 'PACKER_RANGE',
      kind: 'number',
      labelJa: `${axleJa} パッカーレンジ`,
      unitUi: 'mm',
      unitFile: 'm',
      toUi: mToMm,
      toFile: mmToM,
      schemaDecimals: 4,
      hardMin: 0,
      softMin: 0,
      softMax: 0.2,
      isEnabled,
      tooltipJa: 'ヒーブ側パッカーレンジです。',
    },
    {
      id: `${prefix}_damp_bump`,
      tab: 'suspension',
      group,
      mode: 'detail',
      file: 'suspensions.ini',
      resolveSection,
      key: 'DAMP_BUMP',
      kind: 'number',
      labelJa: `${axleJa} 低速バンプ減衰`,
      unitUi: 'N·s/m',
      unitFile: 'N·s/m',
      schemaDecimals: 1,
      hardMin: 0,
      softMin: 0,
      softMax: 20000,
      isEnabled,
      tooltipJa: 'ヒーブダンパーの低速バンプ減衰係数です。',
    },
    {
      id: `${prefix}_damp_fast_bump`,
      tab: 'suspension',
      group,
      mode: 'detail',
      file: 'suspensions.ini',
      resolveSection,
      key: 'DAMP_FAST_BUMP',
      kind: 'number',
      labelJa: `${axleJa} 高速バンプ減衰`,
      unitUi: 'N·s/m',
      unitFile: 'N·s/m',
      schemaDecimals: 1,
      hardMin: 0,
      softMin: 0,
      softMax: 20000,
      isEnabled,
      tooltipJa: 'ヒーブダンパーの高速バンプ減衰係数です。',
    },
    {
      id: `${prefix}_thresh_bump`,
      tab: 'suspension',
      group,
      mode: 'detail',
      file: 'suspensions.ini',
      resolveSection,
      key: 'DAMP_FAST_BUMPTHRESHOLD',
      kind: 'number',
      labelJa: `${axleJa} 高速バンプ切替速度`,
      unitUi: 'm/s',
      unitFile: 'm/s',
      schemaDecimals: 4,
      hardMin: 0,
      softMin: 0,
      softMax: 0.5,
      isEnabled,
      tooltipJa: 'ヒーブダンパーの高速バンプ切替速度しきい値です。',
    },
    {
      id: `${prefix}_damp_rebound`,
      tab: 'suspension',
      group,
      mode: 'detail',
      file: 'suspensions.ini',
      resolveSection,
      key: 'DAMP_REBOUND',
      kind: 'number',
      labelJa: `${axleJa} 低速リバウンド減衰`,
      unitUi: 'N·s/m',
      unitFile: 'N·s/m',
      schemaDecimals: 1,
      hardMin: 0,
      softMin: 0,
      softMax: 20000,
      isEnabled,
      tooltipJa: 'ヒーブダンパーの低速リバウンド減衰係数です。',
    },
    {
      id: `${prefix}_damp_fast_rebound`,
      tab: 'suspension',
      group,
      mode: 'detail',
      file: 'suspensions.ini',
      resolveSection,
      key: 'DAMP_FAST_REBOUND',
      kind: 'number',
      labelJa: `${axleJa} 高速リバウンド減衰`,
      unitUi: 'N·s/m',
      unitFile: 'N·s/m',
      schemaDecimals: 1,
      hardMin: 0,
      softMin: 0,
      softMax: 20000,
      isEnabled,
      tooltipJa: 'ヒーブダンパーの高速リバウンド減衰係数です。',
    },
    {
      id: `${prefix}_thresh_rebound`,
      tab: 'suspension',
      group,
      mode: 'detail',
      file: 'suspensions.ini',
      resolveSection,
      key: 'DAMP_FAST_REBOUNDTHRESHOLD',
      kind: 'number',
      labelJa: `${axleJa} 高速リバウンド切替速度`,
      unitUi: 'm/s',
      unitFile: 'm/s',
      schemaDecimals: 4,
      hardMin: 0,
      softMin: 0,
      softMax: 0.5,
      isEnabled,
      tooltipJa: 'ヒーブダンパーの高速リバウンド切替速度しきい値です。',
    },
  ];
}

function buildTyreAxleDefs(axle: 'FRONT' | 'REAR'): ParamDef[] {
  const prefix = axle === 'FRONT' ? 'tyre.f' : 'tyre.r';
  const axleJa = axle === 'FRONT' ? 'フロントタイヤ' : 'リアタイヤ';
  const groupEasy = `${axleJa} 基本特性`;
  const groupGrip = `${axleJa} グリップ・荷重感度（詳細）`;
  const groupDetail = `${axleJa} 詳細モデルパラメータ`;
  const resolveSection = axle === 'FRONT' ? resolveTyreFrontSection : resolveTyreRearSection;

  return [
    {
      id: `${prefix}_name`,
      tab: 'tyreBrake',
      group: groupEasy,
      mode: 'easy',
      file: 'tyres.ini',
      resolveSection,
      key: 'NAME',
      kind: 'string',
      labelJa: `${axleJa} コンパウンド名`,
      unitUi: '',
      unitFile: '',
      schemaDecimals: 0,
      tooltipJa: 'AC ゲーム内のピットメニュー等で表示されるタイヤコンパウンド名称です。',
    },
    {
      id: `${prefix}_width`,
      tab: 'tyreBrake',
      group: groupEasy,
      mode: 'easy',
      file: 'tyres.ini',
      resolveSection,
      key: 'WIDTH',
      kind: 'number',
      labelJa: `${axleJa} タイヤ幅`,
      unitUi: 'mm',
      unitFile: 'm',
      toUi: mToMm,
      toFile: mmToM,
      schemaDecimals: 4,
      sliderMin: 140,
      sliderMax: 300,
      step: 1,
      hardMin: 0,
      hardMinExclusive: true,
      softMin: 0.12,
      softMax: 0.35,
      tooltipJa: 'タイヤ断面幅です。',
    },
    {
      id: `${prefix}_radius`,
      tab: 'tyreBrake',
      group: groupEasy,
      mode: 'easy',
      file: 'tyres.ini',
      resolveSection,
      key: 'RADIUS',
      kind: 'number',
      labelJa: `${axleJa} タイヤ半径（外径 = 2×半径）`,
      unitUi: 'mm',
      unitFile: 'm',
      toUi: mToMm,
      toFile: mmToM,
      schemaDecimals: 4,
      sliderMin: 190,
      sliderMax: 320,
      step: 0.5,
      hardMin: 0,
      hardMinExclusive: true,
      softMin: 0.18,
      softMax: 0.35,
      tooltipJa: '非荷重時のタイヤ外半径です。リアタイヤの半径はシフト線図の車速計算にも使用されます。',
    },
    {
      id: `${prefix}_rate`,
      tab: 'tyreBrake',
      group: groupEasy,
      mode: 'easy',
      file: 'tyres.ini',
      resolveSection,
      key: 'RATE',
      kind: 'number',
      labelJa: `${axleJa} 縦バネ定数`,
      unitUi: 'N/mm',
      unitFile: 'N/m',
      toUi: nPerMToNPerMm,
      toFile: nPerMmToNPerM,
      schemaDecimals: 1,
      sliderMin: 40,
      sliderMax: 250,
      step: 1,
      hardMin: 0,
      hardMinExclusive: true,
      softMin: 30000,
      softMax: 300000,
      tooltipJa: 'タイヤ空気圧・カーカス由来の縦方向バネ剛性です。ライド固有振動数（タイヤ直列合成）に影響します。',
    },
    {
      id: `${prefix}_damp`,
      tab: 'tyreBrake',
      group: groupEasy,
      mode: 'easy',
      file: 'tyres.ini',
      resolveSection,
      key: 'DAMP',
      kind: 'number',
      labelJa: `${axleJa} 縦減衰係数`,
      unitUi: 'N·s/m',
      unitFile: 'N·s/m',
      schemaDecimals: 1,
      sliderMin: 50,
      sliderMax: 2000,
      step: 10,
      hardMin: 0,
      softMin: 50,
      softMax: 2500,
      tooltipJa: 'タイヤサイドウォール由来の縦減衰係数です。',
    },
    {
      id: `${prefix}_p_static`,
      tab: 'tyreBrake',
      group: groupEasy,
      mode: 'easy',
      file: 'tyres.ini',
      resolveSection,
      key: 'PRESSURE_STATIC',
      kind: 'number',
      labelJa: `${axleJa} 初期空気圧（冷間）`,
      unitUi: 'psi',
      unitFile: 'psi',
      schemaDecimals: 1,
      sliderMin: 6,
      sliderMax: 30,
      step: 0.5,
      hardMin: 0,
      hardMinExclusive: true,
      softMin: 4,
      softMax: 40,
      tooltipJa: '走行開始時（冷間）のデフォルト空気圧（psi）です。',
    },
    {
      id: `${prefix}_p_ideal`,
      tab: 'tyreBrake',
      group: groupEasy,
      mode: 'easy',
      file: 'tyres.ini',
      resolveSection,
      key: 'PRESSURE_IDEAL',
      kind: 'number',
      labelJa: `${axleJa} 最適空気圧（温間）`,
      unitUi: 'psi',
      unitFile: 'psi',
      schemaDecimals: 1,
      sliderMin: 8,
      sliderMax: 35,
      step: 0.5,
      hardMin: 0,
      hardMinExclusive: true,
      softMin: 6,
      softMax: 45,
      tooltipJa: '最大グリップを発揮する目標温間空気圧（psi）です。',
    },
    {
      id: `${prefix}_dx_ref`,
      tab: 'tyreBrake',
      group: groupGrip,
      mode: 'detail',
      file: 'tyres.ini',
      resolveSection,
      key: 'DX_REF',
      kind: 'number',
      labelJa: `${axleJa} 縦グリップ基準値 (DX_REF)`,
      unitUi: '係数',
      unitFile: '係数',
      schemaDecimals: 4,
      hardMin: 0,
      hardMinExclusive: true,
      softMin: 0.5,
      softMax: 3.0,
      tooltipJa: 'タイヤモデル v10 系の基準縦グリップ係数（FZ0 時）です。かんたんモードの倍率スライダーと連動します。',
    },
    {
      id: `${prefix}_dy_ref`,
      tab: 'tyreBrake',
      group: groupGrip,
      mode: 'detail',
      file: 'tyres.ini',
      resolveSection,
      key: 'DY_REF',
      kind: 'number',
      labelJa: `${axleJa} 横グリップ基準値 (DY_REF)`,
      unitUi: '係数',
      unitFile: '係数',
      schemaDecimals: 4,
      hardMin: 0,
      hardMinExclusive: true,
      softMin: 0.5,
      softMax: 3.0,
      tooltipJa: 'タイヤモデル v10 系の基準横グリップ係数（FZ0 時）です。かんたんモードの倍率スライダーと連動します。',
    },
    {
      id: `${prefix}_dx0`,
      tab: 'tyreBrake',
      group: groupGrip,
      mode: 'detail',
      file: 'tyres.ini',
      resolveSection,
      key: 'DX0',
      kind: 'number',
      labelJa: `${axleJa} 縦グリップ切片 (DX0)`,
      unitUi: '係数',
      unitFile: '係数',
      schemaDecimals: 4,
      hardMin: 0,
      hardMinExclusive: true,
      softMin: 0.5,
      softMax: 3.0,
      tooltipJa: 'v7 系または併存データでの縦グリップ基準値です。DX_REF と併存時はかんたんモードで同一倍率同期されます。',
    },
    {
      id: `${prefix}_dy0`,
      tab: 'tyreBrake',
      group: groupGrip,
      mode: 'detail',
      file: 'tyres.ini',
      resolveSection,
      key: 'DY0',
      kind: 'number',
      labelJa: `${axleJa} 横グリップ切片 (DY0)`,
      unitUi: '係数',
      unitFile: '係数',
      schemaDecimals: 4,
      hardMin: 0,
      hardMinExclusive: true,
      softMin: 0.5,
      softMax: 3.0,
      tooltipJa: 'v7 系または併存データでの横グリップ基準値です。DY_REF と併存時はかんたんモードで同一倍率同期されます。',
    },
    {
      id: `${prefix}_fz0`,
      tab: 'tyreBrake',
      group: groupGrip,
      mode: 'detail',
      file: 'tyres.ini',
      resolveSection,
      key: 'FZ0',
      kind: 'number',
      labelJa: `${axleJa} 基準垂直荷重 (FZ0)`,
      unitUi: 'N',
      unitFile: 'N',
      schemaDecimals: 1,
      hardMin: 0,
      hardMinExclusive: true,
      softMin: 300,
      softMax: 5000,
      tooltipJa: 'DX_REF / DY_REF が定義される基準輪荷重（N）です。',
    },
    {
      id: `${prefix}_ls_x`,
      tab: 'tyreBrake',
      group: groupGrip,
      mode: 'detail',
      file: 'tyres.ini',
      resolveSection,
      key: 'LS_EXPX',
      kind: 'number',
      labelJa: `${axleJa} 縦荷重感度指数 (LS_EXPX)`,
      unitUi: '指数',
      unitFile: '指数',
      schemaDecimals: 4,
      hardMin: 0,
      hardMinExclusive: true,
      softMin: 0.3,
      softMax: 1.2,
      tooltipJa: 'v10 タイヤモデルにおける縦方向の荷重感度指数です。1 より小さいほど荷重増加で摩擦係数が低下します。',
    },
    {
      id: `${prefix}_ls_y`,
      tab: 'tyreBrake',
      group: groupGrip,
      mode: 'detail',
      file: 'tyres.ini',
      resolveSection,
      key: 'LS_EXPY',
      kind: 'number',
      labelJa: `${axleJa} 横荷重感度指数 (LS_EXPY)`,
      unitUi: '指数',
      unitFile: '指数',
      schemaDecimals: 4,
      hardMin: 0,
      hardMinExclusive: true,
      softMin: 0.3,
      softMax: 1.2,
      tooltipJa: 'v10 タイヤモデルにおける横方向の荷重感度指数です。',
    },
    {
      id: `${prefix}_dx1`,
      tab: 'tyreBrake',
      group: groupGrip,
      mode: 'detail',
      file: 'tyres.ini',
      resolveSection,
      key: 'DX1',
      kind: 'number',
      labelJa: `${axleJa} 縦荷重感度勾配 (DX1)`,
      unitUi: '係数',
      unitFile: '係数',
      schemaDecimals: 5,
      hardMin: -1,
      hardMax: 1,
      softMin: -0.2,
      softMax: 0.1,
      tooltipJa: 'v7 系の縦方向荷重感度勾配です（かんたんモード同期対象外）。',
    },
    {
      id: `${prefix}_dy1`,
      tab: 'tyreBrake',
      group: groupGrip,
      mode: 'detail',
      file: 'tyres.ini',
      resolveSection,
      key: 'DY1',
      kind: 'number',
      labelJa: `${axleJa} 横荷重感度勾配 (DY1)`,
      unitUi: '係数',
      unitFile: '係数',
      schemaDecimals: 5,
      hardMin: -1,
      hardMax: 1,
      softMin: -0.2,
      softMax: 0.1,
      tooltipJa: 'v7 系の横方向荷重感度勾配です（かんたんモード同期対象外）。',
    },
    {
      id: `${prefix}_rim`,
      tab: 'tyreBrake',
      group: groupDetail,
      mode: 'detail',
      file: 'tyres.ini',
      resolveSection,
      key: 'RIM_RADIUS',
      kind: 'number',
      labelJa: `${axleJa} リム半径`,
      unitUi: 'mm',
      unitFile: 'm',
      toUi: mToMm,
      toFile: mmToM,
      schemaDecimals: 4,
      hardMin: 0,
      hardMinExclusive: true,
      softMin: 0.1,
      softMax: 0.25,
      tooltipJa: 'ホイールリム半径です。必ずタイヤ半径 (RADIUS) より小さい値を指定します。',
    },
    {
      id: `${prefix}_ang_inertia`,
      tab: 'tyreBrake',
      group: groupDetail,
      mode: 'detail',
      file: 'tyres.ini',
      resolveSection,
      key: 'ANGULAR_INERTIA',
      kind: 'number',
      labelJa: `${axleJa} 回転慣性モーメント`,
      unitUi: 'kg·m²',
      unitFile: 'kg·m²',
      schemaDecimals: 4,
      hardMin: 0,
      hardMinExclusive: true,
      softMin: 0.02,
      softMax: 2.0,
      tooltipJa: 'タイヤ・ホイール・ブレーキローター等の回転軸周り慣性モーメントです。',
    },
    {
      id: `${prefix}_camber_gain`,
      tab: 'tyreBrake',
      group: groupDetail,
      mode: 'detail',
      file: 'tyres.ini',
      resolveSection,
      key: 'CAMBER_GAIN',
      kind: 'number',
      labelJa: `${axleJa} キャンバースラスト係数 (CAMBER_GAIN)`,
      unitUi: '係数',
      unitFile: '係数',
      schemaDecimals: 4,
      hardMin: -100,
      hardMax: 100,
      tooltipJa: 'キャンバー角に応じたキャンバースラスト発生係数です。',
    },
    {
      id: `${prefix}_dcamber_0`,
      tab: 'tyreBrake',
      group: groupDetail,
      mode: 'detail',
      file: 'tyres.ini',
      resolveSection,
      key: 'DCAMBER_0',
      kind: 'number',
      labelJa: `${axleJa} キャンバー一次係数 (DCAMBER_0)`,
      unitUi: '係数',
      unitFile: '係数',
      schemaDecimals: 4,
      hardMin: -100,
      hardMax: 100,
      tooltipJa: 'キャンバー角によるグリップ変化の一次係数です。',
    },
    {
      id: `${prefix}_dcamber_1`,
      tab: 'tyreBrake',
      group: groupDetail,
      mode: 'detail',
      file: 'tyres.ini',
      resolveSection,
      key: 'DCAMBER_1',
      kind: 'number',
      labelJa: `${axleJa} キャンバー二次係数 (DCAMBER_1)`,
      unitUi: '係数',
      unitFile: '係数',
      schemaDecimals: 4,
      hardMin: -100,
      hardMax: 100,
      tooltipJa: 'キャンバー角によるグリップ変化の二次係数です。',
    },
    {
      id: `${prefix}_fla`,
      tab: 'tyreBrake',
      group: groupDetail,
      mode: 'detail',
      file: 'tyres.ini',
      resolveSection,
      key: 'FRICTION_LIMIT_ANGLE',
      kind: 'number',
      labelJa: `${axleJa} 摩擦限界スリップ角 (FRICTION_LIMIT_ANGLE)`,
      unitUi: 'deg',
      unitFile: 'deg',
      schemaDecimals: 3,
      hardMin: 0,
      tooltipJa: 'ピークグリップに達するスリップ角の目安値です。',
    },
    {
      id: `${prefix}_falloff_level`,
      tab: 'tyreBrake',
      group: groupDetail,
      mode: 'detail',
      file: 'tyres.ini',
      resolveSection,
      key: 'FALLOFF_LEVEL',
      kind: 'number',
      labelJa: `${axleJa} ピーク後残存グリップ比 (FALLOFF_LEVEL)`,
      unitUi: '係数',
      unitFile: '係数',
      schemaDecimals: 3,
      hardMin: 0,
      tooltipJa: 'スリップ限界を超えた後に維持されるグリップ比率です。',
    },
    {
      id: `${prefix}_falloff_speed`,
      tab: 'tyreBrake',
      group: groupDetail,
      mode: 'detail',
      file: 'tyres.ini',
      resolveSection,
      key: 'FALLOFF_SPEED',
      kind: 'number',
      labelJa: `${axleJa} グリップ低下速度 (FALLOFF_SPEED)`,
      unitUi: '係数',
      unitFile: '係数',
      schemaDecimals: 3,
      hardMin: 0,
      tooltipJa: 'スリップ限界を超えた際のグリップ低下の急峻さです。',
    },
    {
      id: `${prefix}_p_spring_gain`,
      tab: 'tyreBrake',
      group: groupDetail,
      mode: 'detail',
      file: 'tyres.ini',
      resolveSection,
      key: 'PRESSURE_SPRING_GAIN',
      kind: 'number',
      labelJa: `${axleJa} 空気圧-バネ剛性ゲイン`,
      unitUi: 'N/m/psi',
      unitFile: 'N/m/psi',
      schemaDecimals: 5,
      hardMin: 0,
      tooltipJa: '空気圧 1 psi 変化あたりのタイヤ縦バネ剛性変化量です。',
    },
    {
      id: `${prefix}_p_d_gain`,
      tab: 'tyreBrake',
      group: groupDetail,
      mode: 'detail',
      file: 'tyres.ini',
      resolveSection,
      key: 'PRESSURE_D_GAIN',
      kind: 'number',
      labelJa: `${axleJa} 空気圧-グリップ感度`,
      unitUi: '係数',
      unitFile: '係数',
      schemaDecimals: 5,
      hardMin: 0,
      tooltipJa: '最適空気圧からのズレに対するグリップ低下感度です。',
    },
  ];
}

export const PARAM_DEFS: readonly ParamDef[] = [
  // =========================================================================
  // Tab 1: Body / Weight / Inertia
  // =========================================================================
  {
    id: 'car.mass',
    tab: 'body',
    group: '基本重量・寸法',
    mode: 'easy',
    file: 'car.ini',
    resolveSection: () => 'BASIC',
    key: 'TOTALMASS',
    kind: 'number',
    labelJa: '車両総重量',
    unitUi: 'kg',
    unitFile: 'kg',
    schemaDecimals: 1,
    sliderMin: 150,
    sliderMax: 400,
    step: 1,
    hardMin: 0,
    hardMinExclusive: true,
    softMin: 150,
    softMax: 450,
    tooltipJa: '車両全体の基準質量です。コーナー固有振動数や慣性モーメント算出の基礎となります。',
    cautionJa: 'AC では一般にドライバー重量込み・燃料抜きとされます（実車確認推奨）。',
  },
  {
    id: 'susp.wheelbase',
    tab: 'body',
    group: '基本重量・寸法',
    mode: 'easy',
    file: 'suspensions.ini',
    resolveSection: () => 'BASIC',
    key: 'WHEELBASE',
    kind: 'number',
    labelJa: 'ホイールベース',
    unitUi: 'mm',
    unitFile: 'm',
    toUi: mToMm,
    toFile: mmToM,
    schemaDecimals: 4,
    sliderMin: 1450,
    sliderMax: 1850,
    step: 1,
    hardMin: 0,
    hardMinExclusive: true,
    softMin: 1.3,
    softMax: 2.2,
    tooltipJa: '前輪車軸から後輪車軸までの距離です（FSAE 規則下限は通常 1525 mm）。',
  },
  {
    id: 'susp.cg_location',
    tab: 'body',
    group: '基本重量・寸法',
    mode: 'easy',
    file: 'suspensions.ini',
    resolveSection: () => 'BASIC',
    key: 'CG_LOCATION',
    kind: 'number',
    labelJa: '前後重量配分（フロント側 %）',
    unitUi: '%',
    unitFile: 'ratio',
    toUi: ratioToPct,
    toFile: pctToRatio,
    schemaDecimals: 4,
    sliderMin: 35,
    sliderMax: 60,
    step: 0.5,
    hardMin: 0,
    hardMax: 1,
    softMin: 0.3,
    softMax: 0.65,
    tooltipJa: 'フロント軸にかかる静止荷重の割合（%）です。リア側配分は 100% − フロント% になります。',
    cautionJa: 'AC では前軸荷重比（0.0〜1.0）とされます。',
  },
  {
    id: 'car.fuel',
    tab: 'body',
    group: '燃料・ステアリング',
    mode: 'easy',
    file: 'car.ini',
    resolveSection: (ctx) => resolveFuelSection(ctx, 'FUEL'),
    key: 'FUEL',
    kind: 'number',
    labelJa: '初期燃料量',
    unitUi: 'L',
    unitFile: 'L',
    schemaDecimals: 2,
    sliderMin: 0,
    sliderMax: 20,
    step: 0.5,
    hardMin: 0,
    softMin: 0,
    softMax: 100,
    tooltipJa: 'セッション開始時の初期積載燃料量です（最大燃料容量以下である必要があります）。',
  },
  {
    id: 'car.max_fuel',
    tab: 'body',
    group: '燃料・ステアリング',
    mode: 'easy',
    file: 'car.ini',
    resolveSection: (ctx) => resolveFuelSection(ctx, 'MAX_FUEL'),
    key: 'MAX_FUEL',
    kind: 'number',
    labelJa: '最大燃料容量',
    unitUi: 'L',
    unitFile: 'L',
    schemaDecimals: 2,
    sliderMin: 2,
    sliderMax: 30,
    step: 0.5,
    hardMin: 0,
    hardMinExclusive: true,
    softMin: 2,
    softMax: 120,
    tooltipJa: '燃料タンクの最大容量です。',
  },
  {
    id: 'car.steer_lock',
    tab: 'body',
    group: '燃料・ステアリング',
    mode: 'easy',
    file: 'car.ini',
    resolveSection: () => 'CONTROLS',
    key: 'STEER_LOCK',
    kind: 'number',
    labelJa: 'ステアリングロック角（片側）',
    unitUi: 'deg',
    unitFile: 'deg',
    schemaDecimals: 1,
    sliderMin: 90,
    sliderMax: 360,
    step: 5,
    hardMin: 0,
    hardMinExclusive: true,
    softMin: 90,
    softMax: 540,
    tooltipJa: 'センターから片側フルロックまでのステアリング回転角度です。',
  },
  {
    id: 'car.steer_ratio',
    tab: 'body',
    group: '燃料・ステアリング',
    mode: 'easy',
    file: 'car.ini',
    resolveSection: () => 'CONTROLS',
    key: 'STEER_RATIO',
    kind: 'number',
    labelJa: 'ステアリングギア比',
    unitUi: '比',
    unitFile: '比',
    schemaDecimals: 2,
    sliderMin: 3,
    sliderMax: 18,
    step: 0.1,
    hardMin: 0,
    hardMinExclusive: true,
    softMin: 2,
    softMax: 25,
    tooltipJa: 'ハンドル切れ角とタイヤ実舵角の比率です。小さいほどクイックになります。',
  },
  {
    id: 'car.inertia',
    tab: 'body',
    group: '慣性モーメント（詳細）',
    mode: 'detail',
    file: 'car.ini',
    resolveSection: () => 'BASIC',
    key: 'INERTIA',
    kind: 'vector3',
    labelJa: '等価直方体寸法 (INERTIA)',
    unitUi: 'm',
    unitFile: 'm',
    vectorAxes: INERTIA_AXES,
    schemaDecimals: 3,
    hardMin: 0,
    hardMinExclusive: true,
    softMin: 0.2,
    softMax: 6.0,
    tooltipJa:
      'AC は車両のロール・ピッチ・ヨー慣性モーメントを質量と直方体寸法 [W, H, L] (m) から算出します。下の換算補助で CAD 値から逆算できます。',
  },
  {
    id: 'car.screen_name',
    tab: 'body',
    group: '車両情報・詳細制御',
    mode: 'detail',
    file: 'car.ini',
    resolveSection: () => 'INFO',
    key: 'SCREEN_NAME',
    kind: 'string',
    labelJa: 'ゲーム内表示名 (SCREEN_NAME)',
    unitUi: '',
    unitFile: '',
    schemaDecimals: 0,
    tooltipJa: 'AC 内で識別用に使われる車両名称文字列です。',
  },
  {
    id: 'car.linear_steer',
    tab: 'body',
    group: '車両情報・詳細制御',
    mode: 'detail',
    file: 'car.ini',
    resolveSection: () => 'CONTROLS',
    key: 'LINEAR_STEER_ROD_RATIO',
    kind: 'number',
    labelJa: 'ステアリングラック移動比',
    unitUi: 'm/rad相当',
    unitFile: 'm/rad相当',
    schemaDecimals: 6,
    hardMin: 0,
    hardMinExclusive: true,
    softMin: 0.0001,
    softMax: 0.05,
    tooltipJa: 'ハンドル回転に対するステアリングラックのストローク比率です。',
  },
  {
    id: 'car.ffmult',
    tab: 'body',
    group: '車両情報・詳細制御',
    mode: 'detail',
    file: 'car.ini',
    resolveSection: () => 'CONTROLS',
    key: 'FFMULT',
    kind: 'number',
    labelJa: 'FFB 基準倍率',
    unitUi: '倍率',
    unitFile: '倍率',
    schemaDecimals: 3,
    hardMin: 0,
    softMin: 0.5,
    softMax: 10,
    tooltipJa: 'フォースフィードバック出力の車両側基準倍率です。',
  },
  {
    id: 'car.steer_assist',
    tab: 'body',
    group: '車両情報・詳細制御',
    mode: 'detail',
    file: 'car.ini',
    resolveSection: () => 'CONTROLS',
    key: 'STEER_ASSIST',
    kind: 'number',
    labelJa: 'ステアアシスト係数',
    unitUi: '倍率',
    unitFile: '倍率',
    schemaDecimals: 3,
    hardMin: 0,
    softMin: 0,
    softMax: 2,
    tooltipJa: 'ステアリングトルクの非線形アシスト係数（通常 1.0 で線形）です。',
  },
  {
    id: 'car.consumption',
    tab: 'body',
    group: '車両情報・詳細制御',
    mode: 'detail',
    file: 'car.ini',
    resolveSection: (ctx) => resolveFuelSection(ctx, 'CONSUMPTION'),
    key: 'CONSUMPTION',
    kind: 'number',
    labelJa: '燃料消費係数',
    unitUi: '係数',
    unitFile: '係数',
    schemaDecimals: 6,
    hardMin: 0,
    softMin: 0,
    softMax: 0.02,
    tooltipJa: '回転数・スロットル開度に応じた燃料消費係数です。',
  },
  {
    id: 'car.pickup_f',
    tab: 'body',
    group: '車高計測ポイント（詳細）',
    mode: 'detail',
    file: 'car.ini',
    resolveSection: () => 'RIDE',
    key: 'PICKUP_FRONT_HEIGHT',
    kind: 'number',
    labelJa: 'フロント車高計測点高さ',
    unitUi: 'mm',
    unitFile: 'm',
    toUi: mToMm,
    toFile: mmToM,
    schemaDecimals: 4,
    hardMin: -2,
    hardMax: 2,
    softMin: -0.5,
    softMax: 0.5,
    tooltipJa: 'セットアップ画面やテレメトリで参照されるフロント車高計測基準点の高さです。',
  },
  {
    id: 'car.pickup_r',
    tab: 'body',
    group: '車高計測ポイント（詳細）',
    mode: 'detail',
    file: 'car.ini',
    resolveSection: () => 'RIDE',
    key: 'PICKUP_REAR_HEIGHT',
    kind: 'number',
    labelJa: 'リア車高計測点高さ',
    unitUi: 'mm',
    unitFile: 'm',
    toUi: mToMm,
    toFile: mmToM,
    schemaDecimals: 4,
    hardMin: -2,
    hardMax: 2,
    softMin: -0.5,
    softMax: 0.5,
    tooltipJa: 'セットアップ画面やテレメトリで参照されるリア車高計測基準点の高さです。',
  },

  // =========================================================================
  // Tab 2: Suspension / Alignment
  // =========================================================================
  {
    id: 'susp.arb_f',
    tab: 'suspension',
    group: 'アンチロールバー (ARB)',
    mode: 'easy',
    file: 'suspensions.ini',
    resolveSection: () => 'ARB',
    key: 'FRONT',
    kind: 'number',
    labelJa: 'フロント ARB 剛性',
    unitUi: 'N/mm',
    unitFile: 'N/m',
    toUi: nPerMToNPerMm,
    toFile: nPerMmToNPerM,
    schemaDecimals: 2,
    sliderMin: 0,
    sliderMax: 100,
    step: 0.5,
    hardMin: 0,
    softMin: 0,
    softMax: 300000,
    tooltipJa: 'フロント側のアンチロールバー（スタビライザー）剛性です。非装着時は 0 にします。',
  },
  {
    id: 'susp.arb_r',
    tab: 'suspension',
    group: 'アンチロールバー (ARB)',
    mode: 'easy',
    file: 'suspensions.ini',
    resolveSection: () => 'ARB',
    key: 'REAR',
    kind: 'number',
    labelJa: 'リア ARB 剛性',
    unitUi: 'N/mm',
    unitFile: 'N/m',
    toUi: nPerMToNPerMm,
    toFile: nPerMmToNPerM,
    schemaDecimals: 2,
    sliderMin: 0,
    sliderMax: 100,
    step: 0.5,
    hardMin: 0,
    softMin: 0,
    softMax: 300000,
    tooltipJa: 'リア側のアンチロールバー（スタビライザー）剛性です。非装着時は 0 にします。',
  },
  ...buildCornerSuspDefs('FRONT'),
  ...buildCornerSuspDefs('REAR'),
  ...buildHeaveSuspDefs('HEAVE_FRONT'),
  ...buildHeaveSuspDefs('HEAVE_REAR'),

  // =========================================================================
  // Tab 3: Powertrain / Drivetrain
  // =========================================================================
  {
    id: 'eng.limiter',
    tab: 'powertrain',
    group: 'エンジン基本設定',
    mode: 'easy',
    file: 'engine.ini',
    resolveSection: () => 'ENGINE_DATA',
    key: 'LIMITER',
    kind: 'integer',
    labelJa: 'レブリミット回転数',
    unitUi: 'rpm',
    unitFile: 'rpm',
    schemaDecimals: 0,
    sliderMin: 6000,
    sliderMax: 16000,
    step: 100,
    hardMin: 0,
    hardMinExclusive: true,
    softMin: 5000,
    softMax: 18000,
    tooltipJa: 'エンジン最高許容回転数（燃料カット開始回転数）です。アイドリング回転数より大きくする必要があります。',
  },
  {
    id: 'eng.minimum',
    tab: 'powertrain',
    group: 'エンジン基本設定',
    mode: 'easy',
    file: 'engine.ini',
    resolveSection: () => 'ENGINE_DATA',
    key: 'MINIMUM',
    kind: 'integer',
    labelJa: 'アイドリング回転数',
    unitUi: 'rpm',
    unitFile: 'rpm',
    schemaDecimals: 0,
    sliderMin: 800,
    sliderMax: 3500,
    step: 50,
    hardMin: 0,
    softMin: 500,
    softMax: 4000,
    tooltipJa: 'エンジンの最低アイドリング回転数です。',
  },
  {
    id: 'eng.coast_torque',
    tab: 'powertrain',
    group: 'エンジン基本設定',
    mode: 'easy',
    file: 'engine.ini',
    resolveSection: () => 'COAST_REF',
    key: 'TORQUE',
    kind: 'number',
    labelJa: '基準エンジンブレーキトルク',
    unitUi: 'Nm',
    unitFile: 'Nm',
    schemaDecimals: 2,
    sliderMin: 0,
    sliderMax: 100,
    step: 1,
    hardMin: 0,
    softMin: 0,
    softMax: 200,
    tooltipJa: 'アクセルオフ時のエンジンブレーキ（COAST_REF.RPM 基準）の制動トルクです。',
  },
  {
    id: 'eng.inertia',
    tab: 'powertrain',
    group: 'エンジン詳細設定',
    mode: 'detail',
    file: 'engine.ini',
    resolveSection: () => 'ENGINE_DATA',
    key: 'INERTIA',
    kind: 'number',
    labelJa: 'エンジン回転慣性',
    unitUi: 'kg·m²相当',
    unitFile: 'kg·m²相当',
    schemaDecimals: 4,
    hardMin: 0,
    hardMinExclusive: true,
    softMin: 0.002,
    softMax: 0.2,
    tooltipJa: 'クランク・フライホイール等の回転慣性です。小さいほど吹け上がりが鋭くなります。',
  },
  {
    id: 'eng.limiter_hz',
    tab: 'powertrain',
    group: 'エンジン詳細設定',
    mode: 'detail',
    file: 'engine.ini',
    resolveSection: () => 'ENGINE_DATA',
    key: 'LIMITER_HZ',
    kind: 'integer',
    labelJa: 'レブリミット制御周波数',
    unitUi: 'Hz',
    unitFile: 'Hz',
    schemaDecimals: 0,
    hardMin: 0,
    softMin: 10,
    softMax: 100,
    tooltipJa: 'レブリミット到達時の燃料カット断続周波数です。',
  },
  {
    id: 'eng.altitude',
    tab: 'powertrain',
    group: 'エンジン詳細設定',
    mode: 'detail',
    file: 'engine.ini',
    resolveSection: () => 'ENGINE_DATA',
    key: 'ALTITUDE_SENSITIVITY',
    kind: 'number',
    labelJa: '標高出力低下感度',
    unitUi: '係数',
    unitFile: '係数',
    schemaDecimals: 3,
    hardMin: 0,
    softMin: 0,
    softMax: 1,
    tooltipJa: '標高（気圧低下）に伴う自然吸気エンジンの出力低下係数です。',
  },
  {
    id: 'eng.coast_rpm',
    tab: 'powertrain',
    group: 'エンジン詳細設定',
    mode: 'detail',
    file: 'engine.ini',
    resolveSection: () => 'COAST_REF',
    key: 'RPM',
    kind: 'integer',
    labelJa: 'エンブレ基準回転数',
    unitUi: 'rpm',
    unitFile: 'rpm',
    schemaDecimals: 0,
    hardMin: 0,
    hardMinExclusive: true,
    softMin: 3000,
    softMax: 18000,
    tooltipJa: 'COAST_REF.TORQUE が定義される基準回転数です。',
  },
  {
    id: 'eng.coast_nl',
    tab: 'powertrain',
    group: 'エンジン詳細設定',
    mode: 'detail',
    file: 'engine.ini',
    resolveSection: () => 'COAST_REF',
    key: 'NON_LINEARITY',
    kind: 'number',
    labelJa: 'エンブレ非線形係数',
    unitUi: '係数',
    unitFile: '係数',
    schemaDecimals: 3,
    hardMin: 0,
    hardMax: 1,
    softMin: 0,
    softMax: 1,
    tooltipJa: 'エンジンブレーキ特性の非線形度合い（0=線形）です。',
  },
  {
    id: 'eng.dmg_rpm',
    tab: 'powertrain',
    group: 'エンジン詳細設定',
    mode: 'detail',
    file: 'engine.ini',
    resolveSection: () => 'DAMAGE',
    key: 'RPM_THRESHOLD',
    kind: 'integer',
    labelJa: 'オーバーレブ損傷開始回転数',
    unitUi: 'rpm',
    unitFile: 'rpm',
    schemaDecimals: 0,
    hardMin: 0,
    hardMinExclusive: true,
    softMin: 6000,
    softMax: 20000,
    tooltipJa: 'この回転数を超えるとエンジンダメージが発生し始めます。',
  },
  {
    id: 'eng.dmg_k',
    tab: 'powertrain',
    group: 'エンジン詳細設定',
    mode: 'detail',
    file: 'engine.ini',
    resolveSection: () => 'DAMAGE',
    key: 'RPM_DAMAGE_K',
    kind: 'number',
    labelJa: 'オーバーレブ損傷係数',
    unitUi: '係数',
    unitFile: '係数',
    schemaDecimals: 3,
    hardMin: 0,
    softMin: 0,
    softMax: 50,
    tooltipJa: 'オーバーレブ時のエンジンダメージ蓄積速度係数です。',
  },
  {
    id: 'dt.gear_r',
    tab: 'powertrain',
    group: 'ギア比・ファイナル',
    mode: 'easy',
    file: 'drivetrain.ini',
    resolveSection: () => 'GEARS',
    key: 'GEAR_R',
    kind: 'number',
    labelJa: 'リバースギア比 (GEAR_R)',
    unitUi: '比',
    unitFile: '比',
    schemaDecimals: 3,
    hardMax: 0,
    hardMaxExclusive: true,
    softMin: -6,
    softMax: -0.5,
    tooltipJa: '後退ギア比です。AC では必ず負の値（例: -3.200）を指定します。',
  },
  {
    id: 'dt.gear_n',
    tab: 'powertrain',
    group: 'ギア比・ファイナル',
    mode: 'easy',
    file: 'drivetrain.ini',
    resolveSection: () => 'GEARS',
    key: 'GEAR_1',
    resolveKey: (ctx) => {
      const dtDoc = ctx.parsedInis.get('drivetrain.ini');
      const gears = dtDoc?.activeEntries.get('GEARS');
      if (!gears) return [];
      const countRaw = gears.get('COUNT')?.rawValue;
      const countNum = countRaw !== undefined ? parseStrictNumber(countRaw) : null;
      if (countNum !== null && Number.isInteger(countNum) && countNum >= 1) {
        return Array.from({ length: countNum }, (_, i) => `GEAR_${i + 1}`);
      }
      return Array.from(gears.keys())
        .filter((k) => /^GEAR_[1-9]\d*$/.test(k))
        .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)));
    },
    kind: 'number',
    labelJa: '前進ギア比',
    unitUi: '比',
    unitFile: '比',
    schemaDecimals: 3,
    hardMin: 0,
    hardMinExclusive: true,
    softMin: 0.5,
    softMax: 6.0,
    tooltipJa: '各前進段の変速比です（正の値）。',
  },
  {
    id: 'dt.final',
    tab: 'powertrain',
    group: 'ギア比・ファイナル',
    mode: 'easy',
    file: 'drivetrain.ini',
    resolveSection: () => 'GEARS',
    key: 'FINAL',
    kind: 'number',
    labelJa: 'ファイナルギア比（最終減速比）',
    unitUi: '比',
    unitFile: '比',
    schemaDecimals: 3,
    sliderMin: 2.0,
    sliderMax: 8.0,
    step: 0.05,
    hardMin: 0,
    hardMinExclusive: true,
    softMin: 1.5,
    softMax: 12.0,
    tooltipJa: '一次減速比×スプロケット比などの最終減速比です。大きいほど加速重視・最高速低下になります。',
    cautionJa: 'setup.ini や ratios.rto が存在する車両では、ゲーム内セットアップ側が優先上書きされる場合があります。',
  },
  {
    id: 'dt.diff_power',
    tab: 'powertrain',
    group: 'デファレンシャル (LSD)',
    mode: 'easy',
    file: 'drivetrain.ini',
    resolveSection: () => 'DIFFERENTIAL',
    key: 'POWER',
    kind: 'number',
    labelJa: 'デフ ロック率（加速側）',
    unitUi: '%',
    unitFile: 'ratio',
    toUi: ratioToPct,
    toFile: pctToRatio,
    schemaDecimals: 3,
    sliderMin: 0,
    sliderMax: 100,
    step: 1,
    hardMin: 0,
    hardMax: 1,
    softMin: 0,
    softMax: 1,
    tooltipJa: '加速時（駆動トルク印加時）の LSD ロック率（0〜100%）です。',
  },
  {
    id: 'dt.diff_coast',
    tab: 'powertrain',
    group: 'デファレンシャル (LSD)',
    mode: 'easy',
    file: 'drivetrain.ini',
    resolveSection: () => 'DIFFERENTIAL',
    key: 'COAST',
    kind: 'number',
    labelJa: 'デフ ロック率（減速側）',
    unitUi: '%',
    unitFile: 'ratio',
    toUi: ratioToPct,
    toFile: pctToRatio,
    schemaDecimals: 3,
    sliderMin: 0,
    sliderMax: 100,
    step: 1,
    hardMin: 0,
    hardMax: 1,
    softMin: 0,
    softMax: 1,
    tooltipJa: '減速時（アクセルオフ時）の LSD ロック率（0〜100%）です。',
  },
  {
    id: 'dt.diff_preload',
    tab: 'powertrain',
    group: 'デファレンシャル (LSD)',
    mode: 'easy',
    file: 'drivetrain.ini',
    resolveSection: () => 'DIFFERENTIAL',
    key: 'PRELOAD',
    kind: 'number',
    labelJa: 'デフ プリロード',
    unitUi: 'Nm相当',
    unitFile: 'Nm相当',
    schemaDecimals: 2,
    sliderMin: 0,
    sliderMax: 100,
    step: 1,
    hardMin: 0,
    softMin: 0,
    softMax: 200,
    tooltipJa: '無負荷時でも左右輪間に発生する初期差動制限トルクです。',
  },
  {
    id: 'dt.traction',
    tab: 'powertrain',
    group: '駆動方式・ミッション詳細',
    mode: 'detail',
    file: 'drivetrain.ini',
    resolveSection: () => 'TRACTION',
    key: 'TYPE',
    kind: 'enum',
    labelJa: '駆動方式',
    unitUi: '',
    unitFile: '',
    schemaDecimals: 0,
    enumOptions: [
      { value: 'RWD', labelJa: 'RWD（後輪駆動）' },
      { value: 'FWD', labelJa: 'FWD（前輪駆動）' },
      { value: 'AWD', labelJa: 'AWD（四輪駆動）' },
      { value: 'AWD2', labelJa: 'AWD2（新モデル四輪駆動）' },
    ],
    tooltipJa: '車両の駆動レイアウトです。FSAE ICV では通常 RWD を使用します。',
  },
  {
    id: 'dt.up_time',
    tab: 'powertrain',
    group: '駆動方式・ミッション詳細',
    mode: 'detail',
    file: 'drivetrain.ini',
    resolveSection: () => 'GEARBOX',
    key: 'CHANGE_UP_TIME',
    kind: 'integer',
    labelJa: 'シフトアップ所要時間',
    unitUi: 'ms',
    unitFile: 'ms',
    schemaDecimals: 0,
    hardMin: 0,
    softMin: 0,
    softMax: 500,
    tooltipJa: 'シフトアップ時に駆動が途切れる時間（ミリ秒）です。',
  },
  {
    id: 'dt.dn_time',
    tab: 'powertrain',
    group: '駆動方式・ミッション詳細',
    mode: 'detail',
    file: 'drivetrain.ini',
    resolveSection: () => 'GEARBOX',
    key: 'CHANGE_DN_TIME',
    kind: 'integer',
    labelJa: 'シフトダウン所要時間',
    unitUi: 'ms',
    unitFile: 'ms',
    schemaDecimals: 0,
    hardMin: 0,
    softMin: 0,
    softMax: 500,
    tooltipJa: 'シフトダウンにかかる時間（ミリ秒）です。',
  },
  {
    id: 'dt.cutoff',
    tab: 'powertrain',
    group: '駆動方式・ミッション詳細',
    mode: 'detail',
    file: 'drivetrain.ini',
    resolveSection: () => 'GEARBOX',
    key: 'AUTO_CUTOFF_TIME',
    kind: 'integer',
    labelJa: 'シフト時点火カット時間',
    unitUi: 'ms',
    unitFile: 'ms',
    schemaDecimals: 0,
    hardMin: 0,
    softMin: 0,
    softMax: 500,
    tooltipJa: 'シフトアップ時の自動スロットル／点火カット時間（ミリ秒）です。',
  },
  {
    id: 'dt.shifter',
    tab: 'powertrain',
    group: '駆動方式・ミッション詳細',
    mode: 'detail',
    file: 'drivetrain.ini',
    resolveSection: () => 'GEARBOX',
    key: 'SUPPORTS_SHIFTER',
    kind: 'boolean01',
    labelJa: 'H パターンシフター対応',
    unitUi: '',
    unitFile: '',
    schemaDecimals: 0,
    tooltipJa: 'ON(1) で H パターンシフター使用可能、OFF(0) でパドル／シーケンシャル専用となります。',
  },
  {
    id: 'dt.gb_inertia',
    tab: 'powertrain',
    group: '駆動方式・ミッション詳細',
    mode: 'detail',
    file: 'drivetrain.ini',
    resolveSection: () => 'GEARBOX',
    key: 'INERTIA',
    kind: 'number',
    labelJa: 'ギアボックス回転慣性',
    unitUi: '係数',
    unitFile: '係数',
    schemaDecimals: 4,
    hardMin: 0,
    softMin: 0,
    softMax: 0.2,
    tooltipJa: 'トランスミッション内部の等価回転慣性です。',
  },
  {
    id: 'dt.clutch_tq',
    tab: 'powertrain',
    group: '駆動方式・ミッション詳細',
    mode: 'detail',
    file: 'drivetrain.ini',
    resolveSection: () => 'CLUTCH',
    key: 'MAX_TORQUE',
    kind: 'number',
    labelJa: 'クラッチ最大伝達トルク',
    unitUi: 'Nm',
    unitFile: 'Nm',
    schemaDecimals: 1,
    hardMin: 0,
    hardMinExclusive: true,
    softMin: 50,
    softMax: 2000,
    tooltipJa: 'クラッチが滑らずに伝達できる最大トルクです。',
  },
  {
    id: 'dt.as_up',
    tab: 'powertrain',
    group: 'オートシフター・保護（詳細）',
    mode: 'detail',
    file: 'drivetrain.ini',
    resolveSection: () => 'AUTO_SHIFTER',
    key: 'UP',
    kind: 'integer',
    labelJa: 'オートシフトアップ回転数',
    unitUi: 'rpm',
    unitFile: 'rpm',
    schemaDecimals: 0,
    hardMin: 0,
    softMin: 1000,
    softMax: 18000,
    tooltipJa: '自動変速アシスト ON 時のシフトアップ回転数です。',
  },
  {
    id: 'dt.as_dn',
    tab: 'powertrain',
    group: 'オートシフター・保護（詳細）',
    mode: 'detail',
    file: 'drivetrain.ini',
    resolveSection: () => 'AUTO_SHIFTER',
    key: 'DOWN',
    kind: 'integer',
    labelJa: 'オートシフトダウン回転数',
    unitUi: 'rpm',
    unitFile: 'rpm',
    schemaDecimals: 0,
    hardMin: 0,
    softMin: 1000,
    softMax: 18000,
    tooltipJa: '自動変速アシスト ON 時のシフトダウン回転数です。',
  },
  {
    id: 'dt.dsp_active',
    tab: 'powertrain',
    group: 'オートシフター・保護（詳細）',
    mode: 'detail',
    file: 'drivetrain.ini',
    resolveSection: () => 'DOWNSHIFT_PROTECTION',
    key: 'ACTIVE',
    kind: 'boolean01',
    labelJa: 'ダウンシフト保護 有効',
    unitUi: '',
    unitFile: '',
    schemaDecimals: 0,
    tooltipJa: 'オーバーレブを招く早すぎるシフトダウンを自動的にブロックする機能の ON/OFF です。',
  },
  {
    id: 'dt.dsp_overrev',
    tab: 'powertrain',
    group: 'オートシフター・保護（詳細）',
    mode: 'detail',
    file: 'drivetrain.ini',
    resolveSection: () => 'DOWNSHIFT_PROTECTION',
    key: 'OVERREV',
    kind: 'integer',
    labelJa: 'ダウンシフト保護 許容オーバーレブ',
    unitUi: 'rpm',
    unitFile: 'rpm',
    schemaDecimals: 0,
    hardMin: 0,
    softMin: 0,
    softMax: 2000,
    tooltipJa: 'ダウンシフト保護が介入するまでの許容回転数余裕（rpm）です。',
  },

  // =========================================================================
  // Tab 4: Tyres / Brakes
  // =========================================================================
  ...buildTyreAxleDefs('FRONT'),
  ...buildTyreAxleDefs('REAR'),
  {
    id: 'brk.max_torque',
    tab: 'tyreBrake',
    group: 'ブレーキシステム',
    mode: 'easy',
    file: 'brakes.ini',
    resolveSection: () => 'DATA',
    key: 'MAX_TORQUE',
    kind: 'number',
    labelJa: '最大ブレーキトルク',
    unitUi: 'Nm',
    unitFile: 'Nm',
    schemaDecimals: 1,
    sliderMin: 200,
    sliderMax: 3000,
    step: 10,
    hardMin: 0,
    hardMinExclusive: true,
    softMin: 100,
    softMax: 5000,
    tooltipJa: 'ペダル 100% 踏込時の全輪合計最大制動トルク（Nm）です。',
  },
  {
    id: 'brk.front_share',
    tab: 'tyreBrake',
    group: 'ブレーキシステム',
    mode: 'easy',
    file: 'brakes.ini',
    resolveSection: () => 'DATA',
    key: 'FRONT_SHARE',
    kind: 'number',
    labelJa: 'ブレーキ前後配分（フロント側 %）',
    unitUi: '%',
    unitFile: 'ratio',
    toUi: ratioToPct,
    toFile: pctToRatio,
    schemaDecimals: 4,
    sliderMin: 40,
    sliderMax: 85,
    step: 0.5,
    hardMin: 0,
    hardMax: 1,
    softMin: 0.3,
    softMax: 0.9,
    tooltipJa: 'フロント側に配分される制動力の割合（%）です。リア側配分は 100% − フロント% になります。',
  },
  {
    id: 'brk.cockpit_adj',
    tab: 'tyreBrake',
    group: 'ブレーキシステム',
    mode: 'easy',
    file: 'brakes.ini',
    resolveSection: () => 'DATA',
    key: 'COCKPIT_ADJUSTABLE',
    kind: 'boolean01',
    labelJa: '走行中ブレーキバランス調整可能',
    unitUi: '',
    unitFile: '',
    schemaDecimals: 0,
    tooltipJa: 'ON(1) にすると走行中コクピットからブレーキバイアスを変更できます。',
  },
  {
    id: 'brk.adj_step',
    tab: 'tyreBrake',
    group: 'ブレーキシステム',
    mode: 'easy',
    file: 'brakes.ini',
    resolveSection: () => 'DATA',
    key: 'ADJUST_STEP',
    kind: 'number',
    labelJa: 'ブレーキバランス調整ステップ',
    unitUi: 'step',
    unitFile: 'step',
    schemaDecimals: 2,
    sliderMin: 0.1,
    sliderMax: 2.0,
    step: 0.1,
    hardMin: 0,
    softMin: 0.1,
    softMax: 5.0,
    tooltipJa: '走行中のブレーキバイアス調整 1 クリックあたりの変化量です。',
  },
  {
    id: 'brk.handbrake',
    tab: 'tyreBrake',
    group: 'ブレーキシステム',
    mode: 'detail',
    file: 'brakes.ini',
    resolveSection: () => 'DATA',
    key: 'HANDBRAKE_TORQUE',
    kind: 'number',
    labelJa: 'ハンドブレーキトルク',
    unitUi: 'Nm',
    unitFile: 'Nm',
    schemaDecimals: 1,
    hardMin: 0,
    softMin: 0,
    softMax: 3000,
    tooltipJa: 'サイドブレーキ（ハンドブレーキ）作動時の後輪制動トルクです（非装備車は 0）。',
  },
];

export const PARAM_DEF_BY_ID: ReadonlyMap<string, ParamDef> = new Map(
  PARAM_DEFS.map((d) => [d.id, d])
);

/**
 * Matches a concrete (file, section, key) target against the declarative ParamDef catalog.
 * Returns null if the target is not an editable whitelisted parameter (e.g. [HEADER] VERSION or GEARS.COUNT).
 */
export function matchParamDefForTarget(
  file: string,
  section: string,
  key: string,
  parsedInis: Map<string, IniParsedDocument>
): ParamDef | null {
  // Explicit exclusion: GEARS.COUNT is exclusively managed via gearsOverride
  if (file === 'drivetrain.ini' && section === 'GEARS' && key === 'COUNT') {
    return null;
  }

  // Dynamic forward gears: GEAR_1..N
  if (file === 'drivetrain.ini' && section === 'GEARS' && /^GEAR_[1-9]\d*$/.test(key)) {
    return PARAM_DEF_BY_ID.get('dt.gear_n') ?? null;
  }

  // Dynamic tyre compounds: FRONT, REAR, FRONT_n, REAR_n
  if (file === 'tyres.ini') {
    const frontMatch = section === 'FRONT' ? 0 : /^FRONT_([1-9]\d*)$/.exec(section) ? Number(section.slice(6)) : -1;
    const rearMatch = section === 'REAR' ? 0 : /^REAR_([1-9]\d*)$/.exec(section) ? Number(section.slice(5)) : -1;
    if (frontMatch >= 0) {
      const ctx: ParamContext = { parsedInis, selectedCompoundIndex: frontMatch };
      for (const def of PARAM_DEFS) {
        if (def.file === 'tyres.ini' && def.key === key && def.resolveSection(ctx) === section) {
          return def;
        }
      }
      return null;
    }
    if (rearMatch >= 0) {
      const ctx: ParamContext = { parsedInis, selectedCompoundIndex: rearMatch };
      for (const def of PARAM_DEFS) {
        if (def.file === 'tyres.ini' && def.key === key && def.resolveSection(ctx) === section) {
          return def;
        }
      }
      return null;
    }
    return null;
  }

  const ctx: ParamContext = { parsedInis, selectedCompoundIndex: 0 };
  for (const def of PARAM_DEFS) {
    if (def.file !== file) continue;
    if (def.id === 'dt.gear_n') continue;
    if (def.key !== key) continue;
    if (def.resolveSection(ctx) === section) {
      return def;
    }
  }
  return null;
}

export interface UiInputConversionResult {
  /** Whether the converted value is effectively unchanged from the original file value */
  isNoOp: boolean;
  /** File-unit formatted string to store in FilePatches (null when isNoOp === true) */
  patchValue: string | null;
  /** Effective file-unit numeric value if numeric, else null */
  effectiveFileNumber: number | null;
  /** Formatted UI display string to sync back into input field (e.g. rounded integer on No-Op) */
  appliedUiDisplay: string;
  /** Whether input could be parsed according to ParamDef.kind */
  parseValid: boolean;
}

/**
 * Formats a file-unit numeric value for UI display using the parameter's unit conversion.
 */
export function formatFileNumberForUi(
  def: ParamDef,
  fileNum: number,
  origRaw?: string
): string {
  const uiVal = def.toUi ? def.toUi(fileNum) : fileNum;
  const origDecimals = origRaw !== undefined ? countSignificantDecimals(origRaw) : 0;
  let uiDecimals = Math.max(origDecimals, def.schemaDecimals);
  // Adjust UI decimal places cleanly for common scaling factors
  if (def.unitUi === 'mm' && def.unitFile === 'm') {
    uiDecimals = Math.max(0, uiDecimals - 3);
  } else if (def.unitUi === '%' && def.unitFile === 'ratio') {
    uiDecimals = Math.max(0, uiDecimals - 2);
  } else if (def.unitUi === 'N/mm' && def.unitFile === 'N/m') {
    uiDecimals = Math.max(origDecimals, def.schemaDecimals) + 3;
  }
  return formatDecimal(uiVal, Math.min(uiDecimals, 8));
}

/**
 * Converts a user's UI input string into a file-unit patch string with schemaDecimals rounding
 * and FR-02-1 No-Op detection.
 */
export function convertUiInputToFilePatch(
  def: ParamDef,
  origRaw: string,
  uiInputRaw: string
): UiInputConversionResult {
  if (def.kind === 'string') {
    const trimmed = trimAcWhitespace(uiInputRaw);
    const origTrimmed = trimAcWhitespace(origRaw);
    const isNoOp = trimmed === origTrimmed;
    return {
      isNoOp,
      patchValue: isNoOp ? null : trimmed,
      effectiveFileNumber: null,
      appliedUiDisplay: trimmed,
      parseValid: true,
    };
  }

  if (def.kind === 'boolean01') {
    const trimmed = trimAcWhitespace(uiInputRaw);
    const normalized = trimmed === '1' || trimmed.toLowerCase() === 'true' ? '1' : '0';
    const origNorm = trimAcWhitespace(origRaw);
    const isNoOp = normalized === origNorm;
    return {
      isNoOp,
      patchValue: isNoOp ? null : normalized,
      effectiveFileNumber: normalized === '1' ? 1 : 0,
      appliedUiDisplay: normalized,
      parseValid: trimmed === '0' || trimmed === '1' || trimmed === 'true' || trimmed === 'false',
    };
  }

  if (def.kind === 'enum') {
    const trimmed = trimAcWhitespace(uiInputRaw);
    const origTrimmed = trimAcWhitespace(origRaw);
    const isNoOp = trimmed === origTrimmed;
    const valid = def.enumOptions ? def.enumOptions.some((o) => o.value === trimmed) : true;
    return {
      isNoOp,
      patchValue: isNoOp ? null : trimmed,
      effectiveFileNumber: null,
      appliedUiDisplay: trimmed,
      parseValid: valid,
    };
  }

  // Numeric kinds: 'number', 'integer', or a single component of 'vector3'
  const trimmed = trimAcWhitespace(uiInputRaw);
  const parsedUi = parseStrictNumber(trimmed);
  if (parsedUi === null) {
    // Store invalid string so validator catches it as a user-edit error
    return {
      isNoOp: false,
      patchValue: trimmed,
      effectiveFileNumber: null,
      appliedUiDisplay: uiInputRaw,
      parseValid: false,
    };
  }

  const origNum = parseStrictNumber(origRaw);
  const origDecimals = countSignificantDecimals(origRaw);
  const fileValRaw = def.toFile ? def.toFile(parsedUi) : parsedUi;

  if (!Number.isFinite(fileValRaw) || Math.abs(fileValRaw) >= MAX_ABS_NUMERIC_VALUE) {
    return {
      isNoOp: false,
      patchValue: trimmed,
      effectiveFileNumber: null,
      appliedUiDisplay: uiInputRaw,
      parseValid: false,
    };
  }

  // Design §4.2: If kind === 'integer' and base file originally had a fractional value (e.g. 12000.5),
  // edit as number-equivalent instead of forcing integer rounding.
  const treatAsInteger =
    def.kind === 'integer' && (origNum === null || Number.isInteger(origNum));

  const targetVal = treatAsInteger ? Math.round(fileValRaw) : fileValRaw;
  const digits = treatAsInteger
    ? 0
    : Math.max(origDecimals, def.schemaDecimals);

  const formattedNext = formatDecimal(targetVal, digits);
  const formattedOrig =
    origNum !== null ? formatDecimal(origNum, digits) : trimAcWhitespace(origRaw);

  const isNoOp = formattedNext === formattedOrig;
  const effectiveNum = Number(formattedNext);
  const appliedUiDisplay = formatFileNumberForUi(def, effectiveNum, origRaw);

  return {
    isNoOp,
    patchValue: isNoOp ? null : formattedNext,
    effectiveFileNumber: effectiveNum,
    appliedUiDisplay,
    parseValid: true,
  };
}

export interface ParamEditabilityResult {
  editable: boolean;
  reasonJa?: string;
  doc?: IniParsedDocument;
  section?: string;
  span?: IniKeySpan;
}

/**
 * Shared editability predicate (Part B Rec #5) reused across ParamField, Vector3Field,
 * and calculator helper buttons (MOI / Coil x MR^2).
 */
export function evaluateParamEditability(
  def: ParamDef,
  ctx: ParamContext,
  keyOverride?: string
): ParamEditabilityResult {
  const doc = ctx.parsedInis.get(def.file);
  if (!doc) {
    return {
      editable: false,
      reasonJa: `${def.file} がデータ内に存在しないため編集対象外です。`,
    };
  }
  if (doc.decoded.encoding === 'unsupported') {
    return {
      editable: false,
      doc,
      reasonJa: `${def.file} は未対応文字コードのため編集対象外です。`,
    };
  }
  if (def.isEnabled) {
    const check = def.isEnabled(ctx);
    if (!check.enabled) {
      return {
        editable: false,
        doc,
        reasonJa: check.reasonJa ?? '現在の車両構成では編集対象外です。',
      };
    }
  }
  const section = def.resolveSection(ctx);
  if (!section) {
    return {
      editable: false,
      doc,
      reasonJa: '未定義（元ファイルに存在しないため編集対象外）',
    };
  }
  const keyName = keyOverride ?? def.key;
  const span = doc.activeEntries.get(section)?.get(keyName);
  if (!span) {
    return {
      editable: false,
      doc,
      section,
      reasonJa: '未定義（元ファイルに存在しないため編集対象外）',
    };
  }
  if (def.kind === 'vector3' && !span.vectorParts) {
    return {
      editable: false,
      doc,
      section,
      span,
      reasonJa: '未定義または 3 成分ベクトルとして解析できないため編集対象外です。',
    };
  }
  if (
    (def.kind === 'number' || def.kind === 'integer') &&
    parseStrictNumber(span.rawValue) === null
  ) {
    return {
      editable: false,
      doc,
      section,
      span,
      reasonJa: `元ファイルの値 ("${span.rawValue}") が数値ではないため編集対象外です。`,
    };
  }
  return { editable: true, doc, section, span };
}

/**
 * Resolves the effective raw string of an INI key given parsed base document and optional patch.
 */
export function getEffectiveIniRawValue(
  span: IniKeySpan | undefined,
  patch: IniFieldPatch | undefined
): string | undefined {
  if (!span) return undefined;
  if (patch === undefined) return span.rawValue;
  if (typeof patch === 'string') return patch;
  if (!span.vectorParts) return span.rawValue;
  const parts = [0, 1, 2].map((idx) => patch.parts[idx] ?? span.vectorParts![idx].raw);
  return parts.join(',');
}
