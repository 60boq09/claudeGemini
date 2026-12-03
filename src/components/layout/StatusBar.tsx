import { useState } from 'react';
import { Database, HardDrive, Trash2 } from 'lucide-react';
import {
  useWorkspaceActions,
  useWorkspaceDerived,
  useWorkspaceState,
} from '../../state/WorkspaceContext';
import { ConfirmModal } from '../common/ConfirmModal';

/**
 * Grounded desktop-workbench status bar housing browser-storage settings and the
 * physically isolated destructive "Clear All" action (FR-06-1 / FR-06-3).
 */
export function StatusBar() {
  const state = useWorkspaceState();
  const derived = useWorkspaceDerived();
  const actions = useWorkspaceActions();

  const [showDisableModal, setShowDisableModal] = useState(false);
  const [showClearAllModal, setShowClearAllModal] = useState(false);
  const [showPausedEnableModal, setShowPausedEnableModal] = useState(false);
  const [showPausedRestoreConfirm, setShowPausedRestoreConfirm] = useState(false);
  const [showPausedDiscardConfirm, setShowPausedDiscardConfirm] = useState(false);

  const isPersistOn = state.persistenceMode === 'on';

  const handleTogglePersist = () => {
    if (isPersistOn) {
      setShowDisableModal(true);
    } else if (state.hasPausedStorageData) {
      setShowPausedEnableModal(true);
    } else {
      void actions.enablePersistence();
    }
  };

  const handleClickRestorePaused = () => {
    if (derived.hasChanges || state.snapshots.length > 0) {
      setShowPausedRestoreConfirm(true);
    } else {
      void actions.restorePausedData();
    }
  };

  return (
    <>
      <footer className="mt-10 border-t border-[var(--wb-border)] bg-[var(--wb-surface)]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2.5 px-4 py-3 text-xs text-[var(--wb-text-secondary)]">
          {/* Left: Offline guarantee + Browser persistence switch */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="text-[var(--wb-text-muted)]">
              完全ブラウザ内処理（外部通信ゼロ）
            </span>

            <span className="hidden h-3.5 w-px bg-[var(--wb-border)] sm:inline-block" aria-hidden="true" />

            <div className="flex items-center gap-2">
              {isPersistOn ? (
                <Database className="h-3.5 w-3.5 text-[var(--wb-ok)]" aria-hidden="true" />
              ) : (
                <HardDrive className="h-3.5 w-3.5 text-[var(--wb-text-muted)]" aria-hidden="true" />
              )}
              <span className="font-medium text-[var(--wb-text)]" data-testid="persist-status-label">
                {isPersistOn
                  ? 'このブラウザに保存中'
                  : state.persistenceMode === 'memory-fallback'
                    ? 'メモリ専用（フォールバック）'
                    : 'メモリのみ（ブラウザ未保存）'}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={isPersistOn}
                aria-label="ブラウザ内自動保存の切替"
                onClick={handleTogglePersist}
                className={`relative inline-flex h-5 w-9 items-center rounded-full border transition-colors ${
                  isPersistOn
                    ? 'border-[var(--wb-ok)] bg-[var(--wb-ok)]'
                    : 'border-[var(--wb-border-strong)] bg-[var(--wb-surface-muted)]'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                    isPersistOn ? 'translate-x-4.5' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>

            {state.hasPausedStorageData && (
              <div className="flex items-center gap-1.5 rounded border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] px-2 py-0.5 text-[var(--wb-warn)]">
                <span className="font-medium">過去データあり:</span>
                <button
                  type="button"
                  onClick={handleClickRestorePaused}
                  className="font-semibold text-[var(--wb-accent)] underline underline-offset-2 hover:text-[var(--wb-accent-hover)]"
                >
                  復元
                </button>
                <span aria-hidden="true">/</span>
                <button
                  type="button"
                  onClick={() => setShowPausedDiscardConfirm(true)}
                  className="font-semibold text-[var(--wb-danger)] underline underline-offset-2 hover:text-[var(--wb-danger-hover)]"
                >
                  消去
                </button>
              </div>
            )}
          </div>

          {/* Right: Physically isolated destructive clear-all action */}
          <button
            type="button"
            onClick={() => setShowClearAllModal(true)}
            className="wb-btn-danger-text inline-flex items-center gap-1.5 px-2.5 text-xs"
            title="IndexedDB および localStorage 内の全車両データ・スナップショットを完全消去します"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            このブラウザから全データを消去
          </button>
        </div>
      </footer>

      {/* ON -> OFF 2-choice dialog */}
      <ConfirmModal
        open={showDisableModal}
        title="ブラウザ内保存を OFF にしますか？"
        confirmLabel="保存済みデータも今すぐ消去して OFF"
        secondaryLabel="データは残して自動保存だけ停止"
        cancelLabel="キャンセル"
        danger
        onConfirm={() => {
          setShowDisableModal(false);
          void actions.disablePersistence(true);
        }}
        onSecondary={() => {
          setShowDisableModal(false);
          void actions.disablePersistence(false);
        }}
        onCancel={() => setShowDisableModal(false)}
      >
        <p>
          共用 PC で作業を終える場合は、このブラウザに保存済みの車両データ・スナップショットも今すぐ消去することを推奨します。
        </p>
        <p className="mt-2 text-xs text-[var(--wb-text-muted)]">
          ※どちらを選んでも、現在画面上で編集中の内容はメモリ上に保持されます。
        </p>
      </ConfirmModal>

      {/* Clear All confirm dialog */}
      <ConfirmModal
        open={showClearAllModal}
        title="このブラウザから全データを消去しますか？"
        confirmLabel="全データを完全消去"
        danger
        onConfirm={() => {
          setShowClearAllModal(false);
          void actions.clearAllBrowserData();
        }}
        onCancel={() => setShowClearAllModal(false)}
      >
        <p>
          このブラウザ（IndexedDB・localStorage）に保存されているすべての車両データ、自動保存、スナップショットを完全に削除し、開いている他タブの作業内容も初期状態へリセットします。
        </p>
      </ConfirmModal>

      {/* Paused storage exists when toggling ON */}
      <ConfirmModal
        open={showPausedEnableModal}
        title="ブラウザに保存済みの過去データがあります"
        confirmLabel="現在の画面データで上書きして ON"
        secondaryLabel="過去データを復元して ON"
        danger
        onConfirm={() => {
          setShowPausedEnableModal(false);
          void actions.enablePersistence();
        }}
        onSecondary={() => {
          setShowPausedEnableModal(false);
          handleClickRestorePaused();
        }}
        onCancel={() => setShowPausedEnableModal(false)}
      >
        <p>
          一時停止中の過去データがブラウザに残っています。過去データを復元するか、現在の画面データで上書きして自動保存を ON にするかを選択してください。
        </p>
      </ConfirmModal>

      {/* Restore paused data while unsaved memory changes or snapshots exist */}
      <ConfirmModal
        open={showPausedRestoreConfirm}
        title="現在の編集内容・メモリ内スナップショットを破棄して過去データを復元しますか？"
        confirmLabel="破棄して復元する"
        danger
        onConfirm={() => {
          setShowPausedRestoreConfirm(false);
          void actions.restorePausedData();
        }}
        onCancel={() => setShowPausedRestoreConfirm(false)}
      >
        <p>
          現在画面上には変更 <strong className="tabular-nums">{derived.changeCount} 件</strong>
          {state.snapshots.length > 0
            ? `・メモリ内スナップショット ${state.snapshots.length} 件`
            : ''}
          があります。過去データを復元すると、現在の未保存変更およびメモリ内スナップショット一覧はブラウザ保存済みの内容で置き換えられます。
        </p>
      </ConfirmModal>

      {/* Discard paused browser data confirm */}
      <ConfirmModal
        open={showPausedDiscardConfirm}
        title="ブラウザに残っている過去データを消去しますか？"
        confirmLabel="過去データを消去"
        danger
        onConfirm={() => {
          setShowPausedDiscardConfirm(false);
          void actions.disablePersistence(true);
        }}
        onCancel={() => setShowPausedDiscardConfirm(false)}
      >
        <p>
          ブラウザ内に保存されている過去データを消去します（現在画面上で編集中の内容はメモリ上に保持されます）。
        </p>
      </ConfirmModal>
    </>
  );
}
