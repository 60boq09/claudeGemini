import { useState } from 'react';
import { Calculator } from 'lucide-react';
import { parseStrictNumber } from '../../core/codec';
import { cuboidToMoi, moiToCuboid, readEffectiveIniNumber } from '../../core/physics';
import {
  PARAM_DEF_BY_ID,
  convertUiInputToFilePatch,
  evaluateParamEditability,
  getDefaultCompoundIndex,
  getEffectiveIniRawValue,
} from '../../core/schema';
import { useWorkspaceDispatch, useWorkspaceState } from '../../state/WorkspaceContext';
import { CgSideViewSvg } from '../charts/CgSideViewSvg';
import { ParamField } from '../common/ParamField';
import { Vector3Field } from '../common/Vector3Field';

export function BodyTab() {
  const state = useWorkspaceState();
  const dispatch = useWorkspaceDispatch();
  const isDetail = state.editMode === 'detail';

  const totalMass = readEffectiveIniNumber(
    state.parsedInis,
    state.filePatches.iniValues,
    'car.ini',
    'BASIC',
    'TOTALMASS'
  );
  const wheelbaseM = readEffectiveIniNumber(
    state.parsedInis,
    state.filePatches.iniValues,
    'suspensions.ini',
    'BASIC',
    'WHEELBASE'
  );
  const cgLocation = readEffectiveIniNumber(
    state.parsedInis,
    state.filePatches.iniValues,
    'suspensions.ini',
    'BASIC',
    'CG_LOCATION'
  );

  const tyresDoc = state.parsedInis.get('tyres.ini');
  const defComp = getDefaultCompoundIndex(tyresDoc);
  const frontTyreSec = defComp === 0 ? 'FRONT' : `FRONT_${defComp}`;
  const rearTyreSec = defComp === 0 ? 'REAR' : `REAR_${defComp}`;
  const frontR =
    readEffectiveIniNumber(state.parsedInis, state.filePatches.iniValues, 'tyres.ini', frontTyreSec, 'RADIUS') ??
    undefined;
  const rearR =
    readEffectiveIniNumber(state.parsedInis, state.filePatches.iniValues, 'tyres.ini', rearTyreSec, 'RADIUS') ??
    undefined;

  // Current INERTIA vector for cuboid -> MOI display & shared editability guard (Rec #5)
  const inertiaDef = PARAM_DEF_BY_ID.get('car.inertia')!;
  const inertiaEditability = evaluateParamEditability(inertiaDef, {
    parsedInis: state.parsedInis,
    selectedCompoundIndex: state.selectedCompoundIndex,
  });
  const inertiaSpan = inertiaEditability.span;
  const canApplyInertia = inertiaEditability.editable;
  const inertiaRaw = getEffectiveIniRawValue(
    inertiaSpan,
    state.filePatches.iniValues['car.ini']?.BASIC?.INERTIA
  );
  const inertiaParts = inertiaRaw
    ? inertiaRaw.split(',').map((s) => parseStrictNumber(s.trim()))
    : [];
  const currentMoi =
    totalMass !== null &&
    inertiaParts.length === 3 &&
    inertiaParts[0] !== null &&
    inertiaParts[1] !== null &&
    inertiaParts[2] !== null
      ? cuboidToMoi(totalMass, inertiaParts[0], inertiaParts[1], inertiaParts[2])
      : null;

  // CAD MOI -> Cuboid calculator state
  const [cadRoll, setCadRoll] = useState('');
  const [cadPitch, setCadPitch] = useState('');
  const [cadYaw, setCadYaw] = useState('');
  const [cadError, setCadError] = useState<string | null>(null);

  const handleApplyCadMoi = () => {
    setCadError(null);
    if (!canApplyInertia || !inertiaSpan?.vectorParts) {
      setCadError('元ファイルの car.ini [BASIC] INERTIA が未定義または未対応文字コードのため適用できません。');
      return;
    }
    if (totalMass === null || totalMass <= 0) {
      setCadError('車両総重量 (TOTALMASS) が有効な正の数値である必要があります。');
      return;
    }
    const r = parseStrictNumber(cadRoll);
    const p = parseStrictNumber(cadPitch);
    const y = parseStrictNumber(cadYaw);
    if (r === null || p === null || y === null) {
      setCadError('3 軸の慣性モーメントをすべて数値で入力してください。');
      return;
    }
    const res = moiToCuboid(totalMass, r, p, y);
    if (!res.ok) {
      setCadError(res.errorJa);
      return;
    }
    // Part B M7: ALWAYS route through convertUiInputToFilePatch for precision preservation & No-Op detection
    const rawVals = [res.w, res.h, res.l] as const;
    for (const idx of [0, 1, 2] as const) {
      const origPart = inertiaSpan.vectorParts[idx].raw;
      const conv = convertUiInputToFilePatch(inertiaDef, origPart, String(rawVals[idx]));
      dispatch({
        type: 'SET_INI_VECTOR3_PART',
        file: 'car.ini',
        section: 'BASIC',
        key: 'INERTIA',
        partIndex: idx,
        patchValue: conv.isNoOp ? null : conv.patchValue,
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Live CG Side View Visualization (Part B #16: never fabricate fallback values) */}
      {wheelbaseM !== null && wheelbaseM > 0 && cgLocation !== null && cgLocation >= 0 && cgLocation <= 1 ? (
        <CgSideViewSvg
          wheelbaseM={wheelbaseM}
          cgLocation={cgLocation}
          totalMassKg={totalMass}
          frontWheelRadiusM={frontR}
          rearWheelRadiusM={rearR}
        />
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-600">
          <h3 className="text-sm font-bold text-slate-900">車両側面図・重心位置 (CG) プレビュー</h3>
          <p className="mt-1">
            計算不可（<code>suspensions.ini</code> の <code>WHEELBASE</code> または <code>CG_LOCATION</code> が未定義または範囲外のため描画できません）。
          </p>
        </div>
      )}

      {/* Easy Mode Groups */}
      <section className="space-y-3">
        <h2 className="text-sm font-bold text-slate-900">基本重量・寸法</h2>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <ParamField def={PARAM_DEF_BY_ID.get('car.mass')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('susp.wheelbase')!} />
          <ParamField
            def={PARAM_DEF_BY_ID.get('susp.cg_location')!}
            extraHint={
              cgLocation !== null ? `リア側配分: ${((1 - cgLocation) * 100).toFixed(1)}%` : undefined
            }
          />
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-bold text-slate-900">燃料・ステアリング</h2>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
          <ParamField def={PARAM_DEF_BY_ID.get('car.fuel')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('car.max_fuel')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('car.steer_lock')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('car.steer_ratio')!} />
        </div>
      </section>

      {/* Detail Mode Sections */}
      {isDetail && (
        <>
          <section className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <h2 className="text-sm font-bold text-slate-900">慣性モーメント（詳細・直方体モデル相互換算）</h2>
            <Vector3Field def={PARAM_DEF_BY_ID.get('car.inertia')!} />

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs">
                <p className="font-bold text-slate-800">現在の直方体寸法からの推定慣性モーメント</p>
                {currentMoi ? (
                  <dl className="mt-2 grid grid-cols-3 gap-2">
                    <div className="rounded bg-slate-50 p-2">
                      <dt className="text-[11px] text-slate-500">I_roll (Iz)</dt>
                      <dd className="font-mono font-bold text-slate-900">
                        {currentMoi.iRoll.toFixed(2)} kg·m²
                      </dd>
                    </div>
                    <div className="rounded bg-slate-50 p-2">
                      <dt className="text-[11px] text-slate-500">I_pitch (Ix)</dt>
                      <dd className="font-mono font-bold text-slate-900">
                        {currentMoi.iPitch.toFixed(2)} kg·m²
                      </dd>
                    </div>
                    <div className="rounded bg-slate-50 p-2">
                      <dt className="text-[11px] text-slate-500">I_yaw (Iy)</dt>
                      <dd className="font-mono font-bold text-slate-900">
                        {currentMoi.iYaw.toFixed(2)} kg·m²
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p className="mt-1 text-slate-500">計算不可（TOTALMASS と INERTIA を確認してください）</p>
                )}
                <p className="mt-2 text-[11px] text-slate-500">
                  ※式: I = (1/12) M (a² + b²)。AC 内部の質量基準はばね上質量／総重量の両説があるため目安値としてご活用ください。
                </p>
              </div>

              <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs space-y-2">
                <p className="flex items-center gap-1.5 font-bold text-slate-800">
                  <Calculator className="h-3.5 w-3.5 text-indigo-600" />
                  CAD 慣性モーメントから [W, H, L] を逆算して反映
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <label className="block">
                    <span className="text-[11px] text-slate-600">I_roll (kg·m²)</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={cadRoll}
                      onChange={(e) => setCadRoll(e.target.value)}
                      placeholder="例: 45"
                      className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] text-slate-600">I_pitch (kg·m²)</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={cadPitch}
                      onChange={(e) => setCadPitch(e.target.value)}
                      placeholder="例: 140"
                      className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] text-slate-600">I_yaw (kg·m²)</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={cadYaw}
                      onChange={(e) => setCadYaw(e.target.value)}
                      placeholder="例: 165"
                      className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 font-mono"
                    />
                  </label>
                </div>
                {cadError && (
                  <p role="alert" className="font-medium text-rose-700">
                    {cadError}
                  </p>
                )}
                <button
                  type="button"
                  disabled={!canApplyInertia}
                  onClick={handleApplyCadMoi}
                  className="rounded-md bg-indigo-600 px-3 py-1 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  [W, H, L] を逆算して INERTIA へ適用
                </button>
              </div>
            </div>
          </section>

          <section className="space-y-3">
            <h2 className="text-sm font-bold text-slate-900">車両情報・詳細制御・車高計測点（詳細）</h2>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              <ParamField def={PARAM_DEF_BY_ID.get('car.screen_name')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('car.linear_steer')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('car.ffmult')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('car.steer_assist')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('car.consumption')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('car.pickup_f')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('car.pickup_r')!} />
            </div>
          </section>
        </>
      )}
    </div>
  );
}
