import type {
  CarDataset,
  DatasetFileEntry,
  FilePatches,
  StoredSnapshot,
  ValidationIssue,
} from '../core/types';

export const IDB_DB_NAME = 'fsae-ac-editor-v1';
export const IDB_DB_VERSION = 1;
export const PERSIST_MODE_STORAGE_KEY = 'fsae_ac_persist_mode';

const STORE_META = 'meta';
const STORE_SNAPSHOTS = 'snapshots';

export interface StoredBaseRecord {
  key: 'currentBase';
  revision: number;
  sourceKind: 'preset' | 'folder' | 'zip';
  displayName: string;
  baseHash: string;
  hasSiblingDataAcd: boolean;
  loadWarnings: ValidationIssue[];
  files: Array<{ normalizedPath: string; originalPath: string; bytes: Uint8Array }>;
  fileHashes: Array<[string, string]>;
  updatedAt: string;
}

export interface StoredAutosaveRecord {
  key: 'currentAutosave';
  revision: number;
  baseHash: string;
  filePatches: FilePatches;
  updatedAt: string;
}

export interface OpenDbOptions {
  idbFactory?: IDBFactory;
  storage?: Storage | null;
  /** If false, onupgradeneeded with oldVersion === 0 will abort to prevent DB resurrection */
  allowCreate: boolean;
  onVersionChange?: () => void;
  onBlocked?: () => void;
}

export interface OpenDbResult {
  db: IDBDatabase;
  createdFromEmpty: boolean;
}

export function getPersistedFlag(storage: Storage | null = safeLocalStorage()): 'off' | 'on' | 'paused' {
  if (!storage) return 'off';
  try {
    const v = storage.getItem(PERSIST_MODE_STORAGE_KEY);
    if (v === 'on' || v === 'paused') return v;
    return 'off';
  } catch {
    return 'off';
  }
}

export function setPersistedFlag(
  value: 'off' | 'on' | 'paused',
  storage: Storage | null = safeLocalStorage()
): boolean {
  if (!storage) return false;
  try {
    if (value === 'off') {
      storage.removeItem(PERSIST_MODE_STORAGE_KEY);
    } else {
      storage.setItem(PERSIST_MODE_STORAGE_KEY, value);
    }
    return true;
  } catch {
    return false;
  }
}

export function safeLocalStorage(): Storage | null {
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

export function isStorageFallbackError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  return (
    name === 'QuotaExceededError' ||
    name === 'SecurityError' ||
    name === 'InvalidStateError' ||
    name === 'AbortError' ||
    name === 'UnknownError'
  );
}

/**
 * Opens IndexedDB with DB-resurrection prevention (aborts onupgradeneeded when oldVersion === 0
 * and localStorage flag is not 'on' or allowCreate is false) and mandatory onversionchange close.
 */
export function openEditorDb(options: OpenDbOptions): Promise<OpenDbResult> {
  const factory = options.idbFactory ?? globalThis.indexedDB;
  if (!factory) {
    return Promise.reject(new DOMException('IndexedDB is unavailable', 'SecurityError'));
  }

  return new Promise<OpenDbResult>((resolve, reject) => {
    let createdFromEmpty = false;
    let abortedForResurrection = false;
    let req: IDBOpenDBRequest;
    try {
      req = factory.open(IDB_DB_NAME, IDB_DB_VERSION);
    } catch (err) {
      reject(err);
      return;
    }

    req.onblocked = () => {
      options.onBlocked?.();
    };

    req.onupgradeneeded = (event) => {
      const db = req.result;
      if (event.oldVersion === 0) {
        createdFromEmpty = true;
        const flag = getPersistedFlag(options.storage);
        if (!options.allowCreate || flag !== 'on') {
          abortedForResurrection = true;
          req.transaction?.abort();
          return;
        }
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
        db.createObjectStore(STORE_SNAPSHOTS, { keyPath: 'id' });
      }
    };

    req.onerror = () => {
      if (abortedForResurrection) {
        reject(new Error('DB_RESURRECTION_PREVENTED'));
        return;
      }
      reject(req.error ?? new Error('IndexedDB open failed'));
    };

    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        options.onVersionChange?.();
        db.close();
      };
      resolve({ db, createdFromEmpty });
    };
  });
}

export interface DeleteDbResult {
  deleted: boolean;
  blocked: boolean;
}

/**
 * Deletes the editor IndexedDB database. Resolves with `{ blocked: true }` if another tab holds an open handle
 * (after notifying via `onBlocked`).
 */
