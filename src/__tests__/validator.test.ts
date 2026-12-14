import { describe, expect, it } from 'vitest';
import { MAX_FORWARD_GEARS } from '../core/iniPatcher';
import { computeBaseHash, computeFileHash } from '../core/hash';
import { parseWorkspaceDocuments } from '../core/patchApplier';
import { validateWorkspace } from '../core/validator';
import type { CarDataset, DatasetFileEntry, FilePatches } from '../core/types';
import { buildAnonymizedFsaeFiles as createAnonymizedFsaeFiles } from './fixtures/anonymizedFsae';
import { buildCp932IniBytes as createCp932IniBytes } from './fixtures/cp932Fixtures';

async function buildDatasetFromMap(rawFiles: Map<string, Uint8Array>): Promise<CarDataset> {
  const files = new Map<string, DatasetFileEntry>();
  const fileHashes = new Map<string, string>();
  const hashInputs: Array<{ normalizedPath: string; bytes: Uint8Array }> = [];
  for (const [k, bytes] of rawFiles) {
    files.set(k, { normalizedPath: k, originalPath: k, bytes });
    fileHashes.set(k, await computeFileHash(bytes));
    hashInputs.push({ normalizedPath: k, bytes });
  }
  return {
    sourceKind: 'zip',
    displayName: 'Test Car',
    baseHash: await computeBaseHash(hashInputs),
    files,
    fileHashes,
    hasSiblingDataAcd: false,
    loadWarnings: [],
  };
}

