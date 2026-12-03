import { useState } from 'react';
import { Calculator, ChevronRight } from 'lucide-react';
import { parseStrictNumber } from '../../core/codec';
import type { WishboneCoordInput } from '../../core/chartGeometry';
import {
  calcAxleSuspensionMetrics,
  coilToWheelRateNPerMm,
  readEffectiveIniNumber,
  type AxleSuspensionMetrics,
} from '../../core/physics';
import {
  PARAM_DEF_BY_ID,
  convertUiInputToFilePatch,
  evaluateParamEditability,
  getDefaultCompoundIndex,
  getEffectiveIniRawValue,
  isSuspensionDwb,
} from '../../core/schema';
import { useWorkspaceDispatch, useWorkspaceState } from '../../state/WorkspaceContext';
import { WishboneFrontViewSvg } from '../charts/WishboneFrontViewSvg';
import { ParamField } from '../common/ParamField';
import { Vector3Field } from '../common/Vector3Field';

const HEAVE_SUFFIXES = [
  'rod',
  'spring',
  'prog',
  'bs_rate',
  'bs_up',
  'bs_dn',
  'packer',
  'damp_bump',
  'damp_fast_bump',
  'thresh_bump',
  'damp_rebound',
  'damp_fast_rebound',
  'thresh_rebound',
] as const;

const WB_SUFFIXES = [
  'wb_car_tf',
  'wb_car_tr',
  'wb_car_bf',
  'wb_car_br',
  'wb_tyre_t',
  'wb_tyre_b',
  'wb_car_st',
  'wb_tyre_st',
] as const;

function MetricsPanel({
  title,
  metrics,
  testId,
}: {
  title: string;
  metrics: AxleSuspensionMetrics;
  testId: string;
}) {
  return (
    <div data-testid={testId} className="wb-sheet overflow-hidden text-xs">
      <div className="wb-sheet-header">
        <h3 className="text-sm font-bold text-[var(--wb-text)]">{title}</h3>
      </div>
      <dl className="grid grid-cols-2 divide-x divide-y divide-[var(--wb-border-subtle)] sm:grid-cols-4 sm:divide-y-0">
        <div className="p-3">
          <dt className="text-xs text-[var(--wb-text-muted)]">片輪ばね上質量</dt>
          <dd className="mt-1 font-mono text-sm font-bold tabular-nums text-[var(--wb-text)]">
            {metrics.sprungMassKg !== null ? `${metrics.sprungMassKg.toFixed(1)} kg` : '計算不可'}
          </dd>
        </div>
        <div className="bg-[var(--wb-accent-subtle)]/55 p-3">
          <dt className="text-xs font-medium text-[var(--wb-accent)]">
            固有振動数（バネ / タイヤ込）
          </dt>
          <dd
            className="mt-1 font-mono text-sm font-bold tabular-nums text-[var(--wb-accent)]"
            data-testid={`${testId}-freq`}
          >
            {metrics.cornerFreqSpringHz !== null
              ? `${metrics.cornerFreqSpringHz.toFixed(2)} Hz`
              : '計算不可'}
            {metrics.cornerFreqRideHz !== null && (
              <span className="ml-1 text-xs font-semibold text-[var(--wb-text-secondary)]">
                / {metrics.cornerFreqRideHz.toFixed(2)} Hz
              </span>
            )}
          </dd>
        </div>
        <div className="p-3">
          <dt className="text-xs text-[var(--wb-text-muted)]">バンプ減衰比 ζ</dt>
          <dd
            className="mt-1 font-mono text-sm font-bold tabular-nums text-[var(--wb-text)]"
            data-testid={`${testId}-zeta-bump`}
          >
            {metrics.zetaBump !== null ? metrics.zetaBump.toFixed(2) : '計算不可'}
          </dd>
          {metrics.isHeaveDamperSharedBump && (
            <p className="mt-0.5 text-xs text-[var(--wb-warn)]">ヒーブ分担 (0)</p>
          )}
        </div>
        <div className="p-3">
          <dt className="text-xs text-[var(--wb-text-muted)]">リバウンド減衰比 ζ</dt>
          <dd
            className="mt-1 font-mono text-sm font-bold tabular-nums text-[var(--wb-text)]"
            data-testid={`${testId}-zeta-rebound`}
          >
            {metrics.zetaRebound !== null ? metrics.zetaRebound.toFixed(2) : '計算不可'}
          </dd>
          {metrics.isHeaveDamperSharedRebound && (
            <p className="mt-0.5 text-xs text-[var(--wb-warn)]">ヒーブ分担 (0)</p>
          )}
        </div>
      </dl>

      {metrics.heaveRef && (
        <div className="border-t border-[var(--wb-border-subtle)] bg-[var(--wb-surface-subtle)] px-3.5 py-2.5 text-xs text-[var(--wb-text-secondary)]">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="font-semibold text-[var(--wb-text)]">ヒーブ合成参考値</span>
            <div className="flex flex-wrap gap-3 font-mono tabular-nums text-[var(--wb-text)]">
              <span>
                f:{' '}
                {metrics.heaveRef.freqSpringHz !== null
                  ? `${metrics.heaveRef.freqSpringHz.toFixed(2)} Hz`
                  : '—'}
                {metrics.heaveRef.freqRideHz !== null
                  ? ` (タイヤ込 ${metrics.heaveRef.freqRideHz.toFixed(2)} Hz)`
                  : ''}
              </span>
              <span>
                ζ_bump:{' '}
                {metrics.heaveRef.zetaBump !== null ? metrics.heaveRef.zetaBump.toFixed(2) : '—'}
              </span>
              <span>
                ζ_rebound:{' '}
                {metrics.heaveRef.zetaRebound !== null
                  ? metrics.heaveRef.zetaRebound.toFixed(2)
                  : '—'}
              </span>
            </div>
          </div>
          <p className="mt-1 text-xs text-[var(--wb-text-muted)]">
            ※左右合算ホイール基準の目安（k_eff = k_corner + k_heave/2）。ロール固有振動数は対象外。
          </p>
        </div>
      )}
    </div>
  );
}

