import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { MAX_FORWARD_GEARS } from '../core/iniPatcher';
import { createPresetDataset } from '../core/preset';
import {
  PERSIST_MODE_STORAGE_KEY,
  deleteEditorDb,
  loadPersistedState,
  openEditorDb,
  putStoredSnapshot,
  sanitizeRestoredFilePatches,
  saveAutosaveCas,
  saveBaseAndAutosaveAtomic,
} from '../storage/idb';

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

describe('idb.dom.test.ts', () => {
  it('aborts onupgradeneeded to prevent DB resurrection when flag is not on or allowCreate is false', async () => {
    const idbFactory = new IDBFactory();
    const storage = createMemoryStorage();

    await expect(
      openEditorDb({ idbFactory, storage, allowCreate: true })
    ).rejects.toThrow('DB_RESURRECTION_PREVENTED');

    storage.setItem(PERSIST_MODE_STORAGE_KEY, 'on');
    await expect(
      openEditorDb({ idbFactory, storage, allowCreate: false })
    ).rejects.toThrow('DB_RESURRECTION_PREVENTED');
  });

  it('persists base + autosave atomically, verifies CAS revision conflicts, and deletes cleanly', async () => {
    const idbFactory = new IDBFactory();
    const storage = createMemoryStorage();
    storage.setItem(PERSIST_MODE_STORAGE_KEY, 'on');

    const { db, createdFromEmpty } = await openEditorDb({
      idbFactory,
      storage,
      allowCreate: true,
    });
    expect(createdFromEmpty).toBe(true);

    const preset = await createPresetDataset();
    const save1 = await saveBaseAndAutosaveAtomic(
      db,
      preset,
      { iniValues: { 'car.ini': { BASIC: { TOTALMASS: '265' } } } },
      null
    );
    expect(save1.ok).toBe(true);
    if (!save1.ok) return;
    expect(save1.revision).toBe(1);

    // Matching CAS autosave succeeds and increments revision -> 2
    const casOk = await saveAutosaveCas(
      db,
      preset.baseHash,
      { iniValues: { 'car.ini': { BASIC: { TOTALMASS: '262' } } } },
      1
    );
    expect(casOk.ok).toBe(true);
    if (casOk.ok) expect(casOk.revision).toBe(2);

    // Stale revision (1 instead of 2) triggers autosave conflict
    const casStale = await saveAutosaveCas(
      db,
      preset.baseHash,
      { iniValues: { 'car.ini': { BASIC: { TOTALMASS: '255' } } } },
      1
    );
    expect(casStale.ok).toBe(false);
    if (!casStale.ok) {
      expect(casStale.conflictKind).toBe('autosave');
      expect(casStale.remoteRevision).toBe(2);
    }

    // Mismatched baseHash triggers base-replaced conflict
    const casBaseDiff = await saveAutosaveCas(db, 'f'.repeat(64), { iniValues: {} }, 2);
    expect(casBaseDiff.ok).toBe(false);
    if (!casBaseDiff.ok) {
      expect(casBaseDiff.conflictKind).toBe('base-replaced');
    }

    // Snapshot store + reload roundtrip
    await putStoredSnapshot(db, {
      id: 'snap-1',
      schemaVersion: 1,
      baseHash: preset.baseHash,
      fileHashes: Object.fromEntries(preset.fileHashes),
      name: 'Test',
      memo: '',
      updatedAt: '2026-12-02T00:00:00.000Z',
      filePatches: { iniValues: {} },
    });

    const loaded = await loadPersistedState(db);
    expect(loaded.dataset?.baseHash).toBe(preset.baseHash);
    expect(loaded.filePatches?.iniValues['car.ini']?.BASIC?.TOTALMASS).toBe('262');
    expect(loaded.snapshots).toHaveLength(1);
    expect(loaded.revision).toBe(2);

    db.close();
    const del = await deleteEditorDb({ idbFactory });
    expect(del.deleted).toBe(true);
  });

  it('sanitizes restored filePatches, safely drops corrupted base records, and falls back on legacy DB without currentMeta', async () => {
    const poisoned = JSON.parse(
      `{"iniValues":{"__proto__":{"A":{"B":"1"}},"car.ini":{"BASIC":{"TOTALMASS":"260","BAD":{"not":"vector3"}}}},"gearsOverride":{"count":${MAX_FORWARD_GEARS + 5},"addedGears":{"99":"2.0"}},"lutEdit":{"fileName":"power.lut","mode":"reconstruct","reconstructedRows":[{"x":"1000","y":123}]}}`
    );
    const clean = sanitizeRestoredFilePatches(poisoned);
    expect(clean.iniValues['car.ini']?.BASIC?.TOTALMASS).toBe('260');
    expect(clean.iniValues['car.ini']?.BASIC?.BAD).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(clean.iniValues, '__proto__')).toBe(false);
    expect(clean.gearsOverride).toBeUndefined();
    expect(clean.lutEdit).toBeUndefined();

    // Corrupted currentBase returns dataset: null without throwing
    const idbFactory = new IDBFactory();
    const storage = createMemoryStorage();
    storage.setItem(PERSIST_MODE_STORAGE_KEY, 'on');
    const { db } = await openEditorDb({ idbFactory, storage, allowCreate: true });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['meta'], 'readwrite');
      tx.objectStore('meta').put({ key: 'currentBase', revision: 1, baseHash: 999 });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    const corruptedLoaded = await loadPersistedState(db);
    expect(corruptedLoaded.dataset).toBeNull();

    // Legacy DB (currentBase + currentAutosave WITHOUT currentMeta) still honors CAS
    const preset = await createPresetDataset();
    const seeded = await saveBaseAndAutosaveAtomic(db, preset, { iniValues: {} }, null);
    expect(seeded.ok).toBe(true);
    if (!seeded.ok) return;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['meta'], 'readwrite');
      tx.objectStore('meta').delete('currentMeta');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    const legacyStale = await saveAutosaveCas(db, preset.baseHash, { iniValues: {} }, seeded.revision - 1);
    expect(legacyStale.ok).toBe(false);
    const legacyOk = await saveAutosaveCas(db, preset.baseHash, { iniValues: {} }, seeded.revision);
    expect(legacyOk.ok).toBe(true);

    db.close();
  });
});
