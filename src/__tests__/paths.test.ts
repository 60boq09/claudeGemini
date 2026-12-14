import { describe, expect, it } from 'vitest';
import {
  buildDownloadZipFilename,
  compareUtf8Bytes,
  isOsJunkPath,
  normalizeNfcPath,
  sanitizeDownloadBaseName,
  validateArchivePathGlobal,
  validateDataRelativePath,
} from '../core/paths';

describe('paths.ts', () => {
  it('filters OS junk entries including macOS Icon\\r and __MACOSX', () => {
    expect(isOsJunkPath('__MACOSX/data/car.ini')).toBe(true);
    expect(isOsJunkPath('data/Thumbs.db')).toBe(true);
    expect(isOsJunkPath('data/Desktop.ini')).toBe(true);
    expect(isOsJunkPath('data/.DS_Store')).toBe(true);
    expect(isOsJunkPath('car/Icon\r')).toBe(true);
    expect(isOsJunkPath('__MACOSX/._car.ini')).toBe(true);
    expect(isOsJunkPath('data/._car.ini')).toBe(false);
    expect(isOsJunkPath('data/car.ini')).toBe(false);
    expect(isOsJunkPath('-tyres.ini')).toBe(false);
  });

  it('normalizes Windows backslashes and rejects traversal, absolute, drive, control, and ADS paths', () => {
    expect(validateArchivePathGlobal('data\\car.ini')).toEqual({ ok: true, posixPath: 'data/car.ini' });
    expect(validateArchivePathGlobal('../evil.ini').ok).toBe(false);
    expect(validateArchivePathGlobal('data/../car.ini').ok).toBe(false);
    expect(validateArchivePathGlobal('data/./car.ini').ok).toBe(false);
    expect(validateArchivePathGlobal('/etc/passwd').ok).toBe(false);
    expect(validateArchivePathGlobal('C:\\car.ini').ok).toBe(false);
    expect(validateArchivePathGlobal('data//car.ini').ok).toBe(false);

    // Control char & colon rejected inside data root
    expect(validateDataRelativePath('sub/bad:stream.ini').ok).toBe(false);
    expect(validateDataRelativePath('bad\x07.ini').ok).toBe(false);
    expect(validateDataRelativePath('power.lut')).toEqual({ ok: true, posixPath: 'power.lut' });
  });

  it('compares strings by UTF-8 byte order (Unicode code-point order across surrogate pairs)', () => {
    // U+E000 (BMP 0xE000) vs U+10000 (surrogate pair 0xD800 0xDC00):
    // UTF-16 order puts U+10000 BEFORE U+E000; UTF-8 / code-point order puts U+E000 BEFORE U+10000!
    const bmpHigh = '\uE000';
    const astral = String.fromCodePoint(0x10000);
    expect(compareUtf8Bytes(bmpHigh, astral)).toBeLessThan(0);
    expect(compareUtf8Bytes('a.ini', 'b.ini')).toBeLessThan(0);
  });

  it('normalizes NFD to NFC', () => {
    const nfd = 'ホ\u3099.ini'; // NFD 'ボ'
    const nfc = 'ボ.ini';
    expect(normalizeNfcPath(nfd)).toBe(nfc);
  });

  it('sanitizes download filenames safely (reserved names, trailing dots, surrogate-safe 64 CP truncation)', () => {
    expect(sanitizeDownloadBaseName('CON')).toBe('car_CON');
    expect(sanitizeDownloadBaseName('CON.backup')).toBe('car_CON.backup');
    expect(sanitizeDownloadBaseName('aux')).toBe('car_aux');
    expect(sanitizeDownloadBaseName('my/car:v1*? . .')).toBe('my_car_v1__');
    expect(sanitizeDownloadBaseName('   ...  ')).toBe('fsae_data');

    // 70 emoji (each is a surrogate pair = 2 UTF-16 units, 1 code point)
    const emojis = '🏎'.repeat(70);
    const sanitized = sanitizeDownloadBaseName(emojis);
    expect(Array.from(sanitized).length).toBe(64);
    expect(sanitized).toBe('🏎'.repeat(64));

    const zipName = buildDownloadZipFilename('Sample Car', new Date(2026, 11, 2, 5, 9));
    expect(zipName).toBe('Sample Car_20261202_0509.zip');
  });

  it('rejects Windows reserved names and trailing dots or spaces in validateDataRelativePath', () => {
    expect(validateDataRelativePath('CON').ok).toBe(false);
    expect(validateDataRelativePath('nul.ini').ok).toBe(false);
    expect(validateDataRelativePath('sub/COM1.lut').ok).toBe(false);
    expect(validateDataRelativePath('LPT9').ok).toBe(false);
    expect(validateDataRelativePath('car.ini.').ok).toBe(false);
    expect(validateDataRelativePath('car.ini ').ok).toBe(false);
    expect(validateDataRelativePath('sub /car.ini').ok).toBe(false);
  });
});
