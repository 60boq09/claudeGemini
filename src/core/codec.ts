import type { ByteReplacement, DecodedTextFile, DetectedEncoding, EolStyle } from './types';

export const STRICT_NUMBER_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
export const MAX_SAFE_PARAM_ABS = 1e15;

export class Cp932NonAsciiError extends Error {
  constructor(message = 'CP932 (Shift-JIS) ファイルには非 ASCII 文字を書き込めません。') {
    super(message);
    this.name = 'Cp932NonAsciiError';
  }
}

export function isAcWhitespaceChar(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\u3000';
}

export function trimAcWhitespaceBounds(
  str: string,
  start = 0,
  end = str.length
): { start: number; end: number } {
  let s = start;
  let e = end;
  while (s < e && isAcWhitespaceChar(str[s])) s++;
  while (e > s && isAcWhitespaceChar(str[e - 1])) e--;
  return { start: s, end: e };
}

export function trimAcWhitespace(str: string): string {
  const { start, end } = trimAcWhitespaceBounds(str);
  return str.slice(start, end);
}

function detectEolStats(text: string): { majorityEol: EolStyle; hasTrailingNewline: boolean } {
  let crlfCount = 0;
  let lfCount = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 0x0a) {
      if (i > 0 && text.charCodeAt(i - 1) === 0x0d) {
        crlfCount++;
      } else {
        lfCount++;
      }
    }
  }
  // Default to CRLF when zero newlines or tie
  const majorityEol: EolStyle = lfCount > crlfCount ? '\n' : '\r\n';
  const hasTrailingNewline = text.length > 0 && text.charCodeAt(text.length - 1) === 0x0a;
  return { majorityEol, hasTrailingNewline };
}

function isAllAscii(bytes: Uint8Array): boolean {
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] > 0x7f) return false;
  }
  return true;
}

function buildUtf8CharToByte(text: string, startByteOffset: number, totalBytes: number): Int32Array | null {
  const map = new Int32Array(text.length + 1);
  let bytePos = startByteOffset;
  let i = 0;
  while (i < text.length) {
    const cp = text.codePointAt(i)!;
    map[i] = bytePos;
    if (cp <= 0x7f) {
      bytePos += 1;
      i += 1;
    } else if (cp <= 0x7ff) {
      bytePos += 2;
      i += 1;
    } else if (cp <= 0xffff) {
      bytePos += 3;
      i += 1;
    } else {
      // Surrogate pair occupies 2 UTF-16 code units and 4 UTF-8 bytes
      map[i + 1] = bytePos;
      bytePos += 4;
      i += 2;
    }
  }
  map[text.length] = bytePos;
  if (bytePos !== totalBytes) {
    return null;
  }
  return map;
}

function buildCp932CharToByte(bytes: Uint8Array, text: string): Int32Array | null {
  const map = new Int32Array(text.length + 1);
  let pos = 0;
  let textIdx = 0;

  while (pos < bytes.length && textIdx < text.length) {
    const b0 = bytes[pos];
    const isLead = (b0 >= 0x81 && b0 <= 0x9f) || (b0 >= 0xe0 && b0 <= 0xfc);
    map[textIdx] = pos;
    if (isLead) {
      if (pos + 1 >= bytes.length) return null;
      pos += 2;
    } else {
      pos += 1;
    }
    textIdx += 1;
  }

  if (pos !== bytes.length || textIdx !== text.length) {
    return null;
  }
  map[text.length] = bytes.length;
  return map;
}

function makeUnsupported(): DecodedTextFile {
  return {
    encoding: 'unsupported',
    hasBom: false,
    isPureAscii: false,
    contentByteOffset: 0,
    text: '',
    charToByte: new Int32Array([0]),
    majorityEol: '\r\n',
    hasTrailingNewline: false,
  };
}

/**
 * Decodes raw file bytes with strict UTF-8 (ignoreBOM: true) -> CP932 fallback -> unsupported.
 * Rejects files containing NUL (0x00) bytes (e.g. BOM-less UTF-16 or binary files).
 */
export function decodeTextFile(bytes: Uint8Array): DecodedTextFile {
  const hasUtf8Bom =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const contentByteOffset = hasUtf8Bom ? 3 : 0;
  const body = bytes.subarray(contentByteOffset);

  // Reject NUL bytes (UTF-16 / binary)
  for (let i = 0; i < body.length; i++) {
    if (body[i] === 0x00) {
      return makeUnsupported();
    }
  }

  // 1. Try strict UTF-8 (always ignoreBOM: true to prevent double-BOM offset drift)
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    const text = decoder.decode(body);
    const charToByte = buildUtf8CharToByte(text, contentByteOffset, bytes.length);
    if (!charToByte) {
      return makeUnsupported();
    }
    const { majorityEol, hasTrailingNewline } = detectEolStats(text);
    return {
      encoding: 'utf-8',
      hasBom: hasUtf8Bom,
      isPureAscii: isAllAscii(body),
      contentByteOffset,
      text,
      charToByte,
      majorityEol,
      hasTrailingNewline,
    };
  } catch {
    // If file had UTF-8 BOM but invalid UTF-8 body, treat as unsupported
    if (hasUtf8Bom) {
      return makeUnsupported();
    }
  }

  // 2. Try strict Shift-JIS / CP932
  try {
    const decoder = new TextDecoder('shift_jis', { fatal: true, ignoreBOM: true });
    const text = decoder.decode(bytes);
    const charToByte = buildCp932CharToByte(bytes, text);
    if (!charToByte) {
      return makeUnsupported();
    }
    const { majorityEol, hasTrailingNewline } = detectEolStats(text);
    return {
      encoding: 'shift_jis',
      hasBom: false,
      isPureAscii: false,
      contentByteOffset: 0,
      text,
      charToByte,
      majorityEol,
      hasTrailingNewline,
    };
  } catch {
    return makeUnsupported();
  }
}

