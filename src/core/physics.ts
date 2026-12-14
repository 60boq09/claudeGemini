import { countSignificantDecimals, formatDecimal, parseStrictNumber } from './codec';
import type { IniFieldPatch, IniParsedDocument, LutPointRaw } from './types';
import { getEffectiveIniRawValue, MAX_ABS_NUMERIC_VALUE } from './schema';

function safeFormatDecimal(value: number, digits: number): string | null {
  if (!Number.isFinite(value) || Math.abs(value) >= MAX_ABS_NUMERIC_VALUE) return null;
  try {
    return formatDecimal(value, digits);
  } catch {
    return null;
  }
}

const LB_IN_TO_N_PER_MM = 4.4482216152605 / 25.4; // 0.1751268352464764
const KW_PER_PS = 0.73549875;
const TYRE_GRIP_SCHEMA_DECIMALS = 4;

export interface MoiValues {
  iRoll: number; // Iz = (1/12) M (W^2 + H^2)
  iPitch: number; // Ix = (1/12) M (H^2 + L^2)
  iYaw: number; // Iy = (1/12) M (W^2 + L^2)
}

export function cuboidToMoi(massKg: number, w: number, h: number, l: number): MoiValues | null {
  if (
    !Number.isFinite(massKg) ||
    !Number.isFinite(w) ||
    !Number.isFinite(h) ||
    !Number.isFinite(l) ||
    massKg <= 0 ||
    w <= 0 ||
    h <= 0 ||
    l <= 0
  ) {
    return null;
  }
  const factor = massKg / 12;
  return {
    iRoll: factor * (w * w + h * h),
    iPitch: factor * (h * h + l * l),
    iYaw: factor * (w * w + l * l),
  };
}

export type MoiToCuboidResult =
  | { ok: true; w: number; h: number; l: number }
  | { ok: false; errorJa: string };

/**
 * Inverts CAD principal moments of inertia (I_roll, I_pitch, I_yaw) into AC cuboid dimensions [W, H, L].
 * Enforces the rigid-body triangle inequality (each principal MOI < sum of the other two).
 */
export function moiToCuboid(
  massKg: number,
  iRoll: number,
  iPitch: number,
  iYaw: number
): MoiToCuboidResult {
  if (
    !Number.isFinite(massKg) ||
    !Number.isFinite(iRoll) ||
    !Number.isFinite(iPitch) ||
    !Number.isFinite(iYaw) ||
    massKg <= 0 ||
    iRoll <= 0 ||
    iPitch <= 0 ||
    iYaw <= 0
  ) {
    return {
      ok: false,
      errorJa: '質量および各軸の慣性モーメントはすべて正の数値を入力してください。',
    };
  }

  const w2 = (6 / massKg) * (iRoll + iYaw - iPitch);
  const h2 = (6 / massKg) * (iRoll + iPitch - iYaw);
  const l2 = (6 / massKg) * (iPitch + iYaw - iRoll);

  if (w2 <= 0 || h2 <= 0 || l2 <= 0) {
    return {
      ok: false,
      errorJa:
        '入力された慣性モーメントが三角不等式を満たさないため（根号内が 0 以下）、直方体寸法 [W, H, L] へ換算できません。各軸の値が他 2 軸の合計未満であることを確認してください。',
    };
  }

  return {
    ok: true,
    w: Math.sqrt(w2),
    h: Math.sqrt(h2),
    l: Math.sqrt(l2),
  };
}

export function lbInToNPerMm(lbIn: number): number {
  return lbIn * LB_IN_TO_N_PER_MM;
}

export function nPerMmToLbIn(nPerMm: number): number {
  return nPerMm / LB_IN_TO_N_PER_MM;
}

/**
 * Converts coil spring rate and motion ratio (MR = shock travel / wheel travel) into wheel rate [N/mm].
 */
export function coilToWheelRateNPerMm(
  coilRate: number,
  coilUnit: 'N/mm' | 'lb/in',
  motionRatio: number
): number | null {
  if (!Number.isFinite(coilRate) || !Number.isFinite(motionRatio) || coilRate <= 0 || motionRatio <= 0) {
    return null;
  }
  const coilNmm = coilUnit === 'lb/in' ? lbInToNPerMm(coilRate) : coilRate;
  return coilNmm * motionRatio * motionRatio;
}