describe('validator.ts', () => {
  it('separates base-data anomalies (non-blocking) from user-edit errors (blocking)', async () => {
    const raw = createAnonymizedFsaeFiles();
    // Inject base-data anomaly: FUEL > MAX_FUEL in untouched car.ini
    const badCar = new TextDecoder().decode(raw.get('car.ini')!).replace('FUEL=8', 'FUEL=99');
    raw.set('car.ini', new TextEncoder().encode(badCar));

    const dataset = await buildDatasetFromMap(raw);
    const docs = parseWorkspaceDocuments(dataset);

    // Unedited: FUEL > MAX_FUEL is base-data warning only -> export NOT blocked
    const resBase = validateWorkspace({
      dataset,
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
      filePatches: { iniValues: {} },
    });
    expect(resBase.hasBlockingErrors).toBe(false);
    expect(resBase.baseWarnings.some((w) => w.key === 'FUEL')).toBe(true);

    // User edits GEAR_R to +1.0 -> user-edit blocking error
    const resUserErr = validateWorkspace({
      dataset,
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
      filePatches: {
        iniValues: {
          'drivetrain.ini': { GEARS: { GEAR_R: '1' } },
        },
      },
    });
    expect(resUserErr.hasBlockingErrors).toBe(true);
    expect(resUserErr.blockingErrors[0].key).toBe('GEAR_R');

    // Cross-key: editing MAX_FUEL promotes FUEL > MAX_FUEL to blocking error
    const resCross = validateWorkspace({
      dataset,
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
      filePatches: {
        iniValues: {
          'car.ini': { FUEL: { MAX_FUEL: '10' } },
        },
      },
    });
    expect(resCross.hasBlockingErrors).toBe(true);
    expect(resCross.blockingErrors.some((e) => e.key === 'FUEL')).toBe(true);
  });

  it('distinguishes LUT row-patch y-only/loss vs x-edit vs reconstruct for duplicate RPMs', async () => {
    const raw = createAnonymizedFsaeFiles();
    raw.set(
      'power.lut',
      new TextEncoder().encode('2000|30\n4000|45\n4000|46\n8000|55\n')
    );
    const dataset = await buildDatasetFromMap(raw);
    const docs = parseWorkspaceDocuments(dataset);

    // Applying drivetrainLossPct or editing y only must NOT promote pre-existing RPM duplicate to blocking error
    const yOnly = validateWorkspace({
      dataset,
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
      filePatches: {
        iniValues: {},
        lutEdit: {
          fileName: 'power.lut',
          mode: 'row-patch',
          rowEdits: { 1: { y: '50' } },
          drivetrainLossPct: 13,
        },
      },
    });
    expect(yOnly.hasBlockingErrors).toBe(false);
    expect(yOnly.baseWarnings.some((w) => w.messageJa.includes('重複'))).toBe(true);

    // Editing x on a duplicated row -> blocking error
    const xEdit = validateWorkspace({
      dataset,
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
      filePatches: {
        iniValues: {},
        lutEdit: {
          fileName: 'power.lut',
          mode: 'row-patch',
          rowEdits: { 1: { x: '4000' } },
        },
      },
    });
    expect(xEdit.hasBlockingErrors).toBe(true);

    // Reconstruct mode with duplicate RPM -> blocking error even if original had duplicate
    const recon = validateWorkspace({
      dataset,
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
      filePatches: {
        iniValues: {},
        lutEdit: {
          fileName: 'power.lut',
          mode: 'reconstruct',
          reconstructedRows: [
            { x: '2000', y: '30' },
            { x: '4000', y: '45' },
            { x: '4000', y: '46' },
          ],
        },
      },
    });
    expect(recon.hasBlockingErrors).toBe(true);
  });

  it('catches forbidden chars, string comma warnings, unentered added gears, CP932 non-ASCII, and ASCII->non-ASCII', async () => {
    const raw = createAnonymizedFsaeFiles();
    // Replace car.ini with pure-ASCII UTF-8
    raw.set(
      'car.ini',
      new TextEncoder().encode('[INFO]\nSCREEN_NAME=SampleCar\n[BASIC]\nTOTALMASS=270\n')
    );
    // Use CP932 bytes for brakes.ini
    raw.set('brakes.ini', createCp932IniBytes());

    const dataset = await buildDatasetFromMap(raw);
    const docs = parseWorkspaceDocuments(dataset);

    // 1. ASCII -> non-ASCII warning + comma warning on SCREEN_NAME (non-blocking)
    const warnRes = validateWorkspace({
      dataset,
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
      filePatches: {
        iniValues: {
          'car.ini': { INFO: { SCREEN_NAME: '車両,A' } },
        },
      },
    });
    expect(warnRes.hasBlockingErrors).toBe(false);
    expect(warnRes.userWarnings.some((w) => w.messageJa.includes('カンマ'))).toBe(true);
    expect(warnRes.userWarnings.some((w) => w.messageJa.includes('ASCII'))).toBe(true);

    // 2. Forbidden ';' char + unentered added gear -> blocking errors
    const blockPatches: FilePatches = {
      iniValues: {
        'car.ini': { INFO: { SCREEN_NAME: 'Bad;Name' } },
      },
      gearsOverride: {
        count: 7,
        addedGears: {},
      },
    };
    const blockRes = validateWorkspace({
      dataset,
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
      filePatches: blockPatches,
    });
    expect(blockRes.hasBlockingErrors).toBe(true);
    expect(blockRes.blockingErrors.some((e) => e.key === 'SCREEN_NAME')).toBe(true);
    expect(blockRes.blockingErrors.some((e) => e.key === 'GEAR_7')).toBe(true);
  });

  it('checks external .lut references in tyres.ini and engine.ini for missing and case-mismatch files', async () => {
    const raw = createAnonymizedFsaeFiles();
    // Replace tyres.ini WEAR_CURVE with uppercase mismatch and missing PERFORMANCE_CURVE
    const tyresText = new TextDecoder()
      .decode(raw.get('tyres.ini')!)
      .replace('WEAR_CURVE=sample_wear_front.lut', 'WEAR_CURVE=SAMPLE_WEAR_FRONT.LUT')
      .replace('PERFORMANCE_CURVE=sample_tcurve.lut', 'PERFORMANCE_CURVE=missing_curve.lut');
    raw.set('tyres.ini', new TextEncoder().encode(tyresText));

    const dataset = await buildDatasetFromMap(raw);
    const docs = parseWorkspaceDocuments(dataset);
    const res = validateWorkspace({
      dataset,
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
      filePatches: { iniValues: {} },
    });
    expect(res.hasBlockingErrors).toBe(false);
    expect(
      res.baseWarnings.some((w) => w.key === 'WEAR_CURVE' && w.messageJa.includes('大文字・小文字'))
    ).toBe(true);
    expect(
      res.baseWarnings.some(
        (w) => w.key === 'PERFORMANCE_CURVE' && w.messageJa.includes('見つかりません')
      )
    ).toBe(true);
  });

  it('formats hard/soft range validation messages in UI units (e.g. % instead of ratio)', async () => {
    const raw = createAnonymizedFsaeFiles();
    const dataset = await buildDatasetFromMap(raw);
    const docs = parseWorkspaceDocuments(dataset);
    const res = validateWorkspace({
      dataset,
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
      filePatches: {
        iniValues: {
          'suspensions.ini': { BASIC: { CG_LOCATION: '1.5' } },
        },
      },
    });
    const cgErr = res.blockingErrors.find((e) => e.key === 'CG_LOCATION');
    expect(cgErr).toBeDefined();
    expect(cgErr?.messageJa).toContain('100 %');
    expect(cgErr?.messageJa).toContain('150 %');
  });

  it('handles scaled UI values exceeding 1e15 without throwing RangeError', async () => {
    const raw = createAnonymizedFsaeFiles();
    const dataset = await buildDatasetFromMap(raw);
    const docs = parseWorkspaceDocuments(dataset);
    const res = validateWorkspace({
      dataset,
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
      filePatches: {
        iniValues: {
          'suspensions.ini': {
            BASIC: { WHEELBASE: '5e13' },
            FRONT: { ROD_LENGTH: '5e13' },
          },
        },
      },
    });
    const rodErr = res.blockingErrors.find((e) => e.key === 'ROD_LENGTH');
    expect(rodErr).toBeDefined();
    expect(rodErr?.messageJa).toContain('mm');
    const wbWarn = res.userWarnings.find((w) => w.key === 'WHEELBASE');
    expect(wbWarn).toBeDefined();
    expect(wbWarn?.messageJa).toContain('mm');
  });

  it('blocks extreme TOTALMASS (> 5000 kg) while allowing non-FSAE passenger car mass with warning only', async () => {
    const raw = createAnonymizedFsaeFiles();
    const dataset = await buildDatasetFromMap(raw);
    const docs = parseWorkspaceDocuments(dataset);

    const resExtreme = validateWorkspace({
      dataset,
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
      filePatches: { iniValues: { 'car.ini': { BASIC: { TOTALMASS: '9999' } } } },
    });
    expect(resExtreme.hasBlockingErrors).toBe(true);
    expect(resExtreme.blockingErrors.some((e) => e.key === 'TOTALMASS')).toBe(true);

    const resPassenger = validateWorkspace({
      dataset,
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
      filePatches: { iniValues: { 'car.ini': { BASIC: { TOTALMASS: '1200' } } } },
    });
    expect(resPassenger.hasBlockingErrors).toBe(false);
    expect(resPassenger.userWarnings.some((w) => w.key === 'TOTALMASS')).toBe(true);
  });

  it('uses actual gear key and ordinal label (GEAR_2, GEAR_3) in error/warning messages instead of hardcoded GEAR_1', async () => {
    const raw = createAnonymizedFsaeFiles();
    const dataset = await buildDatasetFromMap(raw);
    const docs = parseWorkspaceDocuments(dataset);

    const res = validateWorkspace({
      dataset,
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
      filePatches: {
        iniValues: {
          'drivetrain.ini': {
            GEARS: {
              GEAR_2: '-2.5',
              GEAR_3: '0',
              GEAR_4: '0.2',
            },
          },
        },
      },
    });

    const gear2Err = res.blockingErrors.find((e) => e.key === 'GEAR_2');
    const gear3Err = res.blockingErrors.find((e) => e.key === 'GEAR_3');
    const gear4Warn = res.userWarnings.find((w) => w.key === 'GEAR_4');

    expect(gear2Err).toBeDefined();
    expect(gear2Err?.messageJa).toContain('2 速ギア比 (GEAR_2)');
    expect(gear2Err?.messageJa).not.toContain('GEAR_1');

    expect(gear3Err).toBeDefined();
    expect(gear3Err?.messageJa).toContain('3 速ギア比 (GEAR_3)');
    expect(gear3Err?.messageJa).not.toContain('GEAR_1');

    expect(gear4Warn).toBeDefined();
    expect(gear4Warn?.messageJa).toContain('4 速ギア比 (GEAR_4)');
    expect(gear4Warn?.messageJa).not.toContain('GEAR_1');
  });

  it('caps duplicate key warnings per file, caps excessive gearsOverride COUNT, and errors on mismatched lutEdit fileName', async () => {
    const raw = createAnonymizedFsaeFiles();
    const dupLines = Array.from({ length: 50 }, (_, i) => `DUP_KEY=${i}`).join('\n');
    raw.set('car.ini', new TextEncoder().encode(`[BASIC]\nTOTALMASS=270\n${dupLines}\n`));
    const dataset = await buildDatasetFromMap(raw);
    const docs = parseWorkspaceDocuments(dataset);

    const res = validateWorkspace({
      dataset,
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
      filePatches: {
        iniValues: {},
        gearsOverride: { count: 99999, addedGears: {} },
        lutEdit: { fileName: 'other_nonexistent.lut', mode: 'row-patch', rowEdits: {} },
      },
    });

    const dupWarnings = res.baseWarnings.filter((w) => w.file === 'car.ini' && w.key === 'DUP_KEY');
    expect(dupWarnings).toHaveLength(20);
    expect(
      res.baseWarnings.some((w) => w.file === 'car.ini' && w.messageJa.includes('表示を省略しました'))
    ).toBe(true);

    const countErr = res.blockingErrors.find((e) => e.key === 'COUNT');
    expect(countErr).toBeDefined();
    expect(countErr?.messageJa).toContain(`1〜${Math.min(MAX_FORWARD_GEARS, 8)}`);

    const lutMismatchErr = res.blockingErrors.find((e) => e.file === 'other_nonexistent.lut');
    expect(lutMismatchErr).toBeDefined();
  });
});
