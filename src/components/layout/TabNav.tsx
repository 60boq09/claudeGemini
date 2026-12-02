import {
  Car,
  CheckCircle2,
  Cog,
  Disc,
  Gauge,
} from 'lucide-react';
import type { TabId } from '../../core/types';
import {
  useWorkspaceDerived,
  useWorkspaceDispatch,
  useWorkspaceState,
} from '../../state/WorkspaceContext';

const TABS: ReadonlyArray<{
  id: TabId;
  labelJa: string;
  icon: typeof Car;
}> = [
  { id: 'body', labelJa: '車体・重量・慣性', icon: Car },
  { id: 'suspension', labelJa: 'サスペンション', icon: Cog },
  { id: 'powertrain', labelJa: 'パワー・駆動系', icon: Gauge },
  { id: 'tyreBrake', labelJa: 'タイヤ・ブレーキ', icon: Disc },
  { id: 'review', labelJa: '確認・書き出し', icon: CheckCircle2 },
];

export function TabNav() {
  const state = useWorkspaceState();
  const derived = useWorkspaceDerived();
  const dispatch = useWorkspaceDispatch();

  const handleKeyDown = (idx: number, key: string) => {
    let nextIdx: number | null = null;
    if (key === 'ArrowRight') nextIdx = (idx + 1) % TABS.length;
    else if (key === 'ArrowLeft') nextIdx = (idx - 1 + TABS.length) % TABS.length;
    else if (key === 'Home') nextIdx = 0;
    else if (key === 'End') nextIdx = TABS.length - 1;
    if (nextIdx !== null) {
      const targetTab = TABS[nextIdx];
      dispatch({ type: 'SET_ACTIVE_TAB', tab: targetTab.id });
      document.getElementById(`tab-${targetTab.id}`)?.focus();
    }
  };

  return (
    <nav
      aria-label="パラメータ編集カテゴリ"
      className="border-b border-slate-200 bg-white"
    >
      <div className="mx-auto flex max-w-7xl overflow-x-auto px-4">
        <div role="tablist" className="flex gap-1">
          {TABS.map((tab, idx) => {
            const Icon = tab.icon;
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
                className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold transition-colors ${
                  active
                    ? 'border-indigo-600 text-indigo-700'
                    : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{tab.labelJa}</span>
                {isReview && errorCount > 0 && (
                  <span className="rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                    エラー {errorCount}
                  </span>
                )}
                {isReview && errorCount === 0 && derived.changeCount > 0 && (
                  <span className="rounded-full bg-indigo-100 px-1.5 py-0.5 text-[10px] font-bold text-indigo-800">
                    {derived.changeCount}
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
