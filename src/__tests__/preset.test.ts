import { describe, expect, it } from 'vitest';
import { applyFilePatches, parseWorkspaceDocuments } from '../core/patchApplier';
import { createPresetDataset } from '../core/preset';
import { runSetupConsistencyCheck } from '../core/setupChecker';
import { validateWorkspace } from '../core/validator';

describe('preset.ts', () => {
  it('builds a clean, deterministic fictional FSAE ICV dataset with zero warnings or errors', async () => {
    const ds1 = await createPresetDataset();
    const ds2 = await createPresetDataset();

    expect(ds1.sourceKind).toBe('preset');
    expect(ds1.baseHash).toMatch(/^[0-9a-f]{64}$/);
    expect(ds1.baseHash).toBe(ds2.baseHash);
    expect(ds1.files.has('car.ini')).toBe(true);
    expect(ds1.files.has('suspensions.ini')).toBe(true);
    expect(ds1.files.has('engine.ini')).toBe(true);
    expect(ds1.files.has('power.lut')).toBe(true);
    expect(ds1.files.has('drivetrain.ini')).toBe(true);
    expect(ds1.files.has('tyres.ini')).toBe(true);
    expect(ds1.files.has('brakes.ini')).toBe(true);
    expect(ds1.files.has('setup.ini')).toBe(true);

    const docs = parseWorkspaceDocuments(ds1);
    const val = validateWorkspace({
      dataset: ds1,
      parsedInis: docs.parsedInis,
      parsedLut: docs.parsedLut,
      filePatches: { iniValues: {} },
    });
    expect(val.hasBlockingErrors).toBe(false);
    expect(val.baseWarnings).toHaveLength(0);

    const setup = runSetupConsistencyCheck({
      dataset: ds1,
      parsedInis: docs.parsedInis,
      filePatches: { iniValues: {} },
    });
    expect(setup.hasSetupIni).toBe(true);
    expect(setup.items).toHaveLength(0);

    // Unedited patch apply is 100% byte-identical
    const applied = applyFilePatches(ds1, { iniValues: {} }, docs);
    expect(applied.changedFiles).toHaveLength(0);
  });
});