export function deleteEditorDb(options?: {
  idbFactory?: IDBFactory;
  onBlocked?: () => void;
}): Promise<DeleteDbResult> {
  const factory = options?.idbFactory ?? globalThis.indexedDB;
  if (!factory) {
    return Promise.resolve({ deleted: true, blocked: false });
  }

  return new Promise<DeleteDbResult>((resolve, reject) => {
    let wasBlocked = false;
    let req: IDBOpenDBRequest;
    try {
      req = factory.deleteDatabase(IDB_DB_NAME);
    } catch (err) {
      reject(err);
      return;
    }

    req.onblocked = () => {
      wasBlocked = true;
      options?.onBlocked?.();
    };
    req.onerror = () => reject(req.error ?? new Error('deleteDatabase failed'));
    req.onsuccess = () => resolve({ deleted: true, blocked: wasBlocked });
  });
}

function serializeDatasetToRecord(
  dataset: CarDataset,
  revision: number,
  updatedAt: string
): StoredBaseRecord {
  const files: StoredBaseRecord['files'] = [];
  for (const entry of dataset.files.values()) {
    files.push({
      normalizedPath: entry.normalizedPath,
      originalPath: entry.originalPath,
      bytes: entry.bytes,
    });
  }
  return {
    key: 'currentBase',
    revision,
    sourceKind: dataset.sourceKind,
    displayName: dataset.displayName,
    baseHash: dataset.baseHash,
    hasSiblingDataAcd: dataset.hasSiblingDataAcd,
    loadWarnings: dataset.loadWarnings,
    files,
    fileHashes: Array.from(dataset.fileHashes.entries()),
    updatedAt,
  };
}

export function deserializeBaseRecord(rec: StoredBaseRecord): CarDataset {
  const files = new Map<string, DatasetFileEntry>();
  for (const f of rec.files) {
    const bytes = f.bytes instanceof Uint8Array ? f.bytes : new Uint8Array(f.bytes);
    files.set(f.normalizedPath, {
      normalizedPath: f.normalizedPath,
      originalPath: f.originalPath,
      bytes,
    });
  }
  return {
    sourceKind: rec.sourceKind,
    displayName: rec.displayName,
    baseHash: rec.baseHash,
    files,
    fileHashes: new Map(rec.fileHashes),
    hasSiblingDataAcd: rec.hasSiblingDataAcd,
    loadWarnings: rec.loadWarnings ?? [],
  };
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IDBRequest failed'));
  });
}

export interface LoadedDbState {
  dataset: CarDataset | null;
  filePatches: FilePatches | null;
  revision: number;
  baseHash: string | null;
  snapshots: StoredSnapshot[];
}

export async function loadPersistedState(db: IDBDatabase): Promise<LoadedDbState> {
  const tx = db.transaction([STORE_META, STORE_SNAPSHOTS], 'readonly');
  const metaStore = tx.objectStore(STORE_META);
  const snapStore = tx.objectStore(STORE_SNAPSHOTS);

  const [baseRec, autoRec, snapshots] = await Promise.all([
    idbReq<StoredBaseRecord | undefined>(metaStore.get('currentBase')),
    idbReq<StoredAutosaveRecord | undefined>(metaStore.get('currentAutosave')),
    idbReq<StoredSnapshot[]>(snapStore.getAll()),
  ]);

  if (!baseRec) {
    return {
      dataset: null,
      filePatches: null,
      revision: 0,
      baseHash: null,
      snapshots: snapshots ?? [],
    };
  }

  const dataset = deserializeBaseRecord(baseRec);
  const matchingAutosave =
    autoRec && autoRec.baseHash === baseRec.baseHash ? autoRec : undefined;
  const revision = Math.max(baseRec.revision, matchingAutosave?.revision ?? 0);

  return {
    dataset,
    filePatches: matchingAutosave?.filePatches ?? { iniValues: Object.create(null) },
    revision,
    baseHash: baseRec.baseHash,
    snapshots: snapshots ?? [],
  };
}

export type CasWriteResult =
  | { ok: true; revision: number; updatedAt: string }
  | {
      ok: false;
      conflictKind: 'autosave' | 'base-replaced';
      remoteRevision: number;
      remoteBaseHash: string | null;
    };

/**
 * Atomically replaces `currentBase` AND resets `currentAutosave` inside a single readwrite TX.
 * If `expectedRevision !== null`, checks CAS revision before writing.
 */
