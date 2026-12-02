import { describe, expect, it, vi } from 'vitest';
import {
  ArchiveError,
  loadDatasetFromWebkitEntries,
  type WebkitFileSystemDirectoryEntry,
  type WebkitFileSystemEntry,
  type WebkitFileSystemFileEntry,
} from '../core/archive';

const enc = new TextEncoder();

function makeMockFileEntry(
  name: string,
  bytes: Uint8Array,
  fakeSize?: number
): { entry: WebkitFileSystemFileEntry; fileSpy: ReturnType<typeof vi.fn>; abSpy: ReturnType<typeof vi.fn> } {
  const abSpy = vi.fn(async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const mockFile = {
    name,
    size: fakeSize ?? bytes.byteLength,
    arrayBuffer: abSpy,
  } as unknown as File;
  const fileSpy = vi.fn((cb: (f: File) => void) => cb(mockFile));
  const entry: WebkitFileSystemFileEntry = {
    isFile: true,
    isDirectory: false,
    name,
    file: fileSpy,
  };
  return { entry, fileSpy, abSpy };
}

function makeMockDirEntry(
  name: string,
  children: WebkitFileSystemEntry[],
  batchSize = 100
): WebkitFileSystemDirectoryEntry {
  return {
    isFile: false,
    isDirectory: true,
    name,
    createReader() {
      let cursor = 0;
      return {
        readEntries(cb) {
          if (cursor >= children.length) {
            cb([]);
            return;
          }
          const slice = children.slice(cursor, cursor + batchSize);
          cursor += slice.length;
          cb(slice);
        },
      };
    },
  };
}

describe('folderWalk.dom.test.ts', () => {
  it('loops readEntries() past 100-entry Chrome batching and never calls file()/arrayBuffer() on 100MB parent .kn5', async () => {
    const dataChildren: WebkitFileSystemEntry[] = [
      makeMockFileEntry('car.ini', enc.encode('[BASIC]\nTOTALMASS=270\n')).entry,
    ];
    for (let i = 0; i < 134; i++) {
      dataChildren.push(makeMockFileEntry(`extra_${i}.lut`, enc.encode('0|0\n1000|10\n')).entry);
    }

    const hugeKn5 = makeMockFileEntry('model.kn5', new Uint8Array(0), 100 * 1024 * 1024);
    const dataAcd = makeMockFileEntry('data.acd', new Uint8Array(10));

    const rootDir = makeMockDirEntry('my_fsae_car', [
      hugeKn5.entry,
      dataAcd.entry,
      makeMockDirEntry('data', dataChildren, 100),
    ]);

    const ds = await loadDatasetFromWebkitEntries([rootDir]);
    expect(ds.files.size).toBe(135);
    expect(ds.hasSiblingDataAcd).toBe(true);
    expect(ds.displayName).toBe('my_fsae_car');

    // CRITICAL AC-01-3 SPY ASSERTIONS: parent 100 MB .kn5 must NEVER be read!
    expect(hugeKn5.fileSpy).not.toHaveBeenCalled();
    expect(hugeKn5.abSpy).not.toHaveBeenCalled();
    expect(dataAcd.fileSpy).not.toHaveBeenCalled();
  });

  it('rejects folders exceeding depth 16, > 50MB inside data/ before arrayBuffer(), and single data.acd or non-ZIP drops', async () => {
    // 1. Depth > 16
    let deep: WebkitFileSystemEntry = makeMockFileEntry('car.ini', enc.encode('[BASIC]\n')).entry;
    for (let d = 0; d < 18; d++) {
      deep = makeMockDirEntry(`lvl_${d}`, [deep]);
    }
    await expect(loadDatasetFromWebkitEntries([deep])).rejects.toThrow(ArchiveError);

    // 2. > 50 MB inside data/ rejected BEFORE arrayBuffer() is called
    const hugeInside = makeMockFileEntry('big.lut', new Uint8Array(0), 51 * 1024 * 1024);
    const car = makeMockFileEntry('car.ini', enc.encode('[BASIC]\n'));
    const overLimitDir = makeMockDirEntry('data', [car.entry, hugeInside.entry]);
    await expect(loadDatasetFromWebkitEntries([overLimitDir])).rejects.toMatchObject({
      code: 'LIMIT_EXCEEDED',
    });
    expect(hugeInside.abSpy).not.toHaveBeenCalled();

    // 3. Single data.acd drop
    const singleAcd = makeMockFileEntry('data.acd', enc.encode('encrypted')).entry;
    await expect(loadDatasetFromWebkitEntries([singleAcd])).rejects.toMatchObject({
      code: 'DATA_ACD_ONLY',
    });

    // 4. Single non-ZIP file (car.ini alone)
    const singleIni = makeMockFileEntry('car.ini', enc.encode('[BASIC]\n')).entry;
    await expect(loadDatasetFromWebkitEntries([singleIni])).rejects.toMatchObject({
      code: 'SINGLE_NON_ZIP',
    });
  });
});
