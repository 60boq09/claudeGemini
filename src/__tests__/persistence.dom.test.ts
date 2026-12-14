import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPresetDataset } from '../core/preset';
import type {
  CarDataset,
  FilePatches,
  PersistMode,
  StoredSnapshot,
  SyncConflictInfo,
} from '../core/types';
import { PERSIST_MODE_STORAGE_KEY } from '../storage/idb';
import { PersistenceController } from '../storage/persistence';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

interface MockTabHarness {
  controller: PersistenceController;
  dataset: CarDataset;
  patches: FilePatches;
  snapshots: StoredSnapshot[];
  dirtySource: 'none' | 'user' | 'sync';
  mode: PersistMode;
  hasPaused: boolean;
  conflict: SyncConflictInfo | null;
  notices: Array<{ kind: string; messageJa: string }>;
  resetCount: number;
  restoredCount: number;
}

async function flushSyncAndIdb(): Promise<void> {
  // BroadcastChannel & fake-indexeddb deliver via macrotasks (setImmediate is untouched by scoped fake timers)
  for (let i = 0; i < 16; i++) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

describe('persistence.dom.test.ts', () => {
  const controllers: PersistenceController[] = [];

  afterEach(() => {
    for (const c of controllers) c.dispose();
    controllers.length = 0;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function createTab(params: {
    idbFactory: IDBFactory;
    storage: Storage;
    channelName: string;
    dataset: CarDataset;
    debounceMs?: number;
    hasStartupUserActivity?: () => boolean;
  }): MockTabHarness {
    const harness: MockTabHarness = {
      controller: null as unknown as PersistenceController,
      dataset: params.dataset,
      patches: { iniValues: {} },
      snapshots: [],
      dirtySource: 'none',
      mode: 'off',
      hasPaused: false,
      conflict: null,
      notices: [],
      resetCount: 0,
      restoredCount: 0,
    };

    const controller = new PersistenceController({
      idbFactory: params.idbFactory,
      storage: params.storage,
      channelName: params.channelName,
      debounceMs: params.debounceMs ?? 300,
      host: {
        getCurrentDataset: () => harness.dataset,
        getCurrentPatches: () => harness.patches,
        getCurrentSnapshots: () => harness.snapshots,
        getDirtySource: () => harness.dirtySource,
        hasStartupUserActivity: params.hasStartupUserActivity,
        getSyncConflict: () => harness.conflict,
        onModeChanged: (mode, hasPaused) => {
          harness.mode = mode;
          harness.hasPaused = hasPaused;
        },
        onRestoredFromStorage: ({ dataset, filePatches, snapshots }) => {
          harness.dataset = dataset;
          harness.patches = filePatches;
          harness.snapshots = snapshots;
          harness.dirtySource = 'sync';
          harness.restoredCount++;
        },
        onSnapshotsChanged: (snapshots) => {
          harness.snapshots = snapshots;
        },
        onSyncConflict: (c) => {
          harness.conflict = c;
        },
        onNotice: (n) => {
          harness.notices.push(n);
        },
        onResetToPreset: () => {
          harness.patches = { iniValues: {} };
          harness.resetCount++;
        },
      },
    });
    harness.controller = controller;
    controllers.push(controller);
    return harness;
  }

  it('implements all 4 startup patterns (off/paused never open IDB, on restores, on+empty notifies Safari ITP eviction)', async () => {
    const preset = await createPresetDataset();

    // 1. OFF: open() NEVER called
    {
      const idb = new IDBFactory();
      const openSpy = vi.spyOn(idb, 'open');
      const storage = createMemoryStorage();
      const tab = createTab({ idbFactory: idb, storage, channelName: 'ch-start-1', dataset: preset });
      await tab.controller.initOnStartup();
      expect(openSpy).not.toHaveBeenCalled();
      expect(tab.mode).toBe('off');
    }

    // 2. PAUSED: open() NEVER called, badge active
    {
      const idb = new IDBFactory();
      const openSpy = vi.spyOn(idb, 'open');
      const storage = createMemoryStorage();
      storage.setItem(PERSIST_MODE_STORAGE_KEY, 'paused');
      const tab = createTab({ idbFactory: idb, storage, channelName: 'ch-start-2', dataset: preset });
      await tab.controller.initOnStartup();
      expect(openSpy).not.toHaveBeenCalled();
      expect(tab.mode).toBe('paused');
      expect(tab.hasPaused).toBe(true);
    }

    // 3. ON with empty DB (Safari ITP eviction) -> FR-06-1 eviction notice
    {
      const idb = new IDBFactory();
      const storage = createMemoryStorage();
      storage.setItem(PERSIST_MODE_STORAGE_KEY, 'on');
      const tab = createTab({ idbFactory: idb, storage, channelName: 'ch-start-3', dataset: preset });
      await tab.controller.initOnStartup();
      expect(tab.mode).toBe('on');
      expect(tab.notices.some((n) => n.messageJa.includes('消去されたため'))).toBe(true);
    }

    // 4. ON with saved base -> restores data
    {
      const idb = new IDBFactory();
      const storage = createMemoryStorage();
      const tab1 = createTab({ idbFactory: idb, storage, channelName: 'ch-start-4', dataset: preset });
      tab1.patches = { iniValues: { 'car.ini': { BASIC: { TOTALMASS: '250' } } } };
      await tab1.controller.enablePersistence();
      tab1.controller.dispose();

      const tab2 = createTab({ idbFactory: idb, storage, channelName: 'ch-start-4b', dataset: preset });
      await tab2.controller.initOnStartup();
      expect(tab2.mode).toBe('on');
      expect(tab2.restoredCount).toBe(1);
      expect(tab2.patches.iniValues['car.ini']?.BASIC?.TOTALMASS).toBe('250');
    }
  });

  it('prevents DB resurrection on delete-vs-pending-autosave race and enforces AC-06-1 & AC-06-2 across 2 tabs', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });

    const idb = new IDBFactory();
    const storage = createMemoryStorage();
    const channelName = 'ch-race-sync';
    const preset = await createPresetDataset();

    const tab1 = createTab({ idbFactory: idb, storage, channelName, dataset: preset, debounceMs: 500 });
    const tab2 = createTab({ idbFactory: idb, storage, channelName, dataset: preset, debounceMs: 500 });

    await tab1.controller.enablePersistence();
    await flushSyncAndIdb();
    // Tab 2 had same baseHash -> synced ON
    expect(tab2.mode).toBe('on');

    // AC-06-2: Tab 1 edits and autosaves -> Tab 2 receives SAVED_REVISION conflict banner
    tab1.patches = { iniValues: { 'car.ini': { BASIC: { TOTALMASS: '266' } } } };
    tab1.dirtySource = 'user';
    tab1.controller.scheduleAutosave();
    vi.advanceTimersByTime(600);
    await flushSyncAndIdb();

    expect(tab2.conflict?.kind).toBe('autosave');

    // Resolve conflict on Tab 2 by reloading latest, then schedule a pending autosave on Tab 2
    await tab2.controller.resolveConflictReloadLatest();
    expect(tab2.conflict).toBeNull();
    tab2.patches = { iniValues: { 'car.ini': { BASIC: { TOTALMASS: '240' } } } };
    tab2.dirtySource = 'user';
    tab2.controller.scheduleAutosave(); // timer pending for 500ms!

    // RACE: Before Tab 2 timer fires, Tab 1 triggers AC-06-1 Clear All!
    await tab1.controller.clearAllBrowserData();
    await flushSyncAndIdb();

    expect(storage.getItem(PERSIST_MODE_STORAGE_KEY)).toBeNull();
    expect(tab2.mode).toBe('off');
    expect(tab2.resetCount).toBe(1);

    // Advance timers far past debounce -> Tab 2's cancelled timer MUST NOT resurrect DB!
    vi.advanceTimersByTime(2000);
    await flushSyncAndIdb();
    expect(storage.getItem(PERSIST_MODE_STORAGE_KEY)).toBeNull();
    expect(tab2.mode).toBe('off');
  });

  it('guards PERSIST_MODE_CHANGED(on) when tabs hold different vehicles and falls back on QuotaExceededError / SecurityError', async () => {
    const idb = new IDBFactory();
    const storage = createMemoryStorage();
    const channelName = 'ch-mismatch';
    const carA = await createPresetDataset();
    const carB: CarDataset = { ...carA, baseHash: 'e'.repeat(64), displayName: 'Car B' };

    const tabA = createTab({ idbFactory: idb, storage, channelName, dataset: carA });
    const tabB = createTab({ idbFactory: idb, storage, channelName, dataset: carB });

    // Tab A turns ON persistence; Tab B holds Car B (different baseHash!)
    await tabA.controller.enablePersistence();
    await flushSyncAndIdb();

    // Tab B MUST NOT auto-enable ON! Instead it gets persist-on-mismatch 2-choice banner (§5)
    expect(tabB.mode).toBe('off');
    expect(tabB.conflict?.kind).toBe('persist-on-mismatch');

    // ON -> OFF with discard keeps memory edits on Tab A and notifies Tab B (STORAGE_DISCARDED)
    tabA.patches = { iniValues: { 'car.ini': { BASIC: { TOTALMASS: '299' } } } };
    await tabA.controller.disablePersistence({ discardStoredData: true });
    await flushSyncAndIdb();
    expect(tabA.mode).toBe('off');
    expect(tabA.patches.iniValues['car.ini']?.BASIC?.TOTALMASS).toBe('299');

    // SecurityError fallback -> memory-fallback mode without crashing
    const errIdb = new IDBFactory();
    vi.spyOn(errIdb, 'open').mockImplementation(() => {
      throw new DOMException('Private browsing blocked', 'SecurityError');
    });
    const tabErr = createTab({
      idbFactory: errIdb,
      storage: createMemoryStorage(),
      channelName: 'ch-sec-err',
      dataset: carA,
    });
    await tabErr.controller.enablePersistence();
    expect(tabErr.mode).toBe('memory-fallback');
    expect(tabErr.notices.some((n) => n.kind === 'warning')).toBe(true);

    // QuotaExceededError fallback -> memory-fallback mode without crashing
    const quotaIdb = new IDBFactory();
    vi.spyOn(quotaIdb, 'open').mockImplementation(() => {
      throw new DOMException('Storage quota exceeded', 'QuotaExceededError');
    });
    const tabQuota = createTab({
      idbFactory: quotaIdb,
      storage: createMemoryStorage(),
      channelName: 'ch-quota-err',
      dataset: carA,
    });
    await tabQuota.controller.enablePersistence();
    expect(tabQuota.mode).toBe('memory-fallback');
    expect(tabQuota.notices.some((n) => n.kind === 'warning')).toBe(true);
  });

  it('preserves in-memory snapshots when turning persistence ON (Part B Round 2 Must-1)', async () => {
    const idb = new IDBFactory();
    const storage = createMemoryStorage();
    const preset = await createPresetDataset();
    const tab = createTab({ idbFactory: idb, storage, channelName: 'ch-snap-keep', dataset: preset });

    const memSnap: StoredSnapshot = {
      id: 'snap-mem-1',
      schemaVersion: 1,
      baseHash: preset.baseHash,
      fileHashes: Object.fromEntries(preset.fileHashes),
      name: 'OFF時メモリスナップショット',
      memo: 'テスト',
      updatedAt: '2026-12-02T01:00:00.000Z',
      filePatches: { iniValues: { 'car.ini': { BASIC: { TOTALMASS: '260' } } } },
    };
    tab.snapshots = [memSnap];

    await tab.controller.enablePersistence();
    expect(tab.mode).toBe('on');
    expect(tab.snapshots.map((s) => s.id)).toEqual(['snap-mem-1']);

    // Reload in a fresh tab -> snapshot MUST have been persisted to IndexedDB
    const tabReload = createTab({
      idbFactory: idb,
      storage,
      channelName: 'ch-snap-keep',
      dataset: preset,
    });
    await tabReload.controller.initOnStartup();
    expect(tabReload.snapshots.map((s) => s.id)).toEqual(['snap-mem-1']);
  });

  it('does NOT silently switch same-vehicle tab B to ON when tab B has unsaved edits, and attaches CAS revision to persist-on-mismatch (Part B Round 2 Must-3 & Rec #1)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const idb = new IDBFactory();
    const storage = createMemoryStorage();
    const channelName = 'ch-same-car-unsaved';
    const preset = await createPresetDataset();

    const tabA = createTab({ idbFactory: idb, storage, channelName, dataset: preset, debounceMs: 500 });
    const tabB = createTab({ idbFactory: idb, storage, channelName, dataset: preset, debounceMs: 500 });

    // Tab B makes unsaved edits AND holds an in-memory snapshot while OFF; Tab A edits & turns ON
    const snapB: StoredSnapshot = {
      id: 'snap-tab-b',
      schemaVersion: 1,
      baseHash: preset.baseHash,
      fileHashes: Object.fromEntries(preset.fileHashes),
      name: 'Tab B OFF時スナップショット',
      memo: '',
      updatedAt: '2026-12-02T02:00:00.000Z',
      filePatches: { iniValues: { 'car.ini': { BASIC: { TOTALMASS: '295' } } } },
    };
    tabB.snapshots = [snapB];
    tabB.patches = { iniValues: { 'car.ini': { BASIC: { TOTALMASS: '295' } } } };
    tabB.dirtySource = 'user';
    tabA.patches = { iniValues: { 'car.ini': { BASIC: { TOTALMASS: '245' } } } };
    tabA.dirtySource = 'user';

    await tabA.controller.enablePersistence();
    await flushSyncAndIdb();

    // Tab B MUST stay OFF (not auto-enabled ON) and show autosave conflict banner instead of overwriting DB!
    expect(tabB.mode).toBe('off');
    expect(tabB.conflict?.kind).toBe('autosave');
    expect(tabB.conflict?.remoteRevision).toBe(tabA.controller.getLocalRevision());
    // Tab A MUST NOT receive a spurious overwrite conflict from Tab B!
    vi.advanceTimersByTime(1000);
    await flushSyncAndIdb();
    expect(tabA.conflict).toBeNull();

    // Part B Round 3 Must-A: Reloading latest from an OFF tab MUST preserve & persist snapB!
    await tabB.controller.resolveConflictReloadLatest();
    expect(tabB.mode).toBe('on');
    expect(tabB.patches.iniValues['car.ini']?.BASIC?.TOTALMASS).toBe('245');
    expect(tabB.snapshots.map((s) => s.id)).toContain('snap-tab-b');

    const tabFresh = createTab({ idbFactory: idb, storage, channelName, dataset: preset });
    await tabFresh.controller.initOnStartup();
    expect(tabFresh.snapshots.map((s) => s.id)).toContain('snap-tab-b');

    // Verify persist-on-mismatch carries remoteRevision for CAS check (Rec #1) on isolated DB
    const idb2 = new IDBFactory();
    const storage2 = createMemoryStorage();
    const otherCar: CarDataset = { ...preset, baseHash: 'f'.repeat(64), displayName: 'Other' };
    const tabC = createTab({ idbFactory: idb2, storage: storage2, channelName: 'ch-cas-mismatch', dataset: otherCar });
    const tabA2 = createTab({ idbFactory: idb2, storage: storage2, channelName: 'ch-cas-mismatch', dataset: preset });
    await tabA2.controller.enablePersistence();
    await flushSyncAndIdb();
    expect(tabC.conflict?.kind).toBe('persist-on-mismatch');
    expect(typeof tabC.conflict?.remoteRevision).toBe('number');

    // Verify clean same-vehicle tab preserves its in-memory snapshot when syncing ON
    const idb3 = new IDBFactory();
    const storage3 = createMemoryStorage();
    const tabClean1 = createTab({ idbFactory: idb3, storage: storage3, channelName: 'ch-clean-snap', dataset: preset });
    const tabClean2 = createTab({ idbFactory: idb3, storage: storage3, channelName: 'ch-clean-snap', dataset: preset });
    tabClean2.snapshots = [{ ...snapB, id: 'snap-clean-2' }];
    await tabClean1.controller.enablePersistence();
    await flushSyncAndIdb();
    expect(tabClean2.mode).toBe('on');
    expect(tabClean2.snapshots.map((s) => s.id)).toContain('snap-clean-2');
  });

  it('serializes queued flushAutosave before disablePersistence discard and protects startup user activity from overwrite', async () => {
    const preset = await createPresetDataset();
    const idb = new IDBFactory();
    const storage = createMemoryStorage();
    const tab = createTab({ idbFactory: idb, storage, channelName: 'ch-queue', dataset: preset });

    await tab.controller.enablePersistence();
    tab.patches = { iniValues: { 'car.ini': { BASIC: { TOTALMASS: '250' } } } };
    tab.dirtySource = 'user';

    const pFlush = tab.controller.flushAutosave();
    const pDiscard = tab.controller.disablePersistence({ discardStoredData: true });
    await Promise.all([pFlush, pDiscard]);
    await flushSyncAndIdb();

    expect(tab.mode).toBe('off');
    expect(storage.getItem(PERSIST_MODE_STORAGE_KEY)).toBeNull();

    // Seed DB so next startup has persisted state, then simulate startup with early user activity
    const idb2 = new IDBFactory();
    const storage2 = createMemoryStorage();
    const seedTab = createTab({ idbFactory: idb2, storage: storage2, channelName: 'ch-startup-act', dataset: preset });
    await seedTab.controller.enablePersistence();
    seedTab.controller.dispose();

    const sameVehicleTab = createTab({
      idbFactory: idb2,
      storage: storage2,
      channelName: 'ch-startup-act',
      dataset: preset,
      hasStartupUserActivity: () => true,
    });
    sameVehicleTab.patches = { iniValues: { 'car.ini': { BASIC: { TOTALMASS: '240' } } } };
    await sameVehicleTab.controller.initOnStartup();
    expect(sameVehicleTab.restoredCount).toBe(0);
    expect(sameVehicleTab.conflict?.kind).toBe('autosave');

    const diffVehicleTab = createTab({
      idbFactory: idb2,
      storage: storage2,
      channelName: 'ch-startup-act',
      dataset: { ...preset, baseHash: 'e'.repeat(64) },
      hasStartupUserActivity: () => true,
    });
    await diffVehicleTab.controller.initOnStartup();
    expect(diffVehicleTab.restoredCount).toBe(0);
    expect(diffVehicleTab.mode).toBe('off');
    expect(diffVehicleTab.conflict?.kind).toBe('persist-on-mismatch');
  });
});
