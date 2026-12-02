import { describe, expect, it } from 'vitest';
import {
  buildNiceTicks,
  computeCgSideViewGeometry,
  computePowerCurveGeometry,
  computeShiftChartGeometry,
  computeWishboneFrontViewGeometry,
} from '../core/chartGeometry';

describe('chartGeometry.ts', () => {
  it('generates nice axis ticks cleanly for normal and degenerate ranges', () => {
    expect(buildNiceTicks(0, 12000, 6).length).toBeGreaterThanOrEqual(4);
    expect(buildNiceTicks(5, 5)).toEqual([0]);
  });

  it('computes CG side-view geometry shifting CG forward as CG_LOCATION increases', () => {
    const g45 = computeCgSideViewGeometry({ wheelbaseM: 1.58, cgLocation: 0.45 });
    const g55 = computeCgSideViewGeometry({ wheelbaseM: 1.58, cgLocation: 0.55 });
    // Front axle is on the LEFT, so higher front weight share -> smaller cgX (closer to frontAxleX)
    expect(g55.cgX).toBeLessThan(g45.cgX);
    expect(g55.frontPct).toBeCloseTo(55, 6);
    expect(g55.rearPct).toBeCloseTo(45, 6);
    expect(g45.wheelbaseMm).toBeCloseTo(1580, 6);
  });

  it('projects DWB 3D pivot coordinates into 2D front view with finite arm angles', () => {
    const wb = computeWishboneFrontViewGeometry({
      carTopFront: [0.22, 0.145, 0.13],
      carTopRear: [0.22, 0.138, -0.13],
      carBottomFront: [0.195, -0.085, 0.14],
      carBottomRear: [0.195, -0.085, -0.14],
      tyreTop: [0.56, 0.125, 0],
      tyreBottom: [0.575, -0.095, 0.015],
      carSteer: [0.2, -0.04, 0.095],
      tyreSteer: [0.555, -0.045, 0.085],
    });
    expect(Number.isFinite(wb.upperArmAngleDeg)).toBe(true);
    expect(Number.isFinite(wb.lowerArmAngleDeg)).toBe(true);
    expect(wb.tyreTop.x).toBeGreaterThan(wb.carTopAvg.x);
    expect(wb.carSteer).not.toBeNull();
  });

  it('computes power curve paths (with optional dashed crank path) and shift chart lines', () => {
    const pc = computePowerCurveGeometry({
      effectiveRows: [
        { rpm: 2000, torqueNm: 26 },
        { rpm: 8000, torqueNm: 50 },
        { rpm: 12000, torqueNm: 42 },
      ],
      crankRows: [
        { rpm: 2000, torqueNm: 30 },
        { rpm: 8000, torqueNm: 58 },
        { rpm: 12000, torqueNm: 48 },
      ],
      limiterRpm: 13000,
    });
    expect(pc.effectiveTorquePath.startsWith('M')).toBe(true);
    expect(pc.effectivePowerPath.startsWith('M')).toBe(true);
    expect(pc.crankTorquePath?.startsWith('M')).toBe(true);
    expect(pc.limiterX).not.toBeNull();

    const sc = computeShiftChartGeometry({
      gearRatios: [
        { gearNumber: 1, ratio: 2.75 },
        { gearNumber: 2, ratio: 2.05 },
        { gearNumber: 3, ratio: 1.62 },
      ],
      finalRatio: 4.35,
      rearTyreRadiusM: 0.232,
      limiterRpm: 13000,
    });
    expect(sc.gearLines).toHaveLength(3);
    expect(sc.gearLines[0].maxSpeedKmh).toBeLessThan(sc.gearLines[2].maxSpeedKmh);
    expect(sc.gearLines[0].upshiftDropLine).not.toBeNull();
    expect(sc.gearLines[2].upshiftDropLine).toBeNull();
  });
});
