/**
 * Pure TypeScript SVG chart geometry & scale calculators (zero React/DOM/getBBox/ResizeObserver).
 * Tested directly in Vitest Node environment (`core` project).
 */

import { calcPowerKw, calcPowerPs, calcShiftCurves, calcSpeedKmhAtRpm } from './physics';

export interface Point2D {
  x: number;
  y: number;
}

export interface ChartBounds {
  width: number;
  height: number;
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
}

export function buildNiceTicks(minVal: number, maxVal: number, targetCount = 5): number[] {
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal) || maxVal <= minVal) {
    return [0];
  }
  const span = maxVal - minVal;
  const rawStep = span / Math.max(1, targetCount);
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  const niceNorm = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  const step = niceNorm * mag;

  const start = Math.ceil(minVal / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= maxVal + step * 1e-6 && ticks.length < 20; v += step) {
    ticks.push(Number(v.toFixed(8)));
  }
  return ticks.length > 0 ? ticks : [minVal, maxVal];
}

// =============================================================================
// 1. CG Side View Geometry (BodyTab)
// =============================================================================

export interface CgSideViewGeometry {
  viewWidth: number;
  viewHeight: number;
  groundY: number;
  frontAxleX: number;
  rearAxleX: number;
  wheelRadiusPx: number;
  cgX: number;
  cgY: number;
  frontPct: number;
  rearPct: number;
  wheelbaseMm: number;
  distFromFrontMm: number;
  distFromRearMm: number;
}

export function computeCgSideViewGeometry(params: {
  wheelbaseM: number;
  cgLocation: number; // front weight share 0..1 (higher = closer to front axle)
  frontWheelRadiusM?: number;
  rearWheelRadiusM?: number;
}): CgSideViewGeometry {
  const viewWidth = 520;
  const viewHeight = 190;
  const groundY = 148;
  const wb = Number.isFinite(params.wheelbaseM) && params.wheelbaseM > 0 ? params.wheelbaseM : 1.58;
  const cg = Math.max(0, Math.min(1, Number.isFinite(params.cgLocation) ? params.cgLocation : 0.47));

  // Front axle on LEFT (car facing left), Rear axle on RIGHT
  const maxSpanPx = 300;
  const scalePxPerM = maxSpanPx / Math.max(wb, 1.3);
  const wbPx = Math.min(maxSpanPx, Math.max(180, wb * scalePxPerM));
  const centerX = viewWidth / 2;
  const frontAxleX = centerX - wbPx / 2;
  const rearAxleX = centerX + wbPx / 2;

  const avgR = ((params.frontWheelRadiusM ?? 0.23) + (params.rearWheelRadiusM ?? 0.23)) / 2;
  const wheelRadiusPx = Math.max(22, Math.min(34, avgR * scalePxPerM * 0.72));

  // Front weight share = distance_from_rear / wheelbase => distance_from_front = (1 - cg) * wheelbase
  const cgX = frontAxleX + (1 - cg) * (rearAxleX - frontAxleX);
  const cgY = groundY - wheelRadiusPx - 14;

  const wheelbaseMm = wb * 1000;
  const distFromFrontMm = (1 - cg) * wheelbaseMm;
  const distFromRearMm = cg * wheelbaseMm;

  return {
    viewWidth,
    viewHeight,
    groundY,
    frontAxleX,
    rearAxleX,
    wheelRadiusPx,
    cgX,
    cgY,
    frontPct: cg * 100,
    rearPct: (1 - cg) * 100,
    wheelbaseMm,
    distFromFrontMm,
    distFromRearMm,
  };
}

// =============================================================================
// 2. Double Wishbone 2D Front View Projection (X-Y plane, SuspensionTab)
// =============================================================================

export interface WishboneCoordInput {
  carTopFront: [number, number, number];
  carTopRear: [number, number, number];
  carBottomFront: [number, number, number];
  carBottomRear: [number, number, number];
  tyreTop: [number, number, number];
  tyreBottom: [number, number, number];
  carSteer?: [number, number, number];
  tyreSteer?: [number, number, number];
}