export function saveBaseAndAutosaveAtomic(
  db: IDBDatabase,
  dataset: CarDataset,
  filePatches: FilePatches,
  expectedRevision: number | null
): Promise<CasWriteResult> {
  return new Promise<CasWriteResult>((resolve, reject) => {
    const tx = db.transaction([STORE_META], 'readwrite');
    const store = tx.objectStore(STORE_META);

    let result: CasWriteResult | null = null;
    const baseReq = store.get('currentBase') as IDBRequest<StoredBaseRecord | undefined>;
    const autoReq = store.get('currentAutosave') as IDBRequest<StoredAutosaveRecord | undefined>;
    let baseDone = false;
    let autoDone = false;
    let curBase: StoredBaseRecord | undefined;
    let curAuto: StoredAutosaveRecord | undefined;

    const proceed = () => {
      if (!baseDone || !autoDone) return;
      const remoteRev = Math.max(curBase?.revision ?? 0, curAuto?.revision ?? 0);
      if (expectedRevision !== null && remoteRev !== expectedRevision) {
        result = {
          ok: false,
          conflictKind: curBase && curBase.baseHash !== dataset.baseHash ? 'base-replaced' : 'autosave',
          remoteRevision: remoteRev,
          remoteBaseHash: curBase?.baseHash ?? null,
        };
        return;
      }

      const nextRev = remoteRev + 1;
      const updatedAt = new Date().toISOString();
      store.put(serializeDatasetToRecord(dataset, nextRev, updatedAt));
      const autoRecord: StoredAutosaveRecord = {
        key: 'currentAutosave',
        revision: nextRev,
        baseHash: dataset.baseHash,
        filePatches,
        updatedAt,
      };
      store.put(autoRecord);
      result = { ok: true, revision: nextRev, updatedAt };
    };

    baseReq.onsuccess = () => {
      curBase = baseReq.result;
      baseDone = true;
      proceed();
    };
    autoReq.onsuccess = () => {
      curAuto = autoReq.result;
      autoDone = true;
      proceed();
    };

    tx.oncomplete = () => {
      resolve(result ?? { ok: false, conflictKind: 'autosave', remoteRevision: 0, remoteBaseHash: null });
    };
    tx.onerror = () => reject(tx.error ?? new Error('saveBaseAndAutosaveAtomic failed'));
    tx.onabort = () => reject(tx.error ?? new Error('saveBaseAndAutosaveAtomic aborted'));
  });
}

/**
 * CAS-protected autosave update. Verifies both `baseHash` match and `revision === expectedRevision`
 * inside a single readwrite transaction.
 */
export function saveAutosaveCas(
  db: IDBDatabase,
  baseHash: string,
  filePatches: FilePatches,
  expectedRevision: number
): Promise<CasWriteResult> {
  return new Promise<CasWriteResult>((resolve, reject) => {
    const tx = db.transaction([STORE_META], 'readwrite');
    const store = tx.objectStore(STORE_META);

    let result: CasWriteResult | null = null;
    const baseReq = store.get('currentBase') as IDBRequest<StoredBaseRecord | undefined>;
    const autoReq = store.get('currentAutosave') as IDBRequest<StoredAutosaveRecord | undefined>;
    let baseDone = false;
    let autoDone = false;
    let curBase: StoredBaseRecord | undefined;
    let curAuto: StoredAutosaveRecord | undefined;

    const proceed = () => {
      if (!baseDone || !autoDone) return;
      const remoteRev = Math.max(curBase?.revision ?? 0, curAuto?.revision ?? 0);

      if (!curBase || curBase.baseHash !== baseHash) {
        result = {
          ok: false,
          conflictKind: 'base-replaced',
          remoteRevision: remoteRev,
          remoteBaseHash: curBase?.baseHash ?? null,
        };
        return;
      }

      if (remoteRev !== expectedRevision) {
        result = {
          ok: false,
          conflictKind: 'autosave',
          remoteRevision: remoteRev,
          remoteBaseHash: curBase.baseHash,
        };
        return;
      }

      const nextRev = expectedRevision + 1;
      const updatedAt = new Date().toISOString();
      const autoRecord: StoredAutosaveRecord = {
        key: 'currentAutosave',
        revision: nextRev,
        baseHash,
        filePatches,
        updatedAt,
      };
      store.put(autoRecord);
      result = { ok: true, revision: nextRev, updatedAt };
    };

    baseReq.onsuccess = () => {
      curBase = baseReq.result;
      baseDone = true;
      proceed();
    };
    autoReq.onsuccess = () => {
      curAuto = autoReq.result;
      autoDone = true;
      proceed();
    };

    tx.oncomplete = () => {
      resolve(result ?? { ok: false, conflictKind: 'autosave', remoteRevision: 0, remoteBaseHash: null });
    };
    tx.onerror = () => reject(tx.error ?? new Error('saveAutosaveCas failed'));
    tx.onabort = () => reject(tx.error ?? new Error('saveAutosaveCas aborted'));
  });
}

export function putStoredSnapshot(db: IDBDatabase, snapshot: StoredSnapshot): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_SNAPSHOTS], 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('putStoredSnapshot failed'));
    tx.onabort = () => reject(tx.error ?? new Error('putStoredSnapshot aborted'));
    tx.objectStore(STORE_SNAPSHOTS).put(snapshot);
  });
}

export function deleteStoredSnapshot(db: IDBDatabase, id: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_SNAPSHOTS], 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('deleteStoredSnapshot failed'));
    tx.onabort = () => reject(tx.error ?? new Error('deleteStoredSnapshot aborted'));
    tx.objectStore(STORE_SNAPSHOTS).delete(id);
  });
}
