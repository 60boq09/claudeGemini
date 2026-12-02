import { describe, expect, it } from 'vitest';
import {
  ArchiveError,
  crc32,
  decodeCp437,
  parseZipCentralDirectory,
  selectDataRootEntries,
} from '../core/zipDirectory';
import { buildInfoZipUnicodeExtra, craftZipBytes } from './fixtures/zipCrafter';

const enc = new TextEncoder();

function toBlob(bytes: Uint8Array): Blob {
  return new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer]);
}

describe('zipDirectory.ts', () => {
  it('computes IEEE 802.3 CRC-32 and decodes CP437 via self-contained 256-entry table', () => {
    expect(crc32(enc.encode('123456789'))).toBe(0xcbf43926);
    expect(decodeCp437(new Uint8Array([0x41, 0x82, 0x9c, 0xf8]))).toBe('Aé£°');
  });

  it('parses standard EOCD with comment, ZIP64 EOCD/Locator/Extra 0x0001, and Extra 0x7075 Unicode path', async () => {
    const legacyRaw = new Uint8Array([0x64, 0x61, 0x74, 0x61, 0x2f, 0x63, 0x61, 0x72, 0x2e, 0x69, 0x6e, 0x69]);
    const zipBytes = craftZipBytes(
      [
        {
          name: legacyRaw,
          gpFlag: 0,
          data: enc.encode('[BASIC]\nTOTALMASS=270\n'),
          forceZip64Extra: true,
          cdExtra: buildInfoZipUnicodeExtra(legacyRaw, '車両/data/car.ini', 1),
        },
      ],
      {
        forceZip64: true,
        comment: enc.encode('ZIP comment trailing'),
      }
    );

    const parsed = await parseZipCentralDirectory(toBlob(zipBytes));
    expect(parsed.entries).toHaveLength(1);
    expect(parsed.entries[0].decodedName).toBe('車両/data/car.ini');
    expect(parsed.entries[0].usedLegacyEncoding).toBe(false);
  });

  it('rejects split ZIPs, corrupted CD boundary, symlinks, and path traversal', async () => {
    const splitBytes = craftZipBytes(
      [{ name: 'car.ini', data: enc.encode('[BASIC]\n') }],
      { diskNum: 1 }
    );
    await expect(parseZipCentralDirectory(toBlob(splitBytes))).rejects.toThrow(ArchiveError);

    const badBoundary = craftZipBytes(
      [{ name: 'car.ini', data: enc.encode('[BASIC]\n') }],
      { corruptCdOffsetDelta: -2 }
    );
    await expect(parseZipCentralDirectory(toBlob(badBoundary))).rejects.toThrow(ArchiveError);

    // Path traversal (ZIP slip)
    expect(() =>
      selectDataRootEntries([
        { rawPath: '../evil.ini', size: 5, isDirectory: false, isSymlink: false, payload: null },
        { rawPath: 'car.ini', size: 5, isDirectory: false, isSymlink: false, payload: null },
      ])
    ).toThrow(ArchiveError);

    // Symlink entry
    expect(() =>
      selectDataRootEntries([
        { rawPath: 'data/car.ini', size: 5, isDirectory: false, isSymlink: false, payload: null },
        { rawPath: 'data/link.ini', size: 5, isDirectory: false, isSymlink: true, payload: null },
      ])
    ).toThrow(ArchiveError);
  });

  it('filters OS junk BEFORE char checks, ignores parent-folder odd chars, detects sibling data.acd and case duplicates', () => {
    const res = selectDataRootEntries([
      // Windows backslash paths + OS junk Icon\r + __MACOSX + parent colon file
      { rawPath: 'my_car\\Icon\r', size: 0, isDirectory: false, isSymlink: false, payload: 'junk1' },
      { rawPath: '__MACOSX/my_car/data/._car.ini', size: 100, isDirectory: false, isSymlink: false, payload: 'junk2' },
      { rawPath: 'my_car/outside:note.txt', size: 10, isDirectory: false, isSymlink: false, payload: 'outside' },
      { rawPath: 'my_car/data.acd', size: 5000, isDirectory: false, isSymlink: false, payload: 'acd' },
      { rawPath: 'my_car\\data\\car.ini', size: 20, isDirectory: false, isSymlink: false, payload: 'car' },
      { rawPath: 'my_car\\data\\power.lut', size: 20, isDirectory: false, isSymlink: false, payload: 'lut1' },
      { rawPath: 'my_car\\data\\POWER.LUT', size: 20, isDirectory: false, isSymlink: false, payload: 'lut2' },
    ]);

    expect(res.dataRootPrefix).toBe('my_car/data/');
    expect(res.hasSiblingDataAcd).toBe(true);
    expect(res.selected.map((s) => s.normalizedPath)).toEqual(['car.ini', 'power.lut', 'POWER.LUT']);
    expect(res.loadWarnings.some((w) => w.messageJa.includes('大文字・小文字'))).toBe(true);

    // Colon inside `data/` MUST be rejected
    expect(() =>
      selectDataRootEntries([
        { rawPath: 'data/car.ini', size: 10, isDirectory: false, isSymlink: false, payload: null },
        { rawPath: 'data/bad:stream.ini', size: 10, isDirectory: false, isSymlink: false, payload: null },
      ])
    ).toThrow(ArchiveError);
  });
});