export interface WishboneFrontViewGeometry {
  viewWidth: number;
  viewHeight: number;
  carTopAvg: Point2D;
  carBottomAvg: Point2D;
  tyreTop: Point2D;
  tyreBottom: Point2D;
  carSteer: Point2D | null;
  tyreSteer: Point2D | null;
  instantCenter: Point2D | null;
  upperArmAngleDeg: number;
  lowerArmAngleDeg: number;
}

export function computeWishboneFrontViewGeometry(
  input: WishboneCoordInput
): WishboneFrontViewGeometry {
  const viewWidth = 420;
  const viewHeight = 220;
  const pad = 34;

  const cTopX = (input.carTopFront[0] + input.carTopRear[0]) / 2;
  const cTopY = (input.carTopFront[1] + input.carTopRear[1]) / 2;
  const cBotX = (input.carBottomFront[0] + input.carBottomRear[0]) / 2;
  const cBotY = (input.carBottomFront[1] + input.carBottomRear[1]) / 2;
  const tTopX = input.tyreTop[0];
  const tTopY = input.tyreTop[1];
  const tBotX = input.tyreBottom[0];
  const tBotY = input.tyreBottom[1];

  const worldPts: Array<[number, number]> = [
    [cTopX, cTopY],
    [cBotX, cBotY],
    [tTopX, tTopY],
    [tBotX, tBotY],
  ];
  if (input.carSteer) worldPts.push([input.carSteer[0], input.carSteer[1]]);
  if (input.tyreSteer) worldPts.push([input.tyreSteer[0], input.tyreSteer[1]]);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [wx, wy] of worldPts) {
    if (wx < minX) minX = wx;
    if (wx > maxX) maxX = wx;
    if (wy < minY) minY = wy;
    if (wy > maxY) maxY = wy;
  }

  const spanX = Math.max(maxX - minX, 0.1);
  const spanY = Math.max(maxY - minY, 0.1);
  const availW = viewWidth - pad * 2;
  const availH = viewHeight - pad * 2;
  const scale = Math.min(availW / spanX, availH / spanY);
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  const project = (wx: number, wy: number): Point2D => ({
    x: viewWidth / 2 + (wx - midX) * scale,
    y: viewHeight / 2 - (wy - midY) * scale,
  });

  // 2D intersection of upper and lower control arm lines for front-view instant center
  let instantCenter: Point2D | null = null;
  const dx1 = tTopX - cTopX;
  const dy1 = tTopY - cTopY;
  const dx2 = tBotX - cBotX;
  const dy2 = tBotY - cBotY;
  const denom = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(denom) > 1e-6) {
    const t = ((cBotX - cTopX) * dy2 - (cBotY - cTopY) * dx2) / denom;
    const icX = cTopX + t * dx1;
    const icY = cTopY + t * dy1;
    const p = project(icX, icY);
    if (p.x >= -100 && p.x <= viewWidth + 100 && p.y >= -100 && p.y <= viewHeight + 100) {
      instantCenter = p;
    }
  }

  const upperArmAngleDeg = (Math.atan2(tTopY - cTopY, Math.abs(tTopX - cTopX) || 1e-6) * 180) / Math.PI;
  const lowerArmAngleDeg = (Math.atan2(tBotY - cBotY, Math.abs(tBotX - cBotX) || 1e-6) * 180) / Math.PI;

  return {
    viewWidth,
    viewHeight,
    carTopAvg: project(cTopX, cTopY),
    carBottomAvg: project(cBotX, cBotY),
    tyreTop: project(tTopX, tTopY),
    tyreBottom: project(tBotX, tBotY),
    carSteer: input.carSteer ? project(input.carSteer[0], input.carSteer[1]) : null,
    tyreSteer: input.tyreSteer ? project(input.tyreSteer[0], input.tyreSteer[1]) : null,
    instantCenter,
    upperArmAngleDeg,
    lowerArmAngleDeg,
  };
}

