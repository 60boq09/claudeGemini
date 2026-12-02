import { describe, expect, it } from 'vitest';
import { createPresetDataset } from '../core/preset';
import { collectGripKeySpecs, deriveGripSyncState } from '../core/physics';
import {
  createInitialWorkspaceState,
  hasAnyPatches,
  workspaceReducer,
} from '../state/workspaceReducer';

describe('workspaceReducer.ts', () => {
  it('preserves dataset and patches intact on LOAD_DATASET_FAILURE (AC-01-2)', async () => {
    const preset = await createPresetDataset();
    let state = createInitialWorkspaceState(preset);
    state = workspaceReducer(state, {
      type: 'SET_INI_SCALAR',
      file: 'car.ini',
      section: 'BASIC',
      key: 'TOTALMASS',
      patchValue: '260',
    });

    const afterFail = workspaceReducer(state, {
      type: 'LOAD_DATASET_FAILURE',
      errorJa: '不正な ZIP です',
    });
    expect(afterFail.loadError).toBe('不正な ZIP です');
    expect(afterFail.dataset.baseHash).toBe(preset.baseHash);
    expect(afterFail.filePatches.iniValues['car.ini']?.BASIC?.TOTALMASS).toBe('260');
  });

  it('handles scalar, vector3, grip sync/reset, and full patch reset cleanly', async () => {
    const preset = await createPresetDataset();
    let state = createInitialWorkspaceState(preset);

    // Vector3 partial edit & cleanup when all null
    state = workspaceReducer(state, {
      type: 'SET_INI_VECTOR3_PART',
      file: 'car.ini',
      section: 'BASIC',
      key: 'INERTIA',
      partIndex: 0,
      patchValue: '1.350',
    });
    expect(state.filePatches.iniValues['car.ini']?.BASIC?.INERTIA).toEqual({
      kind: 'vector3',
      parts: ['1.350', null, null],
    });
    state = workspaceReducer(state, {
      type: 'SET_INI_VECTOR3_PART',
      file: 'car.ini',
      section: 'BASIC',
      key: 'INERTIA',
      partIndex: 0,
      patchValue: null,
    });
    expect(hasAnyPatches(state.filePatches)).toBe(false);

    // Grip multiplier sync & reset
    state = workspaceReducer(state, {
      type: 'APPLY_GRIP_MULTIPLIER',
      section: 'FRONT',
      direction: 'longitudinal',
      multiplier: 1.15,
    });
    const specs = collectGripKeySpecs(
      state.parsedInis.get('tyres.ini'),
      'FRONT',
      'longitudinal',
      state.filePatches.iniValues['tyres.ini']?.FRONT
    );
    const syncState = deriveGripSyncState(specs);
    expect(syncState.status).toBe('synced');
    if (syncState.status === 'synced') {
      expect(syncState.mult).toBeCloseTo(1.15, 3);
    }

    state = workspaceReducer(state, {
      type: 'RESET_GRIP_GROUP',
      section: 'FRONT',
      direction: 'longitudinal',
    });
    expect(hasAnyPatches(state.filePatches)).toBe(false);
  });

  it('purges GEAR_k patches when decreasing COUNT and normalizes gearsOverride when restored', async () => {
    const preset = await createPresetDataset();
    let state = createInitialWorkspaceState(preset);

    // Edit GEAR_6 first, then decrease COUNT from 6 -> 5
    state = workspaceReducer(state, {
      type: 'SET_INI_SCALAR',
      file: 'drivetrain.ini',
      section: 'GEARS',
      key: 'GEAR_6',
      patchValue: '0.980',
    });
    state = workspaceReducer(state, { type: 'SET_GEAR_COUNT', count: 5 });
    expect(state.filePatches.gearsOverride?.count).toBe(5);
    // GEAR_6 patch must be immediately purged (§4.2)
    expect(state.filePatches.iniValues['drivetrain.ini']?.GEARS?.GEAR_6).toBeUndefined();

    // Increase back to 6 -> gearsOverride normalizes to undefined (restoring base GEAR_6)
    state = workspaceReducer(state, { type: 'SET_GEAR_COUNT', count: 6 });
    expect(state.filePatches.gearsOverride).toBeUndefined();

    // Increase to 7 -> addedGears[7] is unentered until value set
    state = workspaceReducer(state, { type: 'SET_GEAR_COUNT', count: 7 });
    expect(state.filePatches.gearsOverride?.count).toBe(7);
    expect(state.filePatches.gearsOverride?.addedGears[7]).toBeUndefined();

    state = workspaceReducer(state, {
      type: 'SET_ADDED_GEAR_VALUE',
      gearNumber: 7,
      value: '0.920',
    });
    expect(state.filePatches.gearsOverride?.addedGears[7]).toBe('0.920');

    // Decrease back to 6 -> addedGears[7] purged & gearsOverride undefined
    state = workspaceReducer(state, { type: 'SET_GEAR_COUNT', count: 6 });
    expect(state.filePatches.gearsOverride).toBeUndefined();
  });

  it('merges rowEdits into reconstructedRows on row add/sort and normalizes drivetrainLossPct', async () => {
    const preset = await createPresetDataset();
    let state = createInitialWorkspaceState(preset);

    // Row-patch edit + drivetrain loss
    state = workspaceReducer(state, {
      type: 'SET_LUT_ROW_CELL',
      rowIndex: 0,
      col: 'y',
      value: '28.0',
    });
    state = workspaceReducer(state, { type: 'SET_LUT_DRIVETRAIN_LOSS', lossPct: 13 });
    expect(state.filePatches.lutEdit?.mode).toBe('row-patch');
    expect(state.filePatches.lutEdit?.rowEdits?.[0]?.y).toBe('28.0');
    expect(state.filePatches.lutEdit?.drivetrainLossPct).toBe(13);

    // Adding a row merges rowEdits into reconstructedRows and preserves drivetrainLossPct
    state = workspaceReducer(state, {
      type: 'ADD_LUT_ROW',
      row: { x: '14000', y: '25.0' },
    });
    expect(state.filePatches.lutEdit?.mode).toBe('reconstruct');
    expect(state.filePatches.lutEdit?.rowEdits).toBeUndefined();
    expect(state.filePatches.lutEdit?.reconstructedRows?.[0].y).toBe('28.0');
    expect(state.filePatches.lutEdit?.drivetrainLossPct).toBe(13);

    // Reset LUT
    state = workspaceReducer(state, { type: 'RESET_LUT' });
    expect(state.filePatches.lutEdit).toBeUndefined();
  });
});
