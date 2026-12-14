/**
 * Shared path normalization, validation, OS-junk filtering, UTF-8 byte comparator,
 * and download filename sanitization.
 * Shared across zipDirectory, archive (folder walk), hash, and snapshot.
 */

const WINDOWS_RESERVED_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i;
const DRIVE_LETTER_RE = /^[a-zA-Z]:/;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;

export interface PathValidationResult {
  ok: true;
  posixPath: string;
}

export interface PathValidationError {
  ok: false;
  reason: string;
}

/**
 * Normalizes backslashes (Windows ZIP / PowerShell Compress-Archive) to POSIX slashes.
 */
export function toPosixSlashes(rawPath: string): string {
  return rawPath.replace(/\\/g, '/');
}

/**
 * Checks whether a POSIX path is an OS-generated junk entry that should be ignored
 * BEFORE character validation (e.g. macOS Icon\r, __MACOSX, Thumbs.db).
 */
export function isOsJunkPath(posixPath: string): boolean {
  const cleaned = posixPath.replace(/^\/+/, '');
  if (cleaned === '__MACOSX' || cleaned.startsWith('__MACOSX/')) {
    return true;
  }
  const segments = cleaned.split('/');
  for (const seg of segments) {
    if (seg === '__MACOSX') return true;
  }
  const base = segments[segments.length - 1] ?? '';
  const lower = base.toLowerCase();
  if (lower === 'thumbs.db' || lower === 'desktop.ini' || base === '.DS_Store') {
    return true;
  }
  if (base === 'Icon\r') {
    return true;
  }
  return false;
}

/**
 * Global archive path safety check (applies across the entire archive/folder):
 * Rejects leading '/', drive letters, '..', '.', and empty segments.
 */
export function validateArchivePathGlobal(rawPath: string): PathValidationResult | PathValidationError {
  const posix = toPosixSlashes(rawPath);
  if (posix.length === 0) {
    return { ok: false, reason: '空のファイルパスが含まれています。' };
  }
  if (posix.startsWith('/')) {
    return { ok: false, reason: `絶対パスは許可されていません: ${rawPath}` };
  }
  if (DRIVE_LETTER_RE.test(posix)) {
    return { ok: false, reason: `ドライブレター付きパスは許可されていません: ${rawPath}` };
  }
  const segments = posix.split('/');
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') {
      return { ok: false, reason: `不正なパスセグメントが含まれています: ${rawPath}` };
    }
  }
  return { ok: true, posixPath: posix };
}

/**
 * Strict validation for paths inside the identified `data` root (and snapshot fileHashes keys):
 * In addition to global checks, rejects control chars and ':' (NTFS ADS / drive spec).
 */
export function validateDataRelativePath(rawPath: string): PathValidationResult | PathValidationError {
  const globalRes = validateArchivePathGlobal(rawPath);
  if (!globalRes.ok) return globalRes;

  const segments = globalRes.posixPath.split('/');
  for (const seg of segments) {
    if (CONTROL_CHAR_RE.test(seg)) {
      return { ok: false, reason: `制御文字を含むファイル名は許可されていません: ${rawPath}` };
    }
    if (seg.includes(':')) {
      return { ok: false, reason: `コロン(:)を含むファイル名は許可されていません: ${rawPath}` };
    }
    if (seg.endsWith('.') || seg.endsWith(' ')) {
      return { ok: false, reason: `末尾にピリオドまたは空白を含むファイル名は許可されていません: ${rawPath}` };
    }
    const dotIdx = seg.indexOf('.');
    const stem = dotIdx === -1 ? seg : seg.slice(0, dotIdx);
    if (WINDOWS_RESERVED_RE.test(stem)) {
      return { ok: false, reason: `Windows の予約デバイス名を含むパスは許可されていません: ${rawPath}` };
    }
  }
  return globalRes;
}

export function normalizeNfcPath(posixPath: string): string {
  return posixPath.normalize('NFC');
}

const utf8Encoder = new TextEncoder();

/**
 * Compares two strings by UTF-8 byte order (identical to Unicode code-point order,
 * avoiding UTF-16 surrogate-pair ordering discrepancies in Array.prototype.sort).
 */
export function compareUtf8Bytes(a: string, b: string): number {
  const ba = utf8Encoder.encode(a);
  const bb = utf8Encoder.encode(b);
  const len = Math.min(ba.length, bb.length);
  for (let i = 0; i < len; i++) {
    if (ba[i] !== bb[i]) return ba[i] - bb[i];
  }
  return ba.length - bb.length;
}

/**
 * Sanitizes a user/car/snapshot label for safe Windows/macOS ZIP download filenames.
 * Truncates to 64 Unicode code points (never splitting surrogate pairs).
 */
export function sanitizeDownloadBaseName(raw: string): string {
  let s = raw.replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, '_');
  s = s.trim().replace(/[. ]+$/g, '').trim();
  if (s.length === 0) {
    return 'fsae_data';
  }
  if (WINDOWS_RESERVED_RE.test(s)) {
    s = `car_${s}`;
  }
  const codePoints = Array.from(s);
  if (codePoints.length > 64) {
    s = codePoints.slice(0, 64).join('').replace(/[. ]+$/g, '');
  }
  return s.length > 0 ? s : 'fsae_data';
}

export function formatTimestampForFilename(date: Date = new Date()): string {
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const y = date.getFullYear();
  const m = pad2(date.getMonth() + 1);
  const d = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const mm = pad2(date.getMinutes());
  return `${y}${m}${d}_${hh}${mm}`;
}

export function buildDownloadZipFilename(label: string, date: Date = new Date()): string {
  return `${sanitizeDownloadBaseName(label)}_${formatTimestampForFilename(date)}.zip`;
}
