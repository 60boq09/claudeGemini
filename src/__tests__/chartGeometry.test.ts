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

  it('projects DWB 3D pivot coordinates into 2D front view with accurate RC, upright alignment, and non-overlapping labels', () => {
    const overlaps = (
      a: { left: number; top: number; right: number; bottom: number },
      b: { left: number; top: number; right: number; bottom: number }
    ) => !(a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom);

    // 1. Preset FRONT coordinates (AC native hub-relative +X inboard)
    const wbPreset = computeWishboneFrontViewGeometry({
      carTopFront: [0.38, -0.025, 0.13],
      carTopRear: [0.38, -0.025, -0.13],
      carBottomFront: [0.355, -0.135, 0.14],
      carBottomRear: [0.355, -0.135, -0.14],
      tyreTop: [0.05, 0.085, 0],
      tyreBottom: [0.032, -0.108, 0.015],
      carSteer: [0.37, -0.07, 0.095],
      tyreSteer: [0.045, -0.075, 0.085],
      trackM: 1.22,
      tyreRadiusM: 0.228,
      tyreWidthM: 0.185,
      rimRadiusM: 0.135,
    });
    expect(wbPreset.isEstimatedScale).toBe(false);
    expect(Number.isFinite(wbPreset.upperArmAngleDeg)).toBe(true);
    expect(Number.isFinite(wbPreset.lowerArmAngleDeg)).toBe(true);
    expect(wbPreset.tyreTop.x).toBeGreaterThan(wbPreset.carTopAvg.x);
    expect(wbPreset.tyreBottom.x).toBeGreaterThan(wbPreset.tyreTop.x); // kingpin inclination preserved
    expect(Math.hypot(wbPreset.uprightTopCenter.x - wbPreset.tyreTop.x, wbPreset.uprightTopCenter.y - wbPreset.tyreTop.y)).toBeLessThan(1);
    expect(Math.hypot(wbPreset.uprightBottomCenter.x - wbPreset.tyreBottom.x, wbPreset.uprightBottomCenter.y - wbPreset.tyreBottom.y)).toBeLessThan(1);
    expect(wbPreset.instantCenterInView).toBe(true);
    expect(wbPreset.rollCenterHeightMm).toBeCloseTo(39.3, 0);
    expect(wbPreset.rollCenterOutOfView).toBeNull();
    expect(wbPreset.instantCenterLabel).not.toBeNull();
    expect(wbPreset.instantCenterLabel!.x).toBe(14);
    expect(wbPreset.instantCenterLabel!.y).toBe(76);
    const presetTyreBox = {
      left: wbPreset.tyre.leftX,
      right: wbPreset.tyre.rightX,
      top: wbPreset.tyre.topY,
      bottom: wbPreset.tyre.bottomY,
    };
    expect(overlaps(wbPreset.instantCenterLabel!.box, wbPreset.chassisBounds)).toBe(false);
    expect(overlaps(wbPreset.instantCenterLabel!.box, presetTyreBox)).toBe(false);
    expect(wbPreset.carSteer).not.toBeNull();

    // 2. Real AC fixture FRONT coordinates (hub-relative) -> IC in view, non-overlapping label, exact RC
    const wbHub = computeWishboneFrontViewGeometry({
      carTopFront: [0.31, -0.025, 0.15],
      carTopRear: [0.31, -0.025, -0.26],
      carBottomFront: [0.36, -0.13, 0.145],
      carBottomRear: [0.36, -0.13, -0.16],
      tyreTop: [0.07, 0.08, -0.02],
      tyreBottom: [0.04, -0.08, 0.01],
      trackM: 1.18,
      tyreRadiusM: 0.228,
      tyreWidthM: 0.185,
      rimRadiusM: 0.135,
    });
    expect(wbHub.isParallelArms).toBe(false);
    expect(wbHub.instantCenterInView).toBe(true);
    expect(wbHub.rollCenterHeightMm).toBeCloseTo(46.64, 1);
    expect(wbHub.tyreBottom.x).toBeGreaterThan(wbHub.tyreTop.x);
    expect(wbHub.instantCenterLabel).not.toBeNull();
    expect(overlaps(wbHub.instantCenterLabel!.box, wbHub.chassisBounds)).toBe(false);

    // 3. Off-screen IC (outboard convergence) -> flags off-screen & draws bidirectional coral line
    const wbOffscreen = computeWishboneFrontViewGeometry({
      carTopFront: [0.39, 0.145, 0.13],
      carTopRear: [0.39, 0.138, -0.13],
      carBottomFront: [0.415, -0.085, 0.14],
      carBottomRear: [0.415, -0.085, -0.14],
      tyreTop: [0.05, 0.125, 0],
      tyreBottom: [0.035, -0.095, 0.015],
      trackM: 1.22,
      tyreRadiusM: 0.228,
    });
    expect(wbOffscreen.instantCenterInView).toBe(false);
    expect(wbOffscreen.instantCenterOffscreen?.side).toBe('right');
    expect(wbOffscreen.contactToIcLine).not.toBeNull();

    // 4. Parallel horizontal arms -> isParallelArms true, IC null, amber extensions drawn, RC = 0 mm
    const wbParallel = computeWishboneFrontViewGeometry({
      carTopFront: [0.4, 0.1, 0.1],
      carTopRear: [0.4, 0.1, -0.1],
      carBottomFront: [0.4, -0.1, 0.1],
      carBottomRear: [0.4, -0.1, -0.1],
      tyreTop: [0.05, 0.1, 0],
      tyreBottom: [0.05, -0.1, 0],
      trackM: 1.2,
      tyreRadiusM: 0.23,
    });
    expect(wbParallel.isParallelArms).toBe(true);
    expect(wbParallel.instantCenter).toBeNull();
    expect(wbParallel.upperExtensionLine).not.toBeNull();
    expect(wbParallel.lowerExtensionLine).not.toBeNull();
    expect(wbParallel.rollCenterHeightMm).toBeCloseTo(0, 3);

    // 5. Downward-sloping parallel arms (inboard higher than outboard) -> positive RC height
    const wbPositiveRc = computeWishboneFrontViewGeometry({
      carTopFront: [0.4, 0.15, 0.1],
      carTopRear: [0.4, 0.15, -0.1],
      carBottomFront: [0.4, -0.05, 0.1],
      carBottomRear: [0.4, -0.05, -0.1],
      tyreTop: [0.05, 0.1, 0],
      tyreBottom: [0.05, -0.1, 0],
      trackM: 1.2,
      tyreRadiusM: 0.23,
    });
    expect(wbPositiveRc.rollCenterHeightMm).toBeGreaterThan(0);

    // 6. Upward-sloping parallel arms (inboard lower than outboard) -> negative RC height (below ground)
    const wbBelowGround = computeWishboneFrontViewGeometry({
      carTopFront: [0.4, 0.05, 0.1],
      carTopRear: [0.4, 0.05, -0.1],
      carBottomFront: [0.4, -0.15, 0.1],
      carBottomRear: [0.4, -0.15, -0.1],
      tyreTop: [0.05, 0.1, 0],
      tyreBottom: [0.05, -0.1, 0],
      trackM: 1.2,
      tyreRadiusM: 0.23,
    });
    expect(wbBelowGround.rollCenterHeightMm).toBeLessThan(0);

    // 7. Missing track/radius marks scale as estimated
    const wbEstimated = computeWishboneFrontViewGeometry({
      carTopFront: [0.38, -0.025, 0.13],
      carTopRear: [0.38, -0.025, -0.13],
      carBottomFront: [0.355, -0.135, 0.14],
      carBottomRear: [0.355, -0.135, -0.14],
      tyreTop: [0.05, 0.085, 0],
      tyreBottom: [0.032, -0.108, 0.015],
    });
    expect(wbEstimated.isEstimatedScale).toBe(true);
  });

  it('classifies near-parallel arms (< 0.3 deg) as visual parallel while keeping RC height continuous across 0.3 deg', () => {
    const wbNearParallel = computeWishboneFrontViewGeometry({
      carTopFront: [0.38, -0.025, 0.13],
      carTopRear: [0.38, -0.025, -0.13],
      carBottomFront: [0.355, -0.2157, 0.14],
      carBottomRear: [0.355, -0.2157, -0.14],
      tyreTop: [0.05, 0.085, 0],
      tyreBottom: [0.032, -0.108, 0.015],
      trackM: 1.22,
      tyreRadiusM: 0.228,
      tyreWidthM: 0.185,
      rimRadiusM: 0.135,
    });
    expect(wbNearParallel.isParallelArms).toBe(true);
    expect(wbNearParallel.instantCenter).toBeNull();
    expect(wbNearParallel.instantCenterOffscreen).toBeNull();
    expect(wbNearParallel.rollCenterHeightMm).toBeCloseTo(-203.4, 0);
    expect(wbNearParallel.rollCenterOutOfView).toBe('bottom');

    const makeNearParallelCase = (angleDiffDeg: number) => {
      const upperSlope = 0.11 / 0.33;
      const upperAngleRad = Math.atan(upperSlope);
      const lowerSlope = Math.tan(upperAngleRad + (angleDiffDeg * Math.PI) / 180);
      const lowerDx = 0.323;
      const lowerCarY = -0.108 - lowerSlope * lowerDx;
      return computeWishboneFrontViewGeometry({
        carTopFront: [0.38, -0.025, 0.13],
        carTopRear: [0.38, -0.025, -0.13],
        carBottomFront: [0.355, lowerCarY, 0.14],
        carBottomRear: [0.355, lowerCarY, -0.14],
        tyreTop: [0.05, 0.085, 0],
        tyreBottom: [0.032, -0.108, 0.015],
        trackM: 1.22,
        tyreRadiusM: 0.228,
      });
    };
    const wbJustInside = makeNearParallelCase(0.299);
    const wbJustOutside = makeNearParallelCase(0.301);
    expect(wbJustInside.isParallelArms).toBe(true);
    expect(wbJustOutside.isParallelArms).toBe(false);
    expect(wbJustInside.rollCenterHeightMm).not.toBeNull();
    expect(wbJustOutside.rollCenterHeightMm).not.toBeNull();
    expect(
      Math.abs(wbJustInside.rollCenterHeightMm! - wbJustOutside.rollCenterHeightMm!)
    ).toBeLessThan(0.05);
  });

  it('flags top and bottom out-of-view roll centers and keeps in-view below-ground RC unclamped', () => {
    const wbBelowOutOfView = computeWishboneFrontViewGeometry({
      carTopFront: [0.38, 0.15, 0.13],
      carTopRear: [0.38, 0.15, -0.13],
      carBottomFront: [0.355, -0.135, 0.14],
      carBottomRear: [0.355, -0.135, -0.14],
      tyreTop: [0.05, 0.085, 0],
      tyreBottom: [0.032, -0.108, 0.015],
      trackM: 1.22,
      tyreRadiusM: 0.228,
      tyreWidthM: 0.185,
      rimRadiusM: 0.135,
    });
    expect(wbBelowOutOfView.rollCenterHeightMm).toBeCloseTo(-167, 0);
    expect(wbBelowOutOfView.rollCenterOutOfView).toBe('bottom');

    const wbBelowInView = computeWishboneFrontViewGeometry({
      carTopFront: [0.38, -0.025, 0.13],
      carTopRear: [0.38, -0.025, -0.13],
      carBottomFront: [0.355, -0.135, 0.14],
      carBottomRear: [0.355, -0.2157, -0.14],
      tyreTop: [0.05, 0.085, 0],
      tyreBottom: [0.032, -0.108, 0.015],
      trackM: 1.22,
      tyreRadiusM: 0.228,
      tyreWidthM: 0.185,
      rimRadiusM: 0.135,
    });
    expect(wbBelowInView.rollCenterHeightMm).toBeCloseTo(-80, 0);
    expect(wbBelowInView.rollCenterOutOfView).toBeNull();

    const wbTopOutOfView = computeWishboneFrontViewGeometry({
      carTopFront: [0.22, 0.22, 0.1],
      carTopRear: [0.22, 0.22, -0.1],
      carBottomFront: [0.22, 0.02, 0.1],
      carBottomRear: [0.22, 0.02, -0.1],
      tyreTop: [0.05, -0.1, 0],
      tyreBottom: [0.05, -0.3, 0],
      trackM: 1.22,
      tyreRadiusM: 0.228,
    });
    expect(wbTopOutOfView.rollCenterHeightMm).toBeGreaterThan(800);
    expect(wbTopOutOfView.rollCenterOutOfView).toBe('top');
  });

  it('handles degenerate zero-length arms and inverted parallel arms without invalid geometry', () => {
    const wbDegenerate = computeWishboneFrontViewGeometry({
      carTopFront: [0.05, 0.085, 0.13],
      carTopRear: [0.05, 0.085, -0.13],
      carBottomFront: [0.355, -0.135, 0.14],
      carBottomRear: [0.355, -0.135, -0.14],
      tyreTop: [0.05, 0.085, 0],
      tyreBottom: [0.032, -0.108, 0.015],
      trackM: 1.22,
      tyreRadiusM: 0.228,
    });
    expect(wbDegenerate.isParallelArms).toBe(false);
    expect(wbDegenerate.instantCenter).toBeNull();
    expect(wbDegenerate.rollCenter).toBeNull();
    expect(wbDegenerate.rollCenterHeightMm).toBeNull();

    const wbInverted = computeWishboneFrontViewGeometry({
      carTopFront: [0.4, 0.1, 0.1],
      carTopRear: [0.4, 0.1, -0.1],
      carBottomFront: [0.05, -0.1, 0.1],
      carBottomRear: [0.05, -0.1, -0.1],
      tyreTop: [0.05, 0.1, 0],
      tyreBottom: [0.4, -0.101, 0],
      trackM: 1.2,
      tyreRadiusM: 0.23,
    });
    expect(wbInverted.isParallelArms).toBe(true);
    expect(wbInverted.upperExtensionLine).not.toBeNull();
    const invDx = Math.abs(wbInverted.upperExtensionLine!.x2 - wbInverted.upperExtensionLine!.x1);
    const invDy = Math.abs(wbInverted.upperExtensionLine!.y2 - wbInverted.upperExtensionLine!.y1);
    expect(invDx).toBeGreaterThan(20);
    expect(invDy / invDx).toBeLessThan(0.1);
  });

  it('picks top-right IC label when IC is outboard to the right of the tyre so leader avoids chassis and tyre', () => {
    const wbRightIc = computeWishboneFrontViewGeometry({
      carTopFront: [0.38, 0.06, 0.13],
      carTopRear: [0.38, 0.06, -0.13],
      carBottomFront: [0.355, -0.135, 0.14],
      carBottomRear: [0.355, -0.135, -0.14],
      tyreTop: [0.05, 0.01, 0],
      tyreBottom: [0.032, -0.065, 0.015],
      trackM: 1.22,
      tyreRadiusM: 0.228,
    });
    expect(wbRightIc.instantCenterInView).toBe(true);
    expect(wbRightIc.instantCenter!.x).toBeGreaterThan(wbRightIc.tyre.rightX);
    expect(wbRightIc.instantCenterLabel).not.toBeNull();
    expect(wbRightIc.instantCenterLabel!.anchor).toBe('end');
    expect(wbRightIc.instantCenterLabel!.leaderX1).toBeGreaterThan(wbRightIc.tyre.rightX);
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
