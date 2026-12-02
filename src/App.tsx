import { useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { createPresetDataset } from './core/preset';
import type { CarDataset } from './core/types';
import { ImportDropZone } from './components/common/ImportDropZone';
import { Banners } from './components/layout/Banners';
import { Header } from './components/layout/Header';
import { TabNav } from './components/layout/TabNav';
import { SnapshotModal } from './components/modals/SnapshotModal';
import { BodyTab } from './components/tabs/BodyTab';
import { PowertrainTab } from './components/tabs/PowertrainTab';
import { ReviewExportTab } from './components/tabs/ReviewExportTab';
import { SuspensionTab } from './components/tabs/SuspensionTab';
import { TyreBrakeTab } from './components/tabs/TyreBrakeTab';
import {
  WorkspaceProvider,
  useWorkspaceState,
  type WorkspaceProviderProps,
} from './state/WorkspaceContext';

function WorkspaceShell() {
  const state = useWorkspaceState();
  const [importOpen, setImportOpen] = useState(false);
  const [snapshotOpen, setSnapshotOpen] = useState(false);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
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
        className="mx-auto max-w-7xl px-4 py-5"
      >
        {state.activeTab === 'body' && <BodyTab />}
        {state.activeTab === 'suspension' && <SuspensionTab />}
        {state.activeTab === 'powertrain' && <PowertrainTab />}
        {state.activeTab === 'tyreBrake' && <TyreBrakeTab />}
        {state.activeTab === 'review' && <ReviewExportTab />}
      </main>

      <footer className="mt-8 border-t border-slate-200 bg-white py-4 text-center text-xs text-slate-500">
        FSAE × Assetto Corsa 車両パラメータエディタ — 完全ブラウザ内処理（外部通信ゼロ）
      </footer>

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
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 text-slate-900">
        <div
          role="alert"
          data-testid="insecure-context-screen"
          className="max-w-lg rounded-xl border border-rose-300 bg-white p-6 shadow-md space-y-3"
        >
          <div className="flex items-center gap-2 text-rose-700">
            <ShieldAlert className="h-6 w-6 shrink-0" />
            <h1 className="text-base font-bold">安全なコンテキスト (HTTPS / localhost) が必要です</h1>
          </div>
          <p className="text-sm leading-relaxed text-slate-700">{initError}</p>
          <p className="text-xs text-slate-500">
            GitHub Pages の HTTPS URL またはローカル開発サーバー（localhost）経由でアクセスしてください。
          </p>
        </div>
      </div>
    );
  }

  if (!dataset) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-600">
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
