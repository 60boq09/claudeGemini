import { deflateSync } from 'fflate';
import { crc32 } from '../../core/zipDirectory';

export interface CraftedZipEntry {
  name: string | Uint8Array;
  /** Optional override for Local File Header filename bytes (to test CD vs LFH mismatch) */
  lfhNameBytes?: Uint8Array;
  data: Uint8Array;
  /** Compression method: 0 = stored, 8 = deflate, 9 = deflate64 (simulated) */
  method?: number;
  gpFlag?: number;
  extAttr?: number;
  /** Optional raw compressed payload override (e.g. for ZIP bomb / corrupt deflate / method 9) */
  rawCompressedOverride?: Uint8Array;
  /** Optional declared uncompressed size override (to test size mismatch / bomb) */
  declaredUncompressedSize?: number;
  /** Optional declared compressed size override */
  declaredCompressedSize?: number;
  /** Optional declared CRC32 override */
  declaredCrc32?: number;
  /** Extra fields appended to Central Directory entry */
  cdExtra?: Uint8Array;
  /** Force ZIP64 extra field (0x0001) on this entry */
  forceZip64Extra?: boolean;
  /** Optional explicit localHeaderOffset override (to test overlapping physical ranges) */
  localHeaderOffsetOverride?: number;
}

export interface CraftZipOptions {
  /** Force ZIP64 EOCD & Locator */
  forceZip64?: boolean;
  /** Disk number in EOCD (set > 0 to test split ZIP rejection) */
  diskNum?: number;
  /** Append trailing bytes after EOCD (or prepend before CD) */
  corruptCdOffsetDelta?: number;
  comment?: Uint8Array;
}

const enc = new TextEncoder();

function buildZip64Extra(uncomp: number, comp: number, offset: number): Uint8Array {
  const buf = new Uint8Array(4 + 24);
  const v = new DataView(buf.buffer);
  v.setUint16(0, 0x0001, true);
  v.setUint16(2, 24, true);
  v.setBigUint64(4, BigInt(uncomp), true);
  v.setBigUint64(12, BigInt(comp), true);
  v.setBigUint64(20, BigInt(offset), true);
  return buf;
}

export function buildInfoZipUnicodeExtra(rawNameBytes: Uint8Array, unicodeName: string, version = 1): Uint8Array {
  const uBytes = enc.encode(unicodeName);
  const buf = new Uint8Array(4 + 1 + 4 + uBytes.length);
  const v = new DataView(buf.buffer);
  v.setUint16(0, 0x7075, true);
  v.setUint16(2, 5 + uBytes.length, true);
  buf[4] = version;
  v.setUint32(5, crc32(rawNameBytes), true);
  buf.set(uBytes, 9);
  return buf;
}

/**
 * Low-level binary ZIP crafter for testing EOCD, ZIP64, Extra 0x7075, CP437/CP932 names,
 * overlapping ranges, ZIP bombs, Deflate64, Windows backslash paths, and symlinks.
 */
