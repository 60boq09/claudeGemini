import { AlertCircle } from 'lucide-react';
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

export function TabNav() {
  const state = useWorkspaceState();
  const derived = useWorkspaceDerived();
  const dispatch = useWorkspaceDispatch();

  const handleKeyDown = (idx: number, key: string) => {
    let nextIdx: number | null = null;
    if (key === 'ArrowRight') nextIdx = (idx + 1) % WORKFLOW_TABS.length;
    else if (key === 'ArrowLeft') nextIdx = (idx - 1 + WORKFLOW_TABS.length) % WORKFLOW_TABS.length;
    else if (key === 'Home') nextIdx = 0;
    else if (key === 'End') nextIdx = WORKFLOW_TABS.length - 1;
    if (nextIdx !== null) {
      const targetTab = WORKFLOW_TABS[nextIdx];
      dispatch({ type: 'SET_ACTIVE_TAB', tab: targetTab.id });
      document.getElementById(`tab-${targetTab.id}`)?.focus();
    }
  };

  return (
    <nav
      aria-label="パラメータ編集カテゴリ"
      className="border-b border-[var(--wb-border)] bg-[var(--wb-surface-subtle)]"
    >
      <div className="mx-auto flex max-w-6xl overflow-x-auto px-4 pt-1.5">
        <div role="tablist" className="flex items-end gap-1">
          {WORKFLOW_TABS.map((tab, idx) => {
            const active = state.activeTab === tab.id;
            const isReview = tab.id === 'review';
            const errorCount = derived.validation.blockingErrors.length;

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
                onClick={() => dispatch({ type: 'SET_ACTIVE_TAB', tab: tab.id })}
                onKeyDown={(e) => handleKeyDown(idx, e.key)}
                className={`inline-flex min-h-[38px] shrink-0 items-center gap-2 rounded-t-[4px] border-t-2 border-x px-3.5 py-2 text-sm transition-colors ${
                  active
                    ? '-mb-px border-t-[var(--wb-accent)] border-x-[var(--wb-border)] bg-[var(--wb-bg)] font-bold text-[var(--wb-accent)]'
                    : 'border-transparent font-medium text-[var(--wb-text-secondary)] hover:bg-[var(--wb-surface-muted)] hover:text-[var(--wb-text)]'
                }`}
              >
                <span className="font-mono text-xs tabular-nums text-[var(--wb-text-muted)]">
                  {tab.step}.
                </span>
                <span>{tab.labelJa}</span>
                {isReview && errorCount > 0 && (
                  <span className="inline-flex items-center gap-0.5 text-xs font-bold tabular-nums text-[var(--wb-danger)]">
                    <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    {errorCount}
                  </span>
                )}
                {isReview && errorCount === 0 && derived.changeCount > 0 && (
                  <span className="font-mono text-xs font-bold tabular-nums text-[var(--wb-accent)]">
                    ({derived.changeCount})
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
