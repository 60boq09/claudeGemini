import {
  isOsJunkPath,
  normalizeNfcPath,
  toPosixSlashes,
  validateArchivePathGlobal,
  validateDataRelativePath,
} from './paths';
import type { ValidationIssue } from './types';

export const MAX_ARCHIVE_ENTRIES = 10_000;
export const MAX_CD_BYTES = 16 * 1024 * 1024; // 16 MB
export const MAX_DATA_FILES = 500;
export const MAX_DATA_TOTAL_BYTES = 50 * 1024 * 1024; // 50 MB
export const MAX_DATA_COMPRESSED_BYTES = 50 * 1024 * 1024; // 50 MB
export const MAX_FOLDER_DEPTH = 16;

const EOCD_SIG = 0x06054b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const ZIP64_EOCD_SIG = 0x06064b50;
const CDFH_SIG = 0x02014b50;
const EOCD_MAX_SEARCH = 22 + 65535; // 65,557 bytes

export class ArchiveError extends Error {
  readonly code:
    | 'INVALID_ZIP'
    | 'SPLIT_ZIP'
    | 'ZIP64_OVERFLOW'
    | 'ENCRYPTED_ZIP'
    | 'DEFLATE64'
    | 'UNSUPPORTED_METHOD'
    | 'PATH_TRAVERSAL'
    | 'DATA_ACD_ONLY'
    | 'SINGLE_NON_ZIP'
    | 'CAR_INI_NOT_FOUND'
    | 'MULTIPLE_CAR_INI'
    | 'LIMIT_EXCEEDED'
    | 'DUPLICATE_PATH'
    | 'CRC_MISMATCH'
    | 'SIZE_MISMATCH'
    | 'NOT_READABLE'
    | 'CANCELLED';

  constructor(code: ArchiveError['code'], messageJa: string) {
    super(messageJa);
    this.name = 'ArchiveError';
    this.code = code;
  }
}

// =============================================================================
// IEEE 802.3 CRC-32 (polynomial 0xEDB88320)
// =============================================================================
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let bit = 0; bit < 8; bit++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function crc32Init(): number {
  return 0xffffffff;
}

export function crc32Update(crc: number, bytes: Uint8Array): number {
  let c = crc >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return c >>> 0;
}

export function crc32Finalize(crc: number): number {
  return (crc ^ 0xffffffff) >>> 0;
}

export function crc32(bytes: Uint8Array): number {
  return crc32Finalize(crc32Update(crc32Init(), bytes));
}

// =============================================================================
// Self-contained 256-entry CP437 table (never uses TextDecoder('ibm437'))
// =============================================================================
const CP437_HIGH: readonly string[] = [
  '\u00c7', '\u00fc', '\u00e9', '\u00e2', '\u00e4', '\u00e0', '\u00e5', '\u00e7',
  '\u00ea', '\u00eb', '\u00e8', '\u00ef', '\u00ee', '\u00ec', '\u00c4', '\u00c5',
  '\u00c9', '\u00e6', '\u00c6', '\u00f4', '\u00f6', '\u00f2', '\u00fb', '\u00f9',
  '\u00ff', '\u00d6', '\u00dc', '\u00a2', '\u00a3', '\u00a5', '\u20a7', '\u0192',
  '\u00e1', '\u00ed', '\u00f3', '\u00fa', '\u00f1', '\u00d1', '\u00aa', '\u00ba',
  '\u00bf', '\u2310', '\u00ac', '\u00bd', '\u00bc', '\u00a1', '\u00ab', '\u00bb',
  '\u2591', '\u2592', '\u2593', '\u2502', '\u2524', '\u2561', '\u2562', '\u2556',
  '\u2555', '\u2563', '\u2551', '\u2557', '\u255d', '\u255c', '\u255b', '\u2510',
  '\u2514', '\u2534', '\u252c', '\u251c', '\u2500', '\u253c', '\u255e', '\u255f',
  '\u255a', '\u2554', '\u2569', '\u2566', '\u2560', '\u2550', '\u256c', '\u2567',
  '\u2568', '\u2564', '\u2565', '\u2559', '\u2558', '\u2552', '\u2553', '\u256b',
  '\u256a', '\u2518', '\u250c', '\u2588', '\u2584', '\u258c', '\u2590', '\u2580',
  '\u03b1', '\u00df', '\u0393', '\u03c0', '\u03a3', '\u03c3', '\u00b5', '\u03c4',
  '\u03a6', '\u0398', '\u03a9', '\u03b4', '\u221e', '\u03c6', '\u03b5', '\u2229',
  '\u2261', '\u00b1', '\u2265', '\u2264', '\u2320', '\u2321', '\u00f7', '\u2248',
  '\u00b0', '\u2219', '\u00b7', '\u221a', '\u207f', '\u00b2', '\u25a0', '\u00a0',
];

