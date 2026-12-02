import { describe, expect, it } from 'vitest';
import { parseIniBytes } from '../core/iniPatcher';
import {
  PARAM_DEF_BY_ID,
  PARAM_DEFS,
  convertUiInputToFilePatch,
  detectTyreCompounds,
  matchParamDefForTarget,
  resolveFuelSection,
} from '../core/schema';
import type { IniParsedDocument, ParamContext } from '../core/types';
import { buildAnonymizedFsaeFiles } from './fixtures/anonymizedFsae';

function buildParsedMap(): Map<string, IniParsedDocument> {
  const files = buildAnonymizedFsaeFiles();
  const map = new Map<string, IniParsedDocument>();
  for (const name of [
    'car.ini',
    'suspensions.ini',
    'engine.ini',
    'drivetrain.ini',
    'tyres.ini',
    'brakes.ini',
  ]) {
    const bytes = files.get(name);
    if (bytes) map.set(name, parseIniBytes(name, bytes));
  }
  return map;
}

describe('schema.ts', () => {
  it('resolves FUEL section dynamically between [FUEL] and [GRAPHICS]', () => {
    const parsedInis = buildParsedMap();
    const ctx: ParamContext = { parsedInis, selectedCompoundIndex: 0 };
    expect(resolveFuelSection(ctx, 'FUEL')).toBe('FUEL');

    // Car with FUEL under [GRAPHICS] instead of [FUEL]
    const legacyCar = new TextEncoder().encode('[GRAPHICS]\nFUEL=6.0\nMAX_FUEL=12.0\n');
    const legacyMap = new Map(parsedInis);
    legacyMap.set('car.ini', parseIniBytes('car.ini', legacyCar));
    expect(resolveFuelSection({ parsedInis: legacyMap, selectedCompoundIndex: 0 }, 'FUEL')).toBe(
      'GRAPHICS'
    );
  });

  it('detects tyre compounds, default index, and thermal sections', () => {
    const parsedInis = buildParsedMap();
    const compounds = detectTyreCompounds(parsedInis.get('tyres.ini'));
    expect(compounds.length).toBeGreaterThanOrEqual(1);
    expect(compounds[0].frontSection).toBe('FRONT');
    expect(compounds[0].rearSection).toBe('REAR');
    expect(compounds[0].isDefault).toBe(true);
    expect(compounds[0].thermalFrontSection).toBe('THERMAL_FRONT');
  });

  it('enables DWB geometry only for TYPE=DWB and heave only when section exists', () => {
    const parsedInis = buildParsedMap();
    const ctx: ParamContext = { parsedInis, selectedCompoundIndex: 0 };

    const frontWbDef = PARAM_DEF_BY_ID.get('susp.f_wb_car_tf')!;
    expect(frontWbDef.isEnabled?.(ctx).enabled).toBe(true);

    // Replace TYPE=DWB with TYPE=STRUT
    const strutSusp = new TextEncoder().encode('[FRONT]\nTYPE=STRUT\nWBCAR_TOP_FRONT=0.1,0.1,0.1\n');
    const strutMap = new Map(parsedInis);
    strutMap.set('suspensions.ini', parseIniBytes('suspensions.ini', strutSusp));
    const strutRes = frontWbDef.isEnabled?.({ parsedInis: strutMap, selectedCompoundIndex: 0 });
    expect(strutRes?.enabled).toBe(false);
    expect(strutRes?.reasonJa).toContain('STRUT');

    // HEAVE_FRONT exists in fixture, HEAVE_REAR does not
    const heaveF = PARAM_DEF_BY_ID.get('susp.heave_f_spring')!;
    const heaveR = PARAM_DEF_BY_ID.get('susp.heave_r_spring')!;
    expect(heaveF.isEnabled?.(ctx).enabled).toBe(true);
    expect(heaveR.isEnabled?.(ctx).enabled).toBe(false);
  });

  it('performs unit conversion, precision preservation, No-Op detection, and integer rounding', () => {
    const wbDef = PARAM_DEF_BY_ID.get('susp.wheelbase')!;
    // 1550 mm -> 1.55 m vs original 1.550 -> No-Op
    const noOpWb = convertUiInputToFilePatch(wbDef, '1.550', '1550');
    expect(noOpWb.isNoOp).toBe(true);
    expect(noOpWb.patchValue).toBeNull();

    // 1585.5 mm -> 1.5855 m (schemaDecimals=4)
    const editWb = convertUiInputToFilePatch(wbDef, '1.550', '1585.5');
    expect(editWb.isNoOp).toBe(false);
    expect(editWb.patchValue).toBe('1.5855');

    // High-precision original value preserves original decimal places (Math.max(orig, schema))
    const dxDef = PARAM_DEF_BY_ID.get('tyre.f_dx_ref')!;
    const hiPrec = convertUiInputToFilePatch(dxDef, '1.812345', '1.912345');
    expect(hiPrec.patchValue).toBe('1.912345');

    // Integer rounding No-Op returns rounded display value (FR-02-1)
    const limDef = PARAM_DEF_BY_ID.get('eng.limiter')!;
    const roundNoOp = convertUiInputToFilePatch(limDef, '12500', '12500.4');
    expect(roundNoOp.isNoOp).toBe(true);
    expect(roundNoOp.patchValue).toBeNull();
    expect(roundNoOp.appliedUiDisplay).toBe('12500');

    // Integer key with fractional original value (e.g. 12000.5) edits as decimal (§4.2)
    const fracInt = convertUiInputToFilePatch(limDef, '12000.5', '12001.5');
    expect(fracInt.isNoOp).toBe(false);
    expect(fracInt.patchValue).toBe('12001.5');

    // Negative zero normalization
    const camberDef = PARAM_DEF_BY_ID.get('susp.f_camber')!;
    const negZero = convertUiInputToFilePatch(camberDef, '-2.0', '-0.0001');
    expect(negZero.patchValue).toBe('0');

    // String trimming prevents PatchVerificationError on trailing spaces (Opus Audit M1)
    const nameDef = PARAM_DEF_BY_ID.get('car.screen_name')!;
    const trimmedStr = convertUiInputToFilePatch(nameDef, 'Sample', ' My Car\u3000 ');
    expect(trimmedStr.patchValue).toBe('My Car');
    expect(trimmedStr.appliedUiDisplay).toBe('My Car');
  });

  it('enforces ParamDef whitelist matching and excludes HEADER.VERSION and GEARS.COUNT', () => {
    const parsedInis = buildParsedMap();
    expect(matchParamDefForTarget('car.ini', 'BASIC', 'TOTALMASS', parsedInis)?.id).toBe('car.mass');
    expect(matchParamDefForTarget('drivetrain.ini', 'GEARS', 'GEAR_3', parsedInis)?.id).toBe(
      'dt.gear_n'
    );
    expect(matchParamDefForTarget('tyres.ini', 'FRONT_1', 'DX_REF', parsedInis)?.id).toBe(
      'tyre.f_dx_ref'
    );
    expect(matchParamDefForTarget('car.ini', 'HEADER', 'VERSION', parsedInis)).toBeNull();
    expect(matchParamDefForTarget('drivetrain.ini', 'GEARS', 'COUNT', parsedInis)).toBeNull();
    expect(PARAM_DEFS.length).toBeGreaterThan(100);
  });
});
