import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, ShieldAlert } from 'lucide-react';
import { createPresetDataset } from './core/preset';
import type { CarDataset } from './core/types';
import { ImportDropZone } from './components/common/ImportDropZone';
import { Banners } from './components/layout/Banners';
import { Header } from './components/layout/Header';
import { StatusBar } from './components/layout/StatusBar';
import { TabNav, WORKFLOW_TABS } from './components/layout/TabNav';
import { SnapshotModal } from './components/modals/SnapshotModal';
import { BodyTab } from './components/tabs/BodyTab';
import { PowertrainTab } from './components/tabs/PowertrainTab';
import { ReviewExportTab } from './components/tabs/ReviewExportTab';
import { SuspensionTab } from './components/tabs/SuspensionTab';
import { TyreBrakeTab } from './components/tabs/TyreBrakeTab';
import {
  WorkspaceProvider,
  useWorkspaceDerived,
  useWorkspaceDispatch,
  useWorkspaceState,
  type WorkspaceProviderProps,
} from './state/WorkspaceContext';

function WorkspaceShell() {
  const state = useWorkspaceState();
  const derived = useWorkspaceDerived();
  const dispatch = useWorkspaceDispatch();
  const [importOpen, setImportOpen] = useState(false);
  const [snapshotOpen, setSnapshotOpen] = useState(false);

  const currentIdx = WORKFLOW_TABS.findIndex((t) => t.id === state.activeTab);
  const prevTab = currentIdx > 0 ? WORKFLOW_TABS[currentIdx - 1] : null;
  const nextTab = currentIdx >= 0 && currentIdx < WORKFLOW_TABS.length - 1 ? WORKFLOW_TABS[currentIdx + 1] : null;

  const goToTab = (tabId: (typeof WORKFLOW_TABS)[number]['id']) => {
    dispatch({ type: 'SET_ACTIVE_TAB', tab: tabId });
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[var(--wb-bg)] text-[var(--wb-text)]">
      <Header
        onOpenImport={() => setImportOpen(true)}
        onOpenSnapshots={() => setSnapshotOpen(true)}
      />
      <TabNav />
      <Banners onOpenImport={() => setImportOpen(true)} />

      <main
        id={`tabpanel-${state.activeTab}`}
        role="tabpanel"
        aria-labelledby={`tab-${state.activeTab}`}
        className="mx-auto w-full max-w-6xl flex-1 px-4 py-5"
      >
        {state.activeTab === 'body' && <BodyTab />}
        {state.activeTab === 'suspension' && <SuspensionTab />}
        {state.activeTab === 'powertrain' && <PowertrainTab />}
        {state.activeTab === 'tyreBrake' && <TyreBrakeTab />}
        {state.activeTab === 'review' && <ReviewExportTab />}

        {/* Step-by-step bottom navigation bar so beginners never get lost */}
        <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--wb-border)] pt-4">
          <div>
            {prevTab && (
              <button
                type="button"
                onClick={() => goToTab(prevTab.id)}
                className="wb-btn-secondary inline-flex items-center gap-1.5 px-3.5 text-sm"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>
                  {prevTab.step}. {prevTab.labelJa}へ戻る
                </span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {state.activeTab !== 'review' && nextTab && nextTab.id !== 'review' && (
              <button
                type="button"
                onClick={() => goToTab('review')}
                className="wb-btn-ghost px-3 text-sm"
              >
                5. 確認・書き出しへ進む
                {derived.changeCount > 0 ? `（変更 ${derived.changeCount} 件）` : ''}
              </button>
            )}
            {nextTab && (
              <button
                type="button"
                onClick={() => goToTab(nextTab.id)}
                className="wb-btn-primary inline-flex items-center gap-1.5 px-4 text-sm"
              >
                <span>
                  次へ: {nextTab.step}. {nextTab.labelJa}
                </span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </main>

      <StatusBar />

      <ImportDropZone open={importOpen} onClose={() => setImportOpen(false)} />
      <SnapshotModal open={snapshotOpen} onClose={() => setSnapshotOpen(false)} />
    </div>
  );
}

export interface AppProps {
  /** Optional pre-loaded dataset for deterministic tests */
  initialDataset?: CarDataset;
  persistenceOptions?: WorkspaceProviderProps['persistenceOptions'];
}

export function App({ initialDataset, persistenceOptions }: AppProps = {}) {
  const [dataset, setDataset] = useState<CarDataset | null>(initialDataset ?? null);
  const [initError, setInitError] = useState<string | null>(null);

  useEffect(() => {
    if (initialDataset) return;
    if (
      typeof window !== 'undefined' &&
      (!window.isSecureContext || !globalThis.crypto?.subtle)
    ) {
      setInitError(
        'HTTPS または localhost で開いてください（現在の環境では Web Crypto API が制限されているため、ハッシュ検証機能を初期化できません）。'
      );
      return;
    }

    let active = true;
    void createPresetDataset()
      .then((preset) => {
        if (active) setDataset(preset);
      })
      .catch(() => {
        if (active) {
          setInitError(
            'HTTPS または localhost で開いてください（ハッシュ検証機能 crypto.subtle が利用できません）。'
          );
        }
      });
    return () => {
      active = false;
    };
  }, [initialDataset]);

  if (initError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--wb-bg)] p-6 text-[var(--wb-text)]">
        <div
          role="alert"
          data-testid="insecure-context-screen"
          className="wb-sheet max-w-lg border-l-4 border-l-[var(--wb-danger)] p-6 space-y-3"
        >
          <div className="flex items-center gap-2 text-[var(--wb-danger)]">
            <ShieldAlert className="h-5 w-5 shrink-0" aria-hidden="true" />
            <h1 className="text-base font-bold">安全なコンテキスト (HTTPS / localhost) が必要です</h1>
          </div>
          <p className="text-sm leading-relaxed text-[var(--wb-text-secondary)]">{initError}</p>
          <p className="text-xs text-[var(--wb-text-muted)]">
            GitHub Pages の HTTPS URL またはローカル開発サーバー（localhost）経由でアクセスしてください。
          </p>
        </div>
      </div>
    );
  }

  if (!dataset) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--wb-bg)] text-sm text-[var(--wb-text-secondary)]">
        初期化中...
      </div>
    );
  }

  return (
    <WorkspaceProvider initialDataset={dataset} persistenceOptions={persistenceOptions}>
      <WorkspaceShell />
    </WorkspaceProvider>
  );
}

export default App;
