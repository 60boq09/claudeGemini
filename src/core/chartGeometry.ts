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
  const viewWidth = 560;
  const viewHeight = 212;
  const groundY = 156;
  const wb = Number.isFinite(params.wheelbaseM) && params.wheelbaseM > 0 ? params.wheelbaseM : 1.58;
  const cg = Math.max(0, Math.min(1, Number.isFinite(params.cgLocation) ? params.cgLocation : 0.47));

  // Front axle on LEFT (car facing left), Rear axle on RIGHT
  const maxSpanPx = 330;
  const scalePxPerM = maxSpanPx / Math.max(wb, 1.3);
  const wbPx = Math.min(maxSpanPx, Math.max(195, wb * scalePxPerM));
  const centerX = viewWidth / 2;
  const frontAxleX = centerX - wbPx / 2;
  const rearAxleX = centerX + wbPx / 2;

  const avgR = ((params.frontWheelRadiusM ?? 0.23) + (params.rearWheelRadiusM ?? 0.23)) / 2;
  const wheelRadiusPx = Math.max(24, Math.min(36, avgR * scalePxPerM * 0.72));

  // Front weight share = distance_from_rear / wheelbase => distance_from_front = (1 - cg) * wheelbase
  const cgX = frontAxleX + (1 - cg) * (rearAxleX - frontAxleX);
  const cgY = groundY - wheelRadiusPx - 16;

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
  /** Track width in meters (from suspensions.ini TRACK). Defaults to 1.22 m (marked estimated). */
  trackM?: number | null;
  /** Tyre outer radius in meters (from tyres.ini RADIUS). Defaults to 0.228 m (marked estimated). */
  tyreRadiusM?: number | null;
  /** Tyre width in meters (from tyres.ini WIDTH). Defaults to 0.185 m. */
  tyreWidthM?: number | null;
  /** Wheel rim radius in meters (from tyres.ini RIM_RADIUS). Defaults to 60% of tyreRadiusM. */
  rimRadiusM?: number | null;
  /**
   * Coordinate convention for X values:
   * - 'ac-hub' (default): Assetto Corsa native suspensions.ini convention (X=0 at wheel hub, +X inboard).
   * - 'centerline': Vehicle-centerline-relative convention (X=0 at centerline, +X outboard).
   */
  coordSystem?: 'ac-hub' | 'centerline';
}

