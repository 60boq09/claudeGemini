import type {
  CarDataset,
  FilePatches,
  PersistMode,
  StoredSnapshot,
  SyncConflictInfo,
  TabSyncMessage,
} from '../core/types';
import {
  deleteEditorDb,
  deleteStoredSnapshot,
  getPersistedFlag,
  isStorageFallbackError,
  loadPersistedState,
  openEditorDb,
  putStoredSnapshot,
  safeLocalStorage,
  saveAutosaveCas,
  saveBaseAndAutosaveAtomic,
  setPersistedFlag,
  type OpenDbResult,
} from './idb';
import { TAB_SYNC_CHANNEL_NAME, TabSyncClient } from './tabSync';

export interface PersistenceHostCallbacks {
  getCurrentDataset: () => CarDataset;
  getCurrentPatches: () => FilePatches;
  getCurrentSnapshots?: () => StoredSnapshot[];
  getDirtySource: () => 'none' | 'user' | 'sync';
  hasStartupUserActivity?: () => boolean;
  getSyncConflict: () => SyncConflictInfo | null;
  onModeChanged: (mode: PersistMode, hasPausedData: boolean) => void;
  onRestoredFromStorage: (restored: {
    dataset: CarDataset;
    filePatches: FilePatches;
    snapshots: StoredSnapshot[];
  }) => void;
  onSnapshotsChanged: (snapshots: StoredSnapshot[]) => void;
  onSyncConflict: (conflict: SyncConflictInfo | null) => void;
  onNotice: (notice: { kind: 'info' | 'warning' | 'error'; messageJa: string }) => void;
  onResetToPreset: (noticeJa: string) => void;
  onPendingAutosaveChanged?: (pending: boolean) => void;
}

/**
 * Deterministic deep equality for JSON-like patch trees (supports Object.create(null)
 * and treats omitted vs undefined properties as equal).
 */
function deepEqualPatchValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqualPatchValue(a[i], b[i])) return false;
    }
    return true;
  }
  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA).filter((k) => objA[k] !== undefined);
  const keysB = Object.keys(objB).filter((k) => objB[k] !== undefined);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (!Object.hasOwn(objB, k) || !deepEqualPatchValue(objA[k], objB[k])) {
      return false;
    }
  }
  return true;
}

function areFilePatchesEqual(a: FilePatches, b: FilePatches | null): boolean {
  const normB: FilePatches = b ?? { iniValues: Object.create(null) };
  return deepEqualPatchValue(a, normB);
}

export interface PersistenceControllerOptions {
  idbFactory?: IDBFactory;
  storage?: Storage | null;
  channelName?: string;
  debounceMs?: number;
  host: PersistenceHostCallbacks;
}

/**
 * React-independent persistence & multi-tab synchronization controller (Design §5).
 * Owns IndexedDB handle, CAS revision counter, debounce timer, and BroadcastChannel state matrix.
 */
export class PersistenceController {
  private readonly idbFactory: IDBFactory | undefined;
  private readonly storage: Storage | null;
  private readonly debounceMs: number;
  private readonly host: PersistenceHostCallbacks;
  private readonly tabSync: TabSyncClient;

  private db: IDBDatabase | null = null;
  private openInFlight: Promise<OpenDbResult> | null = null;
  private mode: PersistMode = 'off';
  private hasPausedData = false;
  private localRevision = 0;
  private autosaveTimer: ReturnType<typeof setTimeout> | null = null;
  private flushInFlight = false;
  private disposed = false;
  private opQueue: Promise<void> = Promise.resolve();

  private enqueueOp<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.opQueue.then(fn, fn);
    this.opQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  constructor(options: PersistenceControllerOptions) {
    this.idbFactory = options.idbFactory ?? globalThis.indexedDB;
    this.storage = options.storage !== undefined ? options.storage : safeLocalStorage();
    this.debounceMs = options.debounceMs ?? 500;
    this.host = options.host;
    this.tabSync = new TabSyncClient(options.channelName ?? TAB_SYNC_CHANNEL_NAME);
    this.tabSync.onMessage((msg) => {
      void this.handleSyncMessage(msg);
    });
  }

  getMode(): PersistMode {
    return this.mode;
  }

  getHasPausedData(): boolean {
    return this.hasPausedData;
  }

  getLocalRevision(): number {
    return this.localRevision;
  }

  getTabId(): string {
    return this.tabSync.tabId;
  }

  private notifyPending(): void {
    this.host.onPendingAutosaveChanged?.(this.autosaveTimer !== null || this.flushInFlight);
  }

  private cancelPendingAutosave(): void {
    if (this.autosaveTimer !== null) {
      clearTimeout(this.autosaveTimer);
      this.autosaveTimer = null;
      this.notifyPending();
    }
  }