export function decodeCp437(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    out += b < 0x80 ? String.fromCharCode(b) : CP437_HIGH[b - 0x80];
  }
  return out;
}

const utf8StrictDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const cp932StrictDecoder = new TextDecoder('shift_jis', { fatal: true, ignoreBOM: true });

function isAsciiBytes(bytes: Uint8Array): boolean {
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] > 0x7f) return false;
  }
  return true;
}

/**
 * Reads an exact byte slice from a Blob/File, rejecting silent truncation and NotReadableError.
 */
export async function readBlobSliceExact(
  blob: Blob,
  start: number,
  end: number
): Promise<Uint8Array> {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end > blob.size) {
    throw new ArchiveError('INVALID_ZIP', 'ZIP ファイルのオフセット範囲がファイルサイズを超えています。');
  }
  const expectedLen = end - start;
  if (expectedLen === 0) {
    return new Uint8Array(0);
  }
  let buf: ArrayBuffer;
  try {
    buf = await blob.slice(start, end).arrayBuffer();
  } catch (err) {
    if (err instanceof Error && err.name === 'NotReadableError') {
      throw new ArchiveError(
        'NOT_READABLE',
        'ファイルの読み取りに失敗しました（ファイルが移動・削除・ロックされた可能性があります）。再選択してください。'
      );
    }
    throw new ArchiveError('NOT_READABLE', 'ファイルの読み取り中にエラーが発生しました。');
  }
  if (buf.byteLength !== expectedLen) {
    throw new ArchiveError(
      'INVALID_ZIP',
      `ファイルの読み取り長が一致しません（期待: ${expectedLen}B, 実際: ${buf.byteLength}B）。ファイルが破損しているか変更された可能性があります。`
    );
  }
  return new Uint8Array(buf);
}

function readUint64LeSafe(view: DataView, offset: number): number {
  const lo = view.getUint32(offset, true);
  const hi = view.getUint32(offset + 4, true);
  // Check <= Number.MAX_SAFE_INTEGER (2^53 - 1 => hi <= 0x001FFFFF)
  if (hi > 0x001fffff) {
    throw new ArchiveError('ZIP64_OVERFLOW', 'ZIP64 のサイズまたはオフセットが安全上限を超えています。');
  }
  return hi * 0x100000000 + lo;
}

export interface CentralDirectoryEntry {
  rawNameBytes: Uint8Array;
  decodedName: string;
  usedLegacyEncoding: boolean;
  gpFlag: number;
  method: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  extAttr: number;
  isSymlink: boolean;
  isDirectory: boolean;
}

export interface ParsedCentralDirectory {
  entries: CentralDirectoryEntry[];
  cdOffset: number;
  cdSize: number;
  eocdOffset: number;
}