export interface AxleSuspensionInput {
  totalMassKg: number | null;
  axleWeightRatio: number | null; // CG_LOCATION for front, (1 - CG_LOCATION) for rear
  hubMassKg: number | null;
  wheelSpringRateNPerM: number | null;
  tyreRateNPerM: number | null;
  dampBump: number | null;
  dampRebound: number | null;
  heave?: {
    springRateNPerM: number | null;
    dampBump: number | null;
    dampRebound: number | null;
  };
}

export interface AxleSuspensionMetrics {
  sprungMassKg: number | null;
  cornerFreqSpringHz: number | null;
  cornerFreqRideHz: number | null;
  zetaBump: number | null;
  zetaRebound: number | null;
  isHeaveDamperSharedBump: boolean;
  isHeaveDamperSharedRebound: boolean;
  heaveRef: {
    effectiveSpringNPerM: number | null;
    freqSpringHz: number | null;
    freqRideHz: number | null;
    zetaBump: number | null;
    zetaRebound: number | null;
  } | null;
}

function calcSeriesRate(k1: number, k2: number): number {
  return (k1 * k2) / (k1 + k2);
}

function calcNaturalFreqHz(kNPerM: number, massKg: number): number {
  return Math.sqrt(kNPerM / massKg) / (2 * Math.PI);
}

/**
 * Computes corner sprung mass, ride natural frequency (spring-only and tyre-series),
 * separate bump/rebound damping ratios (zeta), and optional heave reference metrics.
 */
export function calcAxleSuspensionMetrics(input: AxleSuspensionInput): AxleSuspensionMetrics {
  const {
    totalMassKg,
    axleWeightRatio,
    hubMassKg,
    wheelSpringRateNPerM,
    tyreRateNPerM,
    dampBump,
    dampRebound,
    heave,
  } = input;

  let sprungMassKg: number | null = null;
  if (
    totalMassKg !== null &&
    axleWeightRatio !== null &&
    hubMassKg !== null &&
    Number.isFinite(totalMassKg) &&
    Number.isFinite(axleWeightRatio) &&
    Number.isFinite(hubMassKg) &&
    totalMassKg > 0 &&
    axleWeightRatio >= 0 &&
    axleWeightRatio <= 1 &&
    hubMassKg >= 0
  ) {
    const ms = (totalMassKg * axleWeightRatio) / 2 - hubMassKg;
    if (ms > 0) {
      sprungMassKg = ms;
    }
  }

  let cornerFreqSpringHz: number | null = null;
  let cornerFreqRideHz: number | null = null;
  let zetaBump: number | null = null;
  let zetaRebound: number | null = null;

  if (
    sprungMassKg !== null &&
    wheelSpringRateNPerM !== null &&
    Number.isFinite(wheelSpringRateNPerM) &&
    wheelSpringRateNPerM > 0
  ) {
    cornerFreqSpringHz = calcNaturalFreqHz(wheelSpringRateNPerM, sprungMassKg);
    if (tyreRateNPerM !== null && Number.isFinite(tyreRateNPerM) && tyreRateNPerM > 0) {
      const kRide = calcSeriesRate(wheelSpringRateNPerM, tyreRateNPerM);
      cornerFreqRideHz = calcNaturalFreqHz(kRide, sprungMassKg);
    }
    const cCrit = 2 * Math.sqrt(wheelSpringRateNPerM * sprungMassKg);
    if (dampBump !== null && Number.isFinite(dampBump) && dampBump >= 0) {
      zetaBump = dampBump / cCrit;
    }
    if (dampRebound !== null && Number.isFinite(dampRebound) && dampRebound >= 0) {
      zetaRebound = dampRebound / cCrit;
    }
  }

  const isHeaveDamperSharedBump = Boolean(
    heave &&
      dampBump !== null &&
      dampBump === 0 &&
      heave.dampBump !== null &&
      heave.dampBump > 0
  );
  const isHeaveDamperSharedRebound = Boolean(
    heave &&
      dampRebound !== null &&
      dampRebound === 0 &&
      heave.dampRebound !== null &&
      heave.dampRebound > 0
  );

  let heaveRef: AxleSuspensionMetrics['heaveRef'] = null;
  if (heave) {
    const kCorner = wheelSpringRateNPerM ?? 0;
    const kHeave = heave.springRateNPerM ?? 0;
    const kEff =
      wheelSpringRateNPerM !== null && heave.springRateNPerM !== null
        ? kCorner + kHeave / 2
        : null;

    let freqSpringHz: number | null = null;
    let freqRideHz: number | null = null;
    let heaveZetaBump: number | null = null;
    let heaveZetaRebound: number | null = null;

    if (sprungMassKg !== null && Number.isFinite(sprungMassKg) && sprungMassKg > 0 && kEff !== null && Number.isFinite(kEff) && kEff > 0) {
      freqSpringHz = calcNaturalFreqHz(kEff, sprungMassKg);
      if (tyreRateNPerM !== null && Number.isFinite(tyreRateNPerM) && tyreRateNPerM > 0) {
        freqRideHz = calcNaturalFreqHz(calcSeriesRate(kEff, tyreRateNPerM), sprungMassKg);
      }
      const cCritHeave = 2 * Math.sqrt(kEff * sprungMassKg);
      if (
        dampBump !== null &&
        heave.dampBump !== null &&
        Number.isFinite(dampBump) &&
        Number.isFinite(heave.dampBump) &&
        dampBump >= 0 &&
        heave.dampBump >= 0 &&
        cCritHeave > 0
      ) {
        heaveZetaBump = (dampBump + heave.dampBump / 2) / cCritHeave;
      }
      if (
        dampRebound !== null &&
        heave.dampRebound !== null &&
        Number.isFinite(dampRebound) &&
        Number.isFinite(heave.dampRebound) &&
        dampRebound >= 0 &&
        heave.dampRebound >= 0 &&
        cCritHeave > 0
      ) {
        heaveZetaRebound = (dampRebound + heave.dampRebound / 2) / cCritHeave;
      }
    }

    heaveRef = {
      effectiveSpringNPerM: kEff,
      freqSpringHz,
      freqRideHz,
      zetaBump: heaveZetaBump,
      zetaRebound: heaveZetaRebound,
    };
  }

  return {
    sprungMassKg,
    cornerFreqSpringHz,
    cornerFreqRideHz,
    zetaBump,
    zetaRebound,
    isHeaveDamperSharedBump,
    isHeaveDamperSharedRebound,
    heaveRef,
  };
}

