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

  const dirJa =
    direction === 'longitudinal'
      ? '縦グリップ倍率（加速・制動）'
      : '横グリップ倍率（コーナリング）';

  if (syncState.status === 'unavailable') {
    return (
      <div className="bg-[var(--win-surface-subtle)] px-4 py-3 text-xs text-[var(--win-text-secondary)]">
        <p>{axleJa} {dirJa}</p>
        <p className="mt-0.5">対象グリップキーが存在しないため調整できません。</p>
      </div>
    );
  }

  if (syncState.status === 'diverged') {
    return (
      <div
        data-testid={`grip-diverged-${section}-${direction}`}
        className="bg-[var(--win-warn-bg)] px-4 py-3 text-xs text-[var(--win-text)]"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="font-bold">
            {axleJa} {dirJa}
          </p>
          <span className="font-bold text-[var(--win-warn)]">個別編集済</span>
        </div>
        <p className="mt-1 leading-relaxed text-[var(--win-text-secondary)]">
          <code>{syncState.keys.join(' / ')}</code> が個別比率で編集されているため、同期スライダーを停止しています。
        </p>
        <button
          type="button"
          onClick={() => dispatch({ type: 'RESET_GRIP_GROUP', section, direction })}
          className="win-btn-secondary mt-2 min-h-[28px] px-3 text-xs"
        >
          元比率（100%）にリセットして再同期
        </button>
      </div>
    );
  }

  const pct = Math.round(syncState.mult * 100);
  const isModified = Math.abs(syncState.mult - 1) > 1e-6;

  return (
    <div
      className={`px-4 py-3 transition-colors ${
        isModified ? 'bg-[var(--win-accent-tint)]' : 'bg-[var(--win-surface)]'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <span className="text-sm text-[var(--win-text)]">
            {axleJa} {dirJa}
          </span>
          {isDetail && (
            <span className="ml-2 font-mono text-xs text-[var(--win-text-secondary)]">
              ({syncState.keys.join(' + ')})
            </span>
          )}
          {isModified && (
            <span className="ml-2 text-xs font-bold text-[var(--win-accent)]">変更済</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span
            className="min-w-[3.25rem] text-right text-sm font-bold tabular-nums text-[var(--win-accent)]"
            data-testid={`grip-pct-${section}-${direction}`}
          >
            {pct}%
          </span>
          <div className="flex w-[56px] shrink-0 justify-end">
            {isModified && (
              <button
                type="button"
                onClick={() => dispatch({ type: 'RESET_GRIP_GROUP', section, direction })}
                title="100% に戻す"
                aria-label={`${axleJa} ${dirJa} を 100% に戻す`}
                className="win-btn-subtle px-1.5 text-xs text-[var(--win-accent)]"
              >
                元に戻す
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
        className="win-slider mt-2 w-full"
      />
      <div className="mt-1 flex justify-between text-xs tabular-nums text-[var(--win-text-secondary)]">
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
      {/* Compound Selector & Grip Sliders */}
      <section>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[var(--win-text)]">
            コンパウンド選択・グリップ倍率
          </h3>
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
                  className={`min-h-[30px] rounded border px-3 text-xs transition-colors ${
                    selected
                      ? 'border-[var(--win-accent-hover)] bg-[var(--win-accent)] font-bold text-white'
                      : 'border-[var(--win-border-control)] bg-[var(--win-surface)] text-[var(--win-text)] hover:bg-[var(--win-surface-hover)]'
                  }`}
                >
                  #{c.index}: {c.name} ({c.shortName}){c.isDefault ? '（既定）' : ''}
                </button>
              );
            })}
          </div>
        </div>

        <div className="win-card grid grid-cols-1 divide-y divide-[var(--win-divider)] overflow-hidden md:grid-cols-2 md:divide-x md:divide-y-0">
          <div className="divide-y divide-[var(--win-divider)]">
            <GripSyncControl section={frontSec} axleJa="フロント" direction="longitudinal" />
            <GripSyncControl section={frontSec} axleJa="フロント" direction="lateral" />
          </div>
          <div className="divide-y divide-[var(--win-divider)]">
            <GripSyncControl section={rearSec} axleJa="リア" direction="longitudinal" />
            <GripSyncControl section={rearSec} axleJa="リア" direction="lateral" />
          </div>
        </div>
      </section>

      {/* Front & Rear Basic Tyre Specs */}
      <section>
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h3 className="text-sm font-bold text-[var(--win-text)]">フロントタイヤ基本特性</h3>
          {isDetail && (
            <span className="font-mono text-xs text-[var(--win-text-secondary)]">[{frontSec}]</span>
          )}
        </div>
        <div className="win-card divide-y divide-[var(--win-divider)] overflow-hidden">
          <ParamField def={PARAM_DEF_BY_ID.get('tyre.f_name')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('tyre.f_width')!} />
          <ParamField
            def={PARAM_DEF_BY_ID.get('tyre.f_radius')!}
            extraHint={
              frontRadiusM !== null && frontRadiusM > 0
                ? `タイヤ外径: ${(frontRadiusM * 2000).toFixed(1)} mm`
                : 'タイヤ外径: —'
            }
          />
          <ParamField def={PARAM_DEF_BY_ID.get('tyre.f_rate')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('tyre.f_damp')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('tyre.f_p_static')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('tyre.f_p_ideal')!} />
        </div>
      </section>

      <section>
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h3 className="text-sm font-bold text-[var(--win-text)]">リアタイヤ基本特性</h3>
          {isDetail && (
            <span className="font-mono text-xs text-[var(--win-text-secondary)]">[{rearSec}]</span>
          )}
        </div>
        <div className="win-card divide-y divide-[var(--win-divider)] overflow-hidden">
          <ParamField def={PARAM_DEF_BY_ID.get('tyre.r_name')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('tyre.r_width')!} />
          <ParamField
            def={PARAM_DEF_BY_ID.get('tyre.r_radius')!}
            extraHint={
              rearRadiusM !== null && rearRadiusM > 0
                ? `タイヤ外径: ${(rearRadiusM * 2000).toFixed(1)} mm`
                : 'タイヤ外径: —'
            }
          />
          <ParamField def={PARAM_DEF_BY_ID.get('tyre.r_rate')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('tyre.r_damp')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('tyre.r_p_static')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('tyre.r_p_ideal')!} />
        </div>
      </section>

      {/* Brakes */}
      <section>
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h3 className="text-sm font-bold text-[var(--win-text)]">ブレーキ</h3>
          {isDetail && (
            <span className="font-mono text-xs text-[var(--win-text-secondary)]">brakes.ini [DATA]</span>
          )}
        </div>
        <div className="win-card divide-y divide-[var(--win-divider)] overflow-hidden">
          <ParamField def={PARAM_DEF_BY_ID.get('brk.max_torque')!} />
          <ParamField
            def={PARAM_DEF_BY_ID.get('brk.front_share')!}
            extraHint={
              frontShare !== null && frontShare >= 0 && frontShare <= 1
                ? `リア側ブレーキ配分: ${((1 - frontShare) * 100).toFixed(1)}%`
                : 'リア側ブレーキ配分: —'
            }
          />
          <ParamField def={PARAM_DEF_BY_ID.get('brk.cockpit_adj')!} />
          <ParamField def={PARAM_DEF_BY_ID.get('brk.adj_step')!} />
          {isDetail && <ParamField def={PARAM_DEF_BY_ID.get('brk.handbrake')!} />}
        </div>
      </section>

      {/* Detail Mode Sections */}
      {isDetail && (
        <>
          {(['f', 'r'] as const).map((p) => (
            <section key={`tyre-detail-${p}`}>
              <div className="mb-2 flex items-baseline justify-between gap-2">
                <h3 className="text-sm font-bold text-[var(--win-text)]">
                  {p === 'f' ? 'フロント詳細パラメータ' : 'リア詳細パラメータ'}
                </h3>
                <span className="font-mono text-xs text-[var(--win-text-secondary)]">
                  [{p === 'f' ? frontSec : rearSec}]
                </span>
              </div>
              <div className="win-card divide-y divide-[var(--win-divider)] overflow-hidden">
                {TYRE_DETAIL_SUFFIXES.map((s) => (
                  <ParamField key={s} def={PARAM_DEF_BY_ID.get(`tyre.${p}_${s}`)!} />
                ))}
              </div>
            </section>
          ))}

          <section className="text-xs">
            <h3 className="mb-2 text-sm font-bold text-[var(--win-text)]">
              連動サーマルセクション・外部 .lut 参照チェック
            </h3>
            <div className="win-card overflow-hidden">
              <div className="border-b border-[var(--win-divider)] px-4 py-2.5 text-[var(--win-text-secondary)]">
                連動セクション:{' '}
                <code>{activeCompound?.thermalFrontSection ?? 'なし'}</code> /{' '}
                <code>{activeCompound?.thermalRearSection ?? 'なし'}</code>
              </div>
              {tyreExternalLuts.length === 0 ? (
                <p className="px-4 py-3 text-[var(--win-text-secondary)]">
                  外部 .lut 参照は検出されませんでした。
                </p>
              ) : (
                <ul className="divide-y divide-[var(--win-divider)]">
                  {tyreExternalLuts.map((ref, idx) => (
                    <li key={idx} className="flex flex-wrap items-center gap-2 px-4 py-2.5">
                      <span
                        className={`font-bold ${
                          ref.resolvedPath && !ref.caseMismatch
                            ? 'text-[var(--win-ok)]'
                            : 'text-[var(--win-warn)]'
                        }`}
                      >
                        {ref.resolvedPath && !ref.caseMismatch ? '正常' : '注意'}
                      </span>
                      <code className="font-mono text-[var(--win-text)]">
                        [{ref.sourceSection}] {ref.sourceKey} = {ref.declaredRef}
                      </code>
                      <span className="text-[var(--win-text-secondary)]">
                        {ref.resolvedPath === null
                          ? '（ファイルが見つかりません）'
                          : ref.caseMismatch
                            ? `（大文字小文字ずれ: 実ファイル ${ref.resolvedPath}）`
                            : ''}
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