  private closeDbQuietly(): void {
    if (this.db) {
      try {
        this.db.onversionchange = null;
        this.db.close();
      } catch {
        // ignore
      }
      this.db = null;
    }
  }

  private setMode(mode: PersistMode, hasPausedData = false): void {
    if (this.disposed) return;
    this.mode = mode;
    this.hasPausedData = hasPausedData;
    this.host.onModeChanged(mode, hasPausedData);
  }

  private handleDbException(err: unknown, contextJa: string): void {
    this.cancelPendingAutosave();
    this.closeDbQuietly();
    if (this.disposed) return;
    const isFallback = isStorageFallbackError(err);
    this.setMode('memory-fallback', false);
    this.host.onNotice({
      kind: 'warning',
      messageJa: isFallback
        ? `ブラウザの保存領域を利用できないためメモリ専用モードへ切り替えました（${contextJa}）。ページを閉じる前に ZIP をダウンロードしてください。`
        : `ブラウザ保存中にエラーが発生したためメモリ専用モードへ切り替えました（${contextJa}）。`,
    });
  }

  private async ensureOpenDb(allowCreate: boolean): Promise<OpenDbResult> {
    if (this.db) {
      return { db: this.db, createdFromEmpty: false };
    }
    if (this.openInFlight) {
      const res = await this.openInFlight;
      if (this.disposed) {
        this.closeDbQuietly();
        throw new Error('CONTROLLER_DISPOSED');
      }
      return res;
    }

    const promise = openEditorDb({
      idbFactory: this.idbFactory,
      storage: this.storage,
      allowCreate,
      onVersionChange: () => {
        // §5 DB resurrection defense #2: immediately drop timer, downgrade to off, close handle
        this.cancelPendingAutosave();
        this.db = null;
        this.setMode('off', false);
      },
      onBlocked: () => {
        if (!this.disposed) {
          this.host.onNotice({
            kind: 'warning',
            messageJa: '他のタブがデータベースを開いているため待機しています。他のタブを閉じてください。',
          });
        }
      },
    });
    this.openInFlight = promise;
    try {
      const opened = await promise;
      if (this.disposed) {
        try {
          opened.db.onversionchange = null;
          opened.db.close();
        } catch {
          // ignore
        }
        throw new Error('CONTROLLER_DISPOSED');
      }
      this.db = opened.db;
      return opened;
    } finally {
      this.openInFlight = null;
    }
  }

