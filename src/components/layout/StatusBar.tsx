import { useState } from 'react';
import {
  useWorkspaceActions,
  useWorkspaceDerived,
  useWorkspaceState,
} from '../../state/WorkspaceContext';
import { ConfirmModal } from '../common/ConfirmModal';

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
      <footer className="border-t border-[var(--win-border)] bg-[var(--win-canvas)] text-xs text-[var(--win-text-secondary)]">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-2.5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
            <label className="inline-flex cursor-pointer items-center gap-2 text-[var(--win-text)]">
              <input
                type="checkbox"
                role="switch"
                checked={isPersistOn}
                aria-checked={isPersistOn}
                aria-label="ブラウザ内自動保存の切替"
                onChange={handleTogglePersist}
                className="h-4 w-4 cursor-pointer accent-[var(--win-accent)]"
              />
              <span data-testid="persist-status-label">
                {isPersistOn
                  ? 'このブラウザに自動保存中'
                  : state.persistenceMode === 'memory-fallback'
                    ? 'メモリ専用（フォールバック）'
                    : 'ブラウザ自動保存（オフ）'}
              </span>
            </label>

            {state.hasPausedStorageData && (
              <div className="flex items-center gap-2 text-[var(--win-warn)]">
                <span>保存済みの過去データあり:</span>
                <button
                  type="button"
                  onClick={handleClickRestorePaused}
                  className="text-[var(--win-accent)] underline underline-offset-2 hover:text-[var(--win-accent-hover)]"
                >
                  復元
                </button>
                <button
                  type="button"
                  onClick={() => setShowPausedDiscardConfirm(true)}
                  className="text-[var(--win-danger)] underline underline-offset-2 hover:text-[var(--win-danger-hover)]"
                >
                  消去
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowClearAllModal(true)}
            className="win-btn-danger-text px-2 text-xs"
            title="IndexedDB および localStorage 内の全車両データ・スナップショットを完全消去します"
          >
            このブラウザから全データを消去
          </button>
        </div>
      </footer>

      <ConfirmModal
        open={showDisableModal}
        title="ブラウザ内保存をオフにしますか？"
        confirmLabel="保存済みデータも今すぐ消去してオフ"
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
        <p className="mt-2 text-xs text-[var(--win-text-secondary)]">
          どちらを選んでも、現在画面上で編集中の内容はメモリ上に保持されます。
        </p>
      </ConfirmModal>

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
          このブラウザに保存されているすべての車両データ、自動保存、スナップショットを完全に削除し、開いている他タブの作業内容も初期状態へ戻します。
        </p>
      </ConfirmModal>

      <ConfirmModal
        open={showPausedEnableModal}
        title="ブラウザに保存済みの過去データがあります"
        confirmLabel="現在の画面データで上書きしてオン"
        secondaryLabel="過去データを復元してオン"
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
          一時停止中の過去データがブラウザに残っています。過去データを復元するか、現在の画面データで上書きして自動保存をオンにするかを選択してください。
        </p>
      </ConfirmModal>

      <ConfirmModal
        open={showPausedRestoreConfirm}
        title="現在の編集内容を破棄して過去データを復元しますか？"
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
            ? `・スナップショット ${state.snapshots.length} 件`
            : ''}
          があります。過去データを復元すると、現在の未保存変更は置き換えられます。
        </p>
      </ConfirmModal>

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
          ブラウザ内に保存されている過去データを消去します（現在画面上で編集中の内容はそのまま残ります）。
        </p>
      </ConfirmModal>
    </>
  );
}
