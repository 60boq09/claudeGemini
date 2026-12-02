import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import App from '../App';

const openChannels: BroadcastChannel[] = [];

afterEach(() => {
  vi.useRealTimers();
  for (const ch of openChannels.splice(0)) {
    ch.close();
  }
  localStorage.clear();
});

describe('M1 dom environment smoke test', () => {
  it('renders React App component in jsdom', async () => {
    render(<App />);
    expect(await screen.findByText(/FSAE × Assetto Corsa/)).toBeTruthy();
  });

  it('supports crypto.subtle, localStorage, File.arrayBuffer, BroadcastChannel, and secure context checks', async () => {
    const digest = await globalThis.crypto.subtle.digest(
      'SHA-256',
      new Uint8Array([1, 2, 3])
    );
    expect(digest.byteLength).toBe(32);

    localStorage.setItem('smoke_key', 'ok');
    expect(localStorage.getItem('smoke_key')).toBe('ok');

    const file = new File([new Uint8Array([65, 66])], 'test.ini');
    const ab = await file.arrayBuffer();
    expect(new Uint8Array(ab)).toEqual(new Uint8Array([65, 66]));

    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel('smoke-channel');
      openChannels.push(ch);
      expect(ch.name).toBe('smoke-channel');
    }

    expect(typeof window.isSecureContext).toBe('boolean');
  });

  it('completes fake-indexeddb open/put/get under scoped fake timers (setImmediate unfaked)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });

    const dbName = `smoke-db-${Date.now()}`;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('kv');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put('hello', 'k1');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    const val = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction('kv', 'readonly');
      const req = tx.objectStore('kv').get('k1');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

    expect(val).toBe('hello');
    db.close();
  });
});
