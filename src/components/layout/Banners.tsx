import { useState } from 'react';
import {
  useWorkspaceActions,
  useWorkspaceDerived,
  useWorkspaceDispatch,
  useWorkspaceState,
} from '../../state/WorkspaceContext';
import { ConfirmModal } from '../common/ConfirmModal';

export interface BannersProps {
  onOpenImport: () => void;
}

export function Banners({ onOpenImport }: BannersProps) {
  const state = useWorkspaceState();
  const derived = useWorkspaceDerived();
  const dispatch = useWorkspaceDispatch();
  const actions = useWorkspaceActions();
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);

  const isInsecure =
    typeof window !== 'undefined' &&
    (!window.isSecureContext || !globalThis.crypto?.subtle);

  const hasAnyBanner =
    isInsecure ||
    state.dataset.sourceKind === 'preset' ||
    state.dataset.hasSiblingDataAcd ||
    state.dataset.loadWarnings.length > 0 ||
    state.syncConflict !== null ||
    state.loadError !== null ||
    state.noticeBanner !== null;

  return (
    <div className={hasAnyBanner ? 'mb-5 space-y-2.5' : ''}>
      {/* Non-Secure Context InfoBar */}
      {isInsecure && (
        <div
          role="alert"
          className="rounded border border-[var(--win-danger-border)] bg-[var(--win-danger-bg)] px-4 py-3 text-xs text-[var(--win-text)]"
        >
          <p className="max-w-[74ch] leading-relaxed">
            <strong className="text-[var(--win-danger)]">HTTPS または localhost で開いてください：</strong>
            現在の環境では Web Crypto API が制限されているため、ハッシュ検証機能などが利用できません。
          </p>
        </div>
      )}

      {/* Trial Preset InfoBar (FR-01-2): full card on Tab 1 & Tab 5, compact bar on Tabs 2-4 */}
      {state.dataset.sourceKind === 'preset' &&
        (state.activeTab === 'body' || state.activeTab === 'review' ? (
          <div
            data-testid="preset-trial-banner"
            className="flex flex-col gap-3 rounded border border-[var(--win-accent)] bg-[var(--win-surface)] px-4 py-3 text-xs text-[var(--win-text)] sm:flex-row sm:items-center sm:justify-between sm:gap-4"
          >
            <div className="min-w-0 flex-1 space-y-0.5 leading-relaxed">
              <p className="flex items-center gap-2 font-bold text-[var(--win-accent)]">
                <span
                  aria-hidden="true"
                  className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[var(--win-accent)] text-xs font-bold leading-none text-white"
                >
                  i
                </span>
                <span>試用サンプル車両を表示中</span>
              </p>
              <p className="pl-6 text-[var(--win-text-secondary)]">
                3D モデル等は含まれないため、そのまま単独では AC で走行できません。実車を編集する場合はチームの <code>data</code> フォルダまたは <code>.zip</code> を読み込んでください。
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenImport}
              className="win-btn-primary shrink-0 self-start px-3.5 text-xs sm:self-center"
            >
              チーム車両データを読み込む
            </button>
          </div>
        ) : (
          <div
            data-testid="preset-trial-banner"
            className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--win-accent)] bg-[var(--win-surface)] px-3.5 py-2 text-xs text-[var(--win-text)]"
          >
            <p className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[var(--win-accent)] text-xs font-bold leading-none text-white"
              >
                i
              </span>
              <span className="font-bold text-[var(--win-accent)]">試用サンプル車両を表示中</span>
              <span className="hidden text-[var(--win-text-secondary)] sm:inline">
                （単独では AC 走行不可）
              </span>
            </p>
            <button
              type="button"
              onClick={onOpenImport}
              className="win-btn-secondary shrink-0 px-2.5 text-xs text-[var(--win-accent)]"
            >
              チーム車両データを読み込む
            </button>
          </div>
        ))}

      {/* Sibling data.acd Notice */}
      {state.dataset.hasSiblingDataAcd && (
        <div className="rounded border border-[var(--win-warn-border)] bg-[var(--win-warn-bg)] px-4 py-2.5 text-xs text-[var(--win-text)]">
          <p className="max-w-[78ch] leading-relaxed">
            <strong className="text-[var(--win-warn)]">注意：</strong>
            同一フォルダ内に <code>data.acd</code> を検出しました。AC 本体は <code>data.acd</code> を優先して読み込むため、反映時は <code>data.acd.bak</code> にリネーム退避するか Content Manager で再パックしてください。
          </p>
        </div>
      )}

      {/* Load-time Warnings */}
      {state.dataset.loadWarnings.length > 0 && (
        <details
          open
          data-testid="load-warnings-banner"
          className="win-disclosure rounded border border-[var(--win-warn-border)] bg-[var(--win-warn-bg)] px-4 py-2.5 text-xs text-[var(--win-text)]"
        >
          <summary className="font-bold text-[var(--win-warn)]">
            読込時の注意事項（{state.dataset.loadWarnings.length} 件）
          </summary>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 leading-relaxed text-[var(--win-text)]">
            {state.dataset.loadWarnings.map((w) => (
              <li key={w.id}>{w.messageJa}</li>
            ))}
          </ul>
        </details>
      )}

      {/* Multi-Tab Conflict / Persist-On Mismatch */}
      {state.syncConflict && (
        <div
          role="alert"
          data-testid="sync-conflict-banner"
          className="rounded border border-[var(--win-danger-border)] bg-[var(--win-danger-bg)] px-4 py-3 text-xs text-[var(--win-text)]"
        >
          <p className="font-bold text-[var(--win-danger)]">複数タブ同期の競合を検知しました</p>
          <p className="mt-1 max-w-[74ch] leading-relaxed">{state.syncConflict.messageJa}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {state.syncConflict.kind === 'persist-on-mismatch' ? (
              <>
                <button
                  type="button"
                  onClick={() => setConfirmOverwrite(true)}
                  className="win-btn-danger px-3 text-xs"
                >
                  このタブの車両で DB を上書きして ON
                </button>
                <button
                  type="button"
                  onClick={() => actions.resolveConflictContinueMemoryOnly()}
                  className="win-btn-secondary px-3 text-xs"
                >
                  このタブは OFF のまま続行
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (derived.hasChanges) {
                      setConfirmReload(true);
                    } else {
                      void actions.resolveConflictReloadLatest();
                    }
                  }}
                  className="win-btn-primary px-3 text-xs"
                >
                  最新を読み直す
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmOverwrite(true)}
                  className="win-btn-secondary px-3 text-xs text-[var(--win-danger)]"
                >
                  このタブの内容で上書き保存
                </button>
                <button
                  type="button"
                  onClick={() => actions.resolveConflictContinueMemoryOnly()}
                  className="win-btn-subtle px-2.5 text-xs"
                >
                  自動保存を停止して作業続行
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Load Failure */}
      {state.loadError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded border border-[var(--win-danger-border)] bg-[var(--win-danger-bg)] px-4 py-2.5 text-xs text-[var(--win-text)]"
        >
          <span className="max-w-[74ch] leading-relaxed">
            <strong className="text-[var(--win-danger)]">エラー：</strong>
            {state.loadError}
          </span>
          <button
            type="button"
            onClick={() => dispatch({ type: 'CLEAR_LOAD_ERROR' })}
            aria-label="エラー表示を閉じる"
            className="win-btn-subtle shrink-0 px-2 text-xs"
          >
            閉じる
          </button>
        </div>
      )}

      {/* Polite Live Region kept mounted */}
      <div role="status" aria-live="polite" aria-atomic="true">
        {state.noticeBanner && (
          <div
            className={`flex items-start justify-between gap-2 rounded border px-4 py-2.5 text-xs text-[var(--win-text)] ${
              state.noticeBanner.kind === 'error'
                ? 'border-[var(--win-danger-border)] bg-[var(--win-danger-bg)]'
                : state.noticeBanner.kind === 'warning'
                  ? 'border-[var(--win-warn-border)] bg-[var(--win-warn-bg)]'
                  : 'border-[var(--win-ok-border)] bg-[var(--win-ok-bg)]'
            }`}
          >
            <span className="max-w-[74ch] leading-relaxed">{state.noticeBanner.messageJa}</span>
            <button
              type="button"
              onClick={() => dispatch({ type: 'SET_NOTICE_BANNER', notice: null })}
              aria-label="通知を閉じる"
              className="win-btn-subtle shrink-0 px-2 text-xs"
            >
              閉じる
            </button>
          </div>
        )}
      </div>

      <ConfirmModal
        open={confirmReload}
        title="このタブの未保存変更を破棄して最新データを読み込みますか？"
        confirmLabel="破棄して最新を読み込む"
        danger
        onConfirm={() => {
          setConfirmReload(false);
          void actions.resolveConflictReloadLatest();
        }}
        onCancel={() => setConfirmReload(false)}
      >
        <p>
          このタブには <strong className="tabular-nums">{derived.changeCount} 件</strong> の変更があります。ブラウザに保存されている最新データを読み直すと、このタブの未保存変更は破棄されます。
        </p>
      </ConfirmModal>

      <ConfirmModal
        open={confirmOverwrite}
        title="ブラウザ保存データをこのタブの内容で上書きしますか？"
        confirmLabel="上書き保存する"
        danger
        onConfirm={() => {
          setConfirmOverwrite(false);
          void actions.resolveConflictForceOverwrite();
        }}
        onCancel={() => setConfirmOverwrite(false)}
      >
        <p>
          他タブで保存された変更は、このタブの現在の内容で上書きされます（確認中にさらに別タブで更新された場合は再度警告します）。
        </p>
      </ConfirmModal>
    </div>
  );
}
