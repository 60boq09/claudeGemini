import { describe, expect, it } from 'vitest';
import { buildDiffEntries, buildFilePreviews } from '../core/diff';
import { computeBaseHash, computeFileHash } from '../core/hash';
import { MAX_FORWARD_GEARS } from '../core/iniPatcher';
import { parseWorkspaceDocuments } from '../core/patchApplier';
import type { CarDataset, DatasetFileEntry, FilePatches } from '../core/types';
import { buildAnonymizedFsaeFiles as createAnonymizedFsaeFiles } from './fixtures/anonymizedFsae';
import { buildCp932IniBytes as createCp932IniBytes } from './fixtures/cp932Fixtures';

async function buildDataset(raw: Map<string, Uint8Array>): Promise<CarDataset> {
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
    displayName: 'Diff Test',
    baseHash: await computeBaseHash(hashInputs),
    files,
    fileHashes,
    hasSiblingDataAcd: false,
    loadWarnings: [],
  };
}

describe('diff.ts', () => {
  it('builds structured diffs for INI keys, gear count/lines, LUT row-patch with loss, and LUT reconstruct', async () => {
    const raw = createAnonymizedFsaeFiles();
    const dataset = await buildDataset(raw);
    const docs = parseWorkspaceDocuments(dataset);

    const patchesRow: FilePatches = {
      iniValues: {
        'car.ini': { BASIC: { TOTALMASS: '295' } },
      },
      gearsOverride: {
        count: 5,
        addedGears: {},
      },
      lutEdit: {
        fileName: 'power.lut',
        mode: 'row-patch',
        rowEdits: { 0: { y: '30' } },
        drivetrainLossPct: 10,
      },
    };

    const entries = buildDiffEntries({
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
      filePatches: patchesRow,
    });

    expect(entries.some((e) => e.kind === 'ini-key' && e.key === 'TOTALMASS' && e.afterRaw === '295')).toBe(
      true
    );
    expect(entries.some((e) => e.kind === 'gear-count' && e.beforeCount === 6 && e.afterCount === 5)).toBe(
      true
    );
    expect(entries.some((e) => e.kind === 'gear-line' && e.action === 'deleted' && e.gearNumber === 6)).toBe(
      true
    );
    expect(entries.some((e) => e.kind === 'lut-loss-meta' && e.drivetrainLossPct === 10)).toBe(true);
    expect(entries.some((e) => e.kind === 'lut-row' && e.rowIndex === 0 && e.afterY === '27')).toBe(true);

    // Reconstruct table diff
    const reconEntries = buildDiffEntries({
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
      filePatches: {
        iniValues: {},
        lutEdit: {
          fileName: 'power.lut',
          mode: 'reconstruct',
          reconstructedRows: [
            { x: '1000', y: '25' },
            { x: '12000', y: '50' },
          ],
          drivetrainLossPct: null,
        },
      },
    });
    const tableDiff = reconEntries.find((e) => e.kind === 'lut-reconstruct-table');
    expect(tableDiff).toBeDefined();
    if (tableDiff && tableDiff.kind === 'lut-reconstruct-table') {
      expect(tableDiff.afterRows).toHaveLength(2);
    }

    // Reconstruct with rows identical to original must produce 0 diffs
    const identicalRecon = buildDiffEntries({
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
      filePatches: {
        iniValues: {},
        lutEdit: {
          fileName: 'power.lut',
          mode: 'reconstruct',
          reconstructedRows: docs.parsedLut!.rows.map((r) => ({ x: r.rawX, y: r.rawY })),
          drivetrainLossPct: null,
        },
      },
    });
    expect(identicalRecon).toHaveLength(0);
  });

  it('produces CP932-safe decoded preview text and null previewText for unsupported binary files', async () => {
    const raw = createAnonymizedFsaeFiles();
    raw.set('brakes.ini', createCp932IniBytes());
    // Binary/UTF-16-like file with NUL bytes for engine.ini
    raw.set('engine.ini', new Uint8Array([0xff, 0xfe, 0x5b, 0x00, 0x48, 0x00]));

    const dataset = await buildDataset(raw);
    const docs = parseWorkspaceDocuments(dataset);
    const previews = buildFilePreviews({
      dataset,
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
      filePatches: { iniValues: {} },
    });

    const brakesPreview = previews.find((p) => p.file === 'brakes.ini');
    expect(brakesPreview?.encoding).toBe('shift_jis');
    expect(brakesPreview?.previewText).toContain('表ソートポゾ');
    expect(brakesPreview?.previewText).toContain('能表');

    const enginePreview = previews.find((p) => p.file === 'engine.ini');
    expect(enginePreview?.encoding).toBe('unsupported');
    expect(enginePreview?.previewText).toBeNull();
  });

  it('survives extreme numeric patches, bounds added gear loop to MAX_FORWARD_GEARS, and ignores mismatched lutEdit', async () => {
    const raw = createAnonymizedFsaeFiles();
    const dataset = await buildDataset(raw);
    const docs = parseWorkspaceDocuments(dataset);

    const entries = buildDiffEntries({
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
      filePatches: {
        iniValues: {
          'car.ini': { BASIC: { TOTALMASS: '1e30' } },
        },
        gearsOverride: { count: 99999, addedGears: {} },
        lutEdit: {
          fileName: 'wrong_curve.lut',
          mode: 'row-patch',
          rowEdits: { 0: { y: '50' } },
          drivetrainLossPct: null,
        },
      },
    });

    const massDiff = entries.find((e) => e.kind === 'ini-key' && e.key === 'TOTALMASS');
    expect(massDiff).toBeDefined();

    const gearLineDiffs = entries.filter((e) => e.kind === 'gear-line');
    expect(gearLineDiffs.length).toBeLessThanOrEqual(MAX_FORWARD_GEARS);
    expect(entries.some((e) => e.kind.startsWith('lut-'))).toBe(false);
  });
});