// =============================================================================
// 3. Engine Torque & Power Curve Geometry (PowertrainTab)
// =============================================================================

export interface PowerCurveChartGeometry {
  bounds: ChartBounds;
  maxRpm: number;
  maxTorque: number;
  maxPowerPs: number;
  rpmTicks: number[];
  torqueTicks: number[];
  powerTicks: number[];
  effectiveTorquePath: string;
  effectivePowerPath: string;
  /** Optional dashed crank-input torque polyline when drivetrainLossPct is active */
  crankTorquePath: string | null;
  effectiveTorquePoints: Array<Point2D & { rpm: number; torqueNm: number; powerPs: number; powerKw: number }>;
  limiterX: number | null;
}

export function computePowerCurveGeometry(params: {
  effectiveRows: Array<{ rpm: number; torqueNm: number }>;
  crankRows?: Array<{ rpm: number; torqueNm: number }> | null;
  limiterRpm?: number | null;
}): PowerCurveChartGeometry {
  const bounds: ChartBounds = {
    width: 560,
    height: 250,
    padLeft: 52,
    padRight: 52,
    padTop: 20,
    padBottom: 38,
  };

  const plotW = bounds.width - bounds.padLeft - bounds.padRight;
  const plotH = bounds.height - bounds.padTop - bounds.padBottom;

  const allRows = [...params.effectiveRows, ...(params.crankRows ?? [])];
  let maxRpm = params.limiterRpm && params.limiterRpm > 0 ? params.limiterRpm : 1000;
  let maxTorque = 10;
  let maxPowerPs = 10;

  for (const r of allRows) {
    if (r.rpm > maxRpm) maxRpm = r.rpm;
    if (r.torqueNm > maxTorque) maxTorque = r.torqueNm;
    const ps = calcPowerPs(r.rpm, r.torqueNm);
    if (ps > maxPowerPs) maxPowerPs = ps;
  }

  // Round axes nicely upward
  const niceMaxRpm = Math.ceil(maxRpm / 1000) * 1000;
  const niceMaxTorque = Math.ceil((maxTorque * 1.12) / 10) * 10;
  const niceMaxPowerPs = Math.ceil((maxPowerPs * 1.12) / 10) * 10;

  const xOf = (rpm: number) => bounds.padLeft + (rpm / niceMaxRpm) * plotW;
  const yTorque = (tq: number) => bounds.padTop + plotH - (tq / niceMaxTorque) * plotH;
  const yPower = (ps: number) => bounds.padTop + plotH - (ps / niceMaxPowerPs) * plotH;

  const effectiveTorquePoints = params.effectiveRows.map((r) => {
    const powerKw = calcPowerKw(r.rpm, r.torqueNm);
    const powerPs = calcPowerPs(r.rpm, r.torqueNm);
    return {
      x: xOf(r.rpm),
      y: yTorque(r.torqueNm),
      rpm: r.rpm,
      torqueNm: r.torqueNm,
      powerPs,
      powerKw,
    };
  });

  const effectiveTorquePath = effectiveTorquePoints
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)},${p.y.toFixed(2)}`)
    .join(' ');

  const effectivePowerPath = effectiveTorquePoints
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)},${yPower(p.powerPs).toFixed(2)}`)
    .join(' ');

  const crankTorquePath =
    params.crankRows && params.crankRows.length > 0
      ? params.crankRows
          .map(
            (r, i) =>
              `${i === 0 ? 'M' : 'L'}${xOf(r.rpm).toFixed(2)},${yTorque(r.torqueNm).toFixed(2)}`
          )
          .join(' ')
      : null;

  const limiterX =
    params.limiterRpm && params.limiterRpm > 0 && params.limiterRpm <= niceMaxRpm
      ? xOf(params.limiterRpm)
      : null;

  return {
    bounds,
    maxRpm: niceMaxRpm,
    maxTorque: niceMaxTorque,
    maxPowerPs: niceMaxPowerPs,
    rpmTicks: buildNiceTicks(0, niceMaxRpm, 6),
    torqueTicks: buildNiceTicks(0, niceMaxTorque, 5),
    powerTicks: buildNiceTicks(0, niceMaxPowerPs, 5),
    effectiveTorquePath,
    effectivePowerPath,
    crankTorquePath,
    effectiveTorquePoints,
    limiterX,
  };
}

