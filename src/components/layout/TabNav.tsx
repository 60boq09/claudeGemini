import { useEffect, useRef } from 'react';
import type { TabId } from '../../core/types';
import {
  useWorkspaceDerived,
  useWorkspaceDispatch,
  useWorkspaceState,
} from '../../state/WorkspaceContext';

export const WORKFLOW_TABS: ReadonlyArray<{
  id: TabId;
  step: number;
  labelJa: string;
}> = [
  { id: 'body', step: 1, labelJa: '車体・重量・慣性' },
  { id: 'suspension', step: 2, labelJa: 'サスペンション' },
  { id: 'powertrain', step: 3, labelJa: 'パワー・駆動系' },
  { id: 'tyreBrake', step: 4, labelJa: 'タイヤ・ブレーキ' },
  { id: 'review', step: 5, labelJa: '確認・書き出し' },
];

export function useGoToTab(): (tab: TabId) => void {
  const state = useWorkspaceState();
  const dispatch = useWorkspaceDispatch();
  return (tab: TabId) => {
    if (tab === state.activeTab) return;
    dispatch({ type: 'SET_ACTIVE_TAB', tab });
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  };
}

export function TabNav() {
  const state = useWorkspaceState();
  const derived = useWorkspaceDerived();
  const goToTab = useGoToTab();

  const errorCount = derived.validation.blockingErrors.length;
  const tablistRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const tablist = tablistRef.current;
    const activeEl = document.getElementById(`tab-${state.activeTab}`);
    if (!tablist || !activeEl) return;
    // Scroll ONLY horizontally inside tablist when it actually overflows (avoids vertical page jump on mobile)
    if (tablist.scrollWidth <= tablist.clientWidth) return;
    const targetLeft =
      activeEl.offsetLeft - (tablist.clientWidth - activeEl.offsetWidth) / 2;
    const clampedLeft = Math.max(
      0,
      Math.min(tablist.scrollWidth - tablist.clientWidth, targetLeft)
    );
    if (typeof tablist.scrollTo === 'function') {
      tablist.scrollTo({ left: clampedLeft, behavior: 'smooth' });
    } else {
      tablist.scrollLeft = clampedLeft;
    }
  }, [state.activeTab]);

  const handleKeyDown = (idx: number, key: string) => {
    let nextIdx: number | null = null;
    if (key === 'ArrowRight' || key === 'ArrowDown') {
      nextIdx = (idx + 1) % WORKFLOW_TABS.length;
    } else if (key === 'ArrowLeft' || key === 'ArrowUp') {
      nextIdx = (idx - 1 + WORKFLOW_TABS.length) % WORKFLOW_TABS.length;
    } else if (key === 'Home') {
      nextIdx = 0;
    } else if (key === 'End') {
      nextIdx = WORKFLOW_TABS.length - 1;
    }
    if (nextIdx !== null) {
      const targetTab = WORKFLOW_TABS[nextIdx];
      goToTab(targetTab.id);
      document.getElementById(`tab-${targetTab.id}`)?.focus();
    }
  };

  return (
    <aside className="shrink-0 border-b border-[var(--win-border)] bg-[var(--win-canvas)] md:w-60 md:border-b-0 md:border-r">
      <nav aria-label="設定カテゴリ" className="p-2.5 md:sticky md:top-[var(--app-header-height,53px)] md:py-5 md:px-3">
        <div
          ref={tablistRef}
          role="tablist"
          className="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible"
        >
          {WORKFLOW_TABS.map((tab, idx) => {
            const active = state.activeTab === tab.id;
            const isReview = tab.id === 'review';

            return (
              <button
                key={tab.id}
                id={`tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`tabpanel-${tab.id}`}
                tabIndex={active ? 0 : -1}
                data-tab-id={tab.id}
                onClick={() => goToTab(tab.id)}
                onKeyDown={(e) => {
                  if (
                    e.key === 'ArrowDown' ||
                    e.key === 'ArrowUp' ||
                    e.key === 'ArrowLeft' ||
                    e.key === 'ArrowRight' ||
                    e.key === 'Home' ||
                    e.key === 'End'
                  ) {
                    e.preventDefault();
                    handleKeyDown(idx, e.key);
                  }
                }}
                className={`flex min-h-[38px] shrink-0 items-center justify-between gap-1.5 rounded px-2.5 py-2 text-left text-sm transition-colors md:w-full ${
                  active
                    ? 'border border-[var(--win-border)] bg-[var(--win-surface)] font-bold text-[var(--win-accent)]'
                    : 'border border-transparent text-[var(--win-text)] hover:bg-[var(--win-nav-hover)]'
                }`}
              >
                <span className="whitespace-nowrap">
                  {tab.step}. {tab.labelJa}
                </span>

                {isReview && errorCount > 0 && (
                  <span className="shrink-0 whitespace-nowrap text-xs font-bold tabular-nums text-[var(--win-danger)]">
                    エラー {errorCount}
                  </span>
                )}
                {isReview && errorCount === 0 && derived.changeCount > 0 && (
                  <span className="shrink-0 whitespace-nowrap text-xs font-bold tabular-nums text-[var(--win-accent)]">
                    {derived.changeCount} 件
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>
    </aside>
  );
}