function decodeZipEntryName(
  rawNameBytes: Uint8Array,
  gpFlag: number,
  extraBytes: Uint8Array
): { name: string; usedLegacyEncoding: boolean } {
  // 1. Info-ZIP Unicode Path Extra Field (0x7075): version === 1 && crc32(rawNameBytes) match
  const extraView = new DataView(extraBytes.buffer, extraBytes.byteOffset, extraBytes.byteLength);
  let pos = 0;
  while (pos + 4 <= extraBytes.length) {
    const headerId = extraView.getUint16(pos, true);
    const dataSize = extraView.getUint16(pos + 2, true);
    if (pos + 4 + dataSize > extraBytes.length) break;
    if (headerId === 0x7075 && dataSize >= 5) {
      const version = extraBytes[pos + 4];
      const expectedCrc = extraView.getUint32(pos + 5, true);
      if (version === 1 && expectedCrc === crc32(rawNameBytes)) {
        const unicodeBytes = extraBytes.subarray(pos + 9, pos + 4 + dataSize);
        try {
          return { name: utf8StrictDecoder.decode(unicodeBytes), usedLegacyEncoding: false };
        } catch {
          // Invalid UTF-8 in 0x7075 -> fall through
        }
      }
    }
    pos += 4 + dataSize;
  }

  // 2. UTF-8 flag (bit 11)
  if ((gpFlag & 0x0800) !== 0) {
    try {
      return { name: utf8StrictDecoder.decode(rawNameBytes), usedLegacyEncoding: false };
    } catch {
      throw new ArchiveError('INVALID_ZIP', 'UTF-8 フラグ付き ZIP エントリ名が不正な UTF-8 バイト列です。');
    }
  }

  // 3. Pure ASCII
  if (isAsciiBytes(rawNameBytes)) {
    return { name: utf8StrictDecoder.decode(rawNameBytes), usedLegacyEncoding: false };
  }

  // 4. Strict UTF-8
  try {
    return { name: utf8StrictDecoder.decode(rawNameBytes), usedLegacyEncoding: false };
  } catch {
    // continue
  }

  // 5. Strict CP932 (Shift-JIS)
  try {
    return { name: cp932StrictDecoder.decode(rawNameBytes), usedLegacyEncoding: true };
  } catch {
    // continue
  }

  // 6. Self-contained 256-entry CP437 table
  return { name: decodeCp437(rawNameBytes), usedLegacyEncoding: true };
}

/**
 * Parses a ZIP archive's Central Directory (with full ZIP64, Extra 0x7075, CP437, and boundary checks)
 * without reading any file payloads.
 */
