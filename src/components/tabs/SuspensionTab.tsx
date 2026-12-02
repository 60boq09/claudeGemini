import { useState } from 'react';
import { Calculator } from 'lucide-react';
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

function MetricsCard({
  title,
  metrics,
  testId,
}: {
  title: string;
  metrics: AxleSuspensionMetrics;
  testId: string;
}) {
  return (
    <div
      data-testid={testId}
      className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs text-xs space-y-2.5"
    >
      <h3 className="text-sm font-bold text-slate-900">{title}</h3>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-lg bg-slate-50 p-2">
          <dt className="text-[11px] text-slate-500">片輪ばね上質量（燃料除）</dt>
          <dd className="mt-0.5 font-mono text-sm font-bold text-slate-900">
            {metrics.sprungMassKg !== null ? `${metrics.sprungMassKg.toFixed(1)} kg` : '計算不可'}
          </dd>
        </div>
        <div className="rounded-lg bg-indigo-50/70 p-2">
          <dt className="text-[11px] text-indigo-700">ライド固有振動数（バネ単体 / タイヤ直列）</dt>
          <dd className="mt-0.5 font-mono text-sm font-bold text-indigo-900" data-testid={`${testId}-freq`}>
            {metrics.cornerFreqSpringHz !== null
              ? `${metrics.cornerFreqSpringHz.toFixed(2)} Hz`
              : '計算不可'}
            {metrics.cornerFreqRideHz !== null && (
              <span className="ml-1 text-xs font-semibold text-indigo-700">
                / {metrics.cornerFreqRideHz.toFixed(2)} Hz
              </span>
            )}
          </dd>
        </div>
        <div className="rounded-lg bg-slate-50 p-2">
          <dt className="text-[11px] text-slate-500">バンプ減衰比 ζ_bump</dt>
          <dd className="mt-0.5 font-mono text-sm font-bold text-slate-900" data-testid={`${testId}-zeta-bump`}>
            {metrics.zetaBump !== null ? metrics.zetaBump.toFixed(2) : '計算不可'}
          </dd>
          {metrics.isHeaveDamperSharedBump && (
            <p className="mt-0.5 text-[10px] font-medium text-amber-800">
              コーナー側 0（ヒーブダンパー分担構成）
            </p>
          )}
        </div>
        <div className="rounded-lg bg-slate-50 p-2">
          <dt className="text-[11px] text-slate-500">リバウンド減衰比 ζ_rebound</dt>
          <dd className="mt-0.5 font-mono text-sm font-bold text-slate-900" data-testid={`${testId}-zeta-rebound`}>
            {metrics.zetaRebound !== null ? metrics.zetaRebound.toFixed(2) : '計算不可'}
          </dd>
          {metrics.isHeaveDamperSharedRebound && (
            <p className="mt-0.5 text-[10px] font-medium text-amber-800">
              コーナー側 0（ヒーブダンパー分担構成）
            </p>
          )}
        </div>
      </dl>

      {metrics.heaveRef && (
        <div className="rounded-lg border border-sky-200 bg-sky-50/50 p-2.5 text-[11px] text-sky-950">
          <p className="font-bold">
            ヒーブ合成参考値（k_eff = k_corner + k_heave/2, c_eff = c_corner + c_heave/2）
          </p>
          <div className="mt-1 flex flex-wrap gap-3 font-mono">
            <span>
              f_heave:{' '}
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
          <p className="mt-1 text-[10px] text-sky-800">
            ※ヒーブ値が左右合算ホイール基準である前提の参考値です（一次ソース未確認のため目安扱い）。ロール固有振動数（ARB 含む）は本アプリの対象外です。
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

  // Coil x MR^2 calculator state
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
    // Part B M7 & Rec #5: Route through convertUiInputToFilePatch with shared editability guard
    const conv = convertUiInputToFilePatch(def, ed.span.rawValue, String(calcWheelRateNmm));
    dispatch({
      type: 'SET_INI_SCALAR',
      file: 'suspensions.ini',
      section: ed.section,
      key: 'SPRING_RATE',
      patchValue: conv.isNoOp ? null : conv.patchValue,
    });
  };

  // Real-time physics metrics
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
      {/* Live Suspension Physics Metrics */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <MetricsCard title="フロント サスペンション指標" metrics={frontMetrics} testId="susp-metrics-front" />
        <MetricsCard title="リア サスペンション指標" metrics={rearMetrics} testId="susp-metrics-rear" />
      </div>

      {/* Coil Spring x Motion Ratio^2 Calculator */}
      <section className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-indigo-950">
            <Calculator className="h-4 w-4 text-indigo-600" />
            コイルバネレート × モーションレシオ² → ホイールレート計算補助
          </h2>
          <span className="text-[11px] text-indigo-800">
            式: ホイールレート = コイルレート × MR²（MR = ダンパー変位 / ホイール変位）
          </span>
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="block">
            <span className="font-semibold text-slate-700">コイルバネレート</span>
            <input
              type="text"
              inputMode="decimal"
              value={coilRateInput}
              onChange={(e) => setCoilRateInput(e.target.value)}
              className="mt-0.5 block w-28 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
            />
          </label>
          <label className="block">
            <span className="font-semibold text-slate-700">単位</span>
            <select
              value={coilUnit}
              onChange={(e) => setCoilUnit(e.target.value as 'N/mm' | 'lb/in')}
              className="mt-0.5 block rounded-md border border-slate-300 bg-white px-2.5 py-1.5"
            >
              <option value="N/mm">N/mm</option>
              <option value="lb/in">lb/in</option>
            </select>
          </label>
          <label className="block">
            <span className="font-semibold text-slate-700">モーションレシオ (MR)</span>
            <input
              type="text"
              inputMode="decimal"
              value={motionRatioInput}
              onChange={(e) => setMotionRatioInput(e.target.value)}
              className="mt-0.5 block w-24 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
            />
          </label>
          <div className="rounded-lg border border-indigo-200 bg-white px-3 py-1.5">
            <span className="text-slate-500">算出ホイールレート: </span>
            <strong className="font-mono text-sm text-indigo-700">
              {calcWheelRateNmm !== null ? `${calcWheelRateNmm.toFixed(2)} N/mm` : '—'}
            </strong>
          </div>
          <button
            type="button"
            disabled={calcWheelRateNmm === null || !canApplyFrontSpring}
            onClick={() => applyWheelRate('FRONT')}
            className="rounded-md bg-indigo-600 px-3 py-1.5 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            フロントへ適用
          </button>
          <button
            type="button"
            disabled={calcWheelRateNmm === null || !canApplyRearSpring}
            onClick={() => applyWheelRate('REAR')}
            className="rounded-md bg-sky-600 px-3 py-1.5 font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
          >
            リアへ適用
          </button>
        </div>
      </section>

      {/* ARB */}
      <section className="space-y-3">
        <h2 className="text-sm font-bold text-slate-900">アンチロールバー (ARB)</h2>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <ParamField def={PARAM_DEF_BY_ID.get('susp.arb_f')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('susp.arb_r')!} />
        </div>
      </section>

      {/* Front & Rear Easy Corner Settings */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {(['f', 'r'] as const).map((p) => {
          const title = p === 'f' ? 'フロント サスペンション＆ダンパー' : 'リア サスペンション＆ダンパー';
          return (
            <section key={p} className="space-y-3">
              <h2 className="text-sm font-bold text-slate-900">{title}</h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
          );
        })}
      </div>

      {/* Detail Mode Sections */}
      {isDetail && (
        <>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {(['f', 'r'] as const).map((p) => (
              <section key={`detail-${p}`} className="space-y-3">
                <h2 className="text-sm font-bold text-slate-900">
                  {p === 'f' ? 'フロント 詳細設定' : 'リア 詳細設定'}
                </h2>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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

          {/* Conditional Heave Sections (only shown when present in suspensions.ini) */}
          {hasHeaveFront && (
            <section className="space-y-3 rounded-xl border border-sky-200 bg-sky-50/30 p-4">
              <h2 className="text-sm font-bold text-sky-950">
                フロント ヒーブ（[HEAVE_FRONT] 3rd スプリング／ダンパー）
              </h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {HEAVE_SUFFIXES.map((s) => (
                  <ParamField key={s} def={PARAM_DEF_BY_ID.get(`susp.heave_f_${s}`)!} />
                ))}
              </div>
            </section>
          )}

          {hasHeaveRear && (
            <section className="space-y-3 rounded-xl border border-sky-200 bg-sky-50/30 p-4">
              <h2 className="text-sm font-bold text-sky-950">
                リア ヒーブ（[HEAVE_REAR] 3rd スプリング／ダンパー）
              </h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {HEAVE_SUFFIXES.map((s) => (
                  <ParamField key={s} def={PARAM_DEF_BY_ID.get(`susp.heave_r_${s}`)!} />
                ))}
              </div>
            </section>
          )}

          {/* Conditional DWB 3D Geometry + 2D Front View Projection */}
          <section className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <h2 className="text-sm font-bold text-slate-900">
              ダブルウィッシュボーン (DWB) 3D ジオメトリ座標＆2D 投影図
            </h2>
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div className="space-y-3">
                <h3 className="text-xs font-bold text-slate-800">フロント DWB</h3>
                {isFrontDwb ? (
                  <>
                    {frontWbCoords && (
                      <WishboneFrontViewSvg title="フロント DWB" coords={frontWbCoords} />
                    )}
                    <div className="space-y-2">
                      {WB_SUFFIXES.map((s) => (
                        <Vector3Field key={s} def={PARAM_DEF_BY_ID.get(`susp.f_${s}`)!} />
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-600">
                    フロントは <code>TYPE=DWB</code> ではないため、3D ジオメトリ座標テーブルは非表示です。
                  </p>
                )}
              </div>

              <div className="space-y-3">
                <h3 className="text-xs font-bold text-slate-800">リア DWB</h3>
                {isRearDwb ? (
                  <>
                    {rearWbCoords && (
                      <WishboneFrontViewSvg title="リア DWB" coords={rearWbCoords} />
                    )}
                    <div className="space-y-2">
                      {WB_SUFFIXES.map((s) => (
                        <Vector3Field key={s} def={PARAM_DEF_BY_ID.get(`susp.r_${s}`)!} />
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-600">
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
