import { openAsBlob } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildExportZip, loadDatasetFromZipBlob } from '../core/archive';
import { parseWorkspaceDocuments } from '../core/patchApplier';
import { validateWorkspace } from '../core/validator';

const realZipPath = process.env.LOCAL_REAL_DATA_ZIP;

function toBlob(bytes: Uint8Array): Blob {
  return new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer]);
}

describe.runIf(Boolean(realZipPath))('localRealZip.test.ts (local-only verification)', () => {
  it('achieves 100% byte-identical roundtrip and clean 1-key edit without logging proprietary specs', async () => {
    const blob = await openAsBlob(realZipPath!);
    const ds = await loadDatasetFromZipBlob(blob, 'local_real.zip');
    expect(ds.files.size).toBeGreaterThan(0);

    const docs = parseWorkspaceDocuments(ds);
    const val = validateWorkspace({
      dataset: ds,
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
      filePatches: { iniValues: {} },
    });
    // Base data must NEVER trigger blocking export errors (AC-05-1)
    expect(val.hasBlockingErrors).toBe(false);

    // 1. Unedited 100% byte-identical roundtrip in both layouts
    for (const layout of ['with-data-folder', 'flat'] as const) {
      const exported = buildExportZip({
        dataset: ds,
        filePatches: { iniValues: {} },
        layout,
        parsedInis: docs.parsedInis,
        parsedLut: docs.parsedLut,
      });
      expect(exported.changedFiles).toHaveLength(0);

      const reloaded = await loadDatasetFromZipBlob(toBlob(exported.bytes), exported.fileName);
      expect(reloaded.files.size).toBe(ds.files.size);
      expect(reloaded.baseHash).toBe(ds.baseHash);
      for (const [path, origEntry] of ds.files) {
        const outEntry = reloaded.files.get(path);
        expect(outEntry?.bytes).toEqual(origEntry.bytes);
      }
    }

    // 2. Single-key edit on suspensions.ini -> exact 1-line diff, all other files 100% byte-identical
    const suspDoc = docs.parsedInis.get('suspensions.ini');
    const origSpringSpan = suspDoc?.activeEntries.get('FRONT')?.get('SPRING_RATE');
    expect(origSpringSpan).toBeDefined();

    const editedExport = buildExportZip({
      dataset: ds,
      filePatches: {
        iniValues: {
          'suspensions.ini': { FRONT: { SPRING_RATE: '54321' } },
        },
      },
      layout: 'with-data-folder',
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
    });
    expect(editedExport.changedFiles).toEqual(['suspensions.ini']);

    const reloadedEdited = await loadDatasetFromZipBlob(
      toBlob(editedExport.bytes),
      editedExport.fileName
    );
    for (const [path, origEntry] of ds.files) {
      const outBytes = reloadedEdited.files.get(path)!.bytes;
      if (path !== 'suspensions.ini') {
        expect(outBytes).toEqual(origEntry.bytes);
      } else {
        const eol = suspDoc!.decoded.majorityEol;
        const origLines = new TextDecoder().decode(origEntry.bytes).split(eol);
        const outLines = new TextDecoder().decode(outBytes).split(eol);
        expect(outLines.length).toBe(origLines.length);
        let diffs = 0;
        for (let i = 0; i < origLines.length; i++) {
          if (origLines[i] !== outLines[i]) diffs++;
        }
        expect(diffs).toBe(1);
      }
    }
  });
});
