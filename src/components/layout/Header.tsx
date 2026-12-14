import { useLayoutEffect, useRef } from 'react';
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
  const headerRef = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const syncHeight = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      if (h > 0) {
        document.documentElement.style.setProperty('--app-header-height', `${h}px`);
      }
    };
    syncHeight();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncHeight);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <header
      ref={headerRef}
      className="sticky top-0 z-30 border-b border-[var(--win-border)] bg-[var(--win-canvas)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-2.5">
        {/* Left: Title & Loaded Vehicle Name */}
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <h1 className="text-sm font-bold text-[var(--win-text)]">
            FSAE × Assetto Corsa 車両パラメータエディタ
          </h1>
          <span className="truncate text-xs text-[var(--win-text-secondary)]">
            {state.dataset.displayName}
          </span>
          {derived.changeCount > 0 && (
            <span
              data-testid="header-change-badge"
              className="text-xs font-bold tabular-nums text-[var(--win-accent)]"
            >
              変更 {derived.changeCount} 件
            </span>
          )}
        </div>

        {/* Right: Quiet Office-Style Command Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex overflow-hidden rounded border border-[var(--win-border-control)] bg-[var(--win-surface)]"
            role="group"
            aria-label="編集難易度モード切替"
          >
            <button
              type="button"
              aria-pressed={state.editMode === 'easy'}
              onClick={() => dispatch({ type: 'SET_EDIT_MODE', editMode: 'easy' })}
              className={`min-h-[30px] px-3 text-xs transition-colors ${
                state.editMode === 'easy'
                  ? 'bg-[var(--win-accent)] font-bold text-white'
                  : 'text-[var(--win-text)] hover:bg-[var(--win-surface-hover)]'
              }`}
            >
              かんたんモード
            </button>
            <button
              type="button"
              aria-pressed={state.editMode === 'detail'}
              onClick={() => dispatch({ type: 'SET_EDIT_MODE', editMode: 'detail' })}
              className={`min-h-[30px] border-l border-[var(--win-border-control)] px-3 text-xs transition-colors ${
                state.editMode === 'detail'
                  ? 'bg-[var(--win-accent)] font-bold text-white'
                  : 'text-[var(--win-text)] hover:bg-[var(--win-surface-hover)]'
              }`}
            >
              詳細モード
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenImport}
            className="win-btn-secondary px-3 text-xs"
          >
            車両データ読込
          </button>

          <button
            type="button"
            onClick={onOpenSnapshots}
            className="win-btn-secondary px-3 text-xs"
          >
            スナップショット
            {state.snapshots.length > 0 ? ` (${state.snapshots.length})` : ''}
          </button>
        </div>
      </div>
    </header>
  );
}
