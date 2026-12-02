import { CheckCircle2, AlertTriangle, RotateCcw } from 'lucide-react';
import {
  collectGripKeySpecs,
  deriveGripSyncState,
  readEffectiveIniNumber,
  type GripAxisDirection,
} from '../../core/physics';
import {
  PARAM_DEF_BY_ID,
  detectTyreCompounds,
} from '../../core/schema';
import {
  useWorkspaceDerived,
  useWorkspaceDispatch,
  useWorkspaceState,
} from '../../state/WorkspaceContext';
import { ParamField } from '../common/ParamField';

function GripSyncControl({
  section,
  axleJa,
  direction,
}: {
  section: string;
  axleJa: string;
  direction: GripAxisDirection;
}) {
  const state = useWorkspaceState();
  const dispatch = useWorkspaceDispatch();
  const tyresDoc = state.parsedInis.get('tyres.ini');
  const secPatches = state.filePatches.iniValues['tyres.ini']?.[section];
  const specs = collectGripKeySpecs(tyresDoc, section, direction, secPatches);
  const syncState = deriveGripSyncState(specs);

  const dirJa = direction === 'longitudinal' ? '縦グリップ倍率（加速・制動）' : '横グリップ倍率（コーナリング）';

  if (syncState.status === 'unavailable') {
    return (
      <div className="rounded-lg border border-slate-200 bg-slate-100 p-3 text-xs text-slate-500">
        <p className="font-semibold">{axleJa} {dirJa}</p>
        <p className="mt-1">対象グリップキーが存在しないため調整できません。</p>
      </div>
    );
  }

  if (syncState.status === 'diverged') {
    return (
      <div
        data-testid={`grip-diverged-${section}-${direction}`}
        className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950"
      >
        <div className="flex items-center justify-between gap-2">
          <p className="font-bold">{axleJa} {dirJa}</p>
          <span className="rounded bg-amber-200 px-1.5 py-0.5 text-[10px] font-bold">
            個別編集済み（詳細モードで設定中）
          </span>
        </div>
        <p className="mt-1 text-[11px]">
          {syncState.keys.join(' / ')} が個別比率で編集されているため、意図しない上書き防止のため同期スライダーを無効化しています。
        </p>
        <button
          type="button"
          onClick={() => dispatch({ type: 'RESET_GRIP_GROUP', section, direction })}
          className="mt-2 inline-flex items-center gap-1 rounded border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-950 hover:bg-amber-100"
        >
          <RotateCcw className="h-3 w-3" />
          元比率（100%）にリセットして再同期
        </button>
      </div>
    );
  }

  const pct = Math.round(syncState.mult * 100);
  const isModified = Math.abs(syncState.mult - 1) > 1e-6;

  return (
    <div
      className={`rounded-lg border p-3 text-xs ${
        isModified ? 'border-indigo-400 bg-indigo-50/30' : 'border-slate-200 bg-white'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <span className="font-bold text-slate-900">
            {axleJa} {dirJa}
          </span>
          <span className="ml-1.5 font-mono text-[11px] text-slate-500">
            ({syncState.keys.join(' + ')} 同期)
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span
            className="font-mono text-sm font-bold text-indigo-700"
            data-testid={`grip-pct-${section}-${direction}`}
          >
            {pct}%
          </span>
          {isModified && (
            <button
              type="button"
              onClick={() => dispatch({ type: 'RESET_GRIP_GROUP', section, direction })}
              title="100% に戻す"
              aria-label={`${axleJa} ${dirJa} を 100% に戻す`}
              className="rounded p-1 text-slate-500 hover:bg-indigo-100 hover:text-indigo-700"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <input
        type="range"
        aria-label={`${axleJa} ${dirJa}`}
        min={60}
        max={150}
        step={1}
        value={Math.max(60, Math.min(150, pct))}
        onChange={(e) =>
          dispatch({
            type: 'APPLY_GRIP_MULTIPLIER',
            section,
            direction,
            multiplier: Number(e.target.value) / 100,
          })
        }
        className="mt-2 h-1.5 w-full cursor-pointer accent-indigo-600"
      />
      <div className="mt-1 flex justify-between text-[10px] text-slate-500">
        <span>60% (低グリップ)</span>
        <span>100% (元値)</span>
        <span>150% (高グリップ)</span>
      </div>
    </div>
  );
}

const TYRE_DETAIL_SUFFIXES = [
  'dx_ref',
  'dy_ref',
  'dx0',
  'dy0',
  'fz0',
  'ls_x',
  'ls_y',
  'dx1',
  'dy1',
  'rim',
  'ang_inertia',
  'camber_gain',
  'dcamber_0',
  'dcamber_1',
  'fla',
  'falloff_level',
  'falloff_speed',
  'p_spring_gain',
  'p_d_gain',
] as const;

export function TyreBrakeTab() {
  const state = useWorkspaceState();
  const derived = useWorkspaceDerived();
  const dispatch = useWorkspaceDispatch();
  const isDetail = state.editMode === 'detail';

  const tyresDoc = state.parsedInis.get('tyres.ini');
  const compounds = detectTyreCompounds(tyresDoc);
  const activeCompound =
    compounds.find((c) => c.index === state.selectedCompoundIndex) ?? compounds[0];

  const frontSec = activeCompound?.frontSection ?? 'FRONT';
  const rearSec = activeCompound?.rearSection ?? 'REAR';

  const frontRadiusM = readEffectiveIniNumber(
    state.parsedInis,
    state.filePatches.iniValues,
    'tyres.ini',
    frontSec,
    'RADIUS'
  );
  const rearRadiusM = readEffectiveIniNumber(
    state.parsedInis,
    state.filePatches.iniValues,
    'tyres.ini',
    rearSec,
    'RADIUS'
  );
  const frontShare = readEffectiveIniNumber(
    state.parsedInis,
    state.filePatches.iniValues,
    'brakes.ini',
    'DATA',
    'FRONT_SHARE'
  );

  const tyreExternalLuts = derived.validation.externalLutChecks.filter(
    (c) => c.sourceFile === 'tyres.ini'
  );

  return (
    <div className="space-y-6">
      {/* Compound Selector */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">タイヤコンパウンド選択（tyres.ini）</h2>
            <p className="text-xs text-slate-600">
              編集およびかんたんモードのグリップ倍率調整は、選択中のコンパウンドのみに適用されます。
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {compounds.map((c) => {
              const selected = c.index === (activeCompound?.index ?? 0);
              return (
                <button
                  key={c.index}
                  type="button"
                  aria-pressed={selected}
                  onClick={() =>
                    dispatch({ type: 'SET_SELECTED_COMPOUND', compoundIndex: c.index })
                  }
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    selected
                      ? 'border-indigo-600 bg-indigo-600 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span>
                    #{c.index}: {c.name} ({c.shortName})
                  </span>
                  {c.isDefault && (
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] ${
                        selected ? 'bg-indigo-500 text-white' : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      既定
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Independent Front & Rear Grip Multiplier Sliders (§4.5) */}
      <section className="space-y-3">
        <h2 className="text-sm font-bold text-slate-900">
          グリップ倍率クイック調整（選択中コンパウンド・前後独立）
        </h2>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <GripSyncControl section={frontSec} axleJa="フロント" direction="longitudinal" />
          <GripSyncControl section={frontSec} axleJa="フロント" direction="lateral" />
          <GripSyncControl section={rearSec} axleJa="リア" direction="longitudinal" />
          <GripSyncControl section={rearSec} axleJa="リア" direction="lateral" />
        </div>
      </section>

      {/* Front & Rear Basic Tyre Params */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="space-y-3">
          <h2 className="text-sm font-bold text-slate-900">
            フロントタイヤ基本特性（[{frontSec}]）
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <ParamField def={PARAM_DEF_BY_ID.get('tyre.f_name')!} />
            <ParamField def={PARAM_DEF_BY_ID.get('tyre.f_width')!} />
            <ParamField
              def={PARAM_DEF_BY_ID.get('tyre.f_radius')!}
              extraHint={
                frontRadiusM !== null ? `タイヤ外径: ${(frontRadiusM * 2000).toFixed(1)} mm` : undefined
              }
            />
            <ParamField def={PARAM_DEF_BY_ID.get('tyre.f_rate')!} />
            <ParamField def={PARAM_DEF_BY_ID.get('tyre.f_damp')!} />
            <ParamField def={PARAM_DEF_BY_ID.get('tyre.f_p_static')!} />
            <ParamField def={PARAM_DEF_BY_ID.get('tyre.f_p_ideal')!} />
          </div>
        </section>

        <section className="space-y-3">
          <h2 className="text-sm font-bold text-slate-900">
            リアタイヤ基本特性（[{rearSec}]）
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <ParamField def={PARAM_DEF_BY_ID.get('tyre.r_name')!} />
            <ParamField def={PARAM_DEF_BY_ID.get('tyre.r_width')!} />
            <ParamField
              def={PARAM_DEF_BY_ID.get('tyre.r_radius')!}
              extraHint={
                rearRadiusM !== null ? `タイヤ外径: ${(rearRadiusM * 2000).toFixed(1)} mm` : undefined
              }
            />
            <ParamField def={PARAM_DEF_BY_ID.get('tyre.r_rate')!} />
            <ParamField def={PARAM_DEF_BY_ID.get('tyre.r_damp')!} />
            <ParamField def={PARAM_DEF_BY_ID.get('tyre.r_p_static')!} />
            <ParamField def={PARAM_DEF_BY_ID.get('tyre.r_p_ideal')!} />
          </div>
        </section>
      </div>

      {/* Brakes */}
      <section className="space-y-3">
        <h2 className="text-sm font-bold text-slate-900">ブレーキシステム（brakes.ini）</h2>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
          <ParamField def={PARAM_DEF_BY_ID.get('brk.max_torque')!} />
          <ParamField
            def={PARAM_DEF_BY_ID.get('brk.front_share')!}
            extraHint={
              frontShare !== null
                ? `リア側ブレーキ配分: ${((1 - frontShare) * 100).toFixed(1)}%`
                : undefined
            }
          />
          <ParamField def={PARAM_DEF_BY_ID.get('brk.cockpit_adj')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('brk.adj_step')!} />
          {isDetail && <ParamField def={PARAM_DEF_BY_ID.get('brk.handbrake')!} />}
        </div>
      </section>

      {/* Detail Mode Tyre Params + Thermal & External .lut Reference Check */}
      {isDetail && (
        <>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {(['f', 'r'] as const).map((p) => (
              <section key={`tyre-detail-${p}`} className="space-y-3">
                <h2 className="text-sm font-bold text-slate-900">
                  {p === 'f' ? `フロント詳細パラメータ ([${frontSec}])` : `リア詳細パラメータ ([${rearSec}])`}
                </h2>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {TYRE_DETAIL_SUFFIXES.map((s) => (
                    <ParamField key={s} def={PARAM_DEF_BY_ID.get(`tyre.${p}_${s}`)!} />
                  ))}
                </div>
              </section>
            ))}
          </div>

          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs text-xs space-y-2.5">
            <h2 className="text-sm font-bold text-slate-900">
              連動サーマルセクション・外部 .lut ファイル参照チェック（読取専用）
            </h2>
            <p className="text-slate-600">
              選択中コンパウンドの連動セクション:{' '}
              <code>{activeCompound?.thermalFrontSection ?? 'なし'}</code> /{' '}
              <code>{activeCompound?.thermalRearSection ?? 'なし'}</code>
            </p>
            {tyreExternalLuts.length === 0 ? (
              <p className="text-slate-500">外部 .lut 参照は検出されませんでした。</p>
            ) : (
              <ul className="space-y-1">
                {tyreExternalLuts.map((ref, idx) => (
                  <li key={idx} className="flex items-center gap-2">
                    {ref.resolvedPath && !ref.caseMismatch ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                    )}
                    <span className="font-mono">
                      [{ref.sourceSection}] {ref.sourceKey} = {ref.declaredRef}
                    </span>
                    <span className="text-slate-600">
                      {ref.resolvedPath === null
                        ? '→ 欠落（ファイルが見つかりません）'
                        : ref.caseMismatch
                          ? `→ 大文字小文字ずれ（実ファイル: ${ref.resolvedPath}）`
                          : '→ 正常'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