// =============================================================================
// 4. Speed vs RPM Shift Chart Geometry (PowertrainTab)
// =============================================================================

export interface ShiftChartLine {
  gearNumber: number;
  ratio: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  maxSpeedKmh: number;
  upshiftDropLine: { x1: number; y1: number; x2: number; y2: number; landingRpm: number } | null;
}

export interface ShiftChartGeometry {
  bounds: ChartBounds;
  maxSpeedKmh: number;
  maxRpm: number;
  speedTicks: number[];
  rpmTicks: number[];
  gearLines: ShiftChartLine[];
}

export function computeShiftChartGeometry(params: {
  gearRatios: Array<{ gearNumber: number; ratio: number }>;
  finalRatio: number;
  rearTyreRadiusM: number;
  limiterRpm: number;
  minRpm?: number;
}): ShiftChartGeometry {
  const bounds: ChartBounds = {
    width: 560,
    height: 240,
    padLeft: 54,
    padRight: 24,
    padTop: 20,
    padBottom: 38,
  };
  const plotW = bounds.width - bounds.padLeft - bounds.padRight;
  const plotH = bounds.height - bounds.padTop - bounds.padBottom;

  const shifts = calcShiftCurves({
    gearRatios: params.gearRatios,
    finalRatio: params.finalRatio,
    rearTyreRadiusM: params.rearTyreRadiusM,
    limiterRpm: params.limiterRpm,
  });

  const maxSpeedRaw = shifts.reduce((m, g) => Math.max(m, g.maxSpeedKmh), 60);
  const niceMaxSpeed = Math.ceil((maxSpeedRaw * 1.1) / 20) * 20;
  const niceMaxRpm = Math.ceil((Math.max(params.limiterRpm, 4000) * 1.08) / 1000) * 1000;
  const startRpm = Math.max(0, Math.min(params.minRpm ?? 1500, params.limiterRpm * 0.5));

  const xOfSpeed = (kmh: number) => bounds.padLeft + (kmh / niceMaxSpeed) * plotW;
  const yOfRpm = (rpm: number) => bounds.padTop + plotH - (rpm / niceMaxRpm) * plotH;

  const gearLines: ShiftChartLine[] = shifts.map((s) => {
    const startSpeed = calcSpeedKmhAtRpm(
      startRpm,
      s.ratio,
      params.finalRatio,
      params.rearTyreRadiusM
    );
    const x1 = xOfSpeed(startSpeed);
    const y1 = yOfRpm(startRpm);
    const x2 = xOfSpeed(s.maxSpeedKmh);
    const y2 = yOfRpm(params.limiterRpm);

    const upshiftDropLine =
      s.upshiftLandingRpm !== null
        ? {
            x1: x2,
            y1: y2,
            x2,
            y2: yOfRpm(s.upshiftLandingRpm),
            landingRpm: s.upshiftLandingRpm,
          }
        : null;

    return {
      gearNumber: s.gearNumber,
      ratio: s.ratio,
      x1,
      y1,
      x2,
      y2,
      maxSpeedKmh: s.maxSpeedKmh,
      upshiftDropLine,
    };
  });

  return {
    bounds,
    maxSpeedKmh: niceMaxSpeed,
    maxRpm: niceMaxRpm,
    speedTicks: buildNiceTicks(0, niceMaxSpeed, 6),
    rpmTicks: buildNiceTicks(0, niceMaxRpm, 5),
    gearLines,
  };
}
