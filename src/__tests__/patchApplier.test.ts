import { describe, expect, it } from 'vitest';
import { computeBaseHash, computeFileHash } from '../core/hash';
import { applyFilePatches, parseWorkspaceDocuments } from '../core/patchApplier';
import type { CarDataset, DatasetFileEntry } from '../core/types';
import { buildAnonymizedFsaeFiles as createAnonymizedFsaeFiles } from './fixtures/anonymizedFsae';

async function buildFsaeDataset(): Promise<CarDataset> {
  const raw = createAnonymizedFsaeFiles();
  const files = new Map<string, DatasetFileEntry>();
  const fileHashes = new Map<string, string>();
  const hashInputs: Array<{ normalizedPath: string; bytes: Uint8Array }> = [];
  for (const [k, bytes] of raw) {
    files.set(k, { normalizedPath: k, originalPath: k, bytes });
    fileHashes.set(k, await computeFileHash(bytes));
    hashInputs.push({ normalizedPath: k, bytes });
  }
  return {
    sourceKind: 'zip',
    displayName: 'Anonymized FSAE',
    baseHash: await computeBaseHash(hashInputs),
    files,
    fileHashes,
    hasSiblingDataAcd: false,
    loadWarnings: [],
  };
}

describe('patchApplier.ts', () => {
  it('passes through all 41 files byte-for-byte identically when unedited', async () => {
    const dataset = await buildFsaeDataset();
    const docs = parseWorkspaceDocuments(dataset);
    const applied = applyFilePatches(dataset, { iniValues: {} }, docs);

    expect(applied.changedFiles).toHaveLength(0);
    expect(applied.files.size).toBe(41);
    for (const [path, orig] of dataset.files) {
      const out = applied.files.get(path)!;
      expect(out.changed).toBe(false);
      expect(out.bytes).toEqual(orig.bytes);
    }
  });

  it('patches only the edited file with self-verification while keeping other 40 files untouched', async () => {
    const dataset = await buildFsaeDataset();
    const docs = parseWorkspaceDocuments(dataset);

    const applied = applyFilePatches(
      dataset,
      {
        iniValues: {
          'suspensions.ini': { FRONT: { SPRING_RATE: '42000' } },
        },
        lutEdit: {
          fileName: 'power.lut',
          mode: 'row-patch',
          rowEdits: { 0: { y: '25.5' } },
        },
      },
      docs
    );

    expect(applied.changedFiles.sort()).toEqual(['power.lut', 'suspensions.ini']);
    for (const [path, orig] of dataset.files) {
      const out = applied.files.get(path)!;
      if (path === 'suspensions.ini' || path === 'power.lut') {
        expect(out.changed).toBe(true);
      } else {
        expect(out.changed).toBe(false);
        expect(out.bytes).toEqual(orig.bytes);
      }
    }

    // Confirm exact 1-line diff on suspensions.ini
    const origLines = new TextDecoder().decode(dataset.files.get('suspensions.ini')!.bytes).split('\r\n');
    const outLines = new TextDecoder().decode(applied.files.get('suspensions.ini')!.bytes).split('\r\n');
    expect(outLines.length).toBe(origLines.length);
    let diffCount = 0;
    for (let i = 0; i < origLines.length; i++) {
      if (origLines[i] !== outLines[i]) diffCount++;
    }
    expect(diffCount).toBe(1);
  });
});
