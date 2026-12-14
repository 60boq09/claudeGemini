import { useState } from 'react';
import { parseStrictNumber } from '../../core/codec';
import { inspectDrivetrainGears, MAX_FORWARD_GEARS } from '../../core/iniPatcher';
import { getLutEffectiveRows, getLutInputRows, isLutEditMatchingDocument } from '../../core/lutPatcher';
import {
  calcPowerCurveSummary,
  calcPowerKw,
  calcPowerPs,
  readEffectiveIniNumber,
} from '../../core/physics';
import {
  PARAM_DEF_BY_ID,
  getDefaultCompoundIndex,
} from '../../core/schema';
import {
  useWorkspaceDerived,
  useWorkspaceDispatch,
  useWorkspaceState,
} from '../../state/WorkspaceContext';
import { PowerCurveSvg } from '../charts/PowerCurveSvg';
import { ShiftChartSvg } from '../charts/ShiftChartSvg';
import { ParamField } from '../common/ParamField';
import { LutPasteModal } from '../modals/LutPasteModal';

export function PowertrainTab() {
  const state = useWorkspaceState();
  const derived = useWorkspaceDerived();
  const dispatch = useWorkspaceDispatch();
  const isDetail = state.editMode === 'detail';

  const [pasteOpen, setPasteOpen] = useState(false);
  const [lossInput, setLossInput] = useState('13');
  const [lossInputError, setLossInputError] = useState<string | null>(null);

  const lut = state.parsedLut;
  const rawLutEdit = state.filePatches.lutEdit;
  const lutEdit = isLutEditMatchingDocument(rawLutEdit, lut) ? rawLutEdit : undefined;
  const activeLossPct = lutEdit?.drivetrainLossPct ?? null;

  const inputRows = lut ? getLutInputRows(lut, lutEdit) : [];
  const effectiveRows = lut ? getLutEffectiveRows(lut, lutEdit) : [];
  const powerSummary = calcPowerCurveSummary(effectiveRows);

  const effectiveNumericRows = effectiveRows
    .map((r) => ({ rpm: parseStrictNumber(r.x), torqueNm: parseStrictNumber(r.y) }))
    .filter((r): r is { rpm: number; torqueNm: number } => r.rpm !== null && r.torqueNm !== null);

  const crankNumericRows =
    activeLossPct !== null
      ? inputRows
          .map((r) => ({ rpm: parseStrictNumber(r.x), torqueNm: parseStrictNumber(r.y) }))
          .filter((r): r is { rpm: number; torqueNm: number } => r.rpm !== null && r.torqueNm !== null)
      : null;

  const limiterRpm = readEffectiveIniNumber(
    state.parsedInis,
    state.filePatches.iniValues,
    'engine.ini',
    'ENGINE_DATA',
    'LIMITER'
  );
  const minRpm = readEffectiveIniNumber(
    state.parsedInis,
    state.filePatches.iniValues,
    'engine.ini',
    'ENGINE_DATA',
    'MINIMUM'
  );

  const dtDoc = state.parsedInis.get('drivetrain.ini');
  const gearInfo = dtDoc ? inspectDrivetrainGears(dtDoc) : null;
  const canAdjustGears = Boolean(
    gearInfo &&
      gearInfo.hasCount &&
      !gearInfo.hasMissingGearNumbers &&
      !gearInfo.hasExtraGearNumbers &&
      gearInfo.baseCount !== null
  );
  const gearDisabledReasonJa = !dtDoc
    ? 'drivetrain.ini が存在しないため段数変更は無効です。'
    : !gearInfo?.hasCount
      ? '[GEARS] COUNT が未定義または不正なため段数変更は無効です。'
      : gearInfo.hasMissingGearNumbers
        ? 'GEAR_1..COUNT に欠番があるため段数変更は無効です。'
        : gearInfo.hasExtraGearNumbers
          ? `COUNT (${gearInfo.baseCount}) を超える余剰ギア行が元ファイルに存在するため段数変更は無効です。`
          : null;
  const baseGearCount = gearInfo?.baseCount ?? 0;
  const maxAllowedGears = Math.min(MAX_FORWARD_GEARS, Math.max(8, baseGearCount));
  const effectiveGearCount = Math.min(
    MAX_FORWARD_GEARS,
    state.filePatches.gearsOverride?.count ?? baseGearCount
  );

  const gearRatiosForChart: Array<{ gearNumber: number; ratio: number }> = [];
  for (let k = 1; k <= effectiveGearCount; k++) {
    let ratio: number | null = null;
    if (k <= baseGearCount) {
      ratio = readEffectiveIniNumber(
        state.parsedInis,
        state.filePatches.iniValues,
        'drivetrain.ini',
        'GEARS',
        `GEAR_${k}`
      );
    } else {
      const addedRaw = state.filePatches.gearsOverride?.addedGears[k];
      ratio = addedRaw !== undefined ? parseStrictNumber(addedRaw) : null;
    }
    if (ratio !== null && ratio > 0) {
      gearRatiosForChart.push({ gearNumber: k, ratio });
    }
  }

  const finalRatio = readEffectiveIniNumber(
    state.parsedInis,
    state.filePatches.iniValues,
    'drivetrain.ini',
    'GEARS',
    'FINAL'
  );

  const tyresDoc = state.parsedInis.get('tyres.ini');
  const defComp = getDefaultCompoundIndex(tyresDoc);
  const rearTyreSec = defComp === 0 ? 'REAR' : `REAR_${defComp}`;
  const rearTyreRadiusM = readEffectiveIniNumber(
    state.parsedInis,
    state.filePatches.iniValues,
    'tyres.ini',
    rearTyreSec,
    'RADIUS'
  );

  const canRenderShiftChart =
    finalRatio !== null &&
    finalRatio > 0 &&
    rearTyreRadiusM !== null &&
    rearTyreRadiusM > 0 &&
    limiterRpm !== null &&
    limiterRpm > 0 &&
    gearRatiosForChart.length > 0;

  const lutIssues = lut
    ? derived.validation.issues.filter((i) => i.file === lut.fileName)
    : [];

  const handleApplyLoss = () => {
    const num = parseStrictNumber(lossInput);
    if (num === null || num <= 0 || num > 50) {
      setLossInputError('駆動損失控除率は 0 より大きく 50% 以下の数値で入力してください。');
      return;
    }
    setLossInputError(null);
    dispatch({ type: 'SET_LUT_DRIVETRAIN_LOSS', lossPct: num });
  };

  return (
    <div className="space-y-6">
      {/* Power Curve & Shift Chart */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <PowerCurveSvg
          effectiveRows={effectiveNumericRows}
          crankRows={crankNumericRows}
          limiterRpm={limiterRpm}
          summary={powerSummary}
          drivetrainLossPct={activeLossPct}
        />
        {canRenderShiftChart ? (
          <ShiftChartSvg
            gearRatios={gearRatiosForChart}
            finalRatio={finalRatio}
            rearTyreRadiusM={rearTyreRadiusM}
            limiterRpm={limiterRpm}
            minRpm={minRpm ?? undefined}
          />
        ) : (
          <div className="win-card p-4 text-xs text-[var(--win-text-secondary)]">
            <h3 className="text-sm font-bold text-[var(--win-text)]">車速と回転数（シフト線図）</h3>
            <p className="mt-2">
              計算不可（有効なギア比・<code>FINAL</code>・<code>LIMITER</code>・既定リアタイヤ <code>RADIUS</code> が揃っていないため描画できません）。
            </p>
          </div>
        )}
      </div>

      {/* Engine Basic Params */}
      <section>
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h3 className="text-sm font-bold text-[var(--win-text)]">エンジン基本設定</h3>
          {isDetail && (
            <span className="font-mono text-xs text-[var(--win-text-secondary)]">engine.ini</span>
          )}
        </div>
        <div className="win-card divide-y divide-[var(--win-divider)] overflow-hidden">
          <ParamField def={PARAM_DEF_BY_ID.get('eng.limiter')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('eng.minimum')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('eng.coast_torque')!} />
        </div>
      </section>

      {/* Torque Curve LUT Table */}
      <section data-lut-table="true">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[var(--win-text)]">
            トルクカーブ表（{lut?.fileName ?? state.powerCurveResolution?.expectedName ?? 'power.lut'}）
          </h3>
          {lut && lut.decoded.encoding !== 'unsupported' && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => dispatch({ type: 'ADD_LUT_ROW' })}
                className="win-btn-secondary min-h-[28px] px-2.5 text-xs"
              >
                行を追加
              </button>
              <button
                type="button"
                onClick={() => dispatch({ type: 'SORT_LUT_ROWS' })}
                className="win-btn-secondary min-h-[28px] px-2.5 text-xs"
              >
                RPM 昇順に並び替え
              </button>
              <button
                type="button"
                onClick={() => setPasteOpen(true)}
                className="win-btn-secondary min-h-[28px] px-2.5 text-xs text-[var(--win-accent)]"
              >
                Excel / CSV 貼付
              </button>
              {lutEdit && (
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'RESET_LUT' })}
                  className="win-btn-danger-text px-2 text-xs"
                >
                  LUT を元に戻す
                </button>
              )}
            </div>
          )}
        </div>

        <div className="win-card overflow-hidden">
          {!lut || lut.decoded.encoding === 'unsupported' ? (
            <div className="bg-[var(--win-warn-bg)] px-4 py-3 text-xs text-[var(--win-warn)]">
              <code>engine.ini</code> の <code>POWER_CURVE</code> 参照ファイルが見つからないか未対応文字コードのため、トルクカーブ編集は無効です。
            </div>
          ) : (
            <div>
              {activeLossPct === null ? (
                <details className="win-disclosure border-b border-[var(--win-divider)] bg-[var(--win-surface-subtle)] text-xs">
                  <summary className="px-4 py-2.5 font-bold text-[var(--win-text)]">
                    駆動損失控除（クランク計測値をホイール基準へ変換）
                  </summary>
                  <div className="space-y-2.5 border-t border-[var(--win-divider)] bg-[var(--win-surface)] px-4 py-3">
                    <p className="max-w-[70ch] leading-relaxed text-[var(--win-text-secondary)]">
                      AC の <code>power.lut</code> はホイール出力基準が一般的です。エンジンベンチのクランク軸トルクを入力する場合は、駆動損失率（目安 13%）を 1 回控除して書き出せます。
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5">
                        <span className="text-[var(--win-text)]">控除率:</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          aria-label="駆動損失控除率 (%)"
                          value={lossInput}
                          onChange={(e) => setLossInput(e.target.value)}
                          className="win-input w-16 px-2 text-right text-sm tabular-nums"
                        />
                        <span>%</span>
                      </label>
                      <button
                        type="button"
                        onClick={handleApplyLoss}
                        className="win-btn-secondary px-3 text-xs text-[var(--win-accent)]"
                      >
                        控除を適用
                      </button>
                    </div>
                    {lossInputError && (
                      <p role="alert" className="font-bold text-[var(--win-danger)]">
                        エラー：{lossInputError}
                      </p>
                    )}
                  </div>
                </details>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--win-accent-border)] bg-[var(--win-accent-tint)] px-4 py-2.5 text-xs">
                  <div>
                    <p className="font-bold text-[var(--win-accent)]">
                      駆動損失控除 −{activeLossPct}% 適用中（書出時にホイール実効値へ変換）
                    </p>
                    <p className="mt-0.5 text-[var(--win-text-secondary)]">
                      「入力（クランク）」を編集すると「書出（ホイール実効）」とグラフが自動で再計算されます。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => dispatch({ type: 'SET_LUT_DRIVETRAIN_LOSS', lossPct: null })}
                    className="win-btn-secondary min-h-[28px] px-3 text-xs"
                  >
                    控除を取り消す
                  </button>
                </div>
              )}

              {lutIssues.length > 0 && (
                <div className="space-y-1 border-b border-[var(--win-warn-border)] bg-[var(--win-warn-bg)] px-4 py-2.5 text-xs">
                  {lutIssues.map((iss) => {
                    const isErr = iss.origin === 'user-edit' && iss.severity === 'error';
                    return (
                      <p
                        key={iss.id}
                        className={
                          isErr ? 'font-bold text-[var(--win-danger)]' : 'text-[var(--win-warn)]'
                        }
                      >
                        {isErr ? 'エラー：' : '注意：'}
                        {iss.messageJa}
                      </p>
                    );
                  })}
                </div>
              )}

              <div className="max-h-80 overflow-y-auto">
                <table className="w-full border-collapse text-left text-xs tabular-nums">
                  <thead className="sticky top-0 border-b border-[var(--win-border)] bg-[var(--win-surface-subtle)] text-[var(--win-text-secondary)]">
                    <tr>
                      <th className="w-10 px-4 py-2 font-bold">#</th>
                      <th className="px-3 py-2 font-bold">RPM</th>
                      <th className="px-3 py-2 font-bold">
                        {activeLossPct !== null ? '入力（クランク）[Nm]' : 'トルク [Nm]'}
                      </th>
                      {activeLossPct !== null && (
                        <th className="px-3 py-2 font-bold">書出（ホイール実効）[Nm]</th>
                      )}
                      <th className="px-3 py-2 font-bold">出力 [PS / kW]</th>
                      <th className="w-16 px-4 py-2 text-right font-bold">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--win-divider)]">
                    {inputRows.slice(0, 1000).map((row, idx) => {
                      const eff = effectiveRows[idx] ?? row;
                      const rpmNum = parseStrictNumber(eff.x);
                      const tqNum = parseStrictNumber(eff.y);
                      const ps =
                        rpmNum !== null && tqNum !== null ? calcPowerPs(rpmNum, tqNum) : null;
                      const kw =
                        rpmNum !== null && tqNum !== null ? calcPowerKw(rpmNum, tqNum) : null;

                      return (
                        <tr key={idx}>
                          <td className="px-4 py-1.5 text-[var(--win-text-secondary)]">
                            {idx + 1}
                          </td>
                          <td className="px-3 py-1.5">
                            <input
                              type="text"
                              inputMode="decimal"
                              spellCheck={false}
                              aria-label={`行 ${idx + 1} RPM`}
                              value={row.x}
                              onChange={(e) =>
                                dispatch({
                                  type: 'SET_LUT_ROW_CELL',
                                  rowIndex: idx,
                                  col: 'x',
                                  value: e.target.value,
                                })
                              }
                              className="win-input min-h-[28px] w-24 px-2 py-0.5 text-right text-sm tabular-nums sm:text-xs"
                            />
                          </td>
                          <td className="px-3 py-1.5">
                            <input
                              type="text"
                              inputMode="decimal"
                              spellCheck={false}
                              aria-label={`行 ${idx + 1} トルク`}
                              value={row.y}
                              onChange={(e) =>
                                dispatch({
                                  type: 'SET_LUT_ROW_CELL',
                                  rowIndex: idx,
                                  col: 'y',
                                  value: e.target.value,
                                })
                              }
                              className="win-input min-h-[28px] w-24 px-2 py-0.5 text-right text-sm tabular-nums sm:text-xs"
                            />
                          </td>
                          {activeLossPct !== null && (
                            <td className="px-3 py-1.5 font-bold text-[var(--win-accent)]">
                              {eff.y}
                            </td>
                          )}
                          <td className="px-3 py-1.5 text-[var(--win-text-secondary)]">
                            {ps !== null && kw !== null
                              ? `${ps.toFixed(1)} PS (${kw.toFixed(1)} kW)`
                              : '—'}
                          </td>
                          <td className="px-4 py-1.5 text-right">
                            <button
                              type="button"
                              onClick={() => dispatch({ type: 'DELETE_LUT_ROW', rowIndex: idx })}
                              aria-label={`行 ${idx + 1} を削除`}
                              className="win-btn-danger-text min-h-[26px] px-2 text-xs"
                            >
                              削除
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                    {inputRows.length > 1000 && (
                      <tr>
                        <td
                          colSpan={activeLossPct !== null ? 6 : 5}
                          className="px-4 py-2 text-center text-xs text-[var(--win-text-secondary)]"
                        >
                          表示上限（1,000 行）を超えた残り {inputRows.length - 1000} 行の表表示を省略しています。
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Gears & Final Drive */}
      <section>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <h3 className="text-sm font-bold text-[var(--win-text)]">ギア比・ファイナル減速比</h3>
            {isDetail && (
              <span className="font-mono text-xs text-[var(--win-text-secondary)]">
                drivetrain.ini [GEARS]
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-[var(--win-text-secondary)]">前進段数:</span>
            <button
              type="button"
              disabled={!canAdjustGears || effectiveGearCount <= 1}
              onClick={() => dispatch({ type: 'SET_GEAR_COUNT', count: effectiveGearCount - 1 })}
              aria-label="ギア段数を1減らす"
              className="win-btn-secondary inline-flex h-7 w-7 min-h-0 items-center justify-center p-0 text-sm"
            >
              −
            </button>
            <span className="min-w-[3rem] text-center text-sm font-bold tabular-nums text-[var(--win-text)]">
              {effectiveGearCount} 段
            </span>
            <button
              type="button"
              disabled={!canAdjustGears || effectiveGearCount >= maxAllowedGears}
              onClick={() => dispatch({ type: 'SET_GEAR_COUNT', count: effectiveGearCount + 1 })}
              aria-label="ギア段数を1増やす"
              className="win-btn-secondary inline-flex h-7 w-7 min-h-0 items-center justify-center p-0 text-sm"
            >
              +
            </button>
            {state.filePatches.gearsOverride && (
              <button
                type="button"
                onClick={() => dispatch({ type: 'RESET_GEARS' })}
                className="win-btn-subtle px-2 text-xs text-[var(--win-accent)]"
              >
                段数を戻す
              </button>
            )}
          </div>
        </div>

        <div className="win-card divide-y divide-[var(--win-divider)] overflow-hidden">
          {gearDisabledReasonJa && (
            <div className="bg-[var(--win-warn-bg)] px-4 py-2.5 text-xs text-[var(--win-warn)]">
              注意：{gearDisabledReasonJa}
            </div>
          )}

          <ParamField def={PARAM_DEF_BY_ID.get('dt.gear_r')!} />
          {Array.from({ length: effectiveGearCount }, (_, idx) => {
            const gNum = idx + 1;
            if (gNum <= baseGearCount) {
              return (
                <ParamField
                  key={`GEAR_${gNum}`}
                  def={PARAM_DEF_BY_ID.get('dt.gear_n')!}
                  keyOverride={`GEAR_${gNum}`}
                  labelOverride={`${gNum} 速ギア比`}
                />
              );
            }
            const addedVal = state.filePatches.gearsOverride?.addedGears[gNum] ?? '';
            const num = parseStrictNumber(addedVal);
            const invalid = addedVal === '' || num === null || num <= 0;
            return (
              <div
                key={`GEAR_${gNum}`}
                data-field-target={`drivetrain.ini::GEARS::GEAR_${gNum}`}
                className={`px-4 py-3 ${
                  invalid ? 'bg-[var(--win-danger-bg)]' : 'bg-[var(--win-accent-tint)]'
                }`}
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <div className="flex items-baseline gap-2">
                    <label
                      htmlFor={`added-gear-${gNum}`}
                      className="text-sm text-[var(--win-text)]"
                    >
                      {gNum} 速ギア比（追加）
                    </label>
                    {isDetail && (
                      <code className="font-mono text-xs text-[var(--win-text-secondary)]">
                        GEAR_{gNum}
                      </code>
                    )}
                  </div>
                  <div className="flex items-center gap-2.5">
                    <div className="flex sm:w-[216px] sm:justify-end">
                      <input
                        id={`added-gear-${gNum}`}
                        type="text"
                        inputMode="decimal"
                        spellCheck={false}
                        aria-invalid={invalid ? 'true' : undefined}
                        placeholder="例: 0.950"
                        value={addedVal}
                        onChange={(e) =>
                          dispatch({
                            type: 'SET_ADDED_GEAR_VALUE',
                            gearNumber: gNum,
                            value: e.target.value,
                          })
                        }
                        className="win-input w-24 px-2.5 text-right text-base tabular-nums sm:text-sm"
                      />
                    </div>
                    <span className="w-[46px] shrink-0 text-xs text-[var(--win-text-secondary)]">
                      比
                    </span>
                    <div className="w-[56px] shrink-0" />
                  </div>
                </div>
                {invalid && (
                  <p className="mt-1.5 text-xs font-bold text-[var(--win-danger)]">
                    エラー：正の数値を入力するまで ZIP 書き出しできません。
                  </p>
                )}
              </div>
            );
          })}
          <ParamField def={PARAM_DEF_BY_ID.get('dt.final')!} />
        </div>
      </section>

      {/* Differential (LSD) */}
      <section>
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h3 className="text-sm font-bold text-[var(--win-text)]">デファレンシャル (LSD)</h3>
          {isDetail && (
            <span className="font-mono text-xs text-[var(--win-text-secondary)]">
              drivetrain.ini [DIFFERENTIAL]
            </span>
          )}
        </div>
        <div className="win-card divide-y divide-[var(--win-divider)] overflow-hidden">
          <ParamField def={PARAM_DEF_BY_ID.get('dt.diff_power')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('dt.diff_coast')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('dt.diff_preload')!} />
        </div>
      </section>

      {/* Detail Mode Sections */}
      {isDetail && (
        <>
          <section>
            <div className="mb-2 flex items-baseline justify-between gap-2">
              <h3 className="text-sm font-bold text-[var(--win-text)]">エンジン詳細設定</h3>
              <span className="font-mono text-xs text-[var(--win-text-secondary)]">engine.ini</span>
            </div>
            <div className="win-card divide-y divide-[var(--win-divider)] overflow-hidden">
              <ParamField def={PARAM_DEF_BY_ID.get('eng.inertia')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('eng.limiter_hz')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('eng.altitude')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('eng.coast_rpm')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('eng.coast_nl')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('eng.dmg_rpm')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('eng.dmg_k')!} />
            </div>
          </section>

          <section>
            <div className="mb-2 flex items-baseline justify-between gap-2">
              <h3 className="text-sm font-bold text-[var(--win-text)]">
                駆動方式・ミッション・オートシフター詳細
              </h3>
              <span className="font-mono text-xs text-[var(--win-text-secondary)]">drivetrain.ini</span>
            </div>
            <div className="win-card divide-y divide-[var(--win-divider)] overflow-hidden">
              <ParamField def={PARAM_DEF_BY_ID.get('dt.traction')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('dt.up_time')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('dt.dn_time')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('dt.cutoff')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('dt.shifter')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('dt.gb_inertia')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('dt.clutch_tq')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('dt.as_up')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('dt.as_dn')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('dt.dsp_active')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('dt.dsp_overrev')!} />
            </div>
          </section>
        </>
      )}

      <LutPasteModal
        open={pasteOpen}
        baseHash={state.dataset.baseHash}
        onClose={() => setPasteOpen(false)}
        onApply={(rows) => {
          dispatch({ type: 'REPLACE_LUT_ROWS', rows });
          setPasteOpen(false);
        }}
      />
    </div>
  );
}
