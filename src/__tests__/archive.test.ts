import { describe, expect, it } from 'vitest';
import { deflateSync } from 'fflate';
import {
  ArchiveError,
  buildExportZip,
  loadDatasetFromFolderTree,
  loadDatasetFromWebkitEntries,
  loadDatasetFromZipBlob,
  type FolderTreeNode,
  type WebkitFileSystemDirectoryEntry,
  type WebkitFileSystemFileEntry,
} from '../core/archive';
import { MAX_ARCHIVE_ENTRIES, parseZipCentralDirectory } from '../core/zipDirectory';
import { craftZipBytes } from './fixtures/zipCrafter';

const enc = new TextEncoder();

function toBlob(bytes: Uint8Array): Blob {
  return new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer]);
}

describe('archive.ts', () => {
  it('never slices or reads a 100 MB parent .kn5 entry outside data/ in a ZIP archive', async () => {
    // Build a virtual 100 MB ZIP where `my_car/model.kn5` occupies [0 .. 100MB)
    // and `my_car/data/car.ini` + `my_car/data.acd` + CD + EOCD sit after 100MB!
    const KN5_VIRTUAL_BYTES = 100 * 1024 * 1024;
    const carBytes = enc.encode('[BASIC]\nTOTALMASS=270\n');
    const acdBytes = enc.encode('dummy');

    // First craft a real small ZIP to copy headers, then shift offsets by 100 MB via a tiny helper:
    // Actually even simpler: craft a real ZIP with 100 KB dummy model.kn5 (or virtualize a 100 MB region)
    // Let's craft a real sparse Blob facade where [kn5DataStart, kn5DataEnd) is 100 MB virtual and throws if sliced!
    const templateZip = craftZipBytes([
      { name: 'my_car/model.kn5', data: new Uint8Array(0), method: 0 },
      { name: 'my_car/data/car.ini', data: carBytes, method: 8 },
      { name: 'my_car/data.acd', data: acdBytes, method: 0 },
    ]);
    // Patch the ZIP in memory to insert a virtual 100 MB gap inside model.kn5's payload!
    const tplCd = await parseZipCentralDirectory(toBlob(templateZip));
    const kn5Cd = tplCd.entries[0];
    const kn5HeaderEnd = 30 + kn5Cd.rawNameBytes.length; // offset 46 where model.kn5 payload starts
    const tailAfterKn5 = templateZip.slice(kn5HeaderEnd);

    // Update shifted offsets in tailAfterKn5 (CD entries 1, 2 and EOCD cdOffset) and model.kn5 sizes
    const kn5Header = templateZip.slice(0, kn5HeaderEnd);
    const kn5Hv = new DataView(kn5Header.buffer);
    kn5Hv.setUint32(18, KN5_VIRTUAL_BYTES, true);
    kn5Hv.setUint32(22, KN5_VIRTUAL_BYTES, true);

    const tailView = new DataView(tailAfterKn5.buffer);
    const tailCdStart = tplCd.cdOffset - kn5HeaderEnd;
    const tailEocdStart = tplCd.eocdOffset - kn5HeaderEnd;
    // Patch CDFH 0 (model.kn5 sizes)
    let p = tailCdStart;
    tailView.setUint32(p + 20, KN5_VIRTUAL_BYTES, true);
    tailView.setUint32(p + 24, KN5_VIRTUAL_BYTES, true);
    p += 46 + tailView.getUint16(p + 28, true) + tailView.getUint16(p + 30, true) + tailView.getUint16(p + 32, true);
    // Patch CDFH 1 (car.ini localHeaderOffset += 100MB)
    tailView.setUint32(p + 42, tailView.getUint32(p + 42, true) + KN5_VIRTUAL_BYTES, true);
    p += 46 + tailView.getUint16(p + 28, true) + tailView.getUint16(p + 30, true) + tailView.getUint16(p + 32, true);
    // Patch CDFH 2 (data.acd localHeaderOffset += 100MB)
    tailView.setUint32(p + 42, tailView.getUint32(p + 42, true) + KN5_VIRTUAL_BYTES, true);
    // Patch EOCD cdOffset += 100MB
    tailView.setUint32(tailEocdStart + 16, tplCd.cdOffset + KN5_VIRTUAL_BYTES, true);

    const totalVirtualSize = kn5HeaderEnd + KN5_VIRTUAL_BYTES + tailAfterKn5.byteLength;
    const forbiddenEnd = kn5HeaderEnd + KN5_VIRTUAL_BYTES;

    const slicedRanges: Array<[number, number]> = [];
    const virtualBlob = {
      size: totalVirtualSize,
      slice(start = 0, end = totalVirtualSize) {
        slicedRanges.push([start, end]);
        if (start < forbiddenEnd && end > 0) {
          throw new Error(`Forbidden slice touched 100MB .kn5 region: [${start}, ${end})`);
        }
        const relStart = start - forbiddenEnd;
        const relEnd = end - forbiddenEnd;
        return toBlob(tailAfterKn5.subarray(relStart, relEnd));
      },
    } as unknown as Blob;

    const ds = await loadDatasetFromZipBlob(virtualBlob, 'my_car.zip');
    expect(ds.files.size).toBe(1);
    expect(ds.files.get('car.ini')?.bytes).toEqual(carBytes);
    expect(ds.hasSiblingDataAcd).toBe(true);
    expect(ds.displayName).toBe('my_car');
    expect(slicedRanges.length).toBeGreaterThan(0);
    expect(slicedRanges.every(([s]) => s >= forbiddenEnd)).toBe(true);
  });

  it('produces identical baseHash between Folder and ZIP (including NFD vs NFC paths) and exports both ZIP layouts', async () => {
    const carBytes = enc.encode('[BASIC]\nTOTALMASS=280\n');
    const noteBytes = enc.encode('hello\n');
    // 'ガ' in NFD is 'カ' + '\u3099', in NFC is '\u30ac'
    const nfdName = 'メ\u30ab\u3099モ.txt';
    const nfcName = nfdName.normalize('NFC');

    const zipBytes = craftZipBytes([
      { name: 'data/car.ini', data: carBytes, method: 8 },
      { name: `data/${nfcName}`, data: noteBytes, method: 0 },
    ]);
    const dsZip = await loadDatasetFromZipBlob(toBlob(zipBytes), 'sample.zip');

    const folderTree: FolderTreeNode[] = [
      {
        kind: 'directory',
        name: 'data',
        readChildren: async () => [
          {
            kind: 'file',
            name: 'car.ini',
            getSize: async () => carBytes.byteLength,
            readBytes: async () => carBytes.slice(),
          },
          {
            kind: 'file',
            name: nfdName,
            getSize: async () => noteBytes.byteLength,
            readBytes: async () => noteBytes.slice(),
          },
        ],
      },
    ];
    const dsFolder = await loadDatasetFromFolderTree(folderTree, 'sample');

    expect(dsFolder.baseHash).toBe(dsZip.baseHash);

    // Export both layouts and inspect CD entry paths
    const withFolder = buildExportZip({
      dataset: dsZip,
      filePatches: { iniValues: {} },
      layout: 'with-data-folder',
    });
    const cdWith = await parseZipCentralDirectory(toBlob(withFolder.bytes));
    expect(cdWith.entries.map((e) => e.decodedName).sort()).toEqual([
      'data/car.ini',
      `data/${nfcName}`,
    ]);

    const flat = buildExportZip({
      dataset: dsZip,
      filePatches: { iniValues: {} },
      layout: 'flat',
    });
    const cdFlat = await parseZipCentralDirectory(toBlob(flat.bytes));
    expect(cdFlat.entries.map((e) => e.decodedName).sort()).toEqual(['car.ini', nfcName]);
  });

  it('rejects Deflate64 (method 9), ZIP bomb overflow, overlapping ranges, LFH mismatch, NotReadableError, and cancellation', async () => {
    // 1. Deflate64
    const def64 = craftZipBytes([
      { name: 'car.ini', data: enc.encode('[BASIC]\n'), method: 9 },
    ]);
    await expect(loadDatasetFromZipBlob(toBlob(def64))).rejects.toThrow(/Deflate64/);

    // 2. ZIP bomb: actual uncompressed data is 20KB, declared uncompressedSize is 100B
    const bombData = new Uint8Array(20 * 1024).fill(0x41);
    const bombZip = craftZipBytes([
      {
        name: 'car.ini',
        data: bombData,
        method: 8,
        rawCompressedOverride: deflateSync(bombData, { level: 9 }),
        declaredUncompressedSize: 100,
      },
    ]);
    await expect(loadDatasetFromZipBlob(toBlob(bombZip))).rejects.toThrow(ArchiveError);

    // 3. LFH filename mismatch vs CD filename
    const lfhMismatch = craftZipBytes([
      {
        name: 'car.ini',
        lfhNameBytes: enc.encode('bad.ini'),
        data: enc.encode('[BASIC]\n'),
        method: 0,
      },
    ]);
    await expect(loadDatasetFromZipBlob(toBlob(lfhMismatch))).rejects.toThrow(ArchiveError);

    // 4. Overlapping physical ranges
    const overlap = craftZipBytes([
      { name: 'car.ini', data: enc.encode('[BASIC]\nTOTALMASS=270\n'), method: 0 },
      {
        name: 'extra.ini',
        data: enc.encode('[BASIC]\nTOTALMASS=270\n'),
        method: 0,
        localHeaderOffsetOverride: 0,
      },
    ]);
    await expect(loadDatasetFromZipBlob(toBlob(overlap))).rejects.toThrow(ArchiveError);

    // 5. NotReadableError
    const unreadableBlob = {
      size: 100,
      slice() {
        return {
          async arrayBuffer() {
            const err = new Error('file moved');
            err.name = 'NotReadableError';
            throw err;
          },
        };
      },
    } as unknown as Blob;
    await expect(loadDatasetFromZipBlob(unreadableBlob)).rejects.toMatchObject({
      code: 'NOT_READABLE',
    });

    // 6. loadGeneration cancellation
    const validZip = craftZipBytes([{ name: 'car.ini', data: enc.encode('[BASIC]\n'), method: 0 }]);
    await expect(
      loadDatasetFromZipBlob(toBlob(validZip), 'car.zip', { isCancelled: () => true })
    ).rejects.toMatchObject({ code: 'CANCELLED' });
  });

  it('aborts early inside wrapWebkitEntry when directory entries exceed MAX_ARCHIVE_ENTRIES', async () => {
    let batchCount = 0;
    const makeFileEntry = (name: string): WebkitFileSystemFileEntry => ({
      isFile: true,
      isDirectory: false,
      name,
      file: (cb) => cb(new File([enc.encode('x')], name)),
    });

    const dataDir: WebkitFileSystemDirectoryEntry = {
      isFile: false,
      isDirectory: true,
      name: 'data',
      createReader: () => ({
        readEntries: (cb) => {
          batchCount += 1;
          if (batchCount > 250) {
            cb([]);
            return;
          }
          const batch: WebkitFileSystemFileEntry[] = [];
          for (let i = 0; i < 100; i++) {
            batch.push(makeFileEntry(`file_${batchCount}_${i}.ini`));
          }
          cb(batch);
        },
      }),
    };

    await expect(loadDatasetFromWebkitEntries([dataDir])).rejects.toMatchObject({
      code: 'LIMIT_EXCEEDED',
    });
    expect(batchCount).toBeLessThanOrEqual(Math.ceil(MAX_ARCHIVE_ENTRIES / 100) + 1);
  });
});
