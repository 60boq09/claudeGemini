import { Inflate, zipSync, type Zippable } from 'fflate';
import { computeBaseHash, computeFileHash } from './hash';
import { applyFilePatches } from './patchApplier';
import { buildDownloadZipFilename } from './paths';
import type {
  CarDataset,
  DatasetFileEntry,
  FilePatches,
  IniParsedDocument,
  LutParsedDocument,
  ZipLayout,
} from './types';
import {
  ArchiveError,
  MAX_ARCHIVE_ENTRIES,
  MAX_DATA_COMPRESSED_BYTES,
  MAX_DATA_TOTAL_BYTES,
  MAX_FOLDER_DEPTH,
  crc32,
  crc32Finalize,
  crc32Init,
  crc32Update,
  parseZipCentralDirectory,
  readBlobSliceExact,
  selectDataRootEntries,
  type ArchiveCandidateEntry,
  type CentralDirectoryEntry,
} from './zipDirectory';

export { ArchiveError };

const LFH_SIG = 0x04034b50;
const INFLATE_CHUNK_SIZE = 4096;

export interface LoadOptions {
  /** Optional cancellation predicate checked inside async I/O loops (loadGeneration guard) */
  isCancelled?: () => boolean;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function checkCancelled(options?: LoadOptions): void {
  if (options?.isCancelled?.()) {
    throw new ArchiveError('CANCELLED', '新しい読み込みが開始されたため処理を中断しました。');
  }
}

function deriveDisplayNameFromZipName(fileName: string, dataRootPrefix: string): string {
  if (dataRootPrefix) {
    const trimmed = dataRootPrefix.replace(/\/+$/, '');
    const parts = trimmed.split('/');
    // If prefix is e.g. "my_car/data", use "my_car"
    if (parts.length >= 2 && parts[parts.length - 1].toLowerCase() === 'data') {
      return parts[parts.length - 2];
    }
  }
  const stripped = fileName.replace(/\.zip$/i, '').trim();
  return stripped || 'fsae_car';
}

/**
 * Loads a CarDataset from a ZIP Blob/File using Central-Directory-driven extraction:
 * - Never touches files outside the identified `data` root (e.g. 100MB `.kn5` in parent folder)
 * - Verifies Local File Header raw filename, encryption bit, method, and non-overlapping physical ranges
 * - Streams raw deflate in 4 KB chunks into pre-allocated Uint8Array with strict size & CRC-32 checks
 */
export async function loadDatasetFromZipBlob(
  blob: Blob,
  sourceName = 'data.zip',
  options?: LoadOptions
): Promise<CarDataset> {
  checkCancelled(options);

  const cd = await parseZipCentralDirectory(blob);
  checkCancelled(options);

  const candidates: ArchiveCandidateEntry<CentralDirectoryEntry>[] = cd.entries.map((e) => ({
    rawPath: e.decodedName,
    size: e.uncompressedSize,
    isDirectory: e.isDirectory,
    isSymlink: e.isSymlink,
    usedLegacyEncoding: e.usedLegacyEncoding,
    payload: e,
  }));

  const selection = selectDataRootEntries(candidates);
  checkCancelled(options);

  // Stage 2a: Read & validate Local File Headers for ALL selected `data/` entries,
  // and verify physical intervals [localHeaderOffset, dataOffset + compressedSize) do not overlap
  interface VerifiedExtractTarget {
    originalPath: string;
    normalizedPath: string;
    cdEntry: CentralDirectoryEntry;
    localHeaderOffset: number;
    dataOffset: number;
    physicalEnd: number;
  }

  let totalSelectedCompressedBytes = 0;
  for (const item of selection.selected) {
    totalSelectedCompressedBytes += item.payload.compressedSize;
    if (totalSelectedCompressedBytes > MAX_DATA_COMPRESSED_BYTES) {
      throw new ArchiveError(
        'LIMIT_EXCEEDED',
        `data/ 内の圧縮サイズ合計が上限 (${Math.floor(MAX_DATA_COMPRESSED_BYTES / (1024 * 1024))} MB) を超えています`,
      );
    }
  }

  const targets: VerifiedExtractTarget[] = [];

  for (const item of selection.selected) {
    checkCancelled(options);
    const e = item.payload;

    if ((e.gpFlag & 0x0001) !== 0) {
      throw new ArchiveError(
        'ENCRYPTED_ZIP',
        `パスワード暗号化 ZIP には対応していません（${item.normalizedPath}）。`
      );
    }
    if (e.method === 9) {
      throw new ArchiveError(
        'DEFLATE64',
        'Deflate64 圧縮には未対応です。Windows 標準 ZIP 圧縮等で再圧縮してください。'
      );
    }
    if (e.method !== 0 && e.method !== 8) {
      throw new ArchiveError(
        'UNSUPPORTED_METHOD',
        `未対応の ZIP 圧縮方式 (method=${e.method}) です（${item.normalizedPath}）。無圧縮 (Store) または標準 Deflate で圧縮してください。`
      );
    }

    const lfh = await readBlobSliceExact(blob, e.localHeaderOffset, e.localHeaderOffset + 30);
    const lfhView = new DataView(lfh.buffer, lfh.byteOffset, lfh.byteLength);
    if (lfhView.getUint32(0, true) !== LFH_SIG) {
      throw new ArchiveError(
        'INVALID_ZIP',
        `ローカルファイルヘッダが不正です（${item.normalizedPath}）。`
      );
    }
    const lfhGpFlag = lfhView.getUint16(6, true);
    if ((lfhGpFlag & 0x0001) !== 0) {
      throw new ArchiveError(
        'ENCRYPTED_ZIP',
        `パスワード暗号化 ZIP には対応していません（${item.normalizedPath}）。`
      );
    }
    const lfhMethod = lfhView.getUint16(8, true);
    if (lfhMethod !== e.method) {
      throw new ArchiveError(
        'INVALID_ZIP',
        `ローカルヘッダと中央ディレクトリの圧縮方式が一致しません（${item.normalizedPath}）。`
      );
    }

    const localNameLen = lfhView.getUint16(26, true);
    const localExtraLen = lfhView.getUint16(28, true);
    const localNameBytes = await readBlobSliceExact(
      blob,
      e.localHeaderOffset + 30,
      e.localHeaderOffset + 30 + localNameLen
    );
    if (!bytesEqual(localNameBytes, e.rawNameBytes)) {
      throw new ArchiveError(
        'INVALID_ZIP',
        `ローカルヘッダと中央ディレクトリのファイル名が一致しません（${item.normalizedPath}）。`
      );
    }

    const dataOffset = e.localHeaderOffset + 30 + localNameLen + localExtraLen;
    const physicalEnd = dataOffset + e.compressedSize;
    if (physicalEnd > cd.cdOffset) {
      throw new ArchiveError(
        'INVALID_ZIP',
        `圧縮データの終端が中央ディレクトリ領域と重複しています（${item.normalizedPath}）。`
      );
    }

    targets.push({
      originalPath: item.originalPath,
      normalizedPath: item.normalizedPath,
      cdEntry: e,
      localHeaderOffset: e.localHeaderOffset,
      dataOffset,
      physicalEnd,
    });
  }

  // Verify non-overlapping physical ranges across all selected entries
  const sortedByOffset = [...targets].sort((a, b) => a.localHeaderOffset - b.localHeaderOffset);
  for (let i = 1; i < sortedByOffset.length; i++) {
    const prev = sortedByOffset[i - 1];
    const curr = sortedByOffset[i];
    if (prev.physicalEnd > curr.localHeaderOffset) {
      throw new ArchiveError(
        'INVALID_ZIP',
        `ZIP エントリの物理領域が重複しています（${prev.normalizedPath} と ${curr.normalizedPath}）。ZIP ボムまたは破損アーカイブの可能性があります。`
      );
    }
  }

  // Stage 2b: Extract payloads safely with streaming 4KB chunks + exact size & CRC32 checks
  const files = new Map<string, DatasetFileEntry>();
  const fileHashes = new Map<string, string>();
  const hashInputs: Array<{ normalizedPath: string; bytes: Uint8Array }> = [];
  let totalExtractedBytes = 0;

  for (const t of targets) {
    checkCancelled(options);
    const e = t.cdEntry;
    let outBytes: Uint8Array;

    if (e.method === 0) {
      // Stored
      if (e.compressedSize !== e.uncompressedSize) {
        throw new ArchiveError(
          'SIZE_MISMATCH',
          `無圧縮エントリの圧縮後サイズと展開後サイズが一致しません（${t.normalizedPath}）。`
        );
      }
      if (totalExtractedBytes + e.uncompressedSize > MAX_DATA_TOTAL_BYTES) {
        throw new ArchiveError(
          'LIMIT_EXCEEDED',
          '展開サイズの合計が上限 (50 MB) を超えたため読み込みを中断しました。'
        );
      }
      outBytes = await readBlobSliceExact(blob, t.dataOffset, t.physicalEnd);
      if (crc32(outBytes) !== e.crc32) {
        throw new ArchiveError(
          'CRC_MISMATCH',
          `CRC-32 チェックサムが一致しません（${t.normalizedPath}）。ファイルが破損しています。`
        );
      }
      totalExtractedBytes += outBytes.byteLength;
    } else {
      // Deflate (method === 8) via 4 KB chunked fflate.Inflate into pre-allocated Uint8Array
      if (totalExtractedBytes + e.uncompressedSize > MAX_DATA_TOTAL_BYTES) {
        throw new ArchiveError(
          'LIMIT_EXCEEDED',
          '展開サイズの合計が上限 (50 MB) を超えたため読み込みを中断しました。'
        );
      }
      const out = new Uint8Array(e.uncompressedSize);
      let written = 0;
      let runningCrc = crc32Init();
      let streamError: ArchiveError | null = null;

      const inflater = new Inflate();
      inflater.ondata = (chunk: Uint8Array) => {
        if (streamError) return;
        if (
          written + chunk.byteLength > e.uncompressedSize ||
          totalExtractedBytes + written + chunk.byteLength > MAX_DATA_TOTAL_BYTES
        ) {
          streamError = new ArchiveError(
            'LIMIT_EXCEEDED',
            `展開サイズが申告サイズまたは上限 (50 MB) を超過しました（${t.normalizedPath}）。ZIP ボムの可能性があります。`
          );
          throw streamError;
        }
        out.set(chunk, written);
        runningCrc = crc32Update(runningCrc, chunk);
        written += chunk.byteLength;
      };

      try {
        if (e.compressedSize === 0) {
          inflater.push(new Uint8Array(0), true);
        } else {
          let offset = t.dataOffset;
          while (offset < t.physicalEnd) {
            checkCancelled(options);
            const nextOffset = Math.min(offset + INFLATE_CHUNK_SIZE, t.physicalEnd);
            const chunk = await readBlobSliceExact(blob, offset, nextOffset);
            const isFinal = nextOffset === t.physicalEnd;
            inflater.push(chunk, isFinal);
            if (streamError) throw streamError;
            offset = nextOffset;
          }
        }
      } catch (err) {
        if (err instanceof ArchiveError) throw err;
        if (streamError) throw streamError;
        throw new ArchiveError(
          'INVALID_ZIP',
          `ZIP 圧縮データの展開に失敗しました（${t.normalizedPath}）。アーカイブが破損している可能性があります。`
        );
      }

      if (written !== e.uncompressedSize) {
        throw new ArchiveError(
          'SIZE_MISMATCH',
          `展開後サイズが申告値と一致しません（${t.normalizedPath}: 期待 ${e.uncompressedSize}B, 実際 ${written}B）。`
        );
      }
      if (crc32Finalize(runningCrc) !== e.crc32) {
        throw new ArchiveError(
          'CRC_MISMATCH',
          `CRC-32 チェックサムが一致しません（${t.normalizedPath}）。ファイルが破損しています。`
        );
      }

      outBytes = out;
      totalExtractedBytes += written;
    }

    const fileHash = await computeFileHash(outBytes);
    files.set(t.normalizedPath, {
      normalizedPath: t.normalizedPath,
      originalPath: t.originalPath,
      bytes: outBytes,
    });
    fileHashes.set(t.normalizedPath, fileHash);
    hashInputs.push({ normalizedPath: t.normalizedPath, bytes: outBytes });
  }

  checkCancelled(options);
  const baseHash = await computeBaseHash(hashInputs);

  return {
    sourceKind: 'zip',
    displayName: deriveDisplayNameFromZipName(sourceName, selection.dataRootPrefix),
    baseHash,
    files,
    fileHashes,
    hasSiblingDataAcd: selection.hasSiblingDataAcd,
    loadWarnings: selection.loadWarnings,
  };
}

// =============================================================================
// Environment-independent Folder Walk Core + Browser Adapters
// =============================================================================

export interface FolderFileNode {
  kind: 'file';
  name: string;
  /** File byte size if known prior to reading */
  getSize: () => Promise<number>;
  /** Optional lazy Blob handle (avoids reading multi-GB ZIPs into memory) */
  getBlob?: () => Promise<Blob>;
  readBytes: () => Promise<Uint8Array>;
}

export interface FolderDirNode {
  kind: 'directory';
  name: string;
  readChildren: () => Promise<FolderTreeNode[]>;
}

export type FolderTreeNode = FolderFileNode | FolderDirNode;

/**
 * Walks an environment-independent folder tree with strict entry (10,000) & depth (16) limits,
 * identifies `data` root BEFORE reading file contents, and only reads files inside `data`.
 */
export async function loadDatasetFromFolderTree(
  roots: FolderTreeNode[],
  displayName = 'data',
  options?: LoadOptions
): Promise<CarDataset> {
  checkCancelled(options);

  if (roots.length === 0) {
    throw new ArchiveError('CAR_INI_NOT_FOUND', 'ファイルまたはフォルダが選択されていません。');
  }

  // Single-file guard (e.g. dropping `data.acd`, `.zip`, or `car.ini` alone into folder tree loader)
  if (roots.length === 1 && roots[0].kind === 'file') {
    const singleName = roots[0].name.toLowerCase();
    if (singleName === 'data.acd') {
      throw new ArchiveError(
        'DATA_ACD_ONLY',
        '暗号化された data.acd は直接読み込めません。Content Manager の「Unpack Data」等で data フォルダを展開してからフォルダまたは ZIP を読み込んでください。'
      );
    }
    if (singleName.endsWith('.zip')) {
      // R-f: Prefer lazy Blob handle so central-directory-driven slicing never loads huge ZIPs into RAM
      if (roots[0].getBlob) {
        const blob = await roots[0].getBlob();
        return loadDatasetFromZipBlob(blob, roots[0].name, options);
      }
      const zipSize = await roots[0].getSize();
      if (zipSize > MAX_DATA_TOTAL_BYTES * 2) {
        throw new ArchiveError(
          'LIMIT_EXCEEDED',
          'ZIP ファイルのサイズが大きすぎます（Blob ストリーミング非対応経路では 100 MB まで）。'
        );
      }
      const zipBytes = await roots[0].readBytes();
      const blob = new Blob([
        zipBytes.buffer.slice(zipBytes.byteOffset, zipBytes.byteOffset + zipBytes.byteLength) as ArrayBuffer,
      ]);
      return loadDatasetFromZipBlob(blob, roots[0].name, options);
    }
    throw new ArchiveError(
      'SINGLE_NON_ZIP',
      '展開済みの data フォルダまたは .zip ファイルを選択してください（単体ファイルは読み込めません）。'
    );
  }

  const candidates: ArchiveCandidateEntry<FolderFileNode>[] = [];
  let visitedEntries = 0;

  async function walk(node: FolderTreeNode, prefix: string, depth: number): Promise<void> {
    checkCancelled(options);
    if (depth > MAX_FOLDER_DEPTH) {
      throw new ArchiveError(
        'LIMIT_EXCEEDED',
        `フォルダの階層深さが上限 (${MAX_FOLDER_DEPTH}) を超えています。`
      );
    }
    visitedEntries++;
    if (visitedEntries > MAX_ARCHIVE_ENTRIES) {
      throw new ArchiveError(
        'LIMIT_EXCEEDED',
        `フォルダ内の総エントリ数が上限 (${MAX_ARCHIVE_ENTRIES}) を超えています。`
      );
    }

    const relPath = prefix ? `${prefix}/${node.name}` : node.name;
    if (node.kind === 'file') {
      // Do NOT call getSize/readBytes on parent-level huge binaries until we know if inside `data`?
      // Wait: `getSize()` on a browser File is O(1) metadata (`file.size`), NOT reading file bytes!
      // However, for `FileSystemFileEntry`, calling `entry.file()` only obtains the File handle (metadata),
      // NOT `arrayBuffer()`. Even better: defer `getSize()` for non-`data` files by passing size=0 during walk
      // and checking `getSize()` ONLY for files inside `dataRootPrefix`!
      candidates.push({
        rawPath: relPath,
        size: 0,
        isDirectory: false,
        isSymlink: false,
        payload: node,
      });
      return;
    }

    let children: FolderTreeNode[];
    try {
      children = await node.readChildren();
    } catch (err) {
      if (err instanceof ArchiveError) throw err;
      throw new ArchiveError('NOT_READABLE', `フォルダの読み取りに失敗しました: ${relPath}`);
    }
    for (const child of children) {
      await walk(child, relPath, depth + 1);
    }
  }

  for (const root of roots) {
    await walk(root, '', 0);
  }

  const selection = selectDataRootEntries(candidates);
  checkCancelled(options);

  // Pre-read size sum check ONLY on selected `data/` entries (never touches parent 100MB `.kn5`!)
  let preReadTotalSize = 0;
  for (const item of selection.selected) {
    checkCancelled(options);
    let sz: number;
    try {
      sz = await item.payload.getSize();
    } catch (err) {
      if (err instanceof Error && err.name === 'NotReadableError') {
        throw new ArchiveError(
          'NOT_READABLE',
          `ファイルの参照に失敗しました（${item.normalizedPath}）。再選択してください。`
        );
      }
      throw new ArchiveError('NOT_READABLE', `ファイル情報の取得に失敗しました（${item.normalizedPath}）。`);
    }
    preReadTotalSize += sz;
    if (preReadTotalSize > MAX_DATA_TOTAL_BYTES) {
      throw new ArchiveError(
        'LIMIT_EXCEEDED',
        'data フォルダ内の合計サイズが上限 (50 MB) を超えています。'
      );
    }
  }

  // Read actual bytes ONLY for selected `data/` entries
  const files = new Map<string, DatasetFileEntry>();
  const fileHashes = new Map<string, string>();
  const hashInputs: Array<{ normalizedPath: string; bytes: Uint8Array }> = [];
  let actualTotalBytes = 0;

  for (const item of selection.selected) {
    checkCancelled(options);
    let bytes: Uint8Array;
    try {
      bytes = await item.payload.readBytes();
    } catch (err) {
      if (err instanceof ArchiveError) throw err;
      if (err instanceof Error && err.name === 'NotReadableError') {
        throw new ArchiveError(
          'NOT_READABLE',
          `ファイルの読み取りに失敗しました（${item.normalizedPath}）。ファイルが移動・ロックされていないか確認してください。`
        );
      }
      throw new ArchiveError('NOT_READABLE', `ファイルの読み取りに失敗しました（${item.normalizedPath}）。`);
    }

    actualTotalBytes += bytes.byteLength;
    if (actualTotalBytes > MAX_DATA_TOTAL_BYTES) {
      throw new ArchiveError(
        'LIMIT_EXCEEDED',
        'data フォルダ内の合計サイズが上限 (50 MB) を超えています。'
      );
    }

    const fileHash = await computeFileHash(bytes);
    files.set(item.normalizedPath, {
      normalizedPath: item.normalizedPath,
      originalPath: item.originalPath,
      bytes,
    });
    fileHashes.set(item.normalizedPath, fileHash);
    hashInputs.push({ normalizedPath: item.normalizedPath, bytes });
  }

  checkCancelled(options);
  const baseHash = await computeBaseHash(hashInputs);

  let resolvedDisplayName = displayName;
  if (selection.dataRootPrefix) {
    const trimmed = selection.dataRootPrefix.replace(/\/+$/, '');
    const parts = trimmed.split('/');
    if (parts.length >= 2 && parts[parts.length - 1].toLowerCase() === 'data') {
      resolvedDisplayName = parts[parts.length - 2];
    } else if (parts[0] && parts[0].toLowerCase() !== 'data') {
      resolvedDisplayName = parts[0];
    }
  } else if (roots.length === 1 && roots[0].name.toLowerCase() !== 'data') {
    resolvedDisplayName = roots[0].name;
  }

  return {
    sourceKind: 'folder',
    displayName: resolvedDisplayName,
    baseHash,
    files,
    fileHashes,
    hasSiblingDataAcd: selection.hasSiblingDataAcd,
    loadWarnings: selection.loadWarnings,
  };
}

/**
 * Loads a CarDataset from `<input type="file" webkitdirectory>` FileList (or single ZIP File).
 */
export async function loadDatasetFromFileList(
  fileList: FileList | File[],
  options?: LoadOptions
): Promise<CarDataset> {
  const arr = Array.from(fileList);
  if (arr.length === 0) {
    throw new ArchiveError('CAR_INI_NOT_FOUND', 'ファイルが選択されていません。');
  }

  if (arr.length === 1) {
    const single = arr[0];
    const rel = single.webkitRelativePath || single.name;
    if (!rel.includes('/')) {
      const lower = single.name.toLowerCase();
      if (lower.endsWith('.zip')) {
        return loadDatasetFromZipBlob(single, single.name, options);
      }
      if (lower === 'data.acd') {
        throw new ArchiveError(
          'DATA_ACD_ONLY',
          '暗号化された data.acd は直接読み込めません。Content Manager の「Unpack Data」等で data フォルダを展開してから読み込んでください。'
        );
      }
      throw new ArchiveError(
        'SINGLE_NON_ZIP',
        '展開済みの data フォルダまたは .zip ファイルを選択してください（単体ファイルは読み込めません）。'
      );
    }
  }

  if (arr.length > MAX_ARCHIVE_ENTRIES) {
    throw new ArchiveError(
      'LIMIT_EXCEEDED',
      `選択されたファイル数 (${arr.length}) が上限 (${MAX_ARCHIVE_ENTRIES}) を超えています。`
    );
  }

  const candidates: ArchiveCandidateEntry<File>[] = arr.map((f) => {
    const rel = f.webkitRelativePath || f.name;
    const depth = rel.replace(/\\/g, '/').split('/').length - 1;
    if (depth > MAX_FOLDER_DEPTH) {
      throw new ArchiveError(
        'LIMIT_EXCEEDED',
        `フォルダの階層深さが上限 (${MAX_FOLDER_DEPTH}) を超えています: ${rel}`
      );
    }
    return {
      rawPath: rel,
      size: f.size,
      isDirectory: false,
      isSymlink: false,
      payload: f,
    };
  });

  const selection = selectDataRootEntries(candidates);
  checkCancelled(options);

  const files = new Map<string, DatasetFileEntry>();
  const fileHashes = new Map<string, string>();
  const hashInputs: Array<{ normalizedPath: string; bytes: Uint8Array }> = [];
  let actualTotalBytes = 0;

  for (const item of selection.selected) {
    checkCancelled(options);
    let buf: ArrayBuffer;
    try {
      buf = await item.payload.arrayBuffer();
    } catch (err) {
      if (err instanceof Error && err.name === 'NotReadableError') {
        throw new ArchiveError(
          'NOT_READABLE',
          `ファイルの読み取りに失敗しました（${item.normalizedPath}）。再選択してください。`
        );
      }
      throw new ArchiveError('NOT_READABLE', `ファイルの読み取りに失敗しました（${item.normalizedPath}）。`);
    }

    const bytes = new Uint8Array(buf);
    actualTotalBytes += bytes.byteLength;
    if (actualTotalBytes > MAX_DATA_TOTAL_BYTES) {
      throw new ArchiveError(
        'LIMIT_EXCEEDED',
        'data フォルダ内の合計サイズが上限 (50 MB) を超えています。'
      );
    }

    const fileHash = await computeFileHash(bytes);
    files.set(item.normalizedPath, {
      normalizedPath: item.normalizedPath,
      originalPath: item.originalPath,
      bytes,
    });
    fileHashes.set(item.normalizedPath, fileHash);
    hashInputs.push({ normalizedPath: item.normalizedPath, bytes });
  }

  checkCancelled(options);
  const baseHash = await computeBaseHash(hashInputs);

  let displayName = 'data';
  if (selection.dataRootPrefix) {
    const trimmed = selection.dataRootPrefix.replace(/\/+$/, '');
    const parts = trimmed.split('/');
    if (parts.length >= 2 && parts[parts.length - 1].toLowerCase() === 'data') {
      displayName = parts[parts.length - 2];
    } else if (parts[0]) {
      displayName = parts[0];
    }
  }

  return {
    sourceKind: 'folder',
    displayName,
    baseHash,
    files,
    fileHashes,
    hasSiblingDataAcd: selection.hasSiblingDataAcd,
    loadWarnings: selection.loadWarnings,
  };
}

// Minimal DOM FileSystemEntry typings for webkitGetAsEntry (available in Chrome/Edge/Firefox/Safari)
export interface WebkitFileSystemEntry {
  readonly isFile: boolean;
  readonly isDirectory: boolean;
  readonly name: string;
}

export interface WebkitFileSystemFileEntry extends WebkitFileSystemEntry {
  readonly isFile: true;
  file: (success: (file: File) => void, error?: (err: DOMException) => void) => void;
}

export interface WebkitFileSystemDirectoryReader {
  readEntries: (
    success: (entries: WebkitFileSystemEntry[]) => void,
    error?: (err: DOMException) => void
  ) => void;
}

export interface WebkitFileSystemDirectoryEntry extends WebkitFileSystemEntry {
  readonly isDirectory: true;
  createReader: () => WebkitFileSystemDirectoryReader;
}

/**
 * Wraps browser `FileSystemEntry` objects into `FolderTreeNode`s, looping `readEntries()`
 * until an empty batch is returned (Chrome caps each batch at 100 entries) and never calling
 * `fileEntry.file()` until the entry is selected inside `data/`.
 */
export function wrapWebkitEntry(
  entry: WebkitFileSystemEntry,
  budget: { count: number } = { count: 0 },
): FolderTreeNode {
  budget.count += 1;
  if (budget.count > MAX_ARCHIVE_ENTRIES) {
    throw new ArchiveError(
      'LIMIT_EXCEEDED',
      `エントリ数が上限 (${MAX_ARCHIVE_ENTRIES}) を超えています`,
    );
  }
  if (entry.isFile) {
    const fileEntry = entry as WebkitFileSystemFileEntry;
    let cachedFile: File | null = null;
    const getFile = (): Promise<File> => {
      if (cachedFile) return Promise.resolve(cachedFile);
      return new Promise<File>((resolve, reject) => {
        fileEntry.file(
          (f) => {
            cachedFile = f;
            resolve(f);
          },
          (err) => reject(err)
        );
      });
    };
    return {
      kind: 'file',
      name: entry.name,
      getSize: async () => (await getFile()).size,
      getBlob: () => getFile(),
      readBytes: async () => {
        const f = await getFile();
        const buf = await f.arrayBuffer();
        return new Uint8Array(buf);
      },
    };
  }

  const dirEntry = entry as WebkitFileSystemDirectoryEntry;
  return {
    kind: 'directory',
    name: entry.name,
    readChildren: async () => {
      const reader = dirEntry.createReader();
      const all: FolderTreeNode[] = [];
      while (true) {
        const batch = await new Promise<WebkitFileSystemEntry[]>((resolve, reject) => {
          reader.readEntries(resolve, reject);
        });
        if (batch.length === 0) break;
        for (const child of batch) {
          all.push(wrapWebkitEntry(child, budget));
        }
      }
      return all;
    },
  };
}

/**
 * Loads a CarDataset from Drag & Drop `FileSystemEntry[]` (or single dropped `.zip` File).
 */
export async function loadDatasetFromWebkitEntries(
  entries: WebkitFileSystemEntry[],
  options?: LoadOptions
): Promise<CarDataset> {
  if (entries.length === 1 && entries[0].isFile && entries[0].name.toLowerCase().endsWith('.zip')) {
    const fileEntry = entries[0] as WebkitFileSystemFileEntry;
    const zipFile = await new Promise<File>((resolve, reject) => {
      fileEntry.file(resolve, reject);
    });
    return loadDatasetFromZipBlob(zipFile, zipFile.name, options);
  }
  const budget = { count: 0 };
  const nodes = entries.map((entry) => wrapWebkitEntry(entry, budget));
  return loadDatasetFromFolderTree(nodes, entries[0]?.name || 'data', options);
}

// =============================================================================
// ZIP Export (fflate.zipSync, level 0 untouched / level 1 edited, Worker-free)
// =============================================================================

export interface ExportZipResult {
  bytes: Uint8Array;
  fileName: string;
  changedFiles: string[];
}

export function buildExportZip(params: {
  dataset: CarDataset;
  filePatches: FilePatches;
  layout: ZipLayout;
  parsedInis?: Map<string, IniParsedDocument>;
  parsedLut?: LutParsedDocument | null;
  now?: Date;
}): ExportZipResult {
  const { dataset, filePatches, layout, parsedInis, parsedLut, now } = params;
  const applied = applyFilePatches(dataset, filePatches, { parsedInis, parsedLut });

  const zippable: Zippable = Object.create(null);
  const prefix = layout === 'with-data-folder' ? 'data/' : '';

  for (const entry of applied.files.values()) {
    const zipPath = `${prefix}${entry.originalPath}`;
    zippable[zipPath] = [entry.bytes, { level: entry.changed ? 1 : 0 }];
  }

  const zipBytes = zipSync(zippable);
  const fileName = buildDownloadZipFilename(dataset.displayName, now);

  return {
    bytes: zipBytes,
    fileName,
    changedFiles: applied.changedFiles,
  };
}