  /**
   * Persists any in-memory snapshots not yet in IndexedDB and returns the merged list
   * sorted newest-first (Part B Round 2 Must-1).
   */
  private async mergeAndPersistInMemorySnapshots(
    db: IDBDatabase,
    dbSnapshots: StoredSnapshot[]
  ): Promise<StoredSnapshot[]> {
    const byId = new Map<string, StoredSnapshot>();
    for (const s of dbSnapshots) {
      byId.set(s.id, s);
    }
    const memSnapshots = this.host.getCurrentSnapshots?.() ?? [];
    for (const snap of memSnapshots) {
      if (!byId.has(snap.id)) {
        await putStoredSnapshot(db, snap);
        if (this.disposed) return Array.from(byId.values());
        byId.set(snap.id, snap);
      }
    }
    return Array.from(byId.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /**
   * Unified helper for empty-DB / missing-base paths (Part B M5 & #3 & Round 2 Must-1):
   * Persists current in-memory dataset, patches, and snapshots FIRST, then sets mode 'on' and broadcasts.
   */
  private async seedEmptyDbAndActivateOn(
    db: IDBDatabase,
    options: { noticeJa?: string; broadcastOn: boolean; dbSnapshots?: StoredSnapshot[] }
  ): Promise<void> {
    const ds = this.host.getCurrentDataset();
    const patches = this.host.getCurrentPatches();
    const res = await saveBaseAndAutosaveAtomic(db, ds, patches, null);
    if (this.disposed) {
      this.closeDbQuietly();
      return;
    }
    if (res.ok) {
      const mergedSnapshots = await this.mergeAndPersistInMemorySnapshots(
        db,
        options.dbSnapshots ?? []
      );
      if (this.disposed) {
        this.closeDbQuietly();
        return;
      }
      this.localRevision = res.revision;
      this.setMode('on', false);
      this.host.onSyncConflict(null);
      this.host.onSnapshotsChanged(mergedSnapshots);
      if (options.noticeJa) {
        this.host.onNotice({ kind: 'info', messageJa: options.noticeJa });
      }
      if (options.broadcastOn) {
        this.tabSync.post({
          type: 'PERSIST_MODE_CHANGED',
          newMode: 'on',
          baseHash: ds.baseHash,
          revision: res.revision,
        });
      }
    }
  }

  /**
   * Startup initialization supporting all 4 patterns (§5):
   * 1. 'off' -> NEVER opens IndexedDB
   * 2. 'paused' -> NEVER opens IndexedDB; exposes paused-data badge
   * 3. 'on' with saved base -> restores dataset, patches, snapshots, revision
   * 4. 'on' with empty DB / missing base (e.g. Safari ITP eviction) -> notifies user, seeds DB, activates ON
   */
  initOnStartup(): Promise<void> {
    return this.enqueueOp(() => this.initOnStartupCore());
  }

  private async initOnStartupCore(): Promise<void> {
    if (this.disposed) return;
    const flag = getPersistedFlag(this.storage);
    if (flag === 'off') {
      this.setMode('off', false);
      return;
    }
    if (flag === 'paused') {
      this.setMode('paused', true);
      return;
    }

    // flag === 'on'
    const evictionNotice =
      'ブラウザの仕様等により前回保存データが消去されたため、初期状態で開始しました。';
    try {
      const { db, createdFromEmpty } = await this.ensureOpenDb(true);
      if (this.disposed) return;
      if (createdFromEmpty) {
        await this.seedEmptyDbAndActivateOn(db, {
          noticeJa: evictionNotice,
          broadcastOn: false,
        });
        return;
      }

      const loaded = await loadPersistedState(db);
      if (this.disposed) return;
      if (loaded.dataset) {
        if (this.host.hasStartupUserActivity?.()) {
          const curHash = this.host.getCurrentDataset().baseHash;
          const sameVehicle = loaded.dataset.baseHash === curHash;
          this.localRevision = loaded.revision;
          if (!sameVehicle) {
            this.closeDbQuietly();
          }
          this.setMode(sameVehicle ? 'on' : 'off', false);
          this.host.onSyncConflict(
            sameVehicle
              ? {
                  kind: 'autosave',
                  remoteRevision: loaded.revision,
                  remoteBaseHash: loaded.dataset.baseHash,
                  messageJa:
                    '起動時のデータ復元が完了する前に編集が行われたため、自動復元を保留しました。「最新を読み直す」または「上書き保存」を選択してください。',
                }
              : {
                  kind: 'persist-on-mismatch',
                  remoteRevision: loaded.revision,
                  remoteBaseHash: loaded.dataset.baseHash,
                  messageJa:
                    '起動時のデータ復元が完了する前に別の車両が読み込まれました。このタブの車両で上書きして保存を続けるか、保存を OFF のまま続行するかを選択してください。',
                }
          );
          return;
        }
        this.localRevision = loaded.revision;
        this.setMode('on', false);
        this.host.onRestoredFromStorage({
          dataset: loaded.dataset,
          filePatches: loaded.filePatches ?? { iniValues: Object.create(null) },
          snapshots: loaded.snapshots,
        });
      } else {
        await this.seedEmptyDbAndActivateOn(db, {
          noticeJa: evictionNotice,
          broadcastOn: false,
          dbSnapshots: loaded.snapshots,
        });
      }
    } catch (err) {
      if (this.disposed) return;
      this.handleDbException(err, '起動時の復元');
    }
  }

  /**
   * Enables browser persistence ON for the current tab's active dataset, patches, and in-memory snapshots.
   */
  enablePersistence(): Promise<void> {
    return this.enqueueOp(() => this.enablePersistenceCore());
  }

  private async enablePersistenceCore(): Promise<void> {
    if (this.disposed) return;
    const prevFlag = getPersistedFlag(this.storage);
    if (!setPersistedFlag('on', this.storage)) {
      this.handleDbException(
        new DOMException('localStorage unavailable', 'SecurityError'),
        '保存モードの有効化'
      );
      return;
    }

    try {
      const { db } = await this.ensureOpenDb(true);
      if (this.disposed) return;
      const prevState = await loadPersistedState(db);
      if (this.disposed) return;

      const ds = this.host.getCurrentDataset();
      const patches = this.host.getCurrentPatches();

      // Part B Round 3 Rec #1: If persistence was ALREADY 'on' in this browser with saved data
      // (e.g. another tab enabled it or user previously chose "stay OFF"), do NOT blindly overwrite DB!
      if (prevFlag === 'on' && prevState.dataset) {
        if (prevState.baseHash === ds.baseHash) {
          const hasLocalDiff =
            this.host.getDirtySource() === 'user' ||
            !areFilePatchesEqual(patches, prevState.filePatches);
          if (hasLocalDiff) {
            this.closeDbQuietly();
            this.host.onSyncConflict({
              kind: 'autosave',
              remoteRevision: prevState.revision,
              remoteBaseHash: prevState.baseHash,
              messageJa:
                'このブラウザにはすでに別のタブで保存された同じ車両のデータがあります。内容を確認して「最新を読み直す」または「上書き保存」を選択してください。',
            });
            return;
          }
          // Identical clean state -> safely sync ON and merge any in-memory snapshots
          const mergedSnapshots = await this.mergeAndPersistInMemorySnapshots(
            db,
            prevState.snapshots
          );
          if (this.disposed) return;
          this.localRevision = prevState.revision;
          this.setMode('on', false);
          this.host.onSyncConflict(null);
          this.host.onSnapshotsChanged(mergedSnapshots);
          return;
        }
        // Different vehicle already persisted in DB -> show 2-choice mismatch banner with CAS revision
        this.closeDbQuietly();
        this.host.onSyncConflict({
          kind: 'persist-on-mismatch',
          remoteRevision: prevState.revision,
          remoteBaseHash: prevState.baseHash ?? undefined,
          messageJa:
            'このブラウザにはすでに別の車両データが保存されています。このタブの車両で上書きして ON にするか、OFF のまま続行するかを選択してください。',
        });
        return;
      }

      const res = await saveBaseAndAutosaveAtomic(db, ds, patches, null);
      if (this.disposed) return;
      if (res.ok) {
        const mergedSnapshots = await this.mergeAndPersistInMemorySnapshots(
          db,
          prevState.snapshots
        );
        if (this.disposed) return;
        this.localRevision = res.revision;
        this.setMode('on', false);
        this.host.onSyncConflict(null);
        this.host.onSnapshotsChanged(mergedSnapshots);
        this.tabSync.post({
          type: 'PERSIST_MODE_CHANGED',
          newMode: 'on',
          baseHash: ds.baseHash,
          revision: res.revision,
        });
        // Part B Round 2 Rec #2: If DB already held ANY base (same or different vehicle),
        // notify any already-ON tabs so they detect the overwrite conflict.
        if (prevState.baseHash) {
          this.tabSync.post({
            type: 'BASE_REPLACED',
            revision: res.revision,
            baseHash: ds.baseHash,
            updatedAt: res.updatedAt,
          });
        }
      }
    } catch (err) {
      // Restore previous flag verbatim ('on' / 'paused' / 'off') so other tabs are not disrupted
      setPersistedFlag(prevFlag, this.storage);
      if (this.disposed) return;
      this.handleDbException(err, '保存モードの有効化');
    }
  }

  /**
   * Restores previously paused data from IndexedDB and turns persistence ON.
   */
  restorePausedData(): Promise<void> {
    return this.enqueueOp(() => this.restorePausedDataCore());
  }

  private async restorePausedDataCore(): Promise<void> {
    if (this.disposed) return;
    const prevFlag = getPersistedFlag(this.storage);
    if (!setPersistedFlag('on', this.storage)) {
      this.handleDbException(
        new DOMException('localStorage unavailable', 'SecurityError'),
        '過去データの復元'
      );
      return;
    }

    const evictionNotice =
      'ブラウザの仕様等により前回保存データが消去されていたため、現在の画面データを保存して自動保存を有効化しました。';
    try {
      const { db, createdFromEmpty } = await this.ensureOpenDb(true);
      if (this.disposed) return;
      if (createdFromEmpty) {
        await this.seedEmptyDbAndActivateOn(db, {
          noticeJa: evictionNotice,
          broadcastOn: true,
        });
        return;
      }
      const loaded = await loadPersistedState(db);
      if (this.disposed) return;
      if (loaded.dataset) {
        this.localRevision = loaded.revision;
        this.setMode('on', false);
        this.host.onSyncConflict(null);
        this.host.onRestoredFromStorage({
          dataset: loaded.dataset,
          filePatches: loaded.filePatches ?? { iniValues: Object.create(null) },
          snapshots: loaded.snapshots,
        });
        this.tabSync.post({
          type: 'PERSIST_MODE_CHANGED',
          newMode: 'on',
          baseHash: loaded.dataset.baseHash,
          revision: loaded.revision,
        });
      } else {
        await this.seedEmptyDbAndActivateOn(db, {
          noticeJa: evictionNotice,
          broadcastOn: true,
          dbSnapshots: loaded.snapshots,
        });
      }
    } catch (err) {
      setPersistedFlag(prevFlag, this.storage);
      if (this.disposed) return;
      this.handleDbException(err, '過去データの復元');
    }
  }

  /**
   * Turns browser persistence OFF with 2 choices (§5):
   * - discardStoredData === false: keep DB intact, set flag 'paused'
   * - discardStoredData === true: 4-step delete, broadcast STORAGE_DISCARDED (keeps memory edits!)
   */
  disablePersistence(options: { discardStoredData: boolean }): Promise<void> {
    if (this.disposed) return Promise.resolve();
    this.cancelPendingAutosave();
    this.host.onSyncConflict(null);
    return this.enqueueOp(() => this.disablePersistenceCore(options));
  }

  private async disablePersistenceCore(options: { discardStoredData: boolean }): Promise<void> {
    if (this.disposed) return;
    this.cancelPendingAutosave();
    this.host.onSyncConflict(null);

    if (!options.discardStoredData) {
      this.closeDbQuietly();
      if (!setPersistedFlag('paused', this.storage)) {
        this.handleDbException(
          new DOMException('localStorage unavailable', 'SecurityError'),
          '自動保存の停止'
        );
        return;
      }
      this.setMode('paused', true);
      this.tabSync.post({ type: 'PERSIST_MODE_CHANGED', newMode: 'paused' });
      return;
    }

    // 4-step delete sequence (§5):
    // 1. remove localStorage flag
    setPersistedFlag('off', this.storage);
    // 2. broadcast STORAGE_DISCARDED to all other tabs
    this.tabSync.post({ type: 'STORAGE_DISCARDED' });
    // 3. close our DB connection
    this.closeDbQuietly();
    // Transition memory state immediately before awaiting deleteDatabase (avoids stalling on blocked)
    this.localRevision = 0;
    this.setMode('off', false);
    // 4. deleteDatabase
    try {
      const del = await deleteEditorDb({
        idbFactory: this.idbFactory,
        onBlocked: () => {
          if (!this.disposed) {
            this.host.onNotice({
              kind: 'warning',
              messageJa:
                '他のタブが開いているためデータ消去が待機中です。他のタブを閉じると消去が完了します。',
            });
          }
        },
      });
      if (!this.disposed && !del.blocked) {
        this.host.onNotice({
          kind: 'info',
          messageJa:
            'ブラウザに保存されていたデータを消去し、メモリ専用モードへ切り替えました（画面上の編集内容とメモリ内スナップショットは保持されています）。',
        });
      }
    } catch (err) {
      if (this.disposed) return;
      this.handleDbException(err, '保存データの消去');
    }
  }

  /**
   * "このブラウザから全データを消去" button (FR-06-3 / AC-06-1):
   * 4-step delete + CLEAR_ALL broadcast + immediate reset of current tab to preset.
   */
  clearAllBrowserData(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    this.cancelPendingAutosave();
    this.host.onSyncConflict(null);
    return this.enqueueOp(() => this.clearAllBrowserDataCore());
  }

  private async clearAllBrowserDataCore(): Promise<void> {
    if (this.disposed) return;
    this.cancelPendingAutosave();
    this.host.onSyncConflict(null);

    // 1. remove flag
    setPersistedFlag('off', this.storage);
    // 2. broadcast CLEAR_ALL
    this.tabSync.post({ type: 'CLEAR_ALL' });
    // 3. close own handle
    this.closeDbQuietly();

    // Part B #6: Reset memory state immediately so a blocked deleteDatabase never stalls local wipe
    this.localRevision = 0;
    this.setMode('off', false);
    this.host.onSnapshotsChanged([]);
    this.host.onResetToPreset(
      'このブラウザ内の全車両データおよびスナップショットを消去し、初期状態へ戻しました。'
    );

    // 4. delete database
    try {
      await deleteEditorDb({
        idbFactory: this.idbFactory,
        onBlocked: () => {
          if (!this.disposed) {
            this.host.onNotice({
              kind: 'warning',
              messageJa:
                '他のタブが開いているため全消去が待機中です。他のタブを閉じると完全に削除されます。',
            });
          }
        },
      });
    } catch {
      // Even if deleteDatabase throws in private mode, memory state is already cleanly reset
    }
  }

  /**
   * Persists a newly loaded base dataset atomically (single TX base + autosave reset) with CAS revision check.
   */
  persistReplacedBase(dataset: CarDataset, filePatches: FilePatches): Promise<void> {
    if (this.disposed) return Promise.resolve();
    this.cancelPendingAutosave();
    return this.enqueueOp(() => this.persistReplacedBaseCore(dataset, filePatches));
  }

  private async persistReplacedBaseCore(dataset: CarDataset, filePatches: FilePatches): Promise<void> {
    if (this.disposed || this.mode !== 'on') return;
    this.cancelPendingAutosave();
    try {
      const { db } = await this.ensureOpenDb(true);
      if (this.disposed) return;
      const res = await saveBaseAndAutosaveAtomic(
        db,
        dataset,
        filePatches,
        this.localRevision > 0 ? this.localRevision : null
      );
      if (this.disposed) return;
      if (res.ok) {
        this.localRevision = res.revision;
        this.host.onSyncConflict(null);
        this.tabSync.post({
          type: 'BASE_REPLACED',
          revision: res.revision,
          baseHash: dataset.baseHash,
          updatedAt: res.updatedAt,
        });
      } else {
        this.host.onSyncConflict({
          kind: 'base-replaced',
          remoteRevision: res.remoteRevision,
          remoteBaseHash: res.remoteBaseHash ?? undefined,
          messageJa:
            '別のタブで最新の保存が先に行われていたため、車両データの保存を保留しました。上書きするか最新を読み直してください。',
        });
      }
    } catch (err) {
      if (this.disposed) return;
      this.handleDbException(err, '車両データの保存');
    }
  }

  /**
   * Schedules a debounced CAS autosave ONLY when mode === 'on' && dirtySource === 'user' && syncConflict === null.
   */
  scheduleAutosave(): void {
    if (this.disposed) return;
    if (this.mode !== 'on') return;
    if (this.host.getDirtySource() !== 'user') return;
    if (this.host.getSyncConflict() !== null) return;

    this.cancelPendingAutosave();
    this.autosaveTimer = setTimeout(() => {
      this.autosaveTimer = null;
      void this.flushAutosave();
    }, this.debounceMs);
    this.notifyPending();
  }

  flushAutosave(): Promise<void> {
    return this.enqueueOp(() => this.flushAutosaveCore());
  }

  private async flushAutosaveCore(): Promise<void> {
    if (this.disposed) return;
    if (this.mode !== 'on') return;
    if (this.host.getDirtySource() !== 'user') return;
    if (this.host.getSyncConflict() !== null) return;
    if (getPersistedFlag(this.storage) !== 'on') {
      // Flag was cleared externally before timer fired -> abort to avoid DB resurrection
      this.closeDbQuietly();
      this.setMode('off', false);
      this.notifyPending();
      return;
    }

    this.flushInFlight = true;
    this.notifyPending();
    try {
      const { db } = await this.ensureOpenDb(true);
      if (this.disposed || this.mode !== 'on') return;
      const ds = this.host.getCurrentDataset();
      const patches = this.host.getCurrentPatches();
      const res = await saveAutosaveCas(db, ds.baseHash, patches, this.localRevision);
      if (this.disposed) return;
      if (res.ok) {
        this.localRevision = res.revision;
        this.tabSync.post({
          type: 'SAVED_REVISION',
          revision: res.revision,
          baseHash: ds.baseHash,
          updatedAt: res.updatedAt,
        });
      } else {
        this.host.onSyncConflict({
          kind: res.conflictKind,
          remoteRevision: res.remoteRevision,
          remoteBaseHash: res.remoteBaseHash ?? undefined,
          messageJa:
            res.conflictKind === 'base-replaced'
              ? '別のタブで別の車両データに置き換えられました。自動保存を停止しています。'
              : '別のタブで新しい変更が保存されました。上書きを防ぐため自動保存を停止しています。',
        });
      }
    } catch (err) {
      if (this.disposed) return;
      this.handleDbException(err, '自動保存');
    } finally {
      this.flushInFlight = false;
      this.notifyPending();
    }
  }

  // Conflict banner resolution actions (§5):
  // 1. Reload latest from DB (Part B Round 3 Must-A: preserve in-memory snapshots when tab was OFF)
  resolveConflictReloadLatest(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    this.cancelPendingAutosave();
    return this.enqueueOp(() => this.resolveConflictReloadLatestCore());
  }

  private async resolveConflictReloadLatestCore(): Promise<void> {
    if (this.disposed) return;
    this.cancelPendingAutosave();
    const wasOn = this.mode === 'on';
    try {
      const { db } = await this.ensureOpenDb(false);
      if (this.disposed) return;
      const loaded = await loadPersistedState(db);
      if (this.disposed) return;
      if (loaded.dataset) {
        const snapshots = wasOn
          ? loaded.snapshots
          : await this.mergeAndPersistInMemorySnapshots(db, loaded.snapshots);
        if (this.disposed) return;
        this.localRevision = loaded.revision;
        this.host.onSyncConflict(null);
        this.setMode('on', false);
        this.host.onRestoredFromStorage({
          dataset: loaded.dataset,
          filePatches: loaded.filePatches ?? { iniValues: Object.create(null) },
          snapshots,
        });
      }
    } catch (err) {
      if (this.disposed) return;
      this.handleDbException(err, '最新データの再読込');
    }
  }

  // 2. Force overwrite DB with CAS verification against syncConflict.remoteRevision (Part B M3 & #4)
  resolveConflictForceOverwrite(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    this.cancelPendingAutosave();
    return this.enqueueOp(() => this.resolveConflictForceOverwriteCore());
  }

  private async resolveConflictForceOverwriteCore(): Promise<void> {
    if (this.disposed) return;
    this.cancelPendingAutosave();
    if (!setPersistedFlag('on', this.storage)) {
      this.handleDbException(
        new DOMException('localStorage unavailable', 'SecurityError'),
        '上書き保存'
      );
      return;
    }

    try {
      const { db } = await this.ensureOpenDb(true);
      if (this.disposed) return;
      const ds = this.host.getCurrentDataset();
      const patches = this.host.getCurrentPatches();
      const conflict = this.host.getSyncConflict();
      const expectedRev = conflict?.remoteRevision ?? null;

      if (conflict?.kind === 'autosave' && expectedRev !== null) {
        // Same base vehicle: CAS autosave against remoteRevision and broadcast SAVED_REVISION
        const res = await saveAutosaveCas(db, ds.baseHash, patches, expectedRev);
        if (this.disposed) return;
        if (res.ok) {
          const loadedAfter = await loadPersistedState(db);
          const mergedSnapshots = await this.mergeAndPersistInMemorySnapshots(
            db,
            loadedAfter.snapshots
          );
          if (this.disposed) return;
          this.localRevision = res.revision;
          this.host.onSyncConflict(null);
          this.setMode('on', false);
          this.host.onSnapshotsChanged(mergedSnapshots);
          this.tabSync.post({
            type: 'SAVED_REVISION',
            revision: res.revision,
            baseHash: ds.baseHash,
            updatedAt: res.updatedAt,
          });
        } else {
          this.host.onSyncConflict({
            kind: res.conflictKind,
            remoteRevision: res.remoteRevision,
            remoteBaseHash: res.remoteBaseHash ?? undefined,
            messageJa:
              '確認操作の間にさらに別のタブで新しい変更が保存されました。再度内容を確認して選択してください。',
          });
        }
        return;
      }

      // Base replaced or persist-on-mismatch: CAS atomic base replacement
      const res = await saveBaseAndAutosaveAtomic(db, ds, patches, expectedRev);
      if (this.disposed) return;
      if (res.ok) {
        const loadedAfter = await loadPersistedState(db);
        const mergedSnapshots = await this.mergeAndPersistInMemorySnapshots(
          db,
          loadedAfter.snapshots
        );
        if (this.disposed) return;
        this.localRevision = res.revision;
        this.host.onSyncConflict(null);
        this.setMode('on', false);
        this.host.onSnapshotsChanged(mergedSnapshots);
        this.tabSync.post({
          type: 'BASE_REPLACED',
          revision: res.revision,
          baseHash: ds.baseHash,
          updatedAt: res.updatedAt,
        });
      } else {
        this.host.onSyncConflict({
          kind: res.conflictKind,
          remoteRevision: res.remoteRevision,
          remoteBaseHash: res.remoteBaseHash ?? undefined,
          messageJa:
            '確認操作の間に別のタブで新しい保存が行われました。再度選択してください。',
        });
      }
    } catch (err) {
      if (this.disposed) return;
      this.handleDbException(err, '上書き保存');
    }
  }

  // 3. Stop autosave and continue working in memory on this tab
  resolveConflictContinueMemoryOnly(): void {
    this.cancelPendingAutosave();
    this.closeDbQuietly();
    this.host.onSyncConflict(null);
    this.setMode('off', false);
  }

  // Snapshot CRUD when persistence is ON (in memory when OFF)
  saveSnapshot(snapshot: StoredSnapshot): Promise<void> {
    return this.enqueueOp(() => this.saveSnapshotCore(snapshot));
  }

  private async saveSnapshotCore(snapshot: StoredSnapshot): Promise<void> {
    if (this.disposed || this.mode !== 'on') return;
    try {
      const { db } = await this.ensureOpenDb(true);
      if (this.disposed) return;
      await putStoredSnapshot(db, snapshot);
    } catch (err) {
      if (this.disposed) return;
      this.handleDbException(err, 'スナップショット保存');
    }
  }

  removeSnapshot(id: string): Promise<void> {
    return this.enqueueOp(() => this.removeSnapshotCore(id));
  }

  private async removeSnapshotCore(id: string): Promise<void> {
    if (this.disposed || this.mode !== 'on') return;
    try {
      const { db } = await this.ensureOpenDb(true);
      if (this.disposed) return;
      await deleteStoredSnapshot(db, id);
    } catch (err) {
      if (this.disposed) return;
      this.handleDbException(err, 'スナップショット削除');
    }
  }

  /**
   * Exact implementation of Design §5 5-message × receiver-state matrix.
   */
  private handleSyncMessage(msg: TabSyncMessage): Promise<void> {
    return this.enqueueOp(() => this.handleSyncMessageCore(msg));
  }

  private async handleSyncMessageCore(msg: TabSyncMessage): Promise<void> {
    if (this.disposed) return;

    switch (msg.type) {
      case 'CLEAR_ALL': {
        this.cancelPendingAutosave();
        this.closeDbQuietly();
        this.localRevision = 0;
        this.host.onSyncConflict(null);
        this.setMode('off', false);
        this.host.onSnapshotsChanged([]);
        this.host.onResetToPreset(
          '他のタブで全データが消去されたため、このタブも初期状態へリセットされました。'
        );
        return;
      }

      case 'STORAGE_DISCARDED': {
        this.cancelPendingAutosave();
        this.closeDbQuietly();
        this.localRevision = 0;
        this.host.onSyncConflict(null);
        this.setMode('off', false);
        // Keep in-memory work and in-memory snapshots untouched per §5
        this.host.onNotice({
          kind: 'info',
          messageJa:
            '他のタブでブラウザ保存データが消去されました。このタブの編集中作業はメモリ上に保持されています。',
        });
        return;
      }

      case 'PERSIST_MODE_CHANGED': {
        if (msg.newMode !== 'on') {
          this.cancelPendingAutosave();
          this.closeDbQuietly();
          this.host.onSyncConflict(null);
          this.setMode(msg.newMode, msg.newMode === 'paused');
          return;
        }

        // msg.newMode === 'on'
        if (this.mode === 'on') return;
        const myHash = this.host.getCurrentDataset().baseHash;
        if (msg.baseHash && msg.baseHash === myHash) {
          // Same vehicle: inspect DB state BEFORE syncing ON (Part B Round 2 Must-3)
          try {
            const { db } = await this.ensureOpenDb(false);
            if (this.disposed) return;
            const loaded = await loadPersistedState(db);
            if (this.disposed) return;
            // Verify DB baseHash directly in case another tab replaced DB in the meantime (Rec #3)
            if (loaded.baseHash && loaded.baseHash !== myHash) {
              this.cancelPendingAutosave();
              this.closeDbQuietly();
              this.host.onSyncConflict({
                kind: 'persist-on-mismatch',
                remoteRevision: loaded.revision,
                remoteBaseHash: loaded.baseHash,
                messageJa:
                  '他のタブで別の車両データに対して自動保存が有効化されました。このタブの車両で上書きして ON にするか、OFF のまま続行するかを選択してください。',
              });
              return;
            }
            const myPatches = this.host.getCurrentPatches();
            const hasLocalDiff =
              this.host.getDirtySource() === 'user' ||
              !areFilePatchesEqual(myPatches, loaded.filePatches);

            if (hasLocalDiff) {
              // Do NOT auto-enable ON or overwrite other tab's DB! Release DB handle & show 3-choice conflict banner.
              this.cancelPendingAutosave();
              this.closeDbQuietly();
              this.host.onSyncConflict({
                kind: 'autosave',
                remoteRevision: loaded.revision,
                remoteBaseHash: msg.baseHash,
                messageJa:
                  '他のタブで同じ車両の自動保存が有効化されましたが、このタブに未保存の編集または差分があるため自動保存は有効化しませんでした。対応を選択してください。',
              });
              return;
            }

            const mergedSnapshots = await this.mergeAndPersistInMemorySnapshots(
              db,
              loaded.snapshots
            );
            if (this.disposed) return;
            this.localRevision = loaded.revision;
            this.host.onSyncConflict(null);
            this.setMode('on', false);
            this.host.onSnapshotsChanged(mergedSnapshots);
          } catch (err) {
            if (this.disposed) return;
            this.handleDbException(err, '他タブとの保存状態同期');
          }
        } else {
          // Different vehicle -> DO NOT auto-enable ON! Show 2-choice mismatch banner (§5 + CAS revision)
          this.host.onSyncConflict({
            kind: 'persist-on-mismatch',
            remoteRevision: msg.revision,
            remoteBaseHash: msg.baseHash,
            messageJa:
              '他のタブで別の車両データに対して自動保存が有効化されました。このタブの車両で上書きして ON にするか、OFF のまま続行するかを選択してください。',
          });
        }
        return;
      }

      case 'SAVED_REVISION': {
        if (this.mode !== 'on') return;
        if (msg.revision > this.localRevision) {
          this.cancelPendingAutosave();
          this.host.onSyncConflict({
            kind: 'autosave',
            remoteRevision: msg.revision,
            remoteBaseHash: msg.baseHash,
            messageJa:
              '他のタブで新しい変更が保存されました。上書き競合を防ぐため自動保存を停止しました。',
          });
        }
        return;
      }

      case 'BASE_REPLACED': {
        if (this.mode !== 'on') return;
        this.cancelPendingAutosave();
        const sameVehicle = msg.baseHash === this.host.getCurrentDataset().baseHash;
        this.host.onSyncConflict({
          kind: sameVehicle ? 'autosave' : 'base-replaced',
          remoteRevision: msg.revision,
          remoteBaseHash: msg.baseHash,
          messageJa: sameVehicle
            ? '他のタブで同じ車両の編集内容が上書き保存されました。競合を防ぐため自動保存を停止しました。'
            : '他のタブでベース車両が別のデータに置き換えられました。自動保存を停止しました。',
        });
        return;
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    this.cancelPendingAutosave();
    this.closeDbQuietly();
    this.tabSync.close();
  }
}
