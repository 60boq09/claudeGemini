import { describe, expect, it } from 'vitest';

describe('M1 core environment smoke test', () => {
  it('runs in Node environment with Web Crypto SHA-256 available', async () => {
    expect(typeof window).toBe('undefined');
    const data = new TextEncoder().encode('fsae-ac-editor');
    const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
    expect(digest.byteLength).toBe(32);
  });
});
