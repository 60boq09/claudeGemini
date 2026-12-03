import { useState } from 'react';
import { AlertTriangle, Info, ShieldAlert, X } from 'lucide-react';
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
    <div className={`mx-auto max-w-6xl px-4 ${hasAnyBanner ? 'pt-3 space-y-2' : ''}`}>
      {/* Non-Secure Context Warning */}
      {isInsecure && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-[4px] border border-[var(--wb-danger-border)] border-l-4 border-l-[var(--wb-danger)] bg-[var(--wb-danger-bg)] px-3.5 py-2.5 text-sm text-[var(--wb-text)]"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--wb-danger)]" aria-hidden="true" />
          <p className="max-w-[68ch] leading-relaxed">
            <strong className="text-[var(--wb-danger)]">HTTPS または localhost で開いてください：</strong>
            現在の環境では Web Crypto API が制限されているため、ハッシュ検証機能などが利用できません。
          </p>
        </div>
      )}

      {/* Trial Preset Notice (FR-01-2: calm left-accent workbench strip) */}
      {state.dataset.sourceKind === 'preset' && (
        <div
          data-testid="preset-trial-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-[var(--wb-border)] border-l-4 border-l-[var(--wb-accent)] bg-[var(--wb-surface)] px-3.5 py-2.5 text-xs text-[var(--wb-text)]"
        >
          <div className="flex items-start gap-2.5 max-w-[74ch]">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--wb-accent)]" aria-hidden="true" />
            <div className="leading-relaxed">
              <p className="font-semibold text-[var(--wb-text)]">
                試用サンプル（架空の FSAE ICV データ）を表示中です — 3D モデル等は含まれないため、そのまま単独では AC で走行できません。
              </p>
              <p className="text-[var(--wb-text-secondary)]">
                実車パラメータを編集するには、チームの展開済み <code>data</code> フォルダまたは <code>.zip</code> を読み込んでください。
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenImport}
            className="wb-btn-primary shrink-0 px-3.5 text-xs"
          >
            チーム車両データを読み込む
          </button>
        </div>
      )}

      {/* Sibling data.acd Notice */}
      {state.dataset.hasSiblingDataAcd && (
        <div className="flex items-start gap-2.5 rounded-[4px] border border-[var(--wb-warn-border)] border-l-4 border-l-[#b4690e] bg-[var(--wb-warn-bg)] px-3.5 py-2.5 text-xs text-[var(--wb-text)]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--wb-warn)]" aria-hidden="true" />
          <p className="max-w-[76ch] leading-relaxed">
            <strong className="text-[var(--wb-warn)]">data.acd を同一車両フォルダ内で検出：</strong>
            Assetto Corsa 本体は <code>data.acd</code> があると展開済み <code>data</code> フォルダより優先します。書き出した ZIP を反映する際は <code>data.acd.bak</code> にリネーム退避するか、Content Manager で再パックしてください。
          </p>
        </div>
      )}

      {/* Load-time Warnings */}
      {state.dataset.loadWarnings.length > 0 && (
        <details
          open
          data-testid="load-warnings-banner"
          className="wb-disclosure rounded-[4px] border border-[var(--wb-warn-border)] border-l-4 border-l-[#b4690e] bg-[var(--wb-warn-bg)] px-3.5 py-2.5 text-xs text-[var(--wb-text)]"
        >
          <summary className="flex items-center gap-2 font-semibold text-[var(--wb-warn)]">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>読込時の注意事項（{state.dataset.loadWarnings.length} 件）</span>
          </summary>
          <ul className="mt-1.5 list-disc space-y-1 pl-6 leading-relaxed text-[var(--wb-text-secondary)]">
            {state.dataset.loadWarnings.map((w) => (
              <li key={w.id}>{w.messageJa}</li>
            ))}
          </ul>
        </details>
      )}

      {/* Multi-Tab Conflict / Persist-On Mismatch Banner */}
      {state.syncConflict && (
        <div
          role="alert"
          data-testid="sync-conflict-banner"
          className="rounded-[4px] border border-[var(--wb-danger-border)] border-l-4 border-l-[var(--wb-danger)] bg-[var(--wb-danger-bg)] px-3.5 py-3 text-xs text-[var(--wb-text)]"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--wb-danger)]" aria-hidden="true" />
            <div className="flex-1">
              <p className="font-bold text-[var(--wb-danger)]">複数タブ同期の競合を検知しました</p>
              <p className="mt-0.5 max-w-[70ch] leading-relaxed">{state.syncConflict.messageJa}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {state.syncConflict.kind === 'persist-on-mismatch' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setConfirmOverwrite(true)}
                      className="wb-btn-danger px-3 text-xs"
                    >
                      このタブの車両で DB を上書きして ON
                    </button>
                    <button
                      type="button"
                      onClick={() => actions.resolveConflictContinueMemoryOnly()}
                      className="wb-btn-secondary px-3 text-xs"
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
                      className="wb-btn-primary px-3 text-xs"
                    >
                      最新を読み直す
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmOverwrite(true)}
                      className="wb-btn-secondary px-3 text-xs text-[var(--wb-danger)]"
                    >
                      このタブの内容で上書き保存
                    </button>
                    <button
                      type="button"
                      onClick={() => actions.resolveConflictContinueMemoryOnly()}
                      className="wb-btn-ghost px-2.5 text-xs"
                    >
                      自動保存を停止して作業続行
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Load Failure Banner */}
      {state.loadError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-[4px] border border-[var(--wb-danger-border)] border-l-4 border-l-[var(--wb-danger)] bg-[var(--wb-danger-bg)] px-3.5 py-2.5 text-xs text-[var(--wb-text)]"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--wb-danger)]" aria-hidden="true" />
            <span className="max-w-[72ch] leading-relaxed">{state.loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => dispatch({ type: 'CLEAR_LOAD_ERROR' })}
            aria-label="エラー表示を閉じる"
            className="wb-btn-ghost p-1"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Polite live region container kept mounted for reliable screen reader announcements */}
      <div role="status" aria-live="polite" aria-atomic="true">
        {state.noticeBanner && (
          <div
            className={`flex items-start justify-between gap-2 rounded-[4px] border border-l-4 px-3.5 py-2.5 text-xs text-[var(--wb-text)] ${
              state.noticeBanner.kind === 'error'
                ? 'border-[var(--wb-danger-border)] border-l-[var(--wb-danger)] bg-[var(--wb-danger-bg)]'
                : state.noticeBanner.kind === 'warning'
                  ? 'border-[var(--wb-warn-border)] border-l-[#b4690e] bg-[var(--wb-warn-bg)]'
                  : 'border-[var(--wb-ok-border)] border-l-[var(--wb-ok)] bg-[var(--wb-ok-bg)]'
            }`}
          >
            <span className="max-w-[72ch] leading-relaxed">{state.noticeBanner.messageJa}</span>
            <button
              type="button"
              onClick={() => dispatch({ type: 'SET_NOTICE_BANNER', notice: null })}
              aria-label="通知を閉じる"
              className="wb-btn-ghost p-1"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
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
          他タブで保存された変更は、このタブの現在の内容で上書きされます（CAS リビジョン検証付きで実行し、確認中にさらに別タブで更新された場合は再度警告します）。
        </p>
      </ConfirmModal>
    </div>
  );
}
