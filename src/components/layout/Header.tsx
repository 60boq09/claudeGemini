import { Bookmark, FolderOpen } from 'lucide-react';
import {
  useWorkspaceDerived,
  useWorkspaceDispatch,
  useWorkspaceState,
} from '../../state/WorkspaceContext';

export interface HeaderProps {
  onOpenImport: () => void;
  onOpenSnapshots: () => void;
}

export function Header({ onOpenImport, onOpenSnapshots }: HeaderProps) {
  const state = useWorkspaceState();
  const derived = useWorkspaceDerived();
  const dispatch = useWorkspaceDispatch();

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--wb-border)] bg-[var(--wb-surface)]">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2.5 px-4 py-2.5">
        {/* Chunk 1: App identity & active vehicle context */}
        <div className="min-w-0 border-l-4 border-[var(--wb-accent)] pl-3">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <h1 className="text-[15px] font-bold tracking-tight text-[var(--wb-text)]">
              FSAE × Assetto Corsa 車両パラメータエディタ
            </h1>
            {derived.changeCount > 0 && (
              <span
                className="inline-flex items-center gap-1 text-xs font-semibold tabular-nums text-[var(--wb-accent)]"
                data-testid="header-change-badge"
              >
                <span
                  className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--wb-accent)]"
                  aria-hidden="true"
                />
                変更 {derived.changeCount} 件
              </span>
            )}
          </div>
          <p className="truncate text-xs text-[var(--wb-text-muted)]">
            作業対象:{' '}
            <span className="font-semibold text-[var(--wb-text-secondary)]">
              {state.dataset.displayName}
            </span>
            <span className="ml-1.5 tabular-nums">（全 {state.dataset.files.size} ファイル）</span>
          </p>
        </div>

        {/* Chunk 2 & 3: Mode switch + File/Snapshot controls */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Easy / Detail Mode Segmented Control */}
          <div
            className="inline-flex rounded border border-[var(--wb-border)] bg-[var(--wb-surface-muted)] p-0.5"
            role="group"
            aria-label="編集難易度モード切替"
          >
            <button
              type="button"
              aria-pressed={state.editMode === 'easy'}
              onClick={() => dispatch({ type: 'SET_EDIT_MODE', editMode: 'easy' })}
              className={`min-h-[30px] rounded-[3px] px-3 text-xs font-semibold transition-colors ${
                state.editMode === 'easy'
                  ? 'bg-[var(--wb-surface)] text-[var(--wb-accent)] ring-1 ring-[var(--wb-border)]'
                  : 'text-[var(--wb-text-secondary)] hover:text-[var(--wb-text)]'
              }`}
            >
              かんたんモード
            </button>
            <button
              type="button"
              aria-pressed={state.editMode === 'detail'}
              onClick={() => dispatch({ type: 'SET_EDIT_MODE', editMode: 'detail' })}
              className={`min-h-[30px] rounded-[3px] px-3 text-xs font-semibold transition-colors ${
                state.editMode === 'detail'
                  ? 'bg-[var(--wb-surface)] text-[var(--wb-accent)] ring-1 ring-[var(--wb-border)]'
                  : 'text-[var(--wb-text-secondary)] hover:text-[var(--wb-text)]'
              }`}
            >
              詳細モード
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenImport}
            className="wb-btn-secondary inline-flex items-center gap-1.5 px-3 text-xs"
          >
            <FolderOpen className="h-3.5 w-3.5 text-[var(--wb-accent)]" aria-hidden="true" />
            車両データ読込
          </button>

          <button
            type="button"
            onClick={onOpenSnapshots}
            className="wb-btn-secondary inline-flex items-center gap-1.5 px-3 text-xs"
          >
            <Bookmark className="h-3.5 w-3.5 text-[var(--wb-text-secondary)]" aria-hidden="true" />
            <span>
              スナップショット
              {state.snapshots.length > 0 ? ` (${state.snapshots.length})` : ''}
            </span>
          </button>
        </div>
      </div>
    </header>
  );
}
