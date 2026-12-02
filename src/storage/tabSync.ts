import type { TabSyncMessage } from '../core/types';

export const TAB_SYNC_CHANNEL_NAME = 'fsae-ac-editor-sync';

function createTabId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `tab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function isValidTabSyncMessage(data: unknown): data is TabSyncMessage {
  if (!data || typeof data !== 'object') return false;
  const obj = data as Record<string, unknown>;
  if (typeof obj.type !== 'string' || typeof obj.senderTabId !== 'string') return false;
  switch (obj.type) {
    case 'CLEAR_ALL':
    case 'STORAGE_DISCARDED':
      return true;
    case 'PERSIST_MODE_CHANGED':
      return (
        (obj.newMode === 'off' ||
          obj.newMode === 'on' ||
          obj.newMode === 'paused' ||
          obj.newMode === 'memory-fallback') &&
        (obj.baseHash === undefined || typeof obj.baseHash === 'string') &&
        (obj.revision === undefined || typeof obj.revision === 'number')
      );
    case 'SAVED_REVISION':
    case 'BASE_REPLACED':
      return (
        typeof obj.revision === 'number' &&
        typeof obj.baseHash === 'string' &&
        typeof obj.updatedAt === 'string'
      );
    default:
      return false;
  }
}

export class TabSyncClient {
  readonly tabId: string;
  private channel: BroadcastChannel | null = null;
  private closed = false;
  private listener: ((msg: TabSyncMessage) => void) | null = null;

  constructor(
    channelName: string = TAB_SYNC_CHANNEL_NAME,
    tabId: string = createTabId()
  ) {
    this.tabId = tabId;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.channel = new BroadcastChannel(channelName);
        this.channel.onmessage = (event: MessageEvent) => {
          if (this.closed) return;
          if (!isValidTabSyncMessage(event.data)) return;
          if (event.data.senderTabId === this.tabId) return;
          this.listener?.(event.data);
        };
      } catch {
        this.channel = null;
      }
    }
  }

  onMessage(handler: (msg: TabSyncMessage) => void): void {
    this.listener = handler;
  }

  post(
    payload:
      | { type: 'CLEAR_ALL' }
      | { type: 'STORAGE_DISCARDED' }
      | {
          type: 'PERSIST_MODE_CHANGED';
          newMode: 'off' | 'on' | 'paused' | 'memory-fallback';
          baseHash?: string;
          revision?: number;
        }
      | { type: 'SAVED_REVISION'; revision: number; baseHash: string; updatedAt: string }
      | { type: 'BASE_REPLACED'; revision: number; baseHash: string; updatedAt: string }
  ): void {
    if (this.closed || !this.channel) return;
    try {
      this.channel.postMessage({ ...payload, senderTabId: this.tabId } as TabSyncMessage);
    } catch {
      // Ignore BroadcastChannel posting error if closed
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.listener = null;
    if (this.channel) {
      try {
        this.channel.onmessage = null;
        this.channel.close();
      } catch {
        // ignore
      }
      this.channel = null;
    }
  }
}
