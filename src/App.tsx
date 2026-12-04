import { useEffect, useState } from 'react';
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
  useWorkspaceDispatch,
  useWorkspaceState,
  type WorkspaceProviderProps,
} from './state/WorkspaceContext';

function WorkspaceShell() {
  const state = useWorkspaceState();
  const dispatch = useWorkspaceDispatch();
  const [importOpen, setImportOpen] = useState(false);
  const [snapshotOpen, setSnapshotOpen] = useState(false);

  const currentIdx = WORKFLOW_TABS.findIndex((t) => t.id === state.activeTab);
  const currentTab = WORKFLOW_TABS[currentIdx] ?? WORKFLOW_TABS[0];
  const prevTab = currentIdx > 0 ? WORKFLOW_TABS[currentIdx - 1] : null;
  const nextTab =
    currentIdx >= 0 && currentIdx < WORKFLOW_TABS.length - 1
      ? WORKFLOW_TABS[currentIdx + 1]
      : null;

  const goToTab = (tabId: (typeof WORKFLOW_TABS)[number]['id']) => {
    dispatch({ type: 'SET_ACTIVE_TAB', tab: tabId });
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[var(--win-canvas)] text-[var(--win-text)]">
      <Header
        onOpenImport={() => setImportOpen(true)}
        onOpenSnapshots={() => setSnapshotOpen(true)}
      />

      <div className="flex flex-1 flex-col md:flex-row">
        <TabNav />

        <div className="flex min-w-0 flex-1 flex-col">
          <main
            id={`tabpanel-${state.activeTab}`}
            role="tabpanel"
            aria-labelledby={`tab-${state.activeTab}`}
            className="w-full max-w-[1160px] flex-1 px-5 py-6 lg:px-8"
          >
            <h2 className="mb-4 text-xl font-bold text-[var(--win-text)]">
              {currentTab.labelJa}
            </h2>

            <Banners onOpenImport={() => setImportOpen(true)} />

            {state.activeTab === 'body' && <BodyTab />}
            {state.activeTab === 'suspension' && <SuspensionTab />}
            {state.activeTab === 'powertrain' && <PowertrainTab />}
            {state.activeTab === 'tyreBrake' && <TyreBrakeTab />}
            {state.activeTab === 'review' && <ReviewExportTab />}

            <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--win-border)] pt-4">
              <div>
                {prevTab && (
                  <button
                    type="button"
                    onClick={() => goToTab(prevTab.id)}
                    className="win-btn-secondary px-4 text-sm"
                  >
                    ← 前の項目へ戻る（{prevTab.labelJa}）
                  </button>
                )}
              </div>
              <div>
                {nextTab && (
                  <button
                    type="button"
                    onClick={() => goToTab(nextTab.id)}
                    className="win-btn-primary px-4 text-sm"
                  >
                    次の項目へ進む（{nextTab.labelJa}） →
                  </button>
                )}
              </div>
            </div>
          </main>
        </div>
      </div>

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
      <div className="flex min-h-screen items-center justify-center bg-[var(--win-canvas)] p-6 text-[var(--win-text)]">
        <div
          role="alert"
          data-testid="insecure-context-screen"
          className="win-card max-w-lg space-y-2.5 p-6"
        >
          <h1 className="text-base font-bold text-[var(--win-danger)]">
            安全なコンテキスト (HTTPS / localhost) が必要です
          </h1>
          <p className="text-sm leading-relaxed text-[var(--win-text)]">{initError}</p>
          <p className="text-xs text-[var(--win-text-secondary)]">
            GitHub Pages の HTTPS URL またはローカル開発サーバー（localhost）経由でアクセスしてください。
          </p>
        </div>
      </div>
    );
  }

  if (!dataset) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--win-canvas)] text-sm text-[var(--win-text-secondary)]">
        読み込み中...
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
