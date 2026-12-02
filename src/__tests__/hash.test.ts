import { describe, expect, it } from 'vitest';
import { computeBaseHash, computeFileHash } from '../core/hash';

const enc = new TextEncoder();

describe('hash.ts', () => {
  it('produces known SHA-256 hex digest for single file', async () => {
    // SHA-256("abc") = ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad
    const h = await computeFileHash(enc.encode('abc'));
    expect(h).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('produces identical baseHash regardless of input insertion order, OS junk, or NFD vs NFC paths', async () => {
    const bytesA = enc.encode('[BASIC]\nTOTALMASS=270\n');
    const bytesB = enc.encode('0|10\n5000|50\n');

    const h1 = await computeBaseHash([
      { normalizedPath: 'car.ini', bytes: bytesA },
      { normalizedPath: 'ボ.lut', bytes: bytesB }, // NFC
      { normalizedPath: 'Thumbs.db', bytes: enc.encode('junk') },
    ]);

    const h2 = await computeBaseHash([
      { normalizedPath: 'ホ\u3099.lut', bytes: bytesB }, // NFD
      { normalizedPath: 'car.ini', bytes: bytesA },
      { normalizedPath: '__MACOSX/car.ini', bytes: enc.encode('junk2') },
    ]);

    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
  });

  it('changes baseHash when file path or bytes differ (boundary-safe uint64BE length prefix)', async () => {
    const h1 = await computeBaseHash([
      { normalizedPath: 'a.ini', bytes: enc.encode('AB') },
      { normalizedPath: 'b.ini', bytes: enc.encode('C') },
    ]);
    const h2 = await computeBaseHash([
      { normalizedPath: 'a.ini', bytes: enc.encode('A') },
      { normalizedPath: 'b.ini', bytes: enc.encode('BC') },
    ]);
    expect(h1).not.toBe(h2);
  });
});
