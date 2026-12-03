import { AlertTriangle, CheckCircle2, RotateCcw } from 'lucide-react';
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
  const isDetail = state.editMode === 'detail';
  const tyresDoc = state.parsedInis.get('tyres.ini');
  const secPatches = state.filePatches.iniValues['tyres.ini']?.[section];
  const specs = collectGripKeySpecs(tyresDoc, section, direction, secPatches);
  const syncState = deriveGripSyncState(specs);

  const dirJa = direction === 'longitudinal' ? '縦グリップ倍率（加速・制動）' : '横グリップ倍率（コーナリング）';

  if (syncState.status === 'unavailable') {
    return (
      <div className="bg-[var(--wb-surface-subtle)] px-4 py-3 text-xs text-[var(--wb-text-muted)]">
        <p className="font-medium">{axleJa} {dirJa}</p>
        <p className="mt-0.5">対象グリップキーが存在しないため調整できません。</p>
      </div>
    );
  }

  if (syncState.status === 'diverged') {
    return (
      <div
        data-testid={`grip-diverged-${section}-${direction}`}
        className="border-l-[3px] border-l-[#b4690e] bg-[var(--wb-warn-bg)] px-4 py-3 text-xs text-[var(--wb-text)]"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="font-semibold">{axleJa} {dirJa}</p>
          <span className="font-semibold text-[var(--wb-warn)]">個別編集済み（詳細モード設定中）</span>
        </div>
        <p className="mt-1 leading-relaxed text-[var(--wb-text-secondary)]">
          <code>{syncState.keys.join(' / ')}</code> が個別比率で編集されているため、上書き防止のため同期スライダーを停止しています。
        </p>
        <button
          type="button"
          onClick={() => dispatch({ type: 'RESET_GRIP_GROUP', section, direction })}
          className="wb-btn-secondary mt-2 inline-flex items-center gap-1 px-2.5 text-xs"
        >
          <RotateCcw className="h-3 w-3" aria-hidden="true" />
          元比率（100%）にリセットして再同期
        </button>
      </div>
    );
  }

  const pct = Math.round(syncState.mult * 100);
  const isModified = Math.abs(syncState.mult - 1) > 1e-6;

  return (
    <div
      className={`border-l-[3px] px-4 py-3 transition-colors ${
        isModified
          ? 'border-l-[var(--wb-accent)] bg-[var(--wb-accent-subtle)]/55'
          : 'border-l-transparent bg-[var(--wb-surface)]'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <span className="text-sm font-medium text-[var(--wb-text)]">
            {axleJa} {dirJa}
          </span>
          {isDetail && (
            <span className="ml-2 font-mono text-xs text-[var(--wb-text-muted)]">
              ({syncState.keys.join(' + ')})
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <span
            className="min-w-[3.25rem] text-right font-mono text-sm font-bold tabular-nums text-[var(--wb-accent)]"
            data-testid={`grip-pct-${section}-${direction}`}
          >
            {pct}%
          </span>
          <div className="flex w-7 shrink-0 justify-end">
            {isModified && (
              <button
                type="button"
                onClick={() => dispatch({ type: 'RESET_GRIP_GROUP', section, direction })}
                title="100% に戻す"
                aria-label={`${axleJa} ${dirJa} を 100% に戻す`}
                className="wb-btn-ghost inline-flex h-7 w-7 min-h-0 items-center justify-center p-0 text-[var(--wb-accent)]"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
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
        className="param-slider mt-2.5 w-full"
      />
      <div className="mt-1 flex justify-between font-mono text-xs tabular-nums text-[var(--wb-text-muted)]">
        <span>60%</span>
        <span>100% (元値)</span>
        <span>150%</span>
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
      {/* Chunk 1: Compound Selector + Grip Ratio Quick Adjust (combined into 1 clean workbench sheet) */}
      <section className="wb-sheet overflow-hidden">
        <div className="wb-sheet-header flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-[var(--wb-text)]">
              コンパウンド選択・グリップ倍率調整
            </h2>
            <p className="text-xs text-[var(--wb-text-muted)]">
              選択中のタイヤコンパウンドのみ編集されます。
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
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
                  className={`min-h-[32px] rounded-[4px] border px-3 text-xs font-semibold transition-colors ${
                    selected
                      ? 'border-[var(--wb-accent)] bg-[var(--wb-accent)] text-white'
                      : 'border-[var(--wb-border-strong)] bg-[var(--wb-surface)] text-[var(--wb-text)] hover:bg-[var(--wb-surface-subtle)]'
                  }`}
                >
                  #{c.index}: {c.name} ({c.shortName}){c.isDefault ? ' [既定]' : ''}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 divide-y divide-[var(--wb-border-subtle)] md:grid-cols-2 md:divide-x md:divide-y-0">
          <div className="divide-y divide-[var(--wb-border-subtle)]">
            <GripSyncControl section={frontSec} axleJa="フロント" direction="longitudinal" />
            <GripSyncControl section={frontSec} axleJa="フロント" direction="lateral" />
          </div>
          <div className="divide-y divide-[var(--wb-border-subtle)]">
            <GripSyncControl section={rearSec} axleJa="リア" direction="longitudinal" />
            <GripSyncControl section={rearSec} axleJa="リア" direction="lateral" />
          </div>
        </div>
      </section>

      {/* Chunk 2: Side-by-side Front & Rear Basic Tyre Spec Sheets */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="wb-sheet overflow-hidden">
          <div className="wb-sheet-header flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-bold text-[var(--wb-text)]">フロントタイヤ基本特性</h2>
            {isDetail && (
              <span className="font-mono text-xs text-[var(--wb-text-muted)]">[{frontSec}]</span>
            )}
          </div>
          <div className="divide-y divide-[var(--wb-border-subtle)]">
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

        <section className="wb-sheet overflow-hidden">
          <div className="wb-sheet-header flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-bold text-[var(--wb-text)]">リアタイヤ基本特性</h2>
            {isDetail && (
              <span className="font-mono text-xs text-[var(--wb-text-muted)]">[{rearSec}]</span>
            )}
          </div>
          <div className="divide-y divide-[var(--wb-border-subtle)]">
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

      {/* Chunk 3: Brakes */}
      <section className="wb-sheet overflow-hidden">
        <div className="wb-sheet-header flex items-baseline justify-between gap-2">
          <h2 className="text-sm font-bold text-[var(--wb-text)]">ブレーキシステム</h2>
          {isDetail && (
            <span className="font-mono text-xs text-[var(--wb-text-muted)]">brakes.ini [DATA]</span>
          )}
        </div>
        <div className="divide-y divide-[var(--wb-border-subtle)]">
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
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {(['f', 'r'] as const).map((p) => (
              <section key={`tyre-detail-${p}`} className="wb-sheet overflow-hidden">
                <div className="wb-sheet-header flex items-baseline justify-between gap-2">
                  <h2 className="text-sm font-bold text-[var(--wb-text)]">
                    {p === 'f' ? 'フロント詳細パラメータ' : 'リア詳細パラメータ'}
                  </h2>
                  <span className="font-mono text-xs text-[var(--wb-text-muted)]">
                    [{p === 'f' ? frontSec : rearSec}]
                  </span>
                </div>
                <div className="divide-y divide-[var(--wb-border-subtle)]">
                  {TYRE_DETAIL_SUFFIXES.map((s) => (
                    <ParamField key={s} def={PARAM_DEF_BY_ID.get(`tyre.${p}_${s}`)!} />
                  ))}
                </div>
              </section>
            ))}
          </div>

          <section className="wb-sheet overflow-hidden text-xs">
            <div className="wb-sheet-header">
              <h2 className="text-sm font-bold text-[var(--wb-text)]">
                連動サーマルセクション・外部 .lut ファイル参照チェック（読取専用）
              </h2>
            </div>
            <div className="p-4 space-y-2.5">
              <p className="text-[var(--wb-text-secondary)]">
                選択中コンパウンドの連動セクション:{' '}
                <code>{activeCompound?.thermalFrontSection ?? 'なし'}</code> /{' '}
                <code>{activeCompound?.thermalRearSection ?? 'なし'}</code>
              </p>
              {tyreExternalLuts.length === 0 ? (
                <p className="text-[var(--wb-text-muted)]">外部 .lut 参照は検出されませんでした。</p>
              ) : (
                <ul className="divide-y divide-[var(--wb-border-subtle)] rounded-[4px] border border-[var(--wb-border)]">
                  {tyreExternalLuts.map((ref, idx) => (
                    <li key={idx} className="flex flex-wrap items-center gap-2 px-3 py-2">
                      {ref.resolvedPath && !ref.caseMismatch ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--wb-ok)]" aria-hidden="true" />
                      ) : (
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--wb-warn)]" aria-hidden="true" />
                      )}
                      <span className="font-mono text-[var(--wb-text)]">
                        [{ref.sourceSection}] {ref.sourceKey} = {ref.declaredRef}
                      </span>
                      <span className="text-[var(--wb-text-secondary)]">
                        {ref.resolvedPath === null
                          ? '— 欠落（ファイルが見つかりません）'
                          : ref.caseMismatch
                            ? `— 大文字小文字ずれ（実ファイル: ${ref.resolvedPath}）`
                            : '— 正常'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