export function SuspensionTab() {
  const state = useWorkspaceState();
  const dispatch = useWorkspaceDispatch();
  const isDetail = state.editMode === 'detail';

  const suspDoc = state.parsedInis.get('suspensions.ini');
  const hasHeaveFront = Boolean(suspDoc?.activeEntries.has('HEAVE_FRONT'));
  const hasHeaveRear = Boolean(suspDoc?.activeEntries.has('HEAVE_REAR'));
  const isFrontDwb = isSuspensionDwb(suspDoc, 'FRONT');
  const isRearDwb = isSuspensionDwb(suspDoc, 'REAR');

  const [coilRateInput, setCoilRateInput] = useState('50');
  const [coilUnit, setCoilUnit] = useState<'N/mm' | 'lb/in'>('N/mm');
  const [motionRatioInput, setMotionRatioInput] = useState('0.85');

  const coilVal = parseStrictNumber(coilRateInput);
  const mrVal = parseStrictNumber(motionRatioInput);
  const calcWheelRateNmm =
    coilVal !== null && mrVal !== null ? coilToWheelRateNPerMm(coilVal, coilUnit, mrVal) : null;

  const paramCtx = {
    parsedInis: state.parsedInis,
    selectedCompoundIndex: state.selectedCompoundIndex,
  };
  const frontSpringDef = PARAM_DEF_BY_ID.get('susp.f_spring')!;
  const rearSpringDef = PARAM_DEF_BY_ID.get('susp.r_spring')!;
  const frontSpringEditability = evaluateParamEditability(frontSpringDef, paramCtx);
  const rearSpringEditability = evaluateParamEditability(rearSpringDef, paramCtx);
  const canApplyFrontSpring = frontSpringEditability.editable;
  const canApplyRearSpring = rearSpringEditability.editable;

  const applyWheelRate = (axle: 'FRONT' | 'REAR') => {
    const ed = axle === 'FRONT' ? frontSpringEditability : rearSpringEditability;
    const def = axle === 'FRONT' ? frontSpringDef : rearSpringDef;
    if (calcWheelRateNmm === null || !ed.editable || !ed.span || !ed.section) return;
    const conv = convertUiInputToFilePatch(def, ed.span.rawValue, String(calcWheelRateNmm));
    dispatch({
      type: 'SET_INI_SCALAR',
      file: 'suspensions.ini',
      section: ed.section,
      key: 'SPRING_RATE',
      patchValue: conv.isNoOp ? null : conv.patchValue,
    });
  };

  const totalMass = readEffectiveIniNumber(
    state.parsedInis,
    state.filePatches.iniValues,
    'car.ini',
    'BASIC',
    'TOTALMASS'
  );
  const cgLoc = readEffectiveIniNumber(
    state.parsedInis,
    state.filePatches.iniValues,
    'suspensions.ini',
    'BASIC',
    'CG_LOCATION'
  );
  const defComp = getDefaultCompoundIndex(state.parsedInis.get('tyres.ini'));
  const tyreFSec = defComp === 0 ? 'FRONT' : `FRONT_${defComp}`;
  const tyreRSec = defComp === 0 ? 'REAR' : `REAR_${defComp}`;

  const readSusp = (sec: string, key: string) =>
    readEffectiveIniNumber(state.parsedInis, state.filePatches.iniValues, 'suspensions.ini', sec, key);

  const frontMetrics = calcAxleSuspensionMetrics({
    totalMassKg: totalMass,
    axleWeightRatio: cgLoc,
    hubMassKg: readSusp('FRONT', 'HUB_MASS'),
    wheelSpringRateNPerM: readSusp('FRONT', 'SPRING_RATE'),
    tyreRateNPerM: readEffectiveIniNumber(
      state.parsedInis,
      state.filePatches.iniValues,
      'tyres.ini',
      tyreFSec,
      'RATE'
    ),
    dampBump: readSusp('FRONT', 'DAMP_BUMP'),
    dampRebound: readSusp('FRONT', 'DAMP_REBOUND'),
    heave: hasHeaveFront
      ? {
          springRateNPerM: readSusp('HEAVE_FRONT', 'SPRING_RATE'),
          dampBump: readSusp('HEAVE_FRONT', 'DAMP_BUMP'),
          dampRebound: readSusp('HEAVE_FRONT', 'DAMP_REBOUND'),
        }
      : undefined,
  });

  const rearMetrics = calcAxleSuspensionMetrics({
    totalMassKg: totalMass,
    axleWeightRatio: cgLoc !== null ? 1 - cgLoc : null,
    hubMassKg: readSusp('REAR', 'HUB_MASS'),
    wheelSpringRateNPerM: readSusp('REAR', 'SPRING_RATE'),
    tyreRateNPerM: readEffectiveIniNumber(
      state.parsedInis,
      state.filePatches.iniValues,
      'tyres.ini',
      tyreRSec,
      'RATE'
    ),
    dampBump: readSusp('REAR', 'DAMP_BUMP'),
    dampRebound: readSusp('REAR', 'DAMP_REBOUND'),
    heave: hasHeaveRear
      ? {
          springRateNPerM: readSusp('HEAVE_REAR', 'SPRING_RATE'),
          dampBump: readSusp('HEAVE_REAR', 'DAMP_BUMP'),
          dampRebound: readSusp('HEAVE_REAR', 'DAMP_REBOUND'),
        }
      : undefined,
  });

  const readVec3 = (axle: 'FRONT' | 'REAR', key: string): [number, number, number] | null => {
    const span = suspDoc?.activeEntries.get(axle)?.get(key);
    const raw = getEffectiveIniRawValue(
      span,
      state.filePatches.iniValues['suspensions.ini']?.[axle]?.[key]
    );
    if (!raw) return null;
    const nums = raw.split(',').map((s) => parseStrictNumber(s.trim()));
    if (nums.length !== 3 || nums[0] === null || nums[1] === null || nums[2] === null) return null;
    return [nums[0], nums[1], nums[2]];
  };

  const buildWbCoords = (axle: 'FRONT' | 'REAR'): WishboneCoordInput | null => {
    const ctf = readVec3(axle, 'WBCAR_TOP_FRONT');
    const ctr = readVec3(axle, 'WBCAR_TOP_REAR');
    const cbf = readVec3(axle, 'WBCAR_BOTTOM_FRONT');
    const cbr = readVec3(axle, 'WBCAR_BOTTOM_REAR');
    const tt = readVec3(axle, 'WBTYRE_TOP');
    const tb = readVec3(axle, 'WBTYRE_BOTTOM');
    if (!ctf || !ctr || !cbf || !cbr || !tt || !tb) return null;
    return {
      carTopFront: ctf,
      carTopRear: ctr,
      carBottomFront: cbf,
      carBottomRear: cbr,
      tyreTop: tt,
      tyreBottom: tb,
      carSteer: readVec3(axle, 'WBCAR_STEER') ?? undefined,
      tyreSteer: readVec3(axle, 'WBTYRE_STEER') ?? undefined,
    };
  };

  const frontWbCoords = isFrontDwb ? buildWbCoords('FRONT') : null;
  const rearWbCoords = isRearDwb ? buildWbCoords('REAR') : null;

  return (
    <div className="space-y-6">
      {/* Live Suspension Instrumentation Strip */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <MetricsPanel title="フロント サスペンション指標" metrics={frontMetrics} testId="susp-metrics-front" />
        <MetricsPanel title="リア サスペンション指標" metrics={rearMetrics} testId="susp-metrics-rear" />
      </div>

      {/* Progressive Disclosure: Coil Spring x Motion Ratio^2 Calculator */}
      <details className="wb-disclosure wb-sheet group text-xs">
        <summary className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 font-semibold text-[var(--wb-text)]">
          <span className="inline-flex items-center gap-2">
            <ChevronRight
              className="h-4 w-4 text-[var(--wb-text-muted)] transition-transform group-open:rotate-90"
              aria-hidden="true"
            />
            <Calculator className="h-4 w-4 text-[var(--wb-accent)]" aria-hidden="true" />
            コイルバネ定数 × モーションレシオ² からホイールレートを計算する
          </span>
          <span className="font-normal text-[var(--wb-text-muted)]">
            実バネ値（N/mm・lb/in）しか分からないときに開く
          </span>
        </summary>
        <div className="border-t border-[var(--wb-border-subtle)] bg-[var(--wb-surface-subtle)] px-4 py-3.5 space-y-3">
          <p className="text-xs text-[var(--wb-text-secondary)]">
            計算式: <code>ホイールレート = コイルレート × MR²</code>（MR = ダンパー変位 / ホイール変位）
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="block">
              <span className="font-medium text-[var(--wb-text-secondary)]">コイルバネレート</span>
              <input
                type="text"
                inputMode="decimal"
                value={coilRateInput}
                onChange={(e) => setCoilRateInput(e.target.value)}
                className="wb-input mt-1 block w-28 px-2.5 text-right font-mono text-sm"
              />
            </label>
            <label className="block">
              <span className="font-medium text-[var(--wb-text-secondary)]">単位</span>
              <select
                value={coilUnit}
                onChange={(e) => setCoilUnit(e.target.value as 'N/mm' | 'lb/in')}
                className="wb-input mt-1 block px-2.5 text-sm"
              >
                <option value="N/mm">N/mm</option>
                <option value="lb/in">lb/in</option>
              </select>
            </label>
            <label className="block">
              <span className="font-medium text-[var(--wb-text-secondary)]">モーションレシオ (MR)</span>
              <input
                type="text"
                inputMode="decimal"
                value={motionRatioInput}
                onChange={(e) => setMotionRatioInput(e.target.value)}
                className="wb-input mt-1 block w-24 px-2.5 text-right font-mono text-sm"
              />
            </label>
            <div className="flex min-h-[34px] items-center rounded-[4px] border border-[var(--wb-border)] bg-[var(--wb-surface)] px-3">
              <span className="text-[var(--wb-text-muted)]">算出値: </span>
              <strong className="ml-1.5 font-mono text-sm tabular-nums text-[var(--wb-accent)]">
                {calcWheelRateNmm !== null ? `${calcWheelRateNmm.toFixed(2)} N/mm` : '—'}
              </strong>
            </div>
            <button
              type="button"
              disabled={calcWheelRateNmm === null || !canApplyFrontSpring}
              onClick={() => applyWheelRate('FRONT')}
              className="wb-btn-secondary border-[var(--wb-accent-border)] bg-[var(--wb-accent-subtle)] px-3 text-xs text-[var(--wb-accent)]"
            >
              フロントへ適用
            </button>
            <button
              type="button"
              disabled={calcWheelRateNmm === null || !canApplyRearSpring}
              onClick={() => applyWheelRate('REAR')}
              className="wb-btn-secondary border-[var(--wb-accent-border)] bg-[var(--wb-accent-subtle)] px-3 text-xs text-[var(--wb-accent)]"
            >
              リアへ適用
            </button>
          </div>
        </div>
      </details>

      {/* Chunk 1: ARB */}
      <section className="wb-sheet overflow-hidden">
        <div className="wb-sheet-header flex items-baseline justify-between gap-2">
          <h2 className="text-sm font-bold text-[var(--wb-text)]">アンチロールバー (ARB)</h2>
          <span className="text-xs text-[var(--wb-text-muted)]">
            {isDetail ? 'suspensions.ini [ARB]' : 'ロール剛性の前後バランス'}
          </span>
        </div>
        <div className="divide-y divide-[var(--wb-border-subtle)]">
          <ParamField def={PARAM_DEF_BY_ID.get('susp.arb_f')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('susp.arb_r')!} />
        </div>
      </section>

      {/* Chunk 2: Side-by-side Front & Rear Corner Spec Sheets */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {(['f', 'r'] as const).map((p) => (
          <section key={p} className="wb-sheet overflow-hidden">
            <div className="wb-sheet-header flex items-baseline justify-between gap-2">
              <h2 className="text-sm font-bold text-[var(--wb-text)]">
                {p === 'f' ? 'フロント バネ・ダンパー・アライメント' : 'リア バネ・ダンパー・アライメント'}
              </h2>
              {isDetail && (
                <span className="font-mono text-xs text-[var(--wb-text-muted)]">
                  [{p === 'f' ? 'FRONT' : 'REAR'}]
                </span>
              )}
            </div>
            <div className="divide-y divide-[var(--wb-border-subtle)]">
              <ParamField def={PARAM_DEF_BY_ID.get(`susp.${p}_track`)!} />
              <ParamField def={PARAM_DEF_BY_ID.get(`susp.${p}_spring`)!} />
              <ParamField def={PARAM_DEF_BY_ID.get(`susp.${p}_rod`)!} />
              <ParamField def={PARAM_DEF_BY_ID.get(`susp.${p}_camber`)!} />
              <ParamField def={PARAM_DEF_BY_ID.get(`susp.${p}_damp_bump`)!} />
              <ParamField def={PARAM_DEF_BY_ID.get(`susp.${p}_damp_rebound`)!} />
              <ParamField def={PARAM_DEF_BY_ID.get(`susp.${p}_damp_fast_bump`)!} />
              <ParamField def={PARAM_DEF_BY_ID.get(`susp.${p}_damp_fast_rebound`)!} />
            </div>
          </section>
        ))}
      </div>

      {/* Detail Mode Sections */}
      {isDetail && (
        <>
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {(['f', 'r'] as const).map((p) => (
              <section key={`detail-${p}`} className="wb-sheet overflow-hidden">
                <div className="wb-sheet-header flex items-baseline justify-between gap-2">
                  <h2 className="text-sm font-bold text-[var(--wb-text)]">
                    {p === 'f' ? 'フロント 詳細設定' : 'リア 詳細設定'}
                  </h2>
                  <span className="font-mono text-xs text-[var(--wb-text-muted)]">
                    [{p === 'f' ? 'FRONT' : 'REAR'}]
                  </span>
                </div>
                <div className="divide-y divide-[var(--wb-border-subtle)]">
                  <ParamField def={PARAM_DEF_BY_ID.get(`susp.${p}_toe`)!} />
                  <ParamField def={PARAM_DEF_BY_ID.get(`susp.${p}_basey`)!} />
                  <ParamField def={PARAM_DEF_BY_ID.get(`susp.${p}_hub`)!} />
                  <ParamField def={PARAM_DEF_BY_ID.get(`susp.${p}_prog`)!} />
                  <ParamField def={PARAM_DEF_BY_ID.get(`susp.${p}_bs_rate`)!} />
                  <ParamField def={PARAM_DEF_BY_ID.get(`susp.${p}_bs_up`)!} />
                  <ParamField def={PARAM_DEF_BY_ID.get(`susp.${p}_bs_dn`)!} />
                  <ParamField def={PARAM_DEF_BY_ID.get(`susp.${p}_packer`)!} />
                  <ParamField def={PARAM_DEF_BY_ID.get(`susp.${p}_thresh_bump`)!} />
                  <ParamField def={PARAM_DEF_BY_ID.get(`susp.${p}_thresh_rebound`)!} />
                </div>
              </section>
            ))}
          </div>

          {hasHeaveFront && (
            <section className="wb-sheet overflow-hidden">
              <div className="wb-sheet-header flex items-baseline justify-between gap-2">
                <h2 className="text-sm font-bold text-[var(--wb-text)]">
                  フロント ヒーブ（3rd スプリング／ダンパー）
                </h2>
                <span className="font-mono text-xs text-[var(--wb-text-muted)]">[HEAVE_FRONT]</span>
              </div>
              <div className="divide-y divide-[var(--wb-border-subtle)]">
                {HEAVE_SUFFIXES.map((s) => (
                  <ParamField key={s} def={PARAM_DEF_BY_ID.get(`susp.heave_f_${s}`)!} />
                ))}
              </div>
            </section>
          )}

          {hasHeaveRear && (
            <section className="wb-sheet overflow-hidden">
              <div className="wb-sheet-header flex items-baseline justify-between gap-2">
                <h2 className="text-sm font-bold text-[var(--wb-text)]">
                  リア ヒーブ（3rd スプリング／ダンパー）
                </h2>
                <span className="font-mono text-xs text-[var(--wb-text-muted)]">[HEAVE_REAR]</span>
              </div>
              <div className="divide-y divide-[var(--wb-border-subtle)]">
                {HEAVE_SUFFIXES.map((s) => (
                  <ParamField key={s} def={PARAM_DEF_BY_ID.get(`susp.heave_r_${s}`)!} />
                ))}
              </div>
            </section>
          )}

          {/* Conditional DWB 3D Geometry + 2D Front View Projection */}
          <section className="wb-sheet overflow-hidden">
            <div className="wb-sheet-header">
              <h2 className="text-sm font-bold text-[var(--wb-text)]">
                ダブルウィッシュボーン (DWB) 3D ジオメトリ座標＆2D 投影図
              </h2>
            </div>
            <div className="grid grid-cols-1 divide-y divide-[var(--wb-border)] lg:grid-cols-2 lg:divide-x lg:divide-y-0">
              <div>
                <div className="border-b border-[var(--wb-border-subtle)] bg-[var(--wb-surface-subtle)] px-4 py-2 text-xs font-bold text-[var(--wb-text-secondary)]">
                  フロント DWB
                </div>
                {isFrontDwb ? (
                  <>
                    {frontWbCoords && (
                      <div className="border-b border-[var(--wb-border-subtle)] p-4">
                        <WishboneFrontViewSvg title="フロント DWB" coords={frontWbCoords} />
                      </div>
                    )}
                    <div className="divide-y divide-[var(--wb-border-subtle)]">
                      {WB_SUFFIXES.map((s) => (
                        <Vector3Field key={s} def={PARAM_DEF_BY_ID.get(`susp.f_${s}`)!} />
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="p-4 text-xs text-[var(--wb-text-muted)]">
                    フロントは <code>TYPE=DWB</code> ではないため、3D ジオメトリ座標テーブルは非表示です。
                  </p>
                )}
              </div>

              <div>
                <div className="border-b border-[var(--wb-border-subtle)] bg-[var(--wb-surface-subtle)] px-4 py-2 text-xs font-bold text-[var(--wb-text-secondary)]">
                  リア DWB
                </div>
                {isRearDwb ? (
                  <>
                    {rearWbCoords && (
                      <div className="border-b border-[var(--wb-border-subtle)] p-4">
                        <WishboneFrontViewSvg title="リア DWB" coords={rearWbCoords} />
                      </div>
                    )}
                    <div className="divide-y divide-[var(--wb-border-subtle)]">
                      {WB_SUFFIXES.map((s) => (
                        <Vector3Field key={s} def={PARAM_DEF_BY_ID.get(`susp.r_${s}`)!} />
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="p-4 text-xs text-[var(--wb-text-muted)]">
                    リアは <code>TYPE=DWB</code> ではないため、3D ジオメトリ座標テーブルは非表示です。
                  </p>
                )}
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
