import { MAX_FORWARD_GEARS } from '../core/iniPatcher';
import type {
  CarDataset,
  DatasetFileEntry,
  FilePatches,
  IniFieldPatch,
  LutEditPatch,
  LutPointRaw,
  LutRowEdit,
  StoredSnapshot,
  ValidationIssue,
} from '../core/types';

export const IDB_DB_NAME = 'fsae-ac-editor-v1';
export const IDB_DB_VERSION = 1;
export const PERSIST_MODE_STORAGE_KEY = 'fsae_ac_persist_mode';

const STORE_META = 'meta';
const STORE_SNAPSHOTS = 'snapshots';
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface StoredMetaRecord {
  key: 'currentMeta';
  revision: number;
  baseHash: string;
  updatedAt: string;
}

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

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function toUint8ArraySafe(raw: unknown): Uint8Array | null {
  if (raw instanceof Uint8Array) return raw;
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (ArrayBuffer.isView(raw)) {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  return null;
}

export function sanitizeRestoredFilePatches(raw: unknown): FilePatches {
  const empty: FilePatches = { iniValues: Object.create(null) };
  if (!isPlainRecord(raw) || !isPlainRecord(raw.iniValues)) {
    return empty;
  }

  const iniValues: FilePatches['iniValues'] = Object.create(null);
  for (const file of Object.keys(raw.iniValues)) {
    if (!Object.hasOwn(raw.iniValues, file) || DANGEROUS_KEYS.has(file)) continue;
    const rawSecMap = raw.iniValues[file];
    if (!isPlainRecord(rawSecMap)) continue;
    const secMap: Record<string, Record<string, IniFieldPatch>> = Object.create(null);
    let hasSec = false;
    for (const sec of Object.keys(rawSecMap)) {
      if (!Object.hasOwn(rawSecMap, sec) || DANGEROUS_KEYS.has(sec)) continue;
      const rawKeyMap = rawSecMap[sec];
      if (!isPlainRecord(rawKeyMap)) continue;
      const keyMap: Record<string, IniFieldPatch> = Object.create(null);
      let hasKey = false;
      for (const key of Object.keys(rawKeyMap)) {
        if (!Object.hasOwn(rawKeyMap, key) || DANGEROUS_KEYS.has(key)) continue;
        const val = rawKeyMap[key];
        if (typeof val === 'string') {
          keyMap[key] = val;
          hasKey = true;
        } else if (
          isPlainRecord(val) &&
          val.kind === 'vector3' &&
          Array.isArray(val.parts) &&
          val.parts.length === 3 &&
          val.parts.every((p) => p === null || typeof p === 'string')
        ) {
          keyMap[key] = {
            kind: 'vector3',
            parts: [val.parts[0], val.parts[1], val.parts[2]],
          };
          hasKey = true;
        }
      }
      if (hasKey) {
        secMap[sec] = keyMap;
        hasSec = true;
      }
    }
    if (hasSec) {
      iniValues[file] = secMap;
    }
  }

  const out: FilePatches = { iniValues };

  if (
    isPlainRecord(raw.gearsOverride) &&
    typeof raw.gearsOverride.count === 'number' &&
    Number.isInteger(raw.gearsOverride.count) &&
    raw.gearsOverride.count >= 1 &&
    raw.gearsOverride.count <= MAX_FORWARD_GEARS &&
    isPlainRecord(raw.gearsOverride.addedGears)
  ) {
    const addedGears: Record<number, string> = Object.create(null);
    for (const k of Object.keys(raw.gearsOverride.addedGears)) {
      if (!Object.hasOwn(raw.gearsOverride.addedGears, k) || !/^[1-9]\d*$/.test(k)) continue;
      const idx = Number(k);
      if (idx < 1 || idx > MAX_FORWARD_GEARS) continue;
      const val = raw.gearsOverride.addedGears[k];
      if (typeof val === 'string') {
        addedGears[idx] = val;
      }
    }
    out.gearsOverride = {
      count: raw.gearsOverride.count,
      addedGears,
    };
  }

  if (
    isPlainRecord(raw.lutEdit) &&
    typeof raw.lutEdit.fileName === 'string' &&
    raw.lutEdit.fileName.length > 0 &&
    (raw.lutEdit.mode === 'row-patch' || raw.lutEdit.mode === 'reconstruct')
  ) {
    const lossRaw = raw.lutEdit.drivetrainLossPct;
    const lossPct =
      lossRaw === undefined || lossRaw === null
        ? null
        : typeof lossRaw === 'number' && Number.isFinite(lossRaw)
          ? lossRaw
          : null;
    const le: LutEditPatch = {
      fileName: raw.lutEdit.fileName,
      mode: raw.lutEdit.mode,
      drivetrainLossPct: lossPct,
    };
    let lutValid = true;
    if (raw.lutEdit.mode === 'row-patch' && isPlainRecord(raw.lutEdit.rowEdits)) {
      const re: Record<number, LutRowEdit> = Object.create(null);
      for (const k of Object.keys(raw.lutEdit.rowEdits)) {
        if (!Object.hasOwn(raw.lutEdit.rowEdits, k) || !/^\d+$/.test(k)) continue;
        const item = raw.lutEdit.rowEdits[k];
        if (!isPlainRecord(item)) continue;
        const entry: LutRowEdit = {};
        if (typeof item.x === 'string') entry.x = item.x;
        if (typeof item.y === 'string') entry.y = item.y;
        if (entry.x !== undefined || entry.y !== undefined) {
          re[Number(k)] = entry;
        }
      }
      le.rowEdits = re;
    } else if (raw.lutEdit.mode === 'reconstruct') {
      if (
        !Array.isArray(raw.lutEdit.reconstructedRows) ||
        raw.lutEdit.reconstructedRows.length > 5000
      ) {
        lutValid = false;
      } else {
        const rows: LutPointRaw[] = [];
        for (const r of raw.lutEdit.reconstructedRows) {
          if (!isPlainRecord(r) || typeof r.x !== 'string' || typeof r.y !== 'string') {
            lutValid = false;
            break;
          }
          rows.push({ x: r.x, y: r.y });
        }
        if (lutValid) le.reconstructedRows = rows;
      }
    }
    if (lutValid) {
      out.lutEdit = le;
    }
  }

  return out;
}

function sanitizeStoredSnapshot(raw: unknown): StoredSnapshot | null {
  if (!isPlainRecord(raw)) return null;
  if (
    raw.schemaVersion !== 1 ||
    typeof raw.id !== 'string' ||
    !raw.id ||
    typeof raw.baseHash !== 'string' ||
    typeof raw.name !== 'string' ||
    typeof raw.memo !== 'string' ||
    typeof raw.updatedAt !== 'string' ||
    !isPlainRecord(raw.fileHashes)
  ) {
    return null;
  }
  const fileHashes: Record<string, string> = Object.create(null);
  for (const k of Object.keys(raw.fileHashes)) {
    if (!Object.hasOwn(raw.fileHashes, k) || DANGEROUS_KEYS.has(k)) continue;
    const v = raw.fileHashes[k];
    if (typeof v !== 'string') return null;
    fileHashes[k] = v;
  }
  return {
    schemaVersion: 1,
    id: raw.id,
    baseHash: raw.baseHash,
    fileHashes,
    name: raw.name,
    memo: raw.memo,
    updatedAt: raw.updatedAt,
    filePatches: sanitizeRestoredFilePatches(raw.filePatches),
  };
}

export function deserializeBaseRecord(rec: unknown): CarDataset | null {
  if (!isPlainRecord(rec)) return null;
  if (
    (rec.sourceKind !== 'preset' && rec.sourceKind !== 'folder' && rec.sourceKind !== 'zip') ||
    typeof rec.displayName !== 'string' ||
    typeof rec.baseHash !== 'string' ||
    !rec.baseHash ||
    typeof rec.hasSiblingDataAcd !== 'boolean' ||
    typeof rec.revision !== 'number' ||
    !Number.isFinite(rec.revision) ||
    !Array.isArray(rec.files) ||
    !Array.isArray(rec.fileHashes)
  ) {
    return null;
  }

  const files = new Map<string, DatasetFileEntry>();
  for (const f of rec.files) {
    if (!isPlainRecord(f) || typeof f.normalizedPath !== 'string' || typeof f.originalPath !== 'string') {
      return null;
    }
    const bytes = toUint8ArraySafe(f.bytes);
    if (!bytes) return null;
    files.set(f.normalizedPath, {
      normalizedPath: f.normalizedPath,
      originalPath: f.originalPath,
      bytes,
    });
  }

  const fileHashes = new Map<string, string>();
  for (const pair of rec.fileHashes) {
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string' || typeof pair[1] !== 'string') {
      return null;
    }
    fileHashes.set(pair[0], pair[1]);
  }

  const loadWarnings: ValidationIssue[] = [];
  if (Array.isArray(rec.loadWarnings)) {
    for (const w of rec.loadWarnings) {
      if (
        isPlainRecord(w) &&
        typeof w.id === 'string' &&
        (w.severity === 'error' || w.severity === 'warning') &&
        (w.origin === 'user-edit' || w.origin === 'base-data') &&
        typeof w.file === 'string' &&
        typeof w.messageJa === 'string'
      ) {
        loadWarnings.push(w as unknown as ValidationIssue);
      }
    }
  }

  return {
    sourceKind: rec.sourceKind,
    displayName: rec.displayName,
    baseHash: rec.baseHash,
    files,
    fileHashes,
    hasSiblingDataAcd: rec.hasSiblingDataAcd,
    loadWarnings,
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

  const [metaRec, baseRec, autoRec, rawSnapshots] = await Promise.all([
    idbReq<StoredMetaRecord | undefined>(metaStore.get('currentMeta')),
    idbReq<StoredBaseRecord | undefined>(metaStore.get('currentBase')),
    idbReq<StoredAutosaveRecord | undefined>(metaStore.get('currentAutosave')),
    idbReq<unknown[]>(snapStore.getAll()),
  ]);

  const snapshots: StoredSnapshot[] = [];
  if (Array.isArray(rawSnapshots)) {
    for (const rawSnap of rawSnapshots) {
      const clean = sanitizeStoredSnapshot(rawSnap);
      if (clean) snapshots.push(clean);
    }
  }

  const dataset = baseRec ? deserializeBaseRecord(baseRec) : null;
  if (!dataset || !baseRec) {
    return {
      dataset: null,
      filePatches: null,
      revision: 0,
      baseHash: null,
      snapshots,
    };
  }

  const matchingAutosave =
    isPlainRecord(autoRec) && autoRec.baseHash === dataset.baseHash ? autoRec : undefined;
  const metaRev = isPlainRecord(metaRec) && typeof metaRec.revision === 'number' && Number.isFinite(metaRec.revision)
    ? metaRec.revision
    : 0;
  const autoRev = matchingAutosave && typeof matchingAutosave.revision === 'number' && Number.isFinite(matchingAutosave.revision)
    ? matchingAutosave.revision
    : 0;
  const revision = Math.max(metaRev, baseRec.revision, autoRev);

  return {
    dataset,
    filePatches: matchingAutosave
      ? sanitizeRestoredFilePatches(matchingAutosave.filePatches)
      : { iniValues: Object.create(null) },
    revision,
    baseHash: dataset.baseHash,
    snapshots,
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
    const metaReq = store.get('currentMeta') as IDBRequest<StoredMetaRecord | undefined>;

    const applyWrite = (remoteRev: number, remoteBaseHash: string | null) => {
      if (expectedRevision !== null && remoteRev !== expectedRevision) {
        result = {
          ok: false,
          conflictKind: remoteBaseHash && remoteBaseHash !== dataset.baseHash ? 'base-replaced' : 'autosave',
          remoteRevision: remoteRev,
          remoteBaseHash,
        };
        return;
      }

      const nextRev = remoteRev + 1;
      const updatedAt = new Date().toISOString();
      const metaRecord: StoredMetaRecord = {
        key: 'currentMeta',
        revision: nextRev,
        baseHash: dataset.baseHash,
        updatedAt,
      };
      store.put(metaRecord);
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

    metaReq.onsuccess = () => {
      const curMeta = metaReq.result;
      if (
        isPlainRecord(curMeta) &&
        typeof curMeta.revision === 'number' &&
        Number.isFinite(curMeta.revision) &&
        typeof curMeta.baseHash === 'string' &&
        curMeta.baseHash.length > 0
      ) {
        applyWrite(curMeta.revision, curMeta.baseHash);
        return;
      }

      // Legacy fallback: DB without valid currentMeta record
      const baseReq = store.get('currentBase') as IDBRequest<StoredBaseRecord | undefined>;
      const autoReq = store.get('currentAutosave') as IDBRequest<StoredAutosaveRecord | undefined>;
      let baseDone = false;
      let autoDone = false;
      let curBase: StoredBaseRecord | undefined;
      let curAuto: StoredAutosaveRecord | undefined;

      const proceedLegacy = () => {
        if (!baseDone || !autoDone) return;
        const remoteRev = Math.max(curBase?.revision ?? 0, curAuto?.revision ?? 0);
        applyWrite(remoteRev, curBase?.baseHash ?? null);
      };

      baseReq.onsuccess = () => {
        curBase = baseReq.result;
        baseDone = true;
        proceedLegacy();
      };
      autoReq.onsuccess = () => {
        curAuto = autoReq.result;
        autoDone = true;
        proceedLegacy();
      };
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
 * inside a single readwrite transaction, using lightweight `currentMeta` when present.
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
    const metaReq = store.get('currentMeta') as IDBRequest<StoredMetaRecord | undefined>;

    const applyWrite = (remoteRev: number, remoteBaseHash: string | null) => {
      if (!remoteBaseHash || remoteBaseHash !== baseHash) {
        result = {
          ok: false,
          conflictKind: 'base-replaced',
          remoteRevision: remoteRev,
          remoteBaseHash,
        };
        return;
      }

      if (remoteRev !== expectedRevision) {
        result = {
          ok: false,
          conflictKind: 'autosave',
          remoteRevision: remoteRev,
          remoteBaseHash,
        };
        return;
      }

      const nextRev = expectedRevision + 1;
      const updatedAt = new Date().toISOString();
      const metaRecord: StoredMetaRecord = {
        key: 'currentMeta',
        revision: nextRev,
        baseHash,
        updatedAt,
      };
      store.put(metaRecord);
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

    metaReq.onsuccess = () => {
      const curMeta = metaReq.result;
      if (
        isPlainRecord(curMeta) &&
        typeof curMeta.revision === 'number' &&
        Number.isFinite(curMeta.revision) &&
        typeof curMeta.baseHash === 'string' &&
        curMeta.baseHash.length > 0
      ) {
        applyWrite(curMeta.revision, curMeta.baseHash);
        return;
      }

      // Legacy fallback: DB without valid currentMeta record
      const baseReq = store.get('currentBase') as IDBRequest<StoredBaseRecord | undefined>;
      const autoReq = store.get('currentAutosave') as IDBRequest<StoredAutosaveRecord | undefined>;
      let baseDone = false;
      let autoDone = false;
      let curBase: StoredBaseRecord | undefined;
      let curAuto: StoredAutosaveRecord | undefined;

      const proceedLegacy = () => {
        if (!baseDone || !autoDone) return;
        const remoteRev = Math.max(curBase?.revision ?? 0, curAuto?.revision ?? 0);
        applyWrite(remoteRev, curBase?.baseHash ?? null);
      };

      baseReq.onsuccess = () => {
        curBase = baseReq.result;
        baseDone = true;
        proceedLegacy();
      };
      autoReq.onsuccess = () => {
        curAuto = autoReq.result;
        autoDone = true;
        proceedLegacy();
      };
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
