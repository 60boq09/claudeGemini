import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { buildExportZip, loadDatasetFromZipBlob } from '../core/archive';
import { parseWorkspaceDocuments } from '../core/patchApplier';
import { validateWorkspace } from '../core/validator';
import { buildAnonymizedFsaeFiles } from './fixtures/anonymizedFsae';
import { craftZipBytes } from './fixtures/zipCrafter';

function toBlob(bytes: Uint8Array): Blob {
  return new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer]);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

describe('roundtrip.test.ts', () => {
  it('achieves 100% byte-identical roundtrip on all 41 anonymized FSAE files in both ZIP layouts and exact 1-line diff on 1-key edit', async () => {
    const origMap = buildAnonymizedFsaeFiles();
    expect(origMap.size).toBe(41);

    const inputZip = craftZipBytes(
      Array.from(origMap.entries()).map(([name, data]) => ({
        name: `data/${name}`,
        data,
        method: 8,
      }))
    );

    const loaded = await loadDatasetFromZipBlob(toBlob(inputZip), 'sample_fsae.zip');
    expect(loaded.files.size).toBe(41);

    // 1. Unedited roundtrip in BOTH layouts
    for (const layout of ['with-data-folder', 'flat'] as const) {
      const exported = buildExportZip({
        dataset: loaded,
        filePatches: { iniValues: {} },
        layout,
      });
      expect(exported.changedFiles).toHaveLength(0);

      const reloaded = await loadDatasetFromZipBlob(toBlob(exported.bytes), exported.fileName);
      expect(reloaded.files.size).toBe(41);
      expect(reloaded.baseHash).toBe(loaded.baseHash);

      for (const [path, origBytes] of origMap) {
        expect(reloaded.files.get(path)?.bytes).toEqual(origBytes);
      }
    }

    // 2. Single-key edit (suspensions.ini FRONT SPRING_RATE) -> exact 1-line diff, other 40 files byte-identical
    const editedExport = buildExportZip({
      dataset: loaded,
      filePatches: {
        iniValues: {
          'suspensions.ini': { FRONT: { SPRING_RATE: '48500' } },
        },
      },
      layout: 'with-data-folder',
    });
    expect(editedExport.changedFiles).toEqual(['suspensions.ini']);

    const reloadedEdited = await loadDatasetFromZipBlob(
      toBlob(editedExport.bytes),
      editedExport.fileName
    );
    for (const [path, origBytes] of origMap) {
      const outBytes = reloadedEdited.files.get(path)!.bytes;
      if (path !== 'suspensions.ini') {
        expect(outBytes).toEqual(origBytes);
      } else {
        const origLines = new TextDecoder().decode(origBytes).split('\r\n');
        const outLines = new TextDecoder().decode(outBytes).split('\r\n');
        expect(outLines.length).toBe(origLines.length);
        const changedLines: number[] = [];
        for (let i = 0; i < origLines.length; i++) {
          if (origLines[i] !== outLines[i]) changedLines.push(i);
        }
        expect(changedLines).toHaveLength(1);
        expect(outLines[changedLines[0]]).toBe('SPRING_RATE=48500');
      }
    }
  });

  it('meets NFR-04 performance target (< 1000ms local / < 3000ms CI) on 50 files / 1 MB synthesized dataset (median of 3 after 1 warmup)', async () => {
    const baseFiles = buildAnonymizedFsaeFiles();
    const enc = new TextEncoder();
    // Pad up to 50 files totaling ~1 MB
    const extraCount = 50 - baseFiles.size;
    const padChunk = '0|1.0000\n'.repeat(12000); // ~108 KB per file
    for (let i = 0; i < extraCount; i++) {
      baseFiles.set(`extra_aero_${i}.lut`, enc.encode(padChunk));
    }
    let totalBytes = 0;
    for (const b of baseFiles.values()) totalBytes += b.byteLength;
    expect(baseFiles.size).toBe(50);
    expect(totalBytes).toBeGreaterThanOrEqual(950_000);

    const zipBytes = craftZipBytes(
      Array.from(baseFiles.entries()).map(([name, data]) => ({
        name: `data/${name}`,
        data,
        method: 8,
      }))
    );
    const zipBlob = toBlob(zipBytes);

    const runOnce = async () => {
      const t0 = performance.now();
      const ds = await loadDatasetFromZipBlob(zipBlob, 'perf50.zip');
      const t1 = performance.now();

      const docs = parseWorkspaceDocuments(ds);
      const patches = {
        iniValues: {
          'car.ini': { BASIC: { TOTALMASS: '265' } },
          'suspensions.ini': { FRONT: { SPRING_RATE: '39000' } },
        },
      };
      const val = validateWorkspace({
        dataset: ds,
        parsedInis: docs.parsedInis,
        parsedLut: docs.parsedLut,
        filePatches: patches,
      });
      expect(val.hasBlockingErrors).toBe(false);
      const t2 = performance.now();

      const out = buildExportZip({
        dataset: ds,
        filePatches: patches,
        layout: 'with-data-folder',
        parsedInis: docs.parsedInis,
        parsedLut: docs.parsedLut,
      });
      expect(out.bytes.byteLength).toBeGreaterThan(0);
      const t3 = performance.now();

      return { loadMs: t1 - t0, recalcMs: t2 - t1, exportMs: t3 - t2 };
    };

    // 1 warmup run discarded
    await runOnce();

    const loadTimes: number[] = [];
    const recalcTimes: number[] = [];
    const exportTimes: number[] = [];
    for (let i = 0; i < 3; i++) {
      const m = await runOnce();
      loadTimes.push(m.loadMs);
      recalcTimes.push(m.recalcMs);
      exportTimes.push(m.exportMs);
    }

    const limitMs = process.env.CI ? 3000 : 1000;
    expect(median(loadTimes)).toBeLessThan(limitMs);
    expect(median(recalcTimes)).toBeLessThan(limitMs);
    expect(median(exportTimes)).toBeLessThan(limitMs);
  });
});