export async function parseZipCentralDirectory(blob: Blob): Promise<ParsedCentralDirectory> {
  if (blob.size < 22) {
    throw new ArchiveError('INVALID_ZIP', '有効な ZIP ファイルではありません（サイズが小さすぎます）。');
  }

  // Fast path: check exact last 22 bytes first (0-byte ZIP comment, avoids touching preceding entries like .kn5)
  let tailStart = blob.size - 22;
  let tail = await readBlobSliceExact(blob, tailStart, blob.size);
  let tailView = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let eocdRel = -1;

  if (tailView.getUint32(0, true) === EOCD_SIG && tailView.getUint16(20, true) === 0) {
    eocdRel = 0;
  } else {
    // Fallback: scan up to last 65,557 bytes (22 + max 65,535-byte ZIP comment)
    const tailLen = Math.min(blob.size, EOCD_MAX_SEARCH);
    tailStart = blob.size - tailLen;
    tail = await readBlobSliceExact(blob, tailStart, blob.size);
    tailView = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tailView.getUint32(i, true) === EOCD_SIG) {
        const commentLen = tailView.getUint16(i + 20, true);
        if (i + 22 + commentLen === tail.length) {
          eocdRel = i;
          break;
        }
      }
    }
  }

  if (eocdRel < 0) {
    throw new ArchiveError('INVALID_ZIP', 'ZIP の終端レコード（EOCD）が見つかりませんでした。破損または非 ZIP ファイルです。');
  }

  const eocdOffset = tailStart + eocdRel;
  const diskNum = tailView.getUint16(eocdRel + 4, true);
  const cdStartDisk = tailView.getUint16(eocdRel + 6, true);
  const entriesOnDisk = tailView.getUint16(eocdRel + 8, true);
  let totalEntries = tailView.getUint16(eocdRel + 10, true);
  let cdSize = tailView.getUint32(eocdRel + 12, true);
  let cdOffset = tailView.getUint32(eocdRel + 16, true);
  let expectedCdEnd = eocdOffset;

  const needsZip64 =
    diskNum === 0xffff ||
    cdStartDisk === 0xffff ||
    entriesOnDisk === 0xffff ||
    totalEntries === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff;

  if (!needsZip64) {
    if (diskNum !== 0 || cdStartDisk !== 0 || entriesOnDisk !== totalEntries) {
      throw new ArchiveError('SPLIT_ZIP', '分割 ZIP（マルチディスク ZIP）には対応していません。');
    }
  } else {
    // ZIP64 EOCD Locator must immediately precede EOCD (20 bytes)
    if (eocdOffset < 20) {
      throw new ArchiveError('INVALID_ZIP', 'ZIP64 ロケータが破損しています。');
    }
    const locBytes = await readBlobSliceExact(blob, eocdOffset - 20, eocdOffset);
    const locView = new DataView(locBytes.buffer, locBytes.byteOffset, locBytes.byteLength);
    if (locView.getUint32(0, true) !== ZIP64_LOCATOR_SIG) {
      throw new ArchiveError('INVALID_ZIP', 'ZIP64 ロケータのシグネチャが不正です。');
    }
    const z64Disk = locView.getUint32(4, true);
    const z64EocdOffset = readUint64LeSafe(locView, 8);
    const z64TotalDisks = locView.getUint32(16, true);
    if (z64Disk !== 0 || z64TotalDisks !== 1) {
      throw new ArchiveError('SPLIT_ZIP', '分割 ZIP64 アーカイブには対応していません。');
    }
    if (z64EocdOffset + 56 > eocdOffset - 20) {
      throw new ArchiveError('INVALID_ZIP', 'ZIP64 EOCD のオフセット位置が不正です。');
    }

    const z64Bytes = await readBlobSliceExact(blob, z64EocdOffset, z64EocdOffset + 56);
    const z64View = new DataView(z64Bytes.buffer, z64Bytes.byteOffset, z64Bytes.byteLength);
    if (z64View.getUint32(0, true) !== ZIP64_EOCD_SIG) {
      throw new ArchiveError('INVALID_ZIP', 'ZIP64 EOCD のシグネチャが不正です。');
    }
    const z64DiskNum = z64View.getUint32(16, true);
    const z64CdDisk = z64View.getUint32(20, true);
    const z64DiskEntries = readUint64LeSafe(z64View, 24);
    const z64TotalEntries = readUint64LeSafe(z64View, 32);
    const z64CdSize = readUint64LeSafe(z64View, 40);
    const z64CdOffset = readUint64LeSafe(z64View, 48);

    if (z64DiskNum !== 0 || z64CdDisk !== 0 || z64DiskEntries !== z64TotalEntries) {
      throw new ArchiveError('SPLIT_ZIP', '分割 ZIP64 アーカイブには対応していません。');
    }
    totalEntries = z64TotalEntries;
    cdSize = z64CdSize;
    cdOffset = z64CdOffset;
    expectedCdEnd = z64EocdOffset;
  }

  if (totalEntries > MAX_ARCHIVE_ENTRIES) {
    throw new ArchiveError(
      'LIMIT_EXCEEDED',
      `ZIP 内の総エントリ数 (${totalEntries}) が上限 (${MAX_ARCHIVE_ENTRIES}) を超えています。`
    );
  }
  if (cdSize > MAX_CD_BYTES) {
    throw new ArchiveError(
      'LIMIT_EXCEEDED',
      `ZIP 中央ディレクトリのサイズが上限 (16 MB) を超えています。`
    );
  }
  if (cdOffset + cdSize !== expectedCdEnd) {
    throw new ArchiveError(
      'INVALID_ZIP',
      'ZIP 中央ディレクトリの境界が EOCD と一致しません（破損または不正なアーカイブです）。'
    );
  }

  const cdBytes = await readBlobSliceExact(blob, cdOffset, cdOffset + cdSize);
  const cdView = new DataView(cdBytes.buffer, cdBytes.byteOffset, cdBytes.byteLength);

  const entries: CentralDirectoryEntry[] = [];
  let pos = 0;

  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > cdBytes.length) {
      throw new ArchiveError('INVALID_ZIP', 'ZIP 中央ディレクトリが途中で途切れています。');
    }
    if (cdView.getUint32(pos, true) !== CDFH_SIG) {
      throw new ArchiveError('INVALID_ZIP', 'ZIP 中央ディレクトリエントリのシグネチャが不正です。');
    }

    const gpFlag = cdView.getUint16(pos + 8, true);
    const method = cdView.getUint16(pos + 10, true);
    const entryCrc32 = cdView.getUint32(pos + 16, true);
    let compressedSize = cdView.getUint32(pos + 20, true);
    let uncompressedSize = cdView.getUint32(pos + 24, true);
    const nameLen = cdView.getUint16(pos + 28, true);
    const extraLen = cdView.getUint16(pos + 30, true);
    const commentLen = cdView.getUint16(pos + 32, true);
    const extAttr = cdView.getUint32(pos + 38, true);
    let localHeaderOffset = cdView.getUint32(pos + 42, true);

    const recordEnd = pos + 46 + nameLen + extraLen + commentLen;
    if (recordEnd > cdBytes.length) {
      throw new ArchiveError('INVALID_ZIP', 'ZIP 中央ディレクトリエントリ長が範囲外です。');
    }

    const rawNameBytes = cdBytes.slice(pos + 46, pos + 46 + nameLen);
    const extraBytes = cdBytes.subarray(pos + 46 + nameLen, pos + 46 + nameLen + extraLen);

    // Parse ZIP64 Extra Field (0x0001) when sentinel values are present
    if (
      uncompressedSize === 0xffffffff ||
      compressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff
    ) {
      const exView = new DataView(extraBytes.buffer, extraBytes.byteOffset, extraBytes.byteLength);
      let exPos = 0;
      let foundZ64 = false;
      while (exPos + 4 <= extraBytes.length) {
        const hid = exView.getUint16(exPos, true);
        const hlen = exView.getUint16(exPos + 2, true);
        if (exPos + 4 + hlen > extraBytes.length) break;
        if (hid === 0x0001) {
          let p = exPos + 4;
          const end = exPos + 4 + hlen;
          if (uncompressedSize === 0xffffffff) {
            if (p + 8 > end) throw new ArchiveError('INVALID_ZIP', 'ZIP64 Extra (uncompressedSize) 不正');
            uncompressedSize = readUint64LeSafe(exView, p);
            p += 8;
          }
          if (compressedSize === 0xffffffff) {
            if (p + 8 > end) throw new ArchiveError('INVALID_ZIP', 'ZIP64 Extra (compressedSize) 不正');
            compressedSize = readUint64LeSafe(exView, p);
            p += 8;
          }
          if (localHeaderOffset === 0xffffffff) {
            if (p + 8 > end) throw new ArchiveError('INVALID_ZIP', 'ZIP64 Extra (localHeaderOffset) 不正');
            localHeaderOffset = readUint64LeSafe(exView, p);
            p += 8;
          }
          foundZ64 = true;
          break;
        }
        exPos += 4 + hlen;
      }
      if (!foundZ64) {
        throw new ArchiveError('INVALID_ZIP', 'ZIP64 拡張フィールド (0x0001) が欠落しています。');
      }
    }

    const { name: decodedName, usedLegacyEncoding } = decodeZipEntryName(
      rawNameBytes,
      gpFlag,
      extraBytes
    );

    const isSymlink = ((extAttr >>> 16) & 0xf000) === 0xa000;
    const posixName = toPosixSlashes(decodedName);
    const isDirectory = posixName.endsWith('/');

    entries.push({
      rawNameBytes,
      decodedName,
      usedLegacyEncoding,
      gpFlag,
      method,
      crc32: entryCrc32,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      extAttr,
      isSymlink,
      isDirectory,
    });

    pos = recordEnd;
  }

  if (pos !== cdBytes.length) {
    throw new ArchiveError('INVALID_ZIP', 'ZIP 中央ディレクトリ末尾に余剰データが存在します。');
  }

  return { entries, cdOffset, cdSize, eocdOffset };
}

