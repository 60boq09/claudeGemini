import { describe, expect, it } from 'vitest';
import { computeBaseHash, computeFileHash } from '../core/hash';
import { parseWorkspaceDocuments } from '../core/patchApplier';
import { createPresetDataset } from '../core/preset';
import {
  createSnapshotExportJson,
  parseAndEvaluateSnapshotJson,
  serializeSnapshotExportJson,
  stripStoredSnapshotForExport,
} from '../core/snapshot';
import type { CarDataset, DatasetFileEntry, FilePatches, StoredSnapshot } from '../core/types';
import { buildAnonymizedFsaeFiles as createAnonymizedFsaeFiles } from './fixtures/anonymizedFsae';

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
    displayName: 'Snapshot Test',
    baseHash: await computeBaseHash(hashInputs),
    files,
    fileHashes,
    hasSiblingDataAcd: false,
    loadWarnings: [],
  };
}

describe('snapshot.ts', () => {
  it('omits internal id and base file bytes on export and roundtrips vector3 + 200-row LUT cleanly', async () => {
    const dataset = await createPresetDataset();
    const docs = parseWorkspaceDocuments(dataset);

    const rows200 = Array.from({ length: 200 }, (_, i) => ({
      x: String(1000 + i * 60),
      y: String(25 + (i % 35)),
    }));
    const patches: FilePatches = {
      iniValues: {
        'car.ini': {
          BASIC: {
            TOTALMASS: '260',
            INERTIA: { kind: 'vector3', parts: ['1.300', null, '2.500'] },
          },
        },
        'suspensions.ini': {
          FRONT: {
            WBCAR_TOP_FRONT: { kind: 'vector3', parts: ['0.225', '0.150', '0.135'] },
          },
        },
      },
      lutEdit: {
        fileName: 'power.lut',
        mode: 'reconstruct',
        reconstructedRows: rows200,
        drivetrainLossPct: 12,
      },
    };

    const stored: StoredSnapshot = {
      id: 'internal-idb-uuid-1234',
      ...createSnapshotExportJson({
        baseHash: dataset.baseHash,
        fileHashes: dataset.fileHashes,
        name: '200-Row Vector3 Test',
        memo: 'Regression test without depth/key caps',
        filePatches: patches,
      }),
    };

    const exported = stripStoredSnapshotForExport(stored);
    const jsonText = serializeSnapshotExportJson(exported);
    const rawParsed = JSON.parse(jsonText) as Record<string, unknown>;

    // Must have exact 7 keys and NEVER contain `id` or raw base bytes
    expect(Object.keys(rawParsed).sort()).toEqual([
      'baseHash',
      'fileHashes',
      'filePatches',
      'memo',
      'name',
      'schemaVersion',
      'updatedAt',
    ]);
    expect('id' in rawParsed).toBe(false);

    const evaluated = parseAndEvaluateSnapshotJson(jsonText, {
      dataset,
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
    });
    expect(evaluated.ok).toBe(true);
    if (evaluated.ok) {
      expect(evaluated.evaluation.baseHashMatches).toBe(true);
      expect(evaluated.evaluation.inapplicableItems).toHaveLength(0);
      expect(evaluated.evaluation.applicablePatches.lutEdit?.reconstructedRows).toHaveLength(200);
      expect(evaluated.evaluation.requiresDoubleLossGuard).toBe(false);
    }
  });

  it('rejects > 1MB payloads, prototype pollution, unknown schemaVersion, extra top keys, and mixed LUT modes', async () => {
    const dataset = await createPresetDataset();
    const docs = parseWorkspaceDocuments(dataset);
    const ctx = { dataset, parsedInis: docs.parsedInis, parsedLut: docs.parsedLut };

    // > 1 MB
    const oversized = 'x'.repeat(1024 * 1024 + 10);
    expect(parseAndEvaluateSnapshotJson(oversized, ctx).ok).toBe(false);

    // __proto__ injection
    const baseValid = createSnapshotExportJson({
      baseHash: dataset.baseHash,
      fileHashes: dataset.fileHashes,
      name: 'Proto Test',
      memo: '',
      filePatches: { iniValues: {} },
    });
    const protoJson = serializeSnapshotExportJson(baseValid).replace(
      '"iniValues": {}',
      '"iniValues": { "__proto__": { "polluted": { "X": "1" } } }'
    );
    expect(parseAndEvaluateSnapshotJson(protoJson, ctx).ok).toBe(false);

    // schemaVersion: 2
    const v2Json = serializeSnapshotExportJson(baseValid).replace(
      '"schemaVersion": 1',
      '"schemaVersion": 2'
    );
    const v2Res = parseAndEvaluateSnapshotJson(v2Json, ctx);
    expect(v2Res.ok).toBe(false);
    if (!v2Res.ok) {
      expect(v2Res.errorJa).toContain('新しい形式');
    }

    // Extra top-level key (`id`)
    const withId = JSON.stringify({ ...baseValid, id: 'bad' });
    expect(parseAndEvaluateSnapshotJson(withId, ctx).ok).toBe(false);

    // Mixed rowEdits + reconstructedRows
    const mixedLut = JSON.stringify({
      ...baseValid,
      filePatches: {
        iniValues: {},
        lutEdit: {
          fileName: 'power.lut',
          mode: 'row-patch',
          rowEdits: { 0: { y: '30' } },
          reconstructedRows: [{ x: '1000', y: '30' }],
        },
      },
    });
    expect(parseAndEvaluateSnapshotJson(mixedLut, ctx).ok).toBe(false);

    // > 1000 LUT rows
    const tooManyRows = JSON.stringify({
      ...baseValid,
      filePatches: {
        iniValues: {},
        lutEdit: {
          fileName: 'power.lut',
          mode: 'reconstruct',
          reconstructedRows: Array.from({ length: 1001 }, (_, i) => ({
            x: String(i * 10),
            y: '10',
          })),
        },
      },
    });
    expect(parseAndEvaluateSnapshotJson(tooManyRows, ctx).ok).toBe(false);
  });

  it('isolates non-whitelisted keys, mismatched base LUT rowEdits, and activates double-loss guard', async () => {
    const datasetA = await createPresetDataset();
    const datasetB = await buildDataset(createAnonymizedFsaeFiles());
    const docsB = parseWorkspaceDocuments(datasetB);

    // Snapshot created from datasetA with:
    // - valid TOTALMASS
    // - non-whitelisted [HEADER] VERSION and [GEARS] COUNT
    // - GEAR_6 > count (contradictory with gearsOverride.count = 5)
    // - row-patch rowEdits + drivetrainLossPct (on different power.lut hash vs datasetB)
    const snapJson = JSON.stringify({
      schemaVersion: 1,
      baseHash: datasetA.baseHash,
      fileHashes: Object.fromEntries(datasetA.fileHashes),
      name: 'From Car A',
      memo: '',
      updatedAt: '2026-12-02T00:00:00.000Z',
      filePatches: {
        iniValues: {
          'car.ini': {
            HEADER: { VERSION: '99' },
            BASIC: { TOTALMASS: '250' },
          },
          'drivetrain.ini': {
            GEARS: {
              COUNT: '5',
              GEAR_6: '1.05',
            },
          },
        },
        gearsOverride: {
          count: 5,
          addedGears: {},
        },
        lutEdit: {
          fileName: 'power.lut',
          mode: 'row-patch',
          rowEdits: { 0: { y: '30' } },
          drivetrainLossPct: 13,
        },
      },
    });

    const res = parseAndEvaluateSnapshotJson(snapJson, {
      dataset: datasetB,
      parsedInis: docsB.parsedInis,
      parsedLut: docsB.parsedLut,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      const ev = res.evaluation;
      expect(ev.baseHashMatches).toBe(false);
      // Whitelisted TOTALMASS is applicable
      expect(ev.applicablePatches.iniValues['car.ini']?.BASIC?.TOTALMASS).toBe('250');
      // Non-whitelisted HEADER.VERSION and GEARS.COUNT are strictly isolated
      expect(ev.applicablePatches.iniValues['car.ini']?.HEADER).toBeUndefined();
      expect(ev.applicablePatches.iniValues['drivetrain.ini']?.GEARS?.COUNT).toBeUndefined();
      // Contradictory GEAR_6 > 5 is isolated
      expect(ev.applicablePatches.iniValues['drivetrain.ini']?.GEARS?.GEAR_6).toBeUndefined();
      // rowEdits isolated due to mismatched power.lut hash
      expect(
        ev.inapplicableItems.some((item) => item.reasonJa?.includes('rowEdits'))
      ).toBe(true);
      // Double-loss guard activated
      expect(ev.requiresDoubleLossGuard).toBe(true);
      const finalWithoutLoss = ev.buildFinalPatches(false);
      expect(finalWithoutLoss.lutEdit).toBeUndefined();
      const finalWithLoss = ev.buildFinalPatches(true);
      expect(finalWithLoss.lutEdit?.drivetrainLossPct).toBe(13);
    }
  });

  it('normalizes scientific notation & whitespace and isolates out-of-hard-range or fractional-integer values (Opus Audit M3)', async () => {
    const dataset = await createPresetDataset();
    const docs = parseWorkspaceDocuments(dataset);

    const trickyJson = JSON.stringify({
      schemaVersion: 1,
      baseHash: dataset.baseHash,
      fileHashes: Object.fromEntries(dataset.fileHashes),
      name: 'Normalization Check',
      memo: '',
      updatedAt: '2026-12-02T00:00:00.000Z',
      filePatches: {
        iniValues: {
          'car.ini': {
            INFO: { SCREEN_NAME: '  Trimmed Car  ' },
            BASIC: { TOTALMASS: ' 2.8e2 ' },
          },
          'drivetrain.ini': {
            GEARS: { GEAR_R: '1.5' }, // out of hard range (< 0) -> inapplicable!
          },
          'engine.ini': {
            ENGINE_DATA: { LIMITER: '12500.5' }, // fractional on integer -> inapplicable!
          },
        },
      },
    });

    const res = parseAndEvaluateSnapshotJson(trickyJson, {
      dataset,
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.evaluation.applicablePatches.iniValues['car.ini']?.INFO?.SCREEN_NAME).toBe(
        'Trimmed Car'
      );
      expect(res.evaluation.applicablePatches.iniValues['car.ini']?.BASIC?.TOTALMASS).toBe('280');
      expect(res.evaluation.applicablePatches.iniValues['drivetrain.ini']?.GEARS?.GEAR_R).toBeUndefined();
      expect(res.evaluation.applicablePatches.iniValues['engine.ini']?.ENGINE_DATA?.LIMITER).toBeUndefined();
      expect(res.evaluation.inapplicableItems.length).toBe(2);
    }
  });

  it('re-checks hard range after rounding (R-b), skips No-Op equal to base (R-c), isolates all-null vector3, and notes LUT rename in row-patch mode (R-d)', async () => {
    const dataset = await createPresetDataset();
    const docs = parseWorkspaceDocuments(dataset);
    const baseMassRaw = docs.parsedInis.get('car.ini')!.activeEntries.get('BASIC')!.get('TOTALMASS')!.rawValue;

    const snapJson = JSON.stringify({
      schemaVersion: 1,
      baseHash: dataset.baseHash,
      fileHashes: {
        ...Object.fromEntries(dataset.fileHashes),
        'old_power.lut': dataset.fileHashes.get('power.lut')!,
      },
      name: 'Round 2 Checks',
      memo: '',
      updatedAt: '2026-12-02T00:00:00.000Z',
      filePatches: {
        iniValues: {
          'car.ini': {
            // R-c: Numerically identical to base with different formatting -> No-Op skipped!
            BASIC: {
              TOTALMASS: `${baseMassRaw}.00`,
              INERTIA: { kind: 'vector3', parts: [null, null, null] }, // all-null -> inapplicable!
            },
          },
          'suspensions.ini': {
            // R-b: WHEELBASE hardMinExclusive: true (0). 0.00001 rounds to "0" at 4 decimals -> inapplicable!
            BASIC: { WHEELBASE: '0.00001' },
          },
        },
        lutEdit: {
          fileName: 'old_power.lut',
          mode: 'row-patch',
          rowEdits: { 0: { y: '25' } },
          drivetrainLossPct: 10,
        },
      },
    });

    const res = parseAndEvaluateSnapshotJson(snapJson, {
      dataset,
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      const ev = res.evaluation;
      // R-c No-Op skipped (neither in applicablePatches nor in inapplicableItems)
      expect(ev.applicablePatches.iniValues['car.ini']?.BASIC?.TOTALMASS).toBeUndefined();
      expect(ev.inapplicableItems.some((i) => i.target.includes('TOTALMASS'))).toBe(false);
      // R-b rounded-to-0 isolated
      expect(ev.applicablePatches.iniValues['suspensions.ini']?.BASIC?.WHEELBASE).toBeUndefined();
      expect(ev.inapplicableItems.some((i) => i.target.includes('WHEELBASE') && i.reasonJa?.includes('丸め後'))).toBe(true);
      // All-null vector3 isolated instead of silently dropped
      expect(ev.inapplicableItems.some((i) => i.target.includes('INERTIA'))).toBe(true);
      // R-d rename note included in BOTH row-patch & loss-only items
      const lutItems = ev.applicableItems.filter((i) => i.target.includes('power.lut'));
      expect(lutItems.length).toBe(2);
      expect(lutItems.every((i) => i.descriptionJa.includes('old_power.lut → power.lut'))).toBe(true);
    }
  });
});
