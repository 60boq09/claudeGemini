import { describe, expect, it } from 'vitest';
import { countSignificantDecimals, formatDecimal } from '../core/codec';
import {
  calcAxleSuspensionMetrics,
  calcPowerCurveSummary,
  calcShiftCurves,
  coilToWheelRateNPerMm,
  computeSyncedGripValues,
  cuboidToMoi,
  deriveGripSyncState,
  moiToCuboid,
  type GripKeySpec,
} from '../core/physics';

/** Simple deterministic Mulberry32 PRNG */
function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('physics.ts', () => {
  it('converts cuboid <-> MOI accurately and blocks triangle-inequality violations', () => {
    const moi = cuboidToMoi(280, 1.2, 0.6, 2.4);
    expect(moi).not.toBeNull();
    const inv = moiToCuboid(280, moi!.iRoll, moi!.iPitch, moi!.iYaw);
    expect(inv.ok).toBe(true);
    if (inv.ok) {
      expect(inv.w).toBeCloseTo(1.2, 6);
      expect(inv.h).toBeCloseTo(0.6, 6);
      expect(inv.l).toBeCloseTo(2.4, 6);
    }

    // Violates triangle inequality: iRoll >= iPitch + iYaw
    const bad = moiToCuboid(280, 500, 100, 100);
    expect(bad.ok).toBe(false);
  });

  it('calculates coil x MR^2 wheel rate for N/mm and lb/in', () => {
    expect(coilToWheelRateNPerMm(50, 'N/mm', 0.8)).toBeCloseTo(32.0, 6);
    // 250 lb/in ~= 43.7817 N/mm; x 0.7^2 ~= 21.453 N/mm
    expect(coilToWheelRateNPerMm(250, 'lb/in', 0.7)).toBeCloseTo(21.453037, 4);
  });

  it('computes corner sprung mass, ride frequencies, separate bump/rebound zeta, and heave reference', () => {
    const m = calcAxleSuspensionMetrics({
      totalMassKg: 280,
      axleWeightRatio: 0.46,
      hubMassKg: 10,
      wheelSpringRateNPerM: 35000,
      tyreRateNPerM: 105000,
      dampBump: 0,
      dampRebound: 2400,
      heave: {
        springRateNPerM: 14000,
        dampBump: 2200,
        dampRebound: 1600,
      },
    });
    // sprungMass = (280 * 0.46) / 2 - 10 = 64.4 - 10 = 54.4 kg
    expect(m.sprungMassKg).toBeCloseTo(54.4, 6);
    expect(m.cornerFreqSpringHz).toBeCloseTo(Math.sqrt(35000 / 54.4) / (2 * Math.PI), 6);
    const kRide = (35000 * 105000) / (35000 + 105000);
    expect(m.cornerFreqRideHz).toBeCloseTo(Math.sqrt(kRide / 54.4) / (2 * Math.PI), 6);
    expect(m.zetaBump).toBe(0);
    expect(m.zetaRebound).toBeGreaterThan(0.5);
    expect(m.isHeaveDamperSharedBump).toBe(true);
    expect(m.isHeaveDamperSharedRebound).toBe(false);
    expect(m.heaveRef?.effectiveSpringNPerM).toBeCloseTo(42000, 6);
    expect(m.heaveRef?.zetaBump).toBeGreaterThan(0.3);

    // sprungMass <= 0 -> null
    const invalid = calcAxleSuspensionMetrics({
      totalMassKg: 50,
      axleWeightRatio: 0.3,
      hubMassKg: 10,
      wheelSpringRateNPerM: 30000,
      tyreRateNPerM: 100000,
      dampBump: 1000,
      dampRebound: 1000,
    });
    expect(invalid.sprungMassKg).toBeNull();
    expect(invalid.cornerFreqSpringHz).toBeNull();
  });

  it('computes peak power (PS/kW), peak torque, and shift curve landing RPM', () => {
    const summary = calcPowerCurveSummary([
      { x: '6000', y: '50' },
      { x: '10000', y: '60' },
      { x: '12000', y: '52' },
    ]);
    expect(summary.peakTorqueNm).toBe(60);
    expect(summary.peakTorqueRpm).toBe(10000);
    // At 12000 rpm * 52 Nm: kW = 52 * 12000 * 2pi / 60000 = 65.345 kW
    expect(summary.peakPowerRpm).toBe(12000);
    expect(summary.peakPowerKw).toBeCloseTo(65.345127, 4);
    expect(summary.peakPowerPs).toBeCloseTo(65.345127 / 0.73549875, 4);

    const shifts = calcShiftCurves({
      gearRatios: [
        { gearNumber: 1, ratio: 2.8 },
        { gearNumber: 2, ratio: 2.0 },
      ],
      finalRatio: 4.0,
      rearTyreRadiusM: 0.23,
      limiterRpm: 12000,
    });
    expect(shifts).toHaveLength(2);
    expect(shifts[0].upshiftLandingRpm).toBeCloseTo(12000 * (2.0 / 2.8), 6);
    expect(shifts[1].upshiftLandingRpm).toBeNull();
  });

  it('maintains 100% reproducibility-based grip sync across 10,000 seeded PRNG iterations', () => {
    const SEED = 20261202;
    const rng = createPrng(SEED);

    for (let iter = 0; iter < 10_000; iter++) {
      const dec1 = Math.floor(rng() * 7); // 0..6
      const dec2 = Math.floor(rng() * 7);
      const orig1 = Number((0.4 + rng() * 2.5).toFixed(dec1));
      const orig2 = Number((0.4 + rng() * 2.5).toFixed(dec2));
      const origRaw1 = orig1.toFixed(dec1);
      const origRaw2 = orig2.toFixed(dec2);
      const mult = 0.3 + rng() * 2.2; // 0.3..2.5

      const baseSpecs: GripKeySpec[] = [
        {
          key: 'DX_REF',
          origRaw: origRaw1,
          origNum: orig1,
          digits: Math.max(countSignificantDecimals(origRaw1), 4),
          patchRaw: undefined,
        },
        {
          key: 'DX0',
          origRaw: origRaw2,
          origNum: orig2,
          digits: Math.max(countSignificantDecimals(origRaw2), 4),
          patchRaw: undefined,
        },
      ];

      const written = computeSyncedGripValues(baseSpecs, mult);
      const afterSpecs: GripKeySpec[] = baseSpecs.map((s) => ({
        ...s,
        patchRaw: written[s.key] ?? undefined,
      }));
      const state = deriveGripSyncState(afterSpecs);

      if (state.status !== 'synced') {
        throw new Error(
          `Grip sync diverged at seed=${SEED}, iter=${iter}, orig1=${origRaw1}, orig2=${origRaw2}, mult=${mult}, written=${JSON.stringify(written)}`
        );
      }
      expect(state.status).toBe('synced');
    }

    // Manual edit of one key -> diverged; resetting both -> synced at 1.0
    const divergedSpecs: GripKeySpec[] = [
      { key: 'DX_REF', origRaw: '1.7500', origNum: 1.75, digits: 4, patchRaw: '1.95' },
      { key: 'DX0', origRaw: '1.7200', origNum: 1.72, digits: 4, patchRaw: undefined },
    ];
    expect(deriveGripSyncState(divergedSpecs).status).toBe('diverged');

    const resetSpecs = divergedSpecs.map((s) => ({ ...s, patchRaw: undefined }));
    const resetState = deriveGripSyncState(resetSpecs);
    expect(resetState.status).toBe('synced');
    if (resetState.status === 'synced') {
      expect(resetState.mult).toBe(1);
      expect(formatDecimal(resetState.mult, 2)).toBe('1');
    }
  });

  it('rejects negative heave/main dampers from computing heave zeta and guards grip sync against extreme numeric overflow', () => {
    const metrics = calcAxleSuspensionMetrics({
      totalMassKg: 280,
      axleWeightRatio: 0.5,
      hubMassKg: 15,
      wheelSpringRateNPerM: 20000,
      tyreRateNPerM: 100000,
      dampBump: -50,
      dampRebound: 1000,
      heave: {
        springRateNPerM: 10000,
        dampBump: 500,
        dampRebound: -20,
      },
    });
    expect(metrics.heaveRef?.zetaBump).toBeNull();
    expect(metrics.heaveRef?.zetaRebound).toBeNull();

    const extremeSpecs: GripKeySpec[] = [
      { key: 'DX_REF', origRaw: '1e24', origNum: 1e24, digits: 4, patchRaw: undefined },
      { key: 'DX0', origRaw: '1e24', origNum: 1e24, digits: 4, patchRaw: undefined },
    ];
    expect(() => computeSyncedGripValues(extremeSpecs, 100)).not.toThrow();
    expect(computeSyncedGripValues(extremeSpecs, 100)).toEqual({});
    expect(() => deriveGripSyncState([{ ...extremeSpecs[0], patchRaw: '1e25' }])).not.toThrow();
    expect(deriveGripSyncState([{ ...extremeSpecs[0], patchRaw: '1e25' }]).status).toBe('diverged');
  });
});