// =============================================================================
// Shared Data-Root Identification & Path Security Pipeline (Design §4.4)
// =============================================================================

export interface ArchiveCandidateEntry<T> {
  rawPath: string;
  size: number;
  isDirectory: boolean;
  isSymlink: boolean;
  usedLegacyEncoding?: boolean;
  payload: T;
}

export interface SelectedDataEntry<T> {
  originalPath: string;
  normalizedPath: string;
  size: number;
  payload: T;
}

export interface DataRootSelectionResult<T> {
  dataRootPrefix: string;
  selected: SelectedDataEntry<T>[];
  hasSiblingDataAcd: boolean;
  loadWarnings: ValidationIssue[];
}

/**
 * Shared path validation & `data` root selection pipeline for both ZIP and Folder inputs:
 * 1. Normalize \ -> /, skip directory entries
 * 2. Archive-wide reject: symlinks, leading '/', drive letters, '..', '.', empty segments
 * 3. Filter OS junk BEFORE character checks (allows macOS Icon\r, __MACOSX, etc.)
 * 4. Locate unique `car.ini` (0 -> error / data.acd hint, >=2 -> error)
 * 5. Validate ONLY entries inside identified `data` root for control chars, ':', duplicates, limits
 */
export function selectDataRootEntries<T>(
  candidates: ArchiveCandidateEntry<T>[]
): DataRootSelectionResult<T> {
  const cleanCandidates: Array<{
    posixPath: string;
    size: number;
    usedLegacyEncoding: boolean;
    payload: T;
  }> = [];

  for (const item of candidates) {
    const posix = toPosixSlashes(item.rawPath);
    if (item.isDirectory || posix.endsWith('/')) {
      continue;
    }
    if (item.isSymlink) {
      throw new ArchiveError(
        'PATH_TRAVERSAL',
        `シンボリックリンクが含まれているため読み込めません: ${item.rawPath}`
      );
    }

    // Archive-wide path traversal / absolute / drive-letter check
    const globalCheck = validateArchivePathGlobal(posix);
    if (!globalCheck.ok) {
      throw new ArchiveError('PATH_TRAVERSAL', globalCheck.reason);
    }

    // Step 3: Filter OS junk BEFORE control-char / colon validation
    if (isOsJunkPath(globalCheck.posixPath)) {
      continue;
    }

    cleanCandidates.push({
      posixPath: globalCheck.posixPath,
      size: item.size,
      usedLegacyEncoding: Boolean(item.usedLegacyEncoding),
      payload: item.payload,
    });
  }

  // Step 4: Locate unique `car.ini` (exact lowercase match; fail clearly if only case-mismatched CAR.INI exists)
  const carIniMatches: Array<{ posixPath: string; prefix: string }> = [];
  const caseMismatchCarInis: string[] = [];
  let hasAnyDataAcd = false;

  for (const c of cleanCandidates) {
    const lastSlash = c.posixPath.lastIndexOf('/');
    const baseName = lastSlash >= 0 ? c.posixPath.slice(lastSlash + 1) : c.posixPath;
    const prefix = lastSlash >= 0 ? c.posixPath.slice(0, lastSlash + 1) : '';
    const lowerBase = baseName.toLowerCase();

    if (baseName === 'car.ini') {
      carIniMatches.push({ posixPath: c.posixPath, prefix });
    } else if (lowerBase === 'car.ini') {
      caseMismatchCarInis.push(c.posixPath);
    } else if (lowerBase === 'data.acd') {
      hasAnyDataAcd = true;
    }
  }

  if (carIniMatches.length === 0) {
    if (caseMismatchCarInis.length > 0) {
      throw new ArchiveError(
        'CAR_INI_NOT_FOUND',
        `car.ini のファイル名が大文字・小文字違い（${caseMismatchCarInis.join(', ')}）になっています。小文字の "car.ini" へ修正してから読み込んでください。`
      );
    }
    if (hasAnyDataAcd) {
      throw new ArchiveError(
        'DATA_ACD_ONLY',
        '暗号化された data.acd が検出されました（展開済みの car.ini が見つかりません）。Content Manager の「Unpack Data」等で data フォルダを展開してから読み込んでください。'
      );
    }
    throw new ArchiveError(
      'CAR_INI_NOT_FOUND',
      'car.ini が見つかりませんでした。Assetto Corsa の展開済み data フォルダまたはその ZIP ファイルを選択してください。'
    );
  }

  if (carIniMatches.length >= 2) {
    const foundList = carIniMatches.map((m) => m.posixPath).join(', ');
    throw new ArchiveError(
      'MULTIPLE_CAR_INI',
      `複数の car.ini が見つかりました（${foundList}）。1 台分の data フォルダまたは ZIP を選択してください。`
    );
  }

  const dataRootPrefix = carIniMatches[0].prefix;

  // Detect sibling data.acd (either inside dataRootPrefix or immediately next to the data/ folder)
  let parentOfDataRoot: string | null = null;
  if (dataRootPrefix.length > 0) {
    const withoutTrailingSlash = dataRootPrefix.slice(0, -1);
    const parentSlash = withoutTrailingSlash.lastIndexOf('/');
    parentOfDataRoot = parentSlash >= 0 ? withoutTrailingSlash.slice(0, parentSlash + 1) : '';
  }

  let hasSiblingDataAcd = false;
  for (const c of cleanCandidates) {
    const lowerPath = c.posixPath.toLowerCase();
    if (lowerPath === `${dataRootPrefix.toLowerCase()}data.acd`) {
      hasSiblingDataAcd = true;
      break;
    }
    if (parentOfDataRoot !== null && lowerPath === `${parentOfDataRoot.toLowerCase()}data.acd`) {
      hasSiblingDataAcd = true;
      break;
    }
  }

  // Step 5: Filter & strictly validate ONLY entries inside `dataRootPrefix`
  const selected: SelectedDataEntry<T>[] = [];
  const seenNormalized = new Set<string>();
  const seenLower = new Map<string, string>();
  const loadWarnings: ValidationIssue[] = [];
  let warnSeq = 0;
  let declaredTotalBytes = 0;

  for (const c of cleanCandidates) {
    if (dataRootPrefix.length > 0 && !c.posixPath.startsWith(dataRootPrefix)) {
      continue;
    }
    const relOriginal = c.posixPath.slice(dataRootPrefix.length);
    const dataCheck = validateDataRelativePath(relOriginal);
    if (!dataCheck.ok) {
      throw new ArchiveError('PATH_TRAVERSAL', dataCheck.reason);
    }

    const normalizedPath = normalizeNfcPath(dataCheck.posixPath);
    if (seenNormalized.has(normalizedPath)) {
      throw new ArchiveError(
        'DUPLICATE_PATH',
        `data フォルダ内に重複したファイルパスが存在します: ${normalizedPath}`
      );
    }
    seenNormalized.add(normalizedPath);

    const lowerKey = normalizedPath.toLowerCase();
    const prevCase = seenLower.get(lowerKey);
    if (prevCase !== undefined) {
      loadWarnings.push({
        id: `load-warn-${++warnSeq}`,
        severity: 'warning',
        origin: 'base-data',
        file: normalizedPath,
        messageJa: `大文字・小文字のみ異なる重複ファイル名があります（"${prevCase}" と "${normalizedPath}"）。Windows 環境で展開すると上書き衝突する恐れがあります。`,
      });
    } else {
      seenLower.set(lowerKey, normalizedPath);
    }

    if (c.usedLegacyEncoding) {
      loadWarnings.push({
        id: `load-warn-${++warnSeq}`,
        severity: 'warning',
        origin: 'base-data',
        file: normalizedPath,
        messageJa: `ZIP 内のファイル名 "${normalizedPath}" は UTF-8 フラグがないため CP932/CP437 としてデコードされました。`,
      });
    }

    selected.push({
      originalPath: dataCheck.posixPath,
      normalizedPath,
      size: c.size,
      payload: c.payload,
    });

    if (selected.length > MAX_DATA_FILES) {
      throw new ArchiveError(
        'LIMIT_EXCEEDED',
        `data フォルダ内のファイル数が上限 (${MAX_DATA_FILES} 件) を超えています。`
      );
    }

    declaredTotalBytes += c.size;
    if (declaredTotalBytes > MAX_DATA_TOTAL_BYTES) {
      throw new ArchiveError(
        'LIMIT_EXCEEDED',
        `data フォルダ内の合計サイズが上限 (50 MB) を超えています。`
      );
    }
  }

  return {
    dataRootPrefix,
    selected,
    hasSiblingDataAcd,
    loadWarnings,
  };
}
