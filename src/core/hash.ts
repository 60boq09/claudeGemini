import { compareUtf8Bytes, isOsJunkPath, normalizeNfcPath } from './paths';

const utf8Encoder = new TextEncoder();

export function bytesToHex(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export async function computeFileHash(bytes: Uint8Array): Promise<string> {
  // Ensure clean ArrayBuffer slice for Web Crypto SubtleCrypto
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
  return bytesToHex(digest);
}

export interface HashableFileEntry {
  normalizedPath: string;
  bytes: Uint8Array;
}

/**
 * Computes deterministic SHA-256 baseHash per FR-06-2:
 * 1. Exclude OS junk files and NFC-normalize POSIX relative paths
 * 2. Sort paths by UTF-8 byte order (Unicode code-point order)
 * 3. Concatenate: UTF-8(path) + 0x00 + uint64BE(byteLength) + rawBytes
 * 4. SHA-256 digest as 64-char lowercase hex
 */
export async function computeBaseHash(entries: Iterable<HashableFileEntry>): Promise<string> {
  const filtered: Array<{ pathBytes: Uint8Array; path: string; bytes: Uint8Array }> = [];

  for (const entry of entries) {
    const nfc = normalizeNfcPath(entry.normalizedPath);
    if (isOsJunkPath(nfc)) continue;
    filtered.push({
      path: nfc,
      pathBytes: utf8Encoder.encode(nfc),
      bytes: entry.bytes,
    });
  }

  filtered.sort((a, b) => compareUtf8Bytes(a.path, b.path));

  let totalLen = 0;
  for (const item of filtered) {
    totalLen += item.pathBytes.length + 1 + 8 + item.bytes.byteLength;
  }

  const combined = new Uint8Array(totalLen);
  const view = new DataView(combined.buffer);
  let offset = 0;

  for (const item of filtered) {
    combined.set(item.pathBytes, offset);
    offset += item.pathBytes.length;

    combined[offset] = 0x00;
    offset += 1;

    // uint64 big-endian byte length
    const len = BigInt(item.bytes.byteLength);
    view.setBigUint64(offset, len, false);
    offset += 8;

    combined.set(item.bytes, offset);
    offset += item.bytes.byteLength;
  }

  const digest = await globalThis.crypto.subtle.digest('SHA-256', combined.buffer);
  return bytesToHex(digest);
}