export function encodeReplacementBytes(text: string, encoding: DetectedEncoding): Uint8Array {
  if (encoding === 'unsupported') {
    throw new Error('未対応エンコーディングのファイルは編集できません。');
  }
  if (encoding === 'shift_jis') {
    const out = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code > 0x7f) {
        throw new Cp932NonAsciiError();
      }
      out[i] = code;
    }
    return out;
  }
  return new TextEncoder().encode(text);
}

/**
 * Applies non-overlapping byte replacements to original bytes, returning a standalone Uint8Array.
 * Enforces ASCII-only replacements on CP932 files and deterministic priority ordering on zero-length inserts.
 */
export function spliceBytes(
  original: Uint8Array,
  replacements: ByteReplacement[],
  encoding: DetectedEncoding
): Uint8Array {
  if (encoding === 'unsupported') {
    throw new Error('未対応エンコーディングのファイルにはパッチを適用できません。');
  }
  if (replacements.length === 0) {
    return original.slice();
  }

  if (encoding === 'shift_jis') {
    for (const r of replacements) {
      for (let i = 0; i < r.replacement.length; i++) {
        if (r.replacement[i] > 0x7f) {
          throw new Cp932NonAsciiError();
        }
      }
    }
  }

  const sorted = [...replacements].sort((a, b) => {
    if (a.byteStart !== b.byteStart) return a.byteStart - b.byteStart;
    return a.priority - b.priority;
  });

  let totalLen = 0;
  let cursor = 0;

  for (const r of sorted) {
    if (r.byteStart < 0 || r.byteEnd > original.length || r.byteStart > r.byteEnd) {
      throw new Error(`Invalid ByteReplacement bounds: [${r.byteStart}, ${r.byteEnd}) for length ${original.length}`);
    }
    if (r.byteStart < cursor) {
      throw new Error(`Overlapping ByteReplacement at ${r.byteStart} < previous end ${cursor}`);
    }
    totalLen += r.byteStart - cursor + r.replacement.length;
    cursor = r.byteEnd;
  }
  totalLen += original.length - cursor;

  const out = new Uint8Array(totalLen);
  let writePos = 0;
  cursor = 0;

  for (const r of sorted) {
    const unchangedLen = r.byteStart - cursor;
    if (unchangedLen > 0) {
      out.set(original.subarray(cursor, r.byteStart), writePos);
      writePos += unchangedLen;
    }
    if (r.replacement.length > 0) {
      out.set(r.replacement, writePos);
      writePos += r.replacement.length;
    }
    cursor = r.byteEnd;
  }

  const tailLen = original.length - cursor;
  if (tailLen > 0) {
    out.set(original.subarray(cursor), writePos);
  }

  return out;
}

/**
 * Strict numeric parser forbidding empty strings, whitespace, hex ("0x10"), Infinity, and >= 1e15.
 */
export function parseStrictNumber(raw: string): number | null {
  const trimmed = trimAcWhitespace(raw);
  if (!STRICT_NUMBER_RE.test(trimmed)) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || Math.abs(n) >= MAX_SAFE_PARAM_ABS) return null;
  return n;
}

/**
 * Counts decimal places taking scientific notation into account (e.g. "1e-5" -> 5, "2.5E-3" -> 4).
 */
export function countSignificantDecimals(raw: string): number {
  const trimmed = trimAcWhitespace(raw);
  const m = trimmed.match(/^[+-]?(?:\d+(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/);
  if (!m) return 0;
  const frac = m[1] ?? m[2] ?? '';
  const exp = m[3] ? Number.parseInt(m[3], 10) : 0;
  return Math.max(0, frac.length - exp);
}

/**
 * Canonical decimal formatter (no scientific notation, strips trailing zeros, normalizes -0 -> "0").
 */
export function formatDecimal(value: number, digits: number): string {
  if (!Number.isFinite(value) || Math.abs(value) >= MAX_SAFE_PARAM_ABS) {
    throw new RangeError(`Cannot format non-finite or out-of-range number: ${value}`);
  }
  const safeDigits = Math.max(0, Math.min(20, Math.floor(digits)));
  let fixed = value.toFixed(safeDigits);
  if (safeDigits > 0 && fixed.includes('.')) {
    fixed = fixed.replace(/0+$/, '').replace(/\.$/, '');
  }
  if (fixed === '-0' || fixed === '') {
    return '0';
  }
  return fixed;
}

export function hasNonAsciiChars(str: string): boolean {
  for (let i = 0; i < str.length; i++) {
    if (str.charCodeAt(i) > 0x7f) return true;
  }
  return false;
}

/**
 * Checks whether a reparsed text file preserves the original encoding & BOM invariants.
 * When an originally CP932 (shift_jis) file becomes 100% ASCII after editing (e.g. a Japanese
 * string value or comment on a deleted gear line was removed), strict UTF-8 auto-detection
 * naturally reports `{ encoding: 'utf-8', hasBom: false, isPureAscii: true }`, which is byte-identical
 * in CP932/ASCII and strictly rejects any accidental non-ASCII UTF-8 multibyte injection.
 */
export function isEncodingPreserved(
  orig: DecodedTextFile,
  reparsed: DecodedTextFile
): boolean {
  if (orig.encoding === reparsed.encoding && orig.hasBom === reparsed.hasBom) {
    return true;
  }
  if (
    orig.encoding === 'shift_jis' &&
    !orig.hasBom &&
    reparsed.encoding === 'utf-8' &&
    !reparsed.hasBom &&
    reparsed.isPureAscii
  ) {
    return true;
  }
  return false;
}
