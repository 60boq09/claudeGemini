import { useState } from 'react';
import {
  Bookmark,
  Database,
  FolderOpen,
  HardDrive,
  Sliders,
  Trash2,
} from 'lucide-react';
import {
  useWorkspaceActions,
  useWorkspaceDerived,
  useWorkspaceDispatch,
  useWorkspaceState,
} from '../../state/WorkspaceContext';
import { ConfirmModal } from '../common/ConfirmModal';

export interface HeaderProps {
  onOpenImport: () => void;
  onOpenSnapshots: () => void;
}

export function Header({ onOpenImport, onOpenSnapshots }: HeaderProps) {
  const state = useWorkspaceState();
  const derived = useWorkspaceDerived();
  const dispatch = useWorkspaceDispatch();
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
      // Part B M4: Do not silently overwrite paused DB data when toggling ON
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
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          {/* Brand + Active Vehicle */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-xs">
              <Sliders className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-base font-bold tracking-tight text-slate-900">
                  FSAE × AC 車両パラメータエディタ
                </h1>
                {derived.changeCount > 0 && (
                  <span
                    className="rounded-full bg-indigo-600 px-2 py-0.5 text-xs font-semibold text-white"
                    data-testid="header-change-badge"
                  >
                    変更 {derived.changeCount} 件
                  </span>
                )}
              </div>
              <p className="truncate text-xs text-slate-600">
                読込中: <span className="font-semibold text-slate-800">{state.dataset.displayName}</span>
                （{state.dataset.files.size} ファイル）
              </p>
            </div>
          </div>

          {/* Controls */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Easy / Detail Mode Segmented Toggle (AC-03-1) */}
            <div
              className="inline-flex rounded-lg border border-slate-300 bg-slate-100 p-0.5"
              role="group"
              aria-label="編集難易度モード切替"
            >
              <button
                type="button"
                aria-pressed={state.editMode === 'easy'}
                onClick={() => dispatch({ type: 'SET_EDIT_MODE', editMode: 'easy' })}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                  state.editMode === 'easy'
                    ? 'bg-white text-indigo-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                かんたんモード
              </button>
              <button
                type="button"
                aria-pressed={state.editMode === 'detail'}
                onClick={() => dispatch({ type: 'SET_EDIT_MODE', editMode: 'detail' })}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                  state.editMode === 'detail'
                    ? 'bg-white text-indigo-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                詳細モード
              </button>
            </div>

            <button
              type="button"
              onClick={onOpenImport}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <FolderOpen className="h-3.5 w-3.5 text-indigo-600" />
              車両データ読込
            </button>

            <button
              type="button"
              onClick={onOpenSnapshots}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Bookmark className="h-3.5 w-3.5 text-indigo-600" />
              スナップショット
              {state.snapshots.length > 0 && (
                <span className="rounded-full bg-slate-200 px-1.5 text-[10px] font-bold text-slate-700">
                  {state.snapshots.length}
                </span>
              )}
            </button>

            {/* Browser Persistence Status & Opt-in Toggle (Default OFF, FR-06-1) */}
            <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1">
              {isPersistOn ? (
                <Database className="h-3.5 w-3.5 text-emerald-600" />
              ) : (
                <HardDrive className="h-3.5 w-3.5 text-slate-500" />
              )}
              <span className="text-xs font-medium text-slate-700" data-testid="persist-status-label">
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
                className={`ml-1 relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                  isPersistOn ? 'bg-emerald-600' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                    isPersistOn ? 'translate-x-4.5' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>

            {state.hasPausedStorageData && (
              <div className="flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900">
                <span>過去データあり:</span>
                <button
                  type="button"
                  onClick={handleClickRestorePaused}
                  className="font-semibold text-indigo-700 underline hover:text-indigo-900"
                >
                  復元
                </button>
                <span>/</span>
                <button
                  type="button"
                  onClick={() => setShowPausedDiscardConfirm(true)}
                  className="font-semibold text-rose-700 underline hover:text-rose-900"
                >
                  消去
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowClearAllModal(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
              title="IndexedDB および localStorage 内の全車両データ・スナップショットを完全消去します"
            >
              <Trash2 className="h-3.5 w-3.5" />
              このブラウザから全データを消去
            </button>
          </div>
        </div>
      </header>

      {/* ON -> OFF 2-choice dialog (FR-06-1 / Design §5) */}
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
        <p className="mt-2 text-xs text-slate-600">
          ※どちらを選んでも、現在画面上で編集中の内容はメモリ上に保持されます。
        </p>
      </ConfirmModal>

      {/* Clear All confirm dialog (FR-06-3 / AC-06-1) */}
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

      {/* Paused storage exists when toggling ON (Part B M4) */}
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

      {/* Restore paused data while unsaved memory changes or snapshots exist (Part B M4 & Round 2 Must-1) */}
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
          現在画面上には変更 <strong>{derived.changeCount} 件</strong>
          {state.snapshots.length > 0
            ? `・メモリ内スナップショット ${state.snapshots.length} 件`
            : ''}
          があります。過去データを復元すると、現在の未保存変更およびメモリ内スナップショット一覧はブラウザ保存済みの内容で置き換えられます。
        </p>
      </ConfirmModal>

      {/* Discard paused browser data confirm (Part B #14) */}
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