export function calcPowerKw(rpm: number, torqueNm: number): number {
  return (torqueNm * rpm * 2 * Math.PI) / 60000;
}

export function calcPowerPs(rpm: number, torqueNm: number): number {
  return calcPowerKw(rpm, torqueNm) / KW_PER_PS;
}

export interface PowerCurvePointMetrics {
  rpm: number;
  torqueNm: number;
  powerKw: number;
  powerPs: number;
}

export interface PowerCurveSummary {
  points: PowerCurvePointMetrics[];
  peakTorqueNm: number | null;
  peakTorqueRpm: number | null;
  peakPowerKw: number | null;
  peakPowerPs: number | null;
  peakPowerRpm: number | null;
}

export function calcPowerCurveSummary(rows: LutPointRaw[]): PowerCurveSummary {
  const points: PowerCurvePointMetrics[] = [];
  let peakTorqueNm: number | null = null;
  let peakTorqueRpm: number | null = null;
  let peakPowerKw: number | null = null;
  let peakPowerPs: number | null = null;
  let peakPowerRpm: number | null = null;

  for (const r of rows) {
    const rpm = parseStrictNumber(r.x);
    const torqueNm = parseStrictNumber(r.y);
    if (rpm === null || torqueNm === null) continue;
    const powerKw = calcPowerKw(rpm, torqueNm);
    const powerPs = calcPowerPs(rpm, torqueNm);
    points.push({ rpm, torqueNm, powerKw, powerPs });

    if (peakTorqueNm === null || torqueNm > peakTorqueNm) {
      peakTorqueNm = torqueNm;
      peakTorqueRpm = rpm;
    }
    if (peakPowerKw === null || powerKw > peakPowerKw) {
      peakPowerKw = powerKw;
      peakPowerPs = powerPs;
      peakPowerRpm = rpm;
    }
  }

  return {
    points,
    peakTorqueNm,
    peakTorqueRpm,
    peakPowerKw,
    peakPowerPs,
    peakPowerRpm,
  };
}

