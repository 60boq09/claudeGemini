import { useState } from 'react';
import { Calculator, ChevronRight } from 'lucide-react';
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
      {/* Live CG Side View Visualization */}
      {wheelbaseM !== null && wheelbaseM > 0 && cgLocation !== null && cgLocation >= 0 && cgLocation <= 1 ? (
        <CgSideViewSvg
          wheelbaseM={wheelbaseM}
          cgLocation={cgLocation}
          totalMassKg={totalMass}
          frontWheelRadiusM={frontR}
          rearWheelRadiusM={rearR}
        />
      ) : (
        <div className="wb-sheet p-4 text-xs text-[var(--wb-text-secondary)]">
          <h2 className="text-sm font-bold text-[var(--wb-text)]">車両側面図・重心位置 (CG)</h2>
          <p className="mt-1">
            計算不可（<code>suspensions.ini</code> の <code>WHEELBASE</code> または <code>CG_LOCATION</code> が未定義または範囲外のため描画できません）。
          </p>
        </div>
      )}

      {/* Chunk 1: Core Mass & Dimensions */}
      <section className="wb-sheet overflow-hidden">
        <div className="wb-sheet-header flex items-baseline justify-between gap-2">
          <h2 className="text-sm font-bold text-[var(--wb-text)]">基本重量・寸法</h2>
          <span className="text-xs text-[var(--wb-text-muted)]">
            {isDetail ? 'car.ini / suspensions.ini' : '車両の基本諸元'}
          </span>
        </div>
        <div className="divide-y divide-[var(--wb-border-subtle)]">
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

      {/* Chunk 2: Fuel & Steering */}
      <section className="wb-sheet overflow-hidden">
        <div className="wb-sheet-header flex items-baseline justify-between gap-2">
          <h2 className="text-sm font-bold text-[var(--wb-text)]">燃料・ステアリング</h2>
          <span className="text-xs text-[var(--wb-text-muted)]">
            {isDetail ? 'car.ini [FUEL] / [CONTROLS]' : '燃料量とハンドル操作系'}
          </span>
        </div>
        <div className="divide-y divide-[var(--wb-border-subtle)]">
          <ParamField def={PARAM_DEF_BY_ID.get('car.fuel')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('car.max_fuel')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('car.steer_lock')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('car.steer_ratio')!} />
        </div>
      </section>

      {/* Detail Mode Sections */}
      {isDetail && (
        <>
          <section className="wb-sheet overflow-hidden">
            <div className="wb-sheet-header flex items-baseline justify-between gap-2">
              <h2 className="text-sm font-bold text-[var(--wb-text)]">
                慣性モーメント（直方体モデル・CAD 相互換算）
              </h2>
              <span className="font-mono text-xs text-[var(--wb-text-muted)]">
                car.ini [BASIC] INERTIA
              </span>
            </div>

            <div className="divide-y divide-[var(--wb-border-subtle)]">
              <Vector3Field def={PARAM_DEF_BY_ID.get('car.inertia')!} />

              {/* Estimated MOI Readout */}
              <div className="bg-[var(--wb-surface-subtle)] px-4 py-3 text-xs">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-semibold text-[var(--wb-text)]">
                    現在の直方体寸法からの推定慣性モーメント
                  </span>
                  <span className="text-[var(--wb-text-muted)]">
                    式: I = (1/12) M (a² + b²) ※質量基準は両説あり目安値
                  </span>
                </div>
                {currentMoi ? (
                  <dl className="mt-2 grid grid-cols-3 gap-px overflow-hidden rounded-[4px] border border-[var(--wb-border)] bg-[var(--wb-border)]">
                    <div className="bg-[var(--wb-surface)] px-3 py-2">
                      <dt className="text-xs text-[var(--wb-text-muted)]">I_roll (Iz)</dt>
                      <dd className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[var(--wb-text)]">
                        {currentMoi.iRoll.toFixed(2)} kg·m²
                      </dd>
                    </div>
                    <div className="bg-[var(--wb-surface)] px-3 py-2">
                      <dt className="text-xs text-[var(--wb-text-muted)]">I_pitch (Ix)</dt>
                      <dd className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[var(--wb-text)]">
                        {currentMoi.iPitch.toFixed(2)} kg·m²
                      </dd>
                    </div>
                    <div className="bg-[var(--wb-surface)] px-3 py-2">
                      <dt className="text-xs text-[var(--wb-text-muted)]">I_yaw (Iy)</dt>
                      <dd className="mt-0.5 font-mono text-sm font-bold tabular-nums text-[var(--wb-text)]">
                        {currentMoi.iYaw.toFixed(2)} kg·m²
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p className="mt-1.5 text-[var(--wb-text-muted)]">
                    計算不可（TOTALMASS と INERTIA を確認してください）
                  </p>
                )}
              </div>

              {/* Collapsible CAD Reverse Calculator */}
              <details className="wb-disclosure group bg-[var(--wb-surface)] px-4 py-3 text-xs">
                <summary className="flex items-center gap-2 font-semibold text-[var(--wb-accent)]">
                  <ChevronRight
                    className="h-4 w-4 transition-transform group-open:rotate-90"
                    aria-hidden="true"
                  />
                  <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
                  CAD の慣性モーメントから [W, H, L] を逆算して反映する
                </summary>
                <div className="mt-3 space-y-3 pl-6">
                  <div className="grid max-w-md grid-cols-3 gap-2.5">
                    <label className="block">
                      <span className="text-xs font-medium text-[var(--wb-text-secondary)]">
                        I_roll (kg·m²)
                      </span>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={cadRoll}
                        onChange={(e) => setCadRoll(e.target.value)}
                        placeholder="45"
                        className="wb-input mt-1 w-full px-2 text-right font-mono text-sm"
                      />
                    </label>
                    <label className="block">
                      <span className="text-xs font-medium text-[var(--wb-text-secondary)]">
                        I_pitch (kg·m²)
                      </span>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={cadPitch}
                        onChange={(e) => setCadPitch(e.target.value)}
                        placeholder="140"
                        className="wb-input mt-1 w-full px-2 text-right font-mono text-sm"
                      />
                    </label>
                    <label className="block">
                      <span className="text-xs font-medium text-[var(--wb-text-secondary)]">
                        I_yaw (kg·m²)
                      </span>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={cadYaw}
                        onChange={(e) => setCadYaw(e.target.value)}
                        placeholder="165"
                        className="wb-input mt-1 w-full px-2 text-right font-mono text-sm"
                      />
                    </label>
                  </div>
                  {cadError && (
                    <p role="alert" className="font-semibold text-[var(--wb-danger)]">
                      {cadError}
                    </p>
                  )}
                  <button
                    type="button"
                    disabled={!canApplyInertia}
                    onClick={handleApplyCadMoi}
                    className="wb-btn-secondary px-3 text-xs"
                  >
                    [W, H, L] を逆算して INERTIA へ適用
                  </button>
                </div>
              </details>
            </div>
          </section>

          <section className="wb-sheet overflow-hidden">
            <div className="wb-sheet-header flex items-baseline justify-between gap-2">
              <h2 className="text-sm font-bold text-[var(--wb-text)]">
                車両情報・詳細制御・車高計測点（詳細）
              </h2>
              <span className="font-mono text-xs text-[var(--wb-text-muted)]">car.ini</span>
            </div>
            <div className="divide-y divide-[var(--wb-border-subtle)]">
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