export interface LineSegment2D {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface Rect2D {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface WishboneTyreLayout {
  centerX: number;
  leftX: number;
  rightX: number;
  topY: number;
  bottomY: number;
  wheelLeftX: number;
  wheelRightX: number;
  wheelTopY: number;
  wheelBottomY: number;
  rimWidth: number;
  grooveXs: [number, number, number];
}

export interface WishboneOffscreenMarker {
  x: number;
  y: number;
  side: 'left' | 'right' | 'top' | 'bottom';
}

export interface WishboneLabelPlacement {
  x: number;
  y: number;
  anchor: 'start' | 'middle' | 'end';
  leaderX1: number;
  leaderY1: number;
  leaderX2: number;
  leaderY2: number;
  box: Rect2D;
}

export interface WishboneFrontViewGeometry {
  viewWidth: number;
  viewHeight: number;
  centerlineX: number;
  groundY: number;
  pxPerM: number;
  isEstimatedScale: boolean;
  carTopAvg: Point2D;
  carBottomAvg: Point2D;
  tyreTop: Point2D;
  tyreBottom: Point2D;
  carSteer: Point2D | null;
  tyreSteer: Point2D | null;
  contactPatch: Point2D;
  tyre: WishboneTyreLayout;
  chassisPolygonPoints: string;
  chassisBounds: Rect2D;
  chassisTopY: number;
  chassisLabelX: number;
  chassisLabelY: number;
  uprightTopCenter: Point2D;
  uprightBottomCenter: Point2D;
  uprightPolygonPoints: string;
  isParallelArms: boolean;
  instantCenter: Point2D | null;
  instantCenterInView: boolean;
  instantCenterOffscreen: WishboneOffscreenMarker | null;
  instantCenterLabel: WishboneLabelPlacement | null;
  upperExtensionLine: LineSegment2D | null;
  lowerExtensionLine: LineSegment2D | null;
  contactToIcLine: LineSegment2D | null;
  rollCenter: Point2D | null;
  rollCenterClampedY: number | null;
  rollCenterOutOfView: 'top' | 'bottom' | null;
  rollCenterHeightMm: number | null;
  upperArmAngleDeg: number;
  lowerArmAngleDeg: number;
}

/** Clip a ray starting at (x0, y0) toward (x1, y1) to a viewport rectangle. */
function clipRayToBox(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  stopAtTarget: boolean
): { endX: number; endY: number; hitSide: 'left' | 'right' | 'top' | 'bottom' | null } {
  const dx = x1 - x0;
  const dy = y1 - y0;
  let tBest = stopAtTarget ? 1 : Infinity;
  let hitSide: 'left' | 'right' | 'top' | 'bottom' | null = null;

  const tryHit = (t: number, side: 'left' | 'right' | 'top' | 'bottom') => {
    if (t > 1e-6 && t < tBest) {
      const ix = x0 + t * dx;
      const iy = y0 + t * dy;
      if (ix >= minX - 0.5 && ix <= maxX + 0.5 && iy >= minY - 0.5 && iy <= maxY + 0.5) {
        tBest = t;
        hitSide = side;
      }
    }
  };

  if (Math.abs(dx) > 1e-9) {
    tryHit((minX - x0) / dx, 'left');
    tryHit((maxX - x0) / dx, 'right');
  }
  if (Math.abs(dy) > 1e-9) {
    tryHit((minY - y0) / dy, 'top');
    tryHit((maxY - y0) / dy, 'bottom');
  }

  if (!Number.isFinite(tBest)) {
    return { endX: x1, endY: y1, hitSide: null };
  }
  return {
    endX: x0 + tBest * dx,
    endY: y0 + tBest * dy,
    hitSide,
  };
}

/** Clip an infinite line through (x0, y0) with direction (dx, dy) to a box, returning the full segment inside the box. */
function clipInfiniteLineToBox(
  x0: number,
  y0: number,
  dx: number,
  dy: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number
): LineSegment2D | null {
  const ts: number[] = [];
  if (Math.abs(dx) > 1e-9) {
    for (const xEdge of [minX, maxX]) {
      const t = (xEdge - x0) / dx;
      const y = y0 + t * dy;
      if (y >= minY - 0.5 && y <= maxY + 0.5) ts.push(t);
    }
  }
  if (Math.abs(dy) > 1e-9) {
    for (const yEdge of [minY, maxY]) {
      const t = (yEdge - y0) / dy;
      const x = x0 + t * dx;
      if (x >= minX - 0.5 && x <= maxX + 0.5) ts.push(t);
    }
  }
  if (ts.length < 2) return null;
  const tMin = Math.min(...ts);
  const tMax = Math.max(...ts);
  return {
    x1: x0 + tMin * dx,
    y1: y0 + tMin * dy,
    x2: x0 + tMax * dx,
    y2: y0 + tMax * dy,
  };
}

function rectsOverlap(a: Rect2D, b: Rect2D, pad = 2): boolean {
  return !(
    a.right + pad < b.left ||
    a.left - pad > b.right ||
    a.bottom + pad < b.top ||
    a.top - pad > b.bottom
  );
}

/** Liang-Barsky segment vs axis-aligned rectangle intersection test. */
function segmentIntersectsRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  r: Rect2D
): boolean {
  const dx = x2 - x1;
  const dy = y2 - y1;
  let t0 = 0;
  let t1 = 1;
  const checks: Array<[number, number]> = [
    [-dx, x1 - r.left],
    [dx, r.right - x1],
    [-dy, y1 - r.top],
    [dy, r.bottom - y1],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) <= 1e-9) {
      if (q < 0) return false;
    } else {
      const t = q / p;
      if (p < 0) {
        if (t > t1) return false;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return false;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0 <= t1;
}

/** Choose a non-overlapping position for the in-view "瞬間中心" label among 5 candidates. */
function pickInstantCenterLabel(
  ic: Point2D,
  obstacles: Rect2D[],
  viewWidth: number,
  minY: number,
  groundY: number
): WishboneLabelPlacement {
  const labelW = 58;
  const labelH = 16;

  const candidates: Array<{
    x: number;
    y: number;
    anchor: 'start' | 'middle' | 'end';
    priorityPenalty: number;
  }> = [
    { x: 14, y: 76, anchor: 'start', priorityPenalty: 0 }, // top-left open space (matches target visual)
    {
      x: 14,
      y: Math.max(minY + 18, Math.min(groundY - 12, ic.y - 42)),
      anchor: 'start',
      priorityPenalty: 250,
    },
    {
      x: 14,
      y: Math.max(minY + 18, Math.min(groundY - 10, ic.y + 42)),
      anchor: 'start',
      priorityPenalty: 250,
    },
    { x: viewWidth - 14, y: minY + 14, anchor: 'end', priorityPenalty: 350 },
    { x: 236, y: minY + 14, anchor: 'middle', priorityPenalty: 350 },
  ];

  const icBox: Rect2D = {
    left: ic.x - 8,
    right: ic.x + 8,
    top: ic.y - 8,
    bottom: ic.y + 8,
  };

  let bestPlacement: WishboneLabelPlacement | null = null;
  let bestScore = Infinity;

  for (const cand of candidates) {
    const left =
      cand.anchor === 'start'
        ? cand.x
        : cand.anchor === 'middle'
          ? cand.x - labelW / 2
          : cand.x - labelW;
    const right = left + labelW;
    const box: Rect2D = {
      left,
      right,
      top: cand.y - labelH + 3,
      bottom: cand.y + 3,
    };

    let penalty = 0;
    if (box.left < 6 || box.right > viewWidth - 6 || box.top < minY || box.bottom > groundY - 4) {
      penalty += 5000;
    }
    if (rectsOverlap(box, icBox, 6)) {
      penalty += 4000;
    }
    for (const obs of obstacles) {
      if (rectsOverlap(box, obs, 4)) {
        penalty += 2000;
      }
    }

    const leaderX1 =
      cand.anchor === 'start'
        ? left + labelW * 0.55
        : cand.anchor === 'middle'
          ? cand.x
          : left + labelW * 0.45;
    const leaderY1 = ic.y >= cand.y ? box.bottom + 3 : box.top - 3;
    const vx = ic.x - leaderX1;
    const vy = ic.y - leaderY1;
    const dist = Math.hypot(vx, vy);
    const len = dist || 1;
    const trim = Math.min(6, len * 0.25);
    const leaderX2 = ic.x - (vx / len) * trim;
    const leaderY2 = ic.y - (vy / len) * trim;

    // Penalize leader lines that cut across obstacles (e.g., chassis or tyre)
    for (const obs of obstacles) {
      if (segmentIntersectsRect(leaderX1, leaderY1, leaderX2, leaderY2, obs)) {
        penalty += 1200;
      }
    }

    const score = penalty + cand.priorityPenalty + dist;

    if (score < bestScore) {
      bestScore = score;
      bestPlacement = {
        x: cand.x,
        y: cand.y,
        anchor: cand.anchor,
        leaderX1,
        leaderY1,
        leaderX2,
        leaderY2,
        box,
      };
    }
  }

  return bestPlacement!;
}

export function computeWishboneFrontViewGeometry(
  input: WishboneCoordInput
): WishboneFrontViewGeometry {
  // Compact landscape viewBox matching the target diagram (no wasted top void)
  const viewWidth = 380;
  const viewHeight = 252;
  const centerlineX = 148;
  const groundY = 186;
  const wheelCenterPx = 304;

  const hasValidTrack =
    input.trackM !== null &&
    input.trackM !== undefined &&
    Number.isFinite(input.trackM) &&
    input.trackM > 0.3;
  const hasValidRadius =
    input.tyreRadiusM !== null &&
    input.tyreRadiusM !== undefined &&
    Number.isFinite(input.tyreRadiusM) &&
    input.tyreRadiusM > 0.08;
  const isEstimatedScale = !hasValidTrack || !hasValidRadius;

  const trackM = hasValidTrack ? input.trackM! : 1.22;
  const halfTrackM = trackM / 2;
  const tyreRadiusM = hasValidRadius ? input.tyreRadiusM! : 0.228;
  const tyreWidthM =
    input.tyreWidthM !== null &&
    input.tyreWidthM !== undefined &&
    Number.isFinite(input.tyreWidthM) &&
    input.tyreWidthM > 0.05
      ? input.tyreWidthM
      : 0.185;
  const rimRadiusM =
    input.rimRadiusM !== null &&
    input.rimRadiusM !== undefined &&
    Number.isFinite(input.rimRadiusM) &&
    input.rimRadiusM > 0.04 &&
    input.rimRadiusM < tyreRadiusM * 0.92
      ? input.rimRadiusM
      : tyreRadiusM * 0.6;

  // Raw X/Y averages (front + rear chassis pivots averaged for 2D front view)
  const rawCTopX = (input.carTopFront[0] + input.carTopRear[0]) / 2;
  const rawCTopY = (input.carTopFront[1] + input.carTopRear[1]) / 2;
  const rawCBotX = (input.carBottomFront[0] + input.carBottomRear[0]) / 2;
  const rawCBotY = (input.carBottomFront[1] + input.carBottomRear[1]) / 2;
  const rawTTopX = input.tyreTop[0];
  const rawTTopY = input.tyreTop[1];
  const rawTBotX = input.tyreBottom[0];
  const rawTBotY = input.tyreBottom[1];

  // Fixed coordinate convention (never flips mid-edit):
  // Default 'ac-hub': AC suspensions.ini native left-wheel hub-relative (+X points inboard toward centerline)
  const coordSystem = input.coordSystem ?? 'ac-hub';
  const toCenterX = (rx: number) => (coordSystem === 'ac-hub' ? halfTrackM - rx : rx);
  const toGroundY = (ry: number) => ry + tyreRadiusM;

  // World coordinates in meters: X = 0 at vehicle centerline (+X right/outboard), Y = 0 at ground (+Y up)
  const uInX = toCenterX(rawCTopX);
  const uInY = toGroundY(rawCTopY);
  const lInX = toCenterX(rawCBotX);
  const lInY = toGroundY(rawCBotY);
  const uOutX = toCenterX(rawTTopX);
  const uOutY = toGroundY(rawTTopY);
  const lOutX = toCenterX(rawTBotX);
  const lOutY = toGroundY(rawTBotY);

  // Pure physical contact patch X = halfTrackM (strictly separated from any visual clamping!)
  const contactWorldX = halfTrackM;

  // Isotropic scale from centerline to wheel center, reduced only if tyre/arms would overflow vertically
  const basePxPerM = (wheelCenterPx - centerlineX) / Math.max(contactWorldX, 0.2);
  const maxWorldY = Math.max(tyreRadiusM * 2, uInY + 0.06, uOutY + 0.06, 0.35);
  const maxAvailHeightPx = groundY - 56; // leave clean headroom above tyre for label + top off-screen band
  const pxPerM = Math.min(basePxPerM, maxAvailHeightPx / maxWorldY);

  const project = (wx: number, wy: number): Point2D => ({
    x: centerlineX + wx * pxPerM,
    y: groundY - wy * pxPerM,
  });

  const carTopAvg = project(uInX, uInY);
  const carBottomAvg = project(lInX, lInY);
  const tyreTop = project(uOutX, uOutY);
  const tyreBottom = project(lOutX, lOutY);
  const contactPatch = project(contactWorldX, 0);

  // Tyre & wheel drawn at true physical scale (pxPerM) so ball joints align accurately with rim/upright
  const tyreDiamPx = Math.max(36, tyreRadiusM * 2 * pxPerM);
  const tyreWidthPx = Math.max(28, tyreWidthM * pxPerM);
  const tyreLeftX = contactPatch.x - tyreWidthPx / 2;
  const tyreRightX = contactPatch.x + tyreWidthPx / 2;
  const tyreBottomY = groundY - 1;
  const tyreTopY = tyreBottomY - tyreDiamPx;

  const wheelDiamPx = Math.max(22, Math.min(tyreDiamPx - 12, rimRadiusM * 2 * pxPerM));
  const wheelMidY = (tyreTopY + tyreBottomY) / 2;
  const wheelTopY = wheelMidY - wheelDiamPx / 2;
  const wheelBottomY = wheelMidY + wheelDiamPx / 2;
  const sidewallInset = Math.max(3, Math.min(5, tyreWidthPx * 0.08));
  const wheelLeftX = tyreLeftX + sidewallInset;
  const wheelRightX = tyreRightX - sidewallInset;
  const rimWidth = Math.max(2.5, Math.min(4, tyreWidthPx * 0.075));

  const grooveStep = tyreWidthPx / 6;
  const tyre: WishboneTyreLayout = {
    centerX: contactPatch.x,
    leftX: tyreLeftX,
    rightX: tyreRightX,
    topY: tyreTopY,
    bottomY: tyreBottomY,
    wheelLeftX,
    wheelRightX,
    wheelTopY,
    wheelBottomY,
    rimWidth,
    grooveXs: [contactPatch.x - grooveStep, contactPatch.x, contactPatch.x + grooveStep],
  };

  // Chassis rounded trapezoid symmetric around centerlineX, with right slanted edge passing through U_in / L_in
  const upperPivotY = Math.min(carTopAvg.y, carBottomAvg.y);
  const lowerPivotY = Math.max(carTopAvg.y, carBottomAvg.y);
  const chassisTopY = Math.max(54, Math.min(upperPivotY - 22, groundY - 76));
  const chassisBottomY = Math.min(groundY - 8, Math.max(lowerPivotY + 14, groundY - 14));

  const maxHalfW = Math.max(28, tyreLeftX - centerlineX - 14);
  const uHalfW = Math.max(18, Math.min(maxHalfW, carTopAvg.x - centerlineX));
  const lHalfW = Math.max(18, Math.min(maxHalfW, carBottomAvg.x - centerlineX));

  let topHalfW: number;
  let botHalfW: number;
  const dyPivots = carBottomAvg.y - carTopAvg.y;
  if (Math.abs(dyPivots) > 8) {
    // Extrapolate the slanted line passing through U_in and L_in up to chassisTopY and down to chassisBottomY
    const slopeXPerY = (lHalfW - uHalfW) / dyPivots;
    const rawTopW = uHalfW + slopeXPerY * (chassisTopY - carTopAvg.y);
    const rawBotW = uHalfW + slopeXPerY * (chassisBottomY - carTopAvg.y);
    topHalfW = Math.max(22, Math.min(maxHalfW, rawTopW));
    botHalfW = Math.max(topHalfW + 8, Math.min(maxHalfW, rawBotW));
  } else {
    topHalfW = Math.max(24, Math.min(maxHalfW - 8, uHalfW - 6));
    botHalfW = Math.max(topHalfW + 10, Math.min(maxHalfW, lHalfW + 6));
  }

  const chassisPolygonPoints = [
    `${(centerlineX - topHalfW).toFixed(1)},${chassisTopY.toFixed(1)}`,
    `${(centerlineX + topHalfW).toFixed(1)},${chassisTopY.toFixed(1)}`,
    `${(centerlineX + botHalfW).toFixed(1)},${chassisBottomY.toFixed(1)}`,
    `${(centerlineX - botHalfW).toFixed(1)},${chassisBottomY.toFixed(1)}`,
  ].join(' ');
  const chassisBounds: Rect2D = {
    left: centerlineX - Math.max(topHalfW, botHalfW),
    right: centerlineX + Math.max(topHalfW, botHalfW),
    top: chassisTopY,
    bottom: chassisBottomY,
  };

  // Upright slender tilted bar directly connecting true ball joint coordinates (no horizontal clamping!)
  const kpDx = tyreBottom.x - tyreTop.x;
  const kpDy = tyreBottom.y - tyreTop.y;
  const kpLen = Math.hypot(kpDx, kpDy) || 1;
  const ux = kpDx / kpLen;
  const uy = kpDy / kpLen;
  // Normal perpendicular to kingpin axis
  const nx = -uy;
  const ny = ux;
  const endExtend = 4.5;
  const halfThick = 4;

  const upTopX = tyreTop.x - ux * endExtend;
  const upTopY = tyreTop.y - uy * endExtend;
  const upBotX = tyreBottom.x + ux * endExtend;
  const upBotY = tyreBottom.y + uy * endExtend;

  const uprightPolygonPoints = [
    `${(upTopX - nx * halfThick).toFixed(1)},${(upTopY - ny * halfThick).toFixed(1)}`,
    `${(upTopX + nx * halfThick).toFixed(1)},${(upTopY + ny * halfThick).toFixed(1)}`,
    `${(upBotX + nx * halfThick).toFixed(1)},${(upBotY + ny * halfThick).toFixed(1)}`,
    `${(upBotX - nx * halfThick).toFixed(1)},${(upBotY - ny * halfThick).toFixed(1)}`,
  ].join(' ');

  // 2D intersection of upper arm line (U_in, U_out) and lower arm line (L_in, L_out)
  const dx1 = uOutX - uInX;
  const dy1 = uOutY - uInY;
  const dx2 = lOutX - lInX;
  const dy2 = lOutY - lInY;
  const len1 = Math.hypot(dx1, dy1);
  const len2 = Math.hypot(dx2, dy2);
  const isDegenerateArm = len1 <= 1e-6 || len2 <= 1e-6;
  const denom = dx1 * dy2 - dy1 * dx2;
  // Visual-only parallel threshold (0.3 deg). Physical RC height is computed via exact homogeneous
  // line intersection below so RC stays completely continuous across the 0.3 deg boundary.
  const PARALLEL_SIN_THRESHOLD = Math.sin((0.3 * Math.PI) / 180);
  const isParallelArms =
    !isDegenerateArm &&
    (Math.abs(denom) <= 1e-12 || Math.abs(denom) / (len1 * len2) < PARALLEL_SIN_THRESHOLD);

  // Clip viewport below the dedicated top banner band (y >= 26)
  const clipMinX = 10;
  const clipMaxX = viewWidth - 10;
  const clipMinY = 26;
  const clipMaxY = viewHeight - 10;

  let instantCenter: Point2D | null = null;
  let instantCenterInView = false;
  let instantCenterOffscreen: WishboneOffscreenMarker | null = null;
  let instantCenterLabel: WishboneLabelPlacement | null = null;
  let upperExtensionLine: LineSegment2D | null = null;
  let lowerExtensionLine: LineSegment2D | null = null;
  let contactToIcLine: LineSegment2D | null = null;
  let rollCenter: Point2D | null = null;
  let rollCenterHeightMm: number | null = null;

  if (!isDegenerateArm) {
    // Exact homogeneous intersection IC_h = L1 x L2 = (icWx, icWy, icWw)
    // Remains exact and numerically continuous all the way through exact parallelism (icWw = 0).
    const a1 = -dy1;
    const b1 = dx1;
    const c1 = dy1 * uInX - dx1 * uInY;
    const a2 = -dy2;
    const b2 = dx2;
    const c2 = dy2 * lInX - dx2 * lInY;
    const icWx = b1 * c2 - b2 * c1;
    const icWy = c1 * a2 - c2 * a1;
    const icWw = a1 * b2 - a2 * b1;

    // Pure physical Roll Center = intersection of line (C, IC) with centerline (X = 0)
    const rcDenom = icWx - contactWorldX * icWw;
    if (Math.abs(rcDenom) > 1e-12) {
      const rcWorldY = (-contactWorldX * icWy) / rcDenom;
      if (Number.isFinite(rcWorldY)) {
        rollCenterHeightMm = rcWorldY * 1000;
        rollCenter = project(0, rcWorldY);
      }
    }

    if (!isParallelArms) {
      const icWorldX = icWx / icWw;
      const icWorldY = icWy / icWw;
      const icPx = project(icWorldX, icWorldY);
      instantCenter = icPx;

      instantCenterInView =
        icPx.x >= clipMinX && icPx.x <= clipMaxX && icPx.y >= clipMinY && icPx.y <= clipMaxY;

      // Extension lines from chassis pivots (or ball joints if IC is outboard) toward IC
      const upperStart = icPx.x < carTopAvg.x ? carTopAvg : tyreTop;
      const lowerStart = icPx.x < carBottomAvg.x ? carBottomAvg : tyreBottom;

      if (instantCenterInView) {
        upperExtensionLine = { x1: upperStart.x, y1: upperStart.y, x2: icPx.x, y2: icPx.y };
        lowerExtensionLine = { x1: lowerStart.x, y1: lowerStart.y, x2: icPx.x, y2: icPx.y };

        // Draw coral line spanning all 3 collinear points (C, IC, RC) clipped cleanly to viewport
        if (rollCenter) {
          const lineDirX = icPx.x - contactPatch.x;
          const lineDirY = icPx.y - contactPatch.y;
          const lineLen2 = lineDirX * lineDirX + lineDirY * lineDirY;
          if (lineLen2 > 1e-6) {
            const tC = 0;
            const tIc = 1;
            const tRc =
              ((rollCenter.x - contactPatch.x) * lineDirX +
                (rollCenter.y - contactPatch.y) * lineDirY) /
              lineLen2;
            const tMin = Math.min(tC, tIc, tRc);
            const tMax = Math.max(tC, tIc, tRc);
            const pA = { x: contactPatch.x + tMin * lineDirX, y: contactPatch.y + tMin * lineDirY };
            const pB = { x: contactPatch.x + tMax * lineDirX, y: contactPatch.y + tMax * lineDirY };
            const clipA = clipRayToBox(
              contactPatch.x,
              contactPatch.y,
              pA.x,
              pA.y,
              clipMinX,
              clipMaxX,
              clipMinY,
              clipMaxY,
              true
            );
            const clipB = clipRayToBox(
              contactPatch.x,
              contactPatch.y,
              pB.x,
              pB.y,
              clipMinX,
              clipMaxX,
              clipMinY,
              clipMaxY,
              true
            );
            contactToIcLine = {
              x1: clipA.endX,
              y1: clipA.endY,
              x2: clipB.endX,
              y2: clipB.endY,
            };
          }
        } else {
          contactToIcLine = { x1: contactPatch.x, y1: contactPatch.y, x2: icPx.x, y2: icPx.y };
        }

        const tyreBox: Rect2D = {
          left: tyreLeftX - 4,
          right: tyreRightX + 4,
          top: tyreTopY - 20,
          bottom: tyreBottomY + 4,
        };
        const centerlineLabelBox: Rect2D = {
          left: centerlineX - 28,
          right: centerlineX + 28,
          top: 24,
          bottom: 48,
        };
        instantCenterLabel = pickInstantCenterLabel(
          icPx,
          [chassisBounds, tyreBox, centerlineLabelBox],
          viewWidth,
          clipMinY,
          groundY
        );
      } else {
        const upClip = clipRayToBox(
          upperStart.x,
          upperStart.y,
          icPx.x,
          icPx.y,
          clipMinX,
          clipMaxX,
          clipMinY,
          clipMaxY,
          false
        );
        const loClip = clipRayToBox(
          lowerStart.x,
          lowerStart.y,
          icPx.x,
          icPx.y,
          clipMinX,
          clipMaxX,
          clipMinY,
          clipMaxY,
          false
        );
        upperExtensionLine = { x1: upperStart.x, y1: upperStart.y, x2: upClip.endX, y2: upClip.endY };
        lowerExtensionLine = { x1: lowerStart.x, y1: lowerStart.y, x2: loClip.endX, y2: loClip.endY };

        // Coral line spans both ways along the line (C, IC): from IC-side viewport edge through C to RC
        const towardIc = clipRayToBox(
          contactPatch.x,
          contactPatch.y,
          icPx.x,
          icPx.y,
          clipMinX,
          clipMaxX,
          clipMinY,
          clipMaxY,
          false
        );
        if (rollCenter) {
          const towardRc = clipRayToBox(
            contactPatch.x,
            contactPatch.y,
            rollCenter.x,
            rollCenter.y,
            clipMinX,
            clipMaxX,
            clipMinY,
            clipMaxY,
            true
          );
          // Check if RC and IC are on opposite sides of C; if same side, stop at the farther clipped point
          const dot =
            (icPx.x - contactPatch.x) * (rollCenter.x - contactPatch.x) +
            (icPx.y - contactPatch.y) * (rollCenter.y - contactPatch.y);
          if (dot < 0) {
            contactToIcLine = {
              x1: towardIc.endX,
              y1: towardIc.endY,
              x2: towardRc.endX,
              y2: towardRc.endY,
            };
          } else {
            contactToIcLine = {
              x1: contactPatch.x,
              y1: contactPatch.y,
              x2: towardIc.endX,
              y2: towardIc.endY,
            };
          }
        } else {
          contactToIcLine = {
            x1: contactPatch.x,
            y1: contactPatch.y,
            x2: towardIc.endX,
            y2: towardIc.endY,
          };
        }

        const side =
          upClip.hitSide ??
          loClip.hitSide ??
          (Math.abs(icPx.x - centerlineX) >= Math.abs(icPx.y - groundY)
            ? icPx.x < centerlineX
              ? 'left'
              : 'right'
            : icPx.y < groundY
              ? 'top'
              : 'bottom');
        instantCenterOffscreen = {
          x: (upClip.endX + loClip.endX) / 2,
          y: (upClip.endY + loClip.endY) / 2,
          side,
        };
      }
    } else {
      // Visual parallel arms: draw amber dashed extension lines along the aligned mean arm direction
      // so inverted arms (dot < 0, ~180 deg) never cancel out into a perpendicular vector.
      const uPxDx = carTopAvg.x - tyreTop.x;
      const uPxDy = carTopAvg.y - tyreTop.y;
      let lPxDx = carBottomAvg.x - tyreBottom.x;
      let lPxDy = carBottomAvg.y - tyreBottom.y;
      const uPxLen = Math.hypot(uPxDx, uPxDy) || 1;
      const lPxLen = Math.hypot(lPxDx, lPxDy) || 1;
      if (uPxDx * lPxDx + uPxDy * lPxDy < 0) {
        lPxDx = -lPxDx;
        lPxDy = -lPxDy;
      }
      let dirPxX = uPxDx / uPxLen + lPxDx / lPxLen;
      let dirPxY = uPxDy / uPxLen + lPxDy / lPxLen;
      if (Math.hypot(dirPxX, dirPxY) < 1e-6) {
        dirPxX = uPxDx;
        dirPxY = uPxDy;
      }
      if (dirPxX > 1e-6) {
        dirPxX = -dirPxX;
        dirPxY = -dirPxY;
      }
      const upParStart = carTopAvg.x <= tyreTop.x ? carTopAvg : tyreTop;
      const loParStart = carBottomAvg.x <= tyreBottom.x ? carBottomAvg : tyreBottom;
      const upParClip = clipRayToBox(
        upParStart.x,
        upParStart.y,
        upParStart.x + dirPxX,
        upParStart.y + dirPxY,
        clipMinX,
        clipMaxX,
        clipMinY,
        clipMaxY,
        false
      );
      const loParClip = clipRayToBox(
        loParStart.x,
        loParStart.y,
        loParStart.x + dirPxX,
        loParStart.y + dirPxY,
        clipMinX,
        clipMaxX,
        clipMinY,
        clipMaxY,
        false
      );
      upperExtensionLine = { x1: upParStart.x, y1: upParStart.y, x2: upParClip.endX, y2: upParClip.endY };
      lowerExtensionLine = {
        x1: loParStart.x,
        y1: loParStart.y,
        x2: loParClip.endX,
        y2: loParClip.endY,
      };

      if (rollCenter) {
        const fullLine = clipInfiniteLineToBox(
          contactPatch.x,
          contactPatch.y,
          rollCenter.x - contactPatch.x,
          rollCenter.y - contactPatch.y,
          clipMinX,
          clipMaxX,
          clipMinY,
          clipMaxY
        );
        const rcClip = clipRayToBox(
          contactPatch.x,
          contactPatch.y,
          rollCenter.x,
          rollCenter.y,
          clipMinX,
          clipMaxX,
          clipMinY,
          clipMaxY,
          true
        );
        contactToIcLine = fullLine
          ? { x1: contactPatch.x, y1: contactPatch.y, x2: rcClip.endX, y2: rcClip.endY }
          : null;
      }
    }
  }

  let rollCenterOutOfView: 'top' | 'bottom' | null = null;
  let rollCenterClampedY: number | null = null;
  if (rollCenter !== null) {
    if (rollCenter.y < clipMinY + 6) {
      rollCenterOutOfView = 'top';
      rollCenterClampedY = clipMinY + 8;
    } else if (rollCenter.y > viewHeight - 24) {
      rollCenterOutOfView = 'bottom';
      rollCenterClampedY = viewHeight - 24;
    } else {
      rollCenterClampedY = rollCenter.y;
    }
  }

  const upperArmAngleDeg = (Math.atan2(uOutY - uInY, Math.abs(uOutX - uInX) || 1e-6) * 180) / Math.PI;
  const lowerArmAngleDeg = (Math.atan2(lOutY - lInY, Math.abs(lOutX - lInX) || 1e-6) * 180) / Math.PI;

  return {
    viewWidth,
    viewHeight,
    centerlineX,
    groundY,
    pxPerM,
    isEstimatedScale,
    carTopAvg,
    carBottomAvg,
    tyreTop,
    tyreBottom,
    carSteer: input.carSteer ? project(toCenterX(input.carSteer[0]), toGroundY(input.carSteer[1])) : null,
    tyreSteer: input.tyreSteer ? project(toCenterX(input.tyreSteer[0]), toGroundY(input.tyreSteer[1])) : null,
    contactPatch,
    tyre,
    chassisPolygonPoints,
    chassisBounds,
    chassisTopY,
    chassisLabelX: Math.min(tyreLeftX - 38, centerlineX + topHalfW + 8),
    chassisLabelY: chassisTopY - 4,
    uprightTopCenter: tyreTop,
    uprightBottomCenter: tyreBottom,
    uprightPolygonPoints,
    isParallelArms,
    instantCenter,
    instantCenterInView,
    instantCenterOffscreen,
    instantCenterLabel,
    upperExtensionLine,
    lowerExtensionLine,
    contactToIcLine,
    rollCenter,
    rollCenterClampedY,
    rollCenterOutOfView,
    rollCenterHeightMm,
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
