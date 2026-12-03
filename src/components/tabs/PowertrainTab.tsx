import { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpDown,
  ChevronRight,
  ClipboardPaste,
  Minus,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { parseStrictNumber } from '../../core/codec';
import { inspectDrivetrainGears } from '../../core/iniPatcher';
import { getLutEffectiveRows, getLutInputRows } from '../../core/lutPatcher';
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
  const lutEdit = state.filePatches.lutEdit;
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
  const effectiveGearCount = state.filePatches.gearsOverride?.count ?? baseGearCount;
  const maxAllowedGears = Math.max(8, baseGearCount);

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
      {/* Charts Grid (Visual Moments) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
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
          <div className="wb-sheet p-4 text-xs text-[var(--wb-text-secondary)]">
            <h3 className="text-sm font-bold text-[var(--wb-text)]">車速 vs 回転数 シフト線図</h3>
            <p className="mt-2">
              計算不可（有効なギア比・<code>FINAL</code>・<code>LIMITER</code>・既定リアタイヤ <code>RADIUS</code> が揃っていないため描画できません）。
            </p>
          </div>
        )}
      </div>

      {/* Chunk 1: Engine Basic Params */}
      <section className="wb-sheet overflow-hidden">
        <div className="wb-sheet-header flex items-baseline justify-between gap-2">
          <h2 className="text-sm font-bold text-[var(--wb-text)]">エンジン基本設定</h2>
          {isDetail && (
            <span className="font-mono text-xs text-[var(--wb-text-muted)]">engine.ini</span>
          )}
        </div>
        <div className="divide-y divide-[var(--wb-border-subtle)]">
          <ParamField def={PARAM_DEF_BY_ID.get('eng.limiter')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('eng.minimum')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('eng.coast_torque')!} />
        </div>
      </section>

      {/* Chunk 2: Torque Curve LUT Editor */}
      <section className="wb-sheet overflow-hidden">
        <div className="wb-sheet-header flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[var(--wb-text)]">
              トルクカーブ表（
              <code className="font-mono font-semibold">
                {lut?.fileName ?? state.powerCurveResolution?.expectedName ?? 'power.lut'}
              </code>
              ）
            </h2>
          </div>
          {lut && lut.decoded.encoding !== 'unsupported' && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => dispatch({ type: 'ADD_LUT_ROW' })}
                className="wb-btn-secondary inline-flex items-center gap-1 px-2.5 text-xs"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                行を追加
              </button>
              <button
                type="button"
                onClick={() => dispatch({ type: 'SORT_LUT_ROWS' })}
                className="wb-btn-secondary inline-flex items-center gap-1 px-2.5 text-xs"
              >
                <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                RPM 昇順に並び替え
              </button>
              <button
                type="button"
                onClick={() => setPasteOpen(true)}
                className="wb-btn-secondary border-[var(--wb-accent-border)] bg-[var(--wb-accent-subtle)] inline-flex items-center gap-1 px-2.5 text-xs text-[var(--wb-accent)]"
              >
                <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
                Excel / CSV 貼付
              </button>
              {lutEdit && (
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'RESET_LUT' })}
                  className="wb-btn-danger-text inline-flex items-center gap-1 px-2.5 text-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  LUT を元に戻す
                </button>
              )}
            </div>
          )}
        </div>

        <div className="p-4 space-y-3">
          {!lut || lut.decoded.encoding === 'unsupported' ? (
            <p className="rounded-[4px] border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] p-3 text-xs text-[var(--wb-warn)]">
              <code>engine.ini</code> の <code>POWER_CURVE</code> 参照ファイルが見つからないか未対応文字コードのため、トルクカーブ編集は無効です。
            </p>
          ) : (
            <>
              {/* Drivetrain Loss Helper: collapsed when OFF, prominent when active */}
              {activeLossPct === null ? (
                <details className="wb-disclosure group rounded-[4px] border border-[var(--wb-border)] bg-[var(--wb-surface-subtle)] text-xs">
                  <summary className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 font-semibold text-[var(--wb-text)]">
                    <span className="inline-flex items-center gap-1.5">
                      <ChevronRight
                        className="h-4 w-4 text-[var(--wb-text-muted)] transition-transform group-open:rotate-90"
                        aria-hidden="true"
                      />
                      駆動損失控除ヘルパー（クランク計測値をホイール基準へ変換）
                    </span>
                    <span className="font-normal text-[var(--wb-text-muted)]">現在：控除なし</span>
                  </summary>
                  <div className="border-t border-[var(--wb-border-subtle)] px-3.5 py-3 space-y-2.5">
                    <p className="max-w-[70ch] leading-relaxed text-[var(--wb-text-secondary)]">
                      AC の <code>power.lut</code> はホイール出力（WHP 相当）基準が一般的です。エンジンベンチ計測のクランク軸トルクを入力する場合は、駆動損失率（目安 13%）を 1 回控除して書き出せます。
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5">
                        <span className="font-medium text-[var(--wb-text)]">控除率:</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          aria-label="駆動損失控除率 (%)"
                          value={lossInput}
                          onChange={(e) => setLossInput(e.target.value)}
                          className="wb-input w-16 px-2 text-right font-mono text-sm"
                        />
                        <span>%</span>
                      </label>
                      <button
                        type="button"
                        onClick={handleApplyLoss}
                        className="wb-btn-secondary border-[var(--wb-accent-border)] bg-[var(--wb-accent-subtle)] px-3 text-xs text-[var(--wb-accent)]"
                      >
                        控除を適用
                      </button>
                    </div>
                    {lossInputError && (
                      <p role="alert" className="font-semibold text-[var(--wb-danger)]">
                        {lossInputError}
                      </p>
                    )}
                  </div>
                </details>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-[var(--wb-accent-border)] border-l-4 border-l-[var(--wb-accent)] bg-[var(--wb-accent-subtle)] px-3.5 py-2.5 text-xs">
                  <div>
                    <p className="font-bold text-[var(--wb-text)]">
                      駆動損失控除 −{activeLossPct}% 適用中（書出時にホイール実効値へ変換・二重控除防止済み）
                    </p>
                    <p className="mt-0.5 text-[var(--wb-text-secondary)]">
                      「入力（クランク）」を編集すると「書出（ホイール実効）」とグラフが自動で再計算されます。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => dispatch({ type: 'SET_LUT_DRIVETRAIN_LOSS', lossPct: null })}
                    className="wb-btn-secondary inline-flex items-center gap-1 px-3 text-xs"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    控除を取り消す
                  </button>
                </div>
              )}

              {lutIssues.length > 0 && (
                <div className="space-y-1 rounded-[4px] border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] p-3 text-xs">
                  {lutIssues.map((iss) => {
                    const isErr = iss.origin === 'user-edit' && iss.severity === 'error';
                    return (
                      <p
                        key={iss.id}
                        className={`flex items-start gap-1.5 ${
                          isErr ? 'font-semibold text-[var(--wb-danger)]' : 'text-[var(--wb-warn)]'
                        }`}
                      >
                        {isErr ? (
                          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        ) : (
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        )}
                        <span>{iss.messageJa}</span>
                      </p>
                    );
                  })}
                </div>
              )}

              {/* LUT Data Table */}
              <div className="max-h-80 overflow-y-auto rounded-[4px] border border-[var(--wb-border)]">
                <table className="w-full border-collapse text-left text-xs tabular-nums">
                  <thead className="sticky top-0 border-b border-[var(--wb-border)] bg-[var(--wb-surface-subtle)] text-[var(--wb-text-secondary)]">
                    <tr>
                      <th className="w-10 px-3 py-2 font-semibold">#</th>
                      <th className="px-3 py-2 font-semibold">RPM</th>
                      <th className="px-3 py-2 font-semibold">
                        {activeLossPct !== null ? '入力（クランク）[Nm]' : 'トルク [Nm]'}
                      </th>
                      {activeLossPct !== null && (
                        <th className="px-3 py-2 font-semibold">書出（ホイール実効）[Nm]</th>
                      )}
                      <th className="px-3 py-2 font-semibold">出力 [PS / kW]</th>
                      <th className="w-14 px-3 py-2 text-right font-semibold">削除</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--wb-border-subtle)]">
                    {inputRows.map((row, idx) => {
                      const eff = effectiveRows[idx] ?? row;
                      const rpmNum = parseStrictNumber(eff.x);
                      const tqNum = parseStrictNumber(eff.y);
                      const ps =
                        rpmNum !== null && tqNum !== null ? calcPowerPs(rpmNum, tqNum) : null;
                      const kw =
                        rpmNum !== null && tqNum !== null ? calcPowerKw(rpmNum, tqNum) : null;

                      return (
                        <tr key={idx} className="even:bg-[var(--wb-surface-subtle)]/50">
                          <td className="px-3 py-1.5 font-mono text-[var(--wb-text-muted)]">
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
                              className="wb-input min-h-[30px] w-24 px-2 py-0.5 text-right font-mono text-sm sm:text-xs"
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
                              className="wb-input min-h-[30px] w-24 px-2 py-0.5 text-right font-mono text-sm sm:text-xs"
                            />
                          </td>
                          {activeLossPct !== null && (
                            <td className="px-3 py-1.5 font-mono font-semibold text-[var(--wb-accent)]">
                              {eff.y}
                            </td>
                          )}
                          <td className="px-3 py-1.5 font-mono text-[var(--wb-text-secondary)]">
                            {ps !== null && kw !== null
                              ? `${ps.toFixed(1)} PS (${kw.toFixed(1)} kW)`
                              : '—'}
                          </td>
                          <td className="px-3 py-1.5 text-right">
                            <button
                              type="button"
                              onClick={() => dispatch({ type: 'DELETE_LUT_ROW', rowIndex: idx })}
                              aria-label={`行 ${idx + 1} を削除`}
                              className="wb-btn-danger-text inline-flex h-7 w-7 min-h-0 items-center justify-center p-0"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </section>

      {/* Chunk 3: Gears & Final Drive */}
      <section className="wb-sheet overflow-hidden">
        <div className="wb-sheet-header flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[var(--wb-text)]">
              ギア比・ファイナル減速比
              {isDetail && (
                <span className="ml-2 font-mono text-xs font-normal text-[var(--wb-text-muted)]">
                  drivetrain.ini [GEARS]
                </span>
              )}
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-[var(--wb-text-secondary)]">前進段数:</span>
            <button
              type="button"
              disabled={!canAdjustGears || effectiveGearCount <= 1}
              onClick={() => dispatch({ type: 'SET_GEAR_COUNT', count: effectiveGearCount - 1 })}
              aria-label="ギア段数を1減らす"
              className="wb-btn-secondary inline-flex h-8 w-8 min-h-0 items-center justify-center p-0"
            >
              <Minus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <span className="min-w-[3rem] text-center font-mono text-sm font-bold tabular-nums text-[var(--wb-text)]">
              {effectiveGearCount} 段
            </span>
            <button
              type="button"
              disabled={!canAdjustGears || effectiveGearCount >= maxAllowedGears}
              onClick={() => dispatch({ type: 'SET_GEAR_COUNT', count: effectiveGearCount + 1 })}
              aria-label="ギア段数を1増やす"
              className="wb-btn-secondary inline-flex h-8 w-8 min-h-0 items-center justify-center p-0"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            {state.filePatches.gearsOverride && (
              <button
                type="button"
                onClick={() => dispatch({ type: 'RESET_GEARS' })}
                className="wb-btn-ghost inline-flex items-center gap-1 px-2 text-xs text-[var(--wb-accent)]"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                段数を戻す
              </button>
            )}
          </div>
        </div>

        {gearDisabledReasonJa && (
          <div className="border-b border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] px-4 py-2 text-xs text-[var(--wb-warn)]">
            {gearDisabledReasonJa}
          </div>
        )}

        <div className="divide-y divide-[var(--wb-border-subtle)]">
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
                className={`border-l-[3px] px-4 py-3 ${
                  invalid
                    ? 'border-l-[var(--wb-danger)] bg-[var(--wb-danger-bg)]/70'
                    : 'border-l-[var(--wb-accent)] bg-[var(--wb-accent-subtle)]/55'
                }`}
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-baseline gap-2">
                    <label
                      htmlFor={`added-gear-${gNum}`}
                      className="text-sm font-medium text-[var(--wb-text)]"
                    >
                      {gNum} 速ギア比（追加）
                    </label>
                    {isDetail && (
                      <code className="font-mono text-xs text-[var(--wb-text-muted)]">
                        GEAR_{gNum}
                      </code>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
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
                      className="wb-input w-28 px-2.5 text-right font-mono text-base sm:text-sm"
                    />
                    <span className="min-w-[3.25rem] text-xs text-[var(--wb-text-secondary)]">比</span>
                    <div className="w-8 shrink-0" />
                  </div>
                </div>
                {invalid && (
                  <p className="mt-1.5 flex items-center gap-1.5 text-xs font-semibold text-[var(--wb-danger)]">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    正の数値を入力するまで ZIP 書き出しできません。
                  </p>
                )}
              </div>
            );
          })}
          <ParamField def={PARAM_DEF_BY_ID.get('dt.final')!} />
        </div>
      </section>

      {/* Chunk 4: Differential (LSD) */}
      <section className="wb-sheet overflow-hidden">
        <div className="wb-sheet-header flex items-baseline justify-between gap-2">
          <h2 className="text-sm font-bold text-[var(--wb-text)]">デファレンシャル (LSD)</h2>
          {isDetail && (
            <span className="font-mono text-xs text-[var(--wb-text-muted)]">
              drivetrain.ini [DIFFERENTIAL]
            </span>
          )}
        </div>
        <div className="divide-y divide-[var(--wb-border-subtle)]">
          <ParamField def={PARAM_DEF_BY_ID.get('dt.diff_power')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('dt.diff_coast')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('dt.diff_preload')!} />
        </div>
      </section>

      {/* Detail Mode Sections */}
      {isDetail && (
        <>
          <section className="wb-sheet overflow-hidden">
            <div className="wb-sheet-header flex items-baseline justify-between gap-2">
              <h2 className="text-sm font-bold text-[var(--wb-text)]">エンジン詳細設定</h2>
              <span className="font-mono text-xs text-[var(--wb-text-muted)]">engine.ini</span>
            </div>
            <div className="divide-y divide-[var(--wb-border-subtle)]">
              <ParamField def={PARAM_DEF_BY_ID.get('eng.inertia')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('eng.limiter_hz')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('eng.altitude')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('eng.coast_rpm')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('eng.coast_nl')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('eng.dmg_rpm')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('eng.dmg_k')!} />
            </div>
          </section>

          <section className="wb-sheet overflow-hidden">
            <div className="wb-sheet-header flex items-baseline justify-between gap-2">
              <h2 className="text-sm font-bold text-[var(--wb-text)]">
                駆動方式・ミッション・オートシフター詳細
              </h2>
              <span className="font-mono text-xs text-[var(--wb-text-muted)]">drivetrain.ini</span>
            </div>
            <div className="divide-y divide-[var(--wb-border-subtle)]">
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
        onClose={() => setPasteOpen(false)}
        onApply={(rows) => {
          dispatch({ type: 'REPLACE_LUT_ROWS', rows });
          setPasteOpen(false);
        }}
      />
    </div>
  );
}