export interface ShiftCurveGearResult {
  gearNumber: number;
  ratio: number;
  maxSpeedKmh: number;
  /** Landing RPM in the next gear when upshifting at limiterRpm (null for top gear) */
  upshiftLandingRpm: number | null;
  /** RPM drop delta on upshift (null for top gear) */
  upshiftDropRpm: number | null;
}

export function calcSpeedKmhAtRpm(
  rpm: number,
  gearRatio: number,
  finalRatio: number,
  rearTyreRadiusM: number
): number {
  const wheelRpm = rpm / (gearRatio * finalRatio);
  const wheelCircumferenceM = 2 * Math.PI * rearTyreRadiusM;
  return (wheelRpm * wheelCircumferenceM * 60) / 1000;
}

export function calcShiftCurves(params: {
  gearRatios: Array<{ gearNumber: number; ratio: number }>;
  finalRatio: number;
  rearTyreRadiusM: number;
  limiterRpm: number;
}): ShiftCurveGearResult[] {
  const { gearRatios, finalRatio, rearTyreRadiusM, limiterRpm } = params;
  if (
    !Number.isFinite(finalRatio) ||
    finalRatio <= 0 ||
    !Number.isFinite(rearTyreRadiusM) ||
    rearTyreRadiusM <= 0 ||
    !Number.isFinite(limiterRpm) ||
    limiterRpm <= 0
  ) {
    return [];
  }

  const valid = gearRatios
    .filter((g) => Number.isFinite(g.ratio) && g.ratio > 0)
    .sort((a, b) => a.gearNumber - b.gearNumber);

  return valid.map((g, idx) => {
    const maxSpeedKmh = calcSpeedKmhAtRpm(limiterRpm, g.ratio, finalRatio, rearTyreRadiusM);
    const next = valid[idx + 1];
    let upshiftLandingRpm: number | null = null;
    let upshiftDropRpm: number | null = null;
    if (next) {
      upshiftLandingRpm = limiterRpm * (next.ratio / g.ratio);
      upshiftDropRpm = limiterRpm - upshiftLandingRpm;
    }
    return {
      gearNumber: g.gearNumber,
      ratio: g.ratio,
      maxSpeedKmh,
      upshiftLandingRpm,
      upshiftDropRpm,
    };
  });
}

// =============================================================================
// Reproducibility-based Tyre Grip Sync (§4.5)
// =============================================================================

export type GripAxisDirection = 'longitudinal' | 'lateral';

export interface GripKeySpec {
  key: string;
  origRaw: string;
  origNum: number;
  digits: number;
  patchRaw: string | undefined;
}

export type GripSyncState =
  | { status: 'unavailable' }
  | { status: 'synced'; mult: number; keys: string[] }
  | { status: 'diverged'; keys: string[] };

export const LONGITUDINAL_GRIP_KEYS = ['DX_REF', 'DX0'] as const;
export const LATERAL_GRIP_KEYS = ['DY_REF', 'DY0'] as const;

export function collectGripKeySpecs(
  tyresDoc: IniParsedDocument | undefined,
  sectionName: string,
  direction: GripAxisDirection,
  sectionPatches?: Record<string, IniFieldPatch>
): GripKeySpec[] {
  if (!tyresDoc || tyresDoc.decoded.encoding === 'unsupported') return [];
  const secMap = tyresDoc.activeEntries.get(sectionName);
  if (!secMap) return [];

  const targetKeys = direction === 'longitudinal' ? LONGITUDINAL_GRIP_KEYS : LATERAL_GRIP_KEYS;
  const specs: GripKeySpec[] = [];

  for (const key of targetKeys) {
    const span = secMap.get(key);
    if (!span) continue;
    const origNum = parseStrictNumber(span.rawValue);
    if (origNum === null || origNum === 0) continue;

    const patchVal = sectionPatches?.[key];
    const patchRaw = typeof patchVal === 'string' ? patchVal : undefined;
    const digits = Math.max(countSignificantDecimals(span.rawValue), TYRE_GRIP_SCHEMA_DECIMALS);

    specs.push({
      key,
      origRaw: span.rawValue,
      origNum,
      digits,
      patchRaw,
    });
  }

  return specs;
}

/**
 * Selects the representative key with maximum output decimal digits (tie-break: max |origNum|).
 */
