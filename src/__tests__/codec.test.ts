import { describe, expect, it } from 'vitest';
import {
  countSignificantDecimals,
  Cp932NonAsciiError,
  decodeTextFile,
  encodeReplacementBytes,
  formatDecimal,
  parseStrictNumber,
  spliceBytes,
} from '../core/codec';
import { BYTE_PATCH_PRIORITY } from '../core/types';
import { buildCp932IniBytes, CP932_BYTES } from './fixtures/cp932Fixtures';

describe('codec.ts', () => {
  it('handles UTF-8 with BOM and double BOM without 3-byte offset drift', () => {
    const enc = new TextEncoder();
    const body = enc.encode('\uFEFF[BASIC]\r\nTOTALMASS=250\r\n');
    const withBom = new Uint8Array(3 + body.length);
    withBom.set([0xef, 0xbb, 0xbf], 0);
    withBom.set(body, 3);

    const decoded = decodeTextFile(withBom);
    expect(decoded.encoding).toBe('utf-8');
    expect(decoded.hasBom).toBe(true);
    expect(decoded.contentByteOffset).toBe(3);
    // Double BOM preserves the 2nd U+FEFF inside text, so charToByte stays exact
    expect(decoded.text.charCodeAt(0)).toBe(0xfeff);
    expect(decoded.charToByte[decoded.text.length]).toBe(withBom.length);

    const massIdx = decoded.text.indexOf('250');
    const out = spliceBytes(
      withBom,
      [
        {
          byteStart: decoded.charToByte[massIdx],
          byteEnd: decoded.charToByte[massIdx + 3],
          priority: BYTE_PATCH_PRIORITY.VALUE_OR_LINE_REPLACE,
          replacement: enc.encode('275'),
        },
      ],
      decoded.encoding
    );
    expect(out.slice(0, 3)).toEqual(new Uint8Array([0xef, 0xbb, 0xbf]));
    expect(new TextDecoder('utf-8', { ignoreBOM: true }).decode(out.slice(3))).toBe(
      '\uFEFF[BASIC]\r\nTOTALMASS=275\r\n'
    );
  });

  it('rejects files containing NUL bytes (UTF-16 / binary) as unsupported', () => {
    // UTF-16LE "A\0B\0"
    const utf16 = new Uint8Array([0x41, 0x00, 0x42, 0x00]);
    const decoded = decodeTextFile(utf16);
    expect(decoded.encoding).toBe('unsupported');
  });

  it('decodes CP932 bytes with 0x5B/0x5C/0x5D/0x7C trail bytes and splices ASCII value byte-identically', () => {
    const raw = buildCp932IniBytes();
    const decoded = decodeTextFile(raw);
    expect(decoded.encoding).toBe('shift_jis');
    expect(decoded.text).toContain('表ソートポゾ');
    expect(decoded.text).toContain('能表 kg');

    const idx = decoded.text.indexOf('260');
    const patched = spliceBytes(
      raw,
      [
        {
          byteStart: decoded.charToByte[idx],
          byteEnd: decoded.charToByte[idx + 3],
          priority: BYTE_PATCH_PRIORITY.VALUE_OR_LINE_REPLACE,
          replacement: encodeReplacementBytes('295', 'shift_jis'),
        },
      ],
      'shift_jis'
    );

    expect(patched.length).toBe(raw.length);
    // All CP932 comment bytes must remain 100% identical
    const startByte = decoded.charToByte[idx];
    expect(patched.slice(0, startByte)).toEqual(raw.slice(0, startByte));
    expect(patched.slice(startByte + 3)).toEqual(raw.slice(startByte + 3));
    expect(new TextDecoder('shift_jis').decode(patched)).toContain('TOTALMASS=295 ; 能表 kg');
    // Confirm raw trap bytes remain intact
    expect(patched.includes(CP932_BYTES.HYOU[0])).toBe(true);
  });

  it('forbids non-ASCII replacements on CP932 files', () => {
    const raw = buildCp932IniBytes();
    expect(() => encodeReplacementBytes('日本語', 'shift_jis')).toThrow(Cp932NonAsciiError);
    expect(() =>
      spliceBytes(
        raw,
        [
          {
            byteStart: 0,
            byteEnd: 0,
            priority: BYTE_PATCH_PRIORITY.EMPTY_VALUE_INSERT,
            replacement: new TextEncoder().encode('あ'),
          },
        ],
        'shift_jis'
      )
    ).toThrow(Cp932NonAsciiError);
  });

  it('orders zero-length spliceBytes insertions deterministically by priority', () => {
    const orig = new TextEncoder().encode('KEY=');
    const out = spliceBytes(
      orig,
      [
        {
          byteStart: 4,
          byteEnd: 4,
          priority: BYTE_PATCH_PRIORITY.TRAILING_LINE_APPEND,
          replacement: new TextEncoder().encode('\r\nGEAR_2=2.0'),
        },
        {
          byteStart: 4,
          byteEnd: 4,
          priority: BYTE_PATCH_PRIORITY.EMPTY_VALUE_INSERT,
          replacement: new TextEncoder().encode('1.5'),
        },
      ],
      'utf-8'
    );
    expect(new TextDecoder().decode(out)).toBe('KEY=1.5\r\nGEAR_2=2.0');
  });

  it('enforces strict numeric parsing, scientific decimal counting, and canonical formatting', () => {
    expect(parseStrictNumber('')).toBeNull();
    expect(parseStrictNumber('   ')).toBeNull();
    expect(parseStrictNumber('0x10')).toBeNull();
    expect(parseStrictNumber('.')).toBeNull();
    expect(parseStrictNumber('e5')).toBeNull();
    expect(parseStrictNumber('Infinity')).toBeNull();
    expect(parseStrictNumber('1e20')).toBeNull();

    expect(parseStrictNumber('+1')).toBe(1);
    expect(parseStrictNumber('.5')).toBe(0.5);
    expect(parseStrictNumber('5.')).toBe(5);
    expect(parseStrictNumber('1e-5')).toBe(0.00001);

    expect(countSignificantDecimals('1e-5')).toBe(5);
    expect(countSignificantDecimals('2.5E-3')).toBe(4);
    expect(countSignificantDecimals('0.00120')).toBe(5);
    expect(countSignificantDecimals('100')).toBe(0);

    expect(formatDecimal(-0, 3)).toBe('0');
    expect(formatDecimal(-0.00001, 2)).toBe('0');
    expect(formatDecimal(0.1 + 0.2, 4)).toBe('0.3');
    expect(formatDecimal(48400.0, 1)).toBe('48400');
  });

  it('defaults majorityEol to CRLF on zero newlines or tie', () => {
    expect(decodeTextFile(new TextEncoder().encode('A=1')).majorityEol).toBe('\r\n');
    expect(decodeTextFile(new TextEncoder().encode('A=1\r\nB=2\n')).majorityEol).toBe('\r\n');
    expect(decodeTextFile(new TextEncoder().encode('A=1\nB=2\n')).majorityEol).toBe('\n');
  });
});