export function craftZipBytes(
  entries: CraftedZipEntry[],
  options: CraftZipOptions = {}
): Uint8Array {
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;

  for (const e of entries) {
    const rawName = typeof e.name === 'string' ? enc.encode(e.name) : e.name;
    const lfhName = e.lfhNameBytes ?? rawName;
    const method = e.method ?? 8;
    const gpFlag = e.gpFlag ?? (typeof e.name === 'string' ? 0x0800 : 0);
    const extAttr = e.extAttr ?? 0;

    let compressed: Uint8Array;
    if (e.rawCompressedOverride) {
      compressed = e.rawCompressedOverride;
    } else if (method === 0) {
      compressed = e.data;
    } else if (method === 8) {
      compressed = deflateSync(e.data, { level: 6 });
    } else {
      compressed = e.data;
    }

    const entryCrc = e.declaredCrc32 ?? crc32(e.data);
    const compSize = e.declaredCompressedSize ?? compressed.byteLength;
    const uncompSize = e.declaredUncompressedSize ?? e.data.byteLength;
    const localOffset = e.localHeaderOffsetOverride ?? offset;

    // Local File Header (30 bytes + lfhName)
    const lfh = new Uint8Array(30 + lfhName.byteLength);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, e.forceZip64Extra ? 45 : 20, true);
    lv.setUint16(6, gpFlag, true);
    lv.setUint16(8, method, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, entryCrc, true);
    lv.setUint32(18, Math.min(compSize, 0xffffffff), true);
    lv.setUint32(22, Math.min(uncompSize, 0xffffffff), true);
    lv.setUint16(26, lfhName.byteLength, true);
    lv.setUint16(28, 0, true);
    lfh.set(lfhName, 30);

    if (e.localHeaderOffsetOverride === undefined) {
      localParts.push(lfh, compressed);
      offset += lfh.byteLength + compressed.byteLength;
    }

    // Build CD extra
    const extraChunks: Uint8Array[] = [];
    if (e.forceZip64Extra) {
      extraChunks.push(buildZip64Extra(uncompSize, compSize, localOffset));
    }
    if (e.cdExtra) {
      extraChunks.push(e.cdExtra);
    }
    const extraLen = extraChunks.reduce((s, c) => s + c.byteLength, 0);
    const cdExtraAll = new Uint8Array(extraLen);
    let ep = 0;
    for (const c of extraChunks) {
      cdExtraAll.set(c, ep);
      ep += c.byteLength;
    }

    // Central Directory File Header (46 bytes + rawName + cdExtraAll)
    const cdfh = new Uint8Array(46 + rawName.byteLength + cdExtraAll.byteLength);
    const cv = new DataView(cdfh.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, (3 << 8) | (e.forceZip64Extra ? 45 : 20), true); // Unix creator
    cv.setUint16(6, e.forceZip64Extra ? 45 : 20, true);
    cv.setUint16(8, gpFlag, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, entryCrc, true);
    cv.setUint32(20, e.forceZip64Extra ? 0xffffffff : compSize, true);
    cv.setUint32(24, e.forceZip64Extra ? 0xffffffff : uncompSize, true);
    cv.setUint16(28, rawName.byteLength, true);
    cv.setUint16(30, cdExtraAll.byteLength, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, extAttr, true);
    cv.setUint32(42, e.forceZip64Extra ? 0xffffffff : localOffset, true);
    cdfh.set(rawName, 46);
    cdfh.set(cdExtraAll, 46 + rawName.byteLength);
    cdParts.push(cdfh);
  }

  const cdOffset = offset + (options.corruptCdOffsetDelta ?? 0);
  const cdSize = cdParts.reduce((s, p) => s + p.byteLength, 0);
  const tailParts: Uint8Array[] = [];

  if (options.forceZip64) {
    const zip64EocdOffset = offset + cdSize;
    const z64Eocd = new Uint8Array(56);
    const zv = new DataView(z64Eocd.buffer);
    zv.setUint32(0, 0x06064b50, true);
    zv.setBigUint64(4, 44n, true);
    zv.setUint16(12, 45, true);
    zv.setUint16(14, 45, true);
    zv.setUint32(16, options.diskNum ?? 0, true);
    zv.setUint32(20, 0, true);
    zv.setBigUint64(24, BigInt(entries.length), true);
    zv.setBigUint64(32, BigInt(entries.length), true);
    zv.setBigUint64(40, BigInt(cdSize), true);
    zv.setBigUint64(48, BigInt(cdOffset), true);

    const z64Loc = new Uint8Array(20);
    const lv = new DataView(z64Loc.buffer);
    lv.setUint32(0, 0x07064b50, true);
    lv.setUint32(4, 0, true);
    lv.setBigUint64(8, BigInt(zip64EocdOffset), true);
    lv.setUint32(16, 1, true);

    tailParts.push(z64Eocd, z64Loc);
  }

  const comment = options.comment ?? new Uint8Array(0);
  const eocd = new Uint8Array(22 + comment.byteLength);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, options.forceZip64 ? 0xffff : (options.diskNum ?? 0), true);
  ev.setUint16(6, options.forceZip64 ? 0xffff : 0, true);
  ev.setUint16(8, options.forceZip64 ? 0xffff : entries.length, true);
  ev.setUint16(10, options.forceZip64 ? 0xffff : entries.length, true);
  ev.setUint32(12, options.forceZip64 ? 0xffffffff : cdSize, true);
  ev.setUint32(16, options.forceZip64 ? 0xffffffff : cdOffset, true);
  ev.setUint16(20, comment.byteLength, true);
  eocd.set(comment, 22);
  tailParts.push(eocd);

  const allParts = [...localParts, ...cdParts, ...tailParts];
  const totalLen = allParts.reduce((s, p) => s + p.byteLength, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const p of allParts) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  return out;
}