export function selectRepresentativeGripKey(specs: GripKeySpec[]): GripKeySpec {
  let rep = specs[0];
  for (let i = 1; i < specs.length; i++) {
    const cur = specs[i];
    if (
      cur.digits > rep.digits ||
      (cur.digits === rep.digits && Math.abs(cur.origNum) > Math.abs(rep.origNum))
    ) {
      rep = cur;
    }
  }
  return rep;
}

/**
 * Computes patched values for all non-zero existing keys in a grip direction group
 * by rounding the representative key first, then deriving the effective multiplier `m`
 * and computing all other keys via the exact same formula used in `deriveGripSyncState`.
 * Returns map of key -> formatted string (or null when No-Op back to original value).
 */
export function computeSyncedGripValues(
  specs: GripKeySpec[],
  multiplier: number
): Record<string, string | null> {
  const out: Record<string, string | null> = Object.create(null);
  if (specs.length === 0 || !Number.isFinite(multiplier) || multiplier <= 0) {
    return out;
  }

  const rep = selectRepresentativeGripKey(specs);
  const repCurrentStr = safeFormatDecimal(rep.origNum * multiplier, rep.digits);
  if (repCurrentStr === null) return out;
  const repCurrentNum = Number(repCurrentStr);
  if (!Number.isFinite(repCurrentNum) || repCurrentNum <= 0) return out;
  const effectiveMult = repCurrentNum / rep.origNum;

  for (const item of specs) {
    const targetStr =
      item.key === rep.key
        ? repCurrentStr
        : safeFormatDecimal(item.origNum * effectiveMult, item.digits);
    const origFormatted = safeFormatDecimal(item.origNum, item.digits);
    if (targetStr === null || origFormatted === null) {
      return Object.create(null);
    }
    out[item.key] = targetStr === origFormatted ? null : targetStr;
  }

  return out;
}

/**
 * Evaluates whether all existing non-zero keys in a grip group are reproducible from a single
 * multiplier derived from the representative key.
 */
export function deriveGripSyncState(specs: GripKeySpec[]): GripSyncState {
  if (specs.length === 0) {
    return { status: 'unavailable' };
  }
  const keys = specs.map((s) => s.key);

  // Fast path: if nothing is patched, state is guaranteed synced at 1.0
  if (specs.every((s) => s.patchRaw === undefined)) {
    return { status: 'synced', mult: 1, keys };
  }

  const rep = selectRepresentativeGripKey(specs);
  const repOrigFormatted = safeFormatDecimal(rep.origNum, rep.digits);
  const repCurrentRaw = rep.patchRaw ?? repOrigFormatted;
  if (repCurrentRaw === null) {
    return { status: 'diverged', keys };
  }
  const repCurrentNum = parseStrictNumber(repCurrentRaw);
  if (repCurrentNum === null || !Number.isFinite(repCurrentNum) || repCurrentNum <= 0) {
    return { status: 'diverged', keys };
  }

  const m = repCurrentNum / rep.origNum;
  for (const item of specs) {
    const itemOrigFormatted = safeFormatDecimal(item.origNum, item.digits);
    const actualNorm = item.patchRaw ?? itemOrigFormatted;
    if (actualNorm === null) {
      return { status: 'diverged', keys };
    }
    // Validate actual is a strict number
    if (parseStrictNumber(actualNorm) === null) {
      return { status: 'diverged', keys };
    }
    const expected =
      item.key === rep.key
        ? safeFormatDecimal(repCurrentNum, item.digits)
        : safeFormatDecimal(item.origNum * m, item.digits);
    if (expected === null || expected !== actualNorm) {
      return { status: 'diverged', keys };
    }
  }

  return { status: 'synced', mult: m, keys };
}

/**
 * Helper to read a numeric effective value from parsed INI + optional patches.
 */
export function readEffectiveIniNumber(
  parsedInis: Map<string, IniParsedDocument>,
  iniValues: Record<string, Record<string, Record<string, IniFieldPatch>>>,
  file: string,
  section: string,
  key: string
): number | null {
  const doc = parsedInis.get(file);
  const span = doc?.activeEntries.get(section)?.get(key);
  if (!span) return null;
  const patch = iniValues[file]?.[section]?.[key];
  const raw = getEffectiveIniRawValue(span, patch);
  if (raw === undefined) return null;
  return parseStrictNumber(raw);
}
