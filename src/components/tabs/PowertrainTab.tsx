import { useState } from 'react';
import {
  ArrowUpDown,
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

  // Input rows (pre-deduction) vs Effective rows (post-deduction written to file)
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

  // Gears structure & Shift chart inputs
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
      {/* Charts Grid */}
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
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs text-xs text-slate-600">
            <h3 className="text-sm font-bold text-slate-900">車速 vs 回転数 シフト線図</h3>
            <p className="mt-2">
              計算不可（有効なギア比・<code>FINAL</code>・<code>LIMITER</code>・既定リアタイヤ <code>RADIUS</code> が揃っていないため描画できません）。
            </p>
          </div>
        )}
      </div>

      {/* Engine Basic Params */}
      <section className="space-y-3">
        <h2 className="text-sm font-bold text-slate-900">エンジン基本設定</h2>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <ParamField def={PARAM_DEF_BY_ID.get('eng.limiter')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('eng.minimum')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('eng.coast_torque')!} />
        </div>
      </section>

      {/* Torque Curve LUT Editor */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              トルクカーブ編集（
              <code>{lut?.fileName ?? state.powerCurveResolution?.expectedName ?? 'power.lut'}</code>
              ）
            </h2>
            <p className="text-xs text-slate-600">
              既存行の数値のみ変更した場合は行単位パッチでコメント・改行を完全保持します。行の追加・削除・並替・貼付時は再構成モードになります。
            </p>
          </div>
          {lut && lut.decoded.encoding !== 'unsupported' && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => dispatch({ type: 'ADD_LUT_ROW' })}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                <Plus className="h-3.5 w-3.5" />
                行を追加
              </button>
              <button
                type="button"
                onClick={() => dispatch({ type: 'SORT_LUT_ROWS' })}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                <ArrowUpDown className="h-3.5 w-3.5" />
                RPM 昇順に並び替え
              </button>
              <button
                type="button"
                onClick={() => setPasteOpen(true)}
                className="inline-flex items-center gap-1 rounded-md border border-indigo-300 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
              >
                <ClipboardPaste className="h-3.5 w-3.5" />
                Excel / CSV 貼付
              </button>
              {lutEdit && (
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'RESET_LUT' })}
                  className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  LUT を元に戻す
                </button>
              )}
            </div>
          )}
        </div>

        {!lut || lut.decoded.encoding === 'unsupported' ? (
          <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <code>engine.ini</code> の <code>POWER_CURVE</code> 参照ファイルが見つからないか未対応文字コードのため、トルクカーブ編集は無効です。
          </p>
        ) : (
          <>
            {/* Drivetrain Loss Deduction Helper (Design §4.3, double-deduction prevention) */}
            <div className="rounded-lg border border-sky-200 bg-sky-50/50 p-3.5 text-xs">
              {activeLossPct === null ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-bold text-sky-950">駆動損失控除ヘルパー（二重控除防止付き）</p>
                    <p className="mt-0.5 text-sky-900">
                      AC の <code>power.lut</code> はホイール出力（WHP 相当）基準とされることが一般的です。ベンチ計測のクランク軸トルクを入力する場合は、駆動損失率（目安 13%）を 1 回控除して書き出せます。
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <label className="inline-flex items-center gap-1">
                      <span className="font-semibold text-slate-700">控除率:</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label="駆動損失控除率 (%)"
                        value={lossInput}
                        onChange={(e) => setLossInput(e.target.value)}
                        className="w-16 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs"
                      />
                      <span>%</span>
                    </label>
                    <button
                      type="button"
                      onClick={handleApplyLoss}
                      className="rounded-md bg-sky-700 px-3 py-1.5 font-semibold text-white hover:bg-sky-800"
                    >
                      控除を適用
                    </button>
                  </div>
                  {lossInputError && (
                    <p role="alert" className="w-full font-medium text-rose-700">
                      {lossInputError}
                    </p>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-bold text-sky-950">
                      駆動損失控除 −{activeLossPct}% 適用中（書出時にホイール実効値へ変換・二重控除防止済み）
                    </p>
                    <p className="mt-0.5 text-sky-900">
                      下のテーブルの「入力（クランク）」を編集すると、「書出（ホイール実効）」とグラフがリアルタイムに再計算されます。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => dispatch({ type: 'SET_LUT_DRIVETRAIN_LOSS', lossPct: null })}
                    className="inline-flex items-center gap-1 rounded-md border border-sky-400 bg-white px-3 py-1 font-semibold text-sky-900 hover:bg-sky-100"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    控除を取り消す
                  </button>
                </div>
              )}
            </div>

            {lutIssues.length > 0 && (
              <div className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs">
                {lutIssues.map((iss) => (
                  <p
                    key={iss.id}
                    className={
                      iss.origin === 'user-edit' && iss.severity === 'error'
                        ? 'font-semibold text-rose-700'
                        : 'text-amber-900'
                    }
                  >
                    {iss.messageJa}
                  </p>
                ))}
              </div>
            )}

            {/* LUT Table (Dynamic columns per Design §4.3 matrix) */}
            <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-200">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 bg-slate-100 text-slate-700">
                  <tr>
                    <th className="px-3 py-2 w-10">#</th>
                    <th className="px-3 py-2">RPM</th>
                    <th className="px-3 py-2">
                      {activeLossPct !== null ? '入力（クランク）[Nm]' : 'トルク [Nm]'}
                    </th>
                    {activeLossPct !== null && (
                      <th className="px-3 py-2">書出（ホイール実効）[Nm]</th>
                    )}
                    <th className="px-3 py-2">出力 [PS / kW]</th>
                    <th className="px-3 py-2 text-right w-14">削除</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {inputRows.map((row, idx) => {
                    const eff = effectiveRows[idx] ?? row;
                    const rpmNum = parseStrictNumber(eff.x);
                    const tqNum = parseStrictNumber(eff.y);
                    const ps =
                      rpmNum !== null && tqNum !== null ? calcPowerPs(rpmNum, tqNum) : null;
                    const kw =
                      rpmNum !== null && tqNum !== null ? calcPowerKw(rpmNum, tqNum) : null;

                    return (
                      <tr key={idx} className="hover:bg-slate-50">
                        <td className="px-3 py-1.5 font-mono text-slate-400">{idx + 1}</td>
                        <td className="px-3 py-1.5">
                          <input
                            type="text"
                            inputMode="decimal"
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
                            className="w-24 rounded border border-slate-300 px-2 py-1 font-mono text-xs"
                          />
                        </td>
                        <td className="px-3 py-1.5">
                          <input
                            type="text"
                            inputMode="decimal"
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
                            className="w-24 rounded border border-slate-300 px-2 py-1 font-mono text-xs"
                          />
                        </td>
                        {activeLossPct !== null && (
                          <td className="px-3 py-1.5 font-mono font-semibold text-indigo-700">
                            {eff.y}
                          </td>
                        )}
                        <td className="px-3 py-1.5 font-mono text-slate-700">
                          {ps !== null && kw !== null
                            ? `${ps.toFixed(1)} PS (${kw.toFixed(1)} kW)`
                            : '—'}
                        </td>
                        <td className="px-3 py-1.5 text-right">
                          <button
                            type="button"
                            onClick={() => dispatch({ type: 'DELETE_LUT_ROW', rowIndex: idx })}
                            aria-label={`行 ${idx + 1} を削除`}
                            className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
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
      </section>

      {/* Gears & Final Drive */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">ギア比・ファイナル減速比（drivetrain.ini）</h2>
            <p className="text-xs text-slate-600">
              ※<code>setup.ini</code> や <code>ratios.rto</code> がある車両では、ゲーム内セットアップ側の設定が優先上書きされる場合があります。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-700">前進段数 (COUNT):</span>
            <button
              type="button"
              disabled={!canAdjustGears || effectiveGearCount <= 1}
              onClick={() => dispatch({ type: 'SET_GEAR_COUNT', count: effectiveGearCount - 1 })}
              aria-label="ギア段数を1減らす"
              className="rounded-md border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-[3rem] text-center font-mono text-sm font-bold text-slate-900">
              {effectiveGearCount} 段
            </span>
            <button
              type="button"
              disabled={!canAdjustGears || effectiveGearCount >= maxAllowedGears}
              onClick={() => dispatch({ type: 'SET_GEAR_COUNT', count: effectiveGearCount + 1 })}
              aria-label="ギア段数を1増やす"
              className="rounded-md border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            {state.filePatches.gearsOverride && (
              <button
                type="button"
                onClick={() => dispatch({ type: 'RESET_GEARS' })}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2 py-1 text-xs text-slate-700 hover:bg-slate-100"
              >
                <RotateCcw className="h-3 w-3" />
                段数を戻す
              </button>
            )}
          </div>
        </div>
        {gearDisabledReasonJa && (
          <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-900">
            {gearDisabledReasonJa}
          </p>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
            // Newly added gear beyond baseCount
            const addedVal = state.filePatches.gearsOverride?.addedGears[gNum] ?? '';
            const num = parseStrictNumber(addedVal);
            const invalid = addedVal === '' || num === null || num <= 0;
            return (
              <div
                key={`GEAR_${gNum}`}
                className={`rounded-lg border p-3 ${
                  invalid ? 'border-rose-400 bg-rose-50/40' : 'border-indigo-400 bg-indigo-50/30'
                }`}
              >
                <div className="flex items-center gap-1.5">
                  <label
                    htmlFor={`added-gear-${gNum}`}
                    className="text-sm font-semibold text-slate-900"
                  >
                    {gNum} 速ギア比（追加）
                  </label>
                  <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-mono">
                    GEAR_{gNum}
                  </code>
                </div>
                <input
                  id={`added-gear-${gNum}`}
                  type="text"
                  inputMode="decimal"
                  placeholder="正のギア比を入力（必須）"
                  value={addedVal}
                  onChange={(e) =>
                    dispatch({
                      type: 'SET_ADDED_GEAR_VALUE',
                      gearNumber: gNum,
                      value: e.target.value,
                    })
                  }
                  className="mt-2 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-sm"
                />
                {invalid && (
                  <p className="mt-1 text-xs font-medium text-rose-700">
                    正の数値を入力するまで ZIP 書き出しできません。
                  </p>
                )}
              </div>
            );
          })}
          <ParamField def={PARAM_DEF_BY_ID.get('dt.final')!} />
        </div>
      </section>

      {/* Differential (LSD) */}
      <section className="space-y-3">
        <h2 className="text-sm font-bold text-slate-900">デファレンシャル (LSD)</h2>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <ParamField def={PARAM_DEF_BY_ID.get('dt.diff_power')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('dt.diff_coast')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('dt.diff_preload')!} />
        </div>
      </section>

      {/* Detail Mode Sections */}
      {isDetail && (
        <>
          <section className="space-y-3">
            <h2 className="text-sm font-bold text-slate-900">エンジン詳細設定（engine.ini）</h2>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              <ParamField def={PARAM_DEF_BY_ID.get('eng.inertia')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('eng.limiter_hz')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('eng.altitude')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('eng.coast_rpm')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('eng.coast_nl')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('eng.dmg_rpm')!} />
              <ParamField def={PARAM_DEF_BY_ID.get('eng.dmg_k')!} />
            </div>
          </section>

          <section className="space-y-3">
            <h2 className="text-sm font-bold text-slate-900">
              駆動方式・ミッション・オートシフター詳細（drivetrain.ini）
            </h2>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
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
