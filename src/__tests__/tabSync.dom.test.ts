import { afterEach, describe, expect, it } from 'vitest';
import type { TabSyncMessage } from '../core/types';
import { TabSyncClient } from '../storage/tabSync';

describe('tabSync.dom.test.ts', () => {
  const clients: TabSyncClient[] = [];

  afterEach(() => {
    for (const c of clients) c.close();
    clients.length = 0;
  });

  it('delivers all 5 TabSyncMessage types across tabs while ignoring own echoes', async () => {
    const channel = `test-sync-${Date.now()}`;
    const tab1 = new TabSyncClient(channel, 'tab-1');
    const tab2 = new TabSyncClient(channel, 'tab-2');
    clients.push(tab1, tab2);

    const received1: TabSyncMessage[] = [];
    const received2: TabSyncMessage[] = [];
    tab1.onMessage((m) => received1.push(m));
    tab2.onMessage((m) => received2.push(m));

    tab1.post({ type: 'CLEAR_ALL' });
    tab1.post({ type: 'STORAGE_DISCARDED' });
    tab1.post({ type: 'PERSIST_MODE_CHANGED', newMode: 'on', baseHash: 'a'.repeat(64) });
    tab1.post({
      type: 'SAVED_REVISION',
      revision: 2,
      baseHash: 'a'.repeat(64),
      updatedAt: '2026-12-02T00:00:00.000Z',
    });
    tab1.post({
      type: 'BASE_REPLACED',
      revision: 3,
      baseHash: 'b'.repeat(64),
      updatedAt: '2026-12-02T00:00:01.000Z',
    });

    await new Promise((r) => setTimeout(r, 20));

    expect(received1).toHaveLength(0);
    expect(received2.map((m) => m.type)).toEqual([
      'CLEAR_ALL',
      'STORAGE_DISCARDED',
      'PERSIST_MODE_CHANGED',
      'SAVED_REVISION',
      'BASE_REPLACED',
    ]);
  });
});
