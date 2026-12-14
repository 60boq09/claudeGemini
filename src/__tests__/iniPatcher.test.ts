import { describe, expect, it } from 'vitest';
import {
  MAX_EDITABLE_TEXT_BYTES,
  MAX_EDITABLE_TEXT_LINES,
  MAX_FORWARD_GEARS,
  findIniCommentStart,
  inspectDrivetrainGears,
  parseIniBytes,
  patchIniBytes,
  verifyPatchedIni,
} from '../core/iniPatcher';
import { buildAnonymizedFsaeFiles } from './fixtures/anonymizedFsae';
import { buildCp932IniBytes } from './fixtures/cp932Fixtures';

const enc = new TextEncoder();

describe('iniPatcher.ts', () => {
  it('parses comment-first (ignores FOO ;old=1 and preserves URLs after :)', () => {
    expect(findIniCommentStart('FOO ;old=1')).toBe(4);
    expect(findIniCommentStart('URL=https://example.com // note')).toBe(24);

    const raw = enc.encode(
      [
        'ORPHAN_KEY=999',
        '[BASIC]',
        'FOO ;old=1',
        'TOTALMASS=270 // inline slash comment',
        ';TOTALMASS=650',
      ].join('\r\n') + '\r\n'
    );
    const doc = parseIniBytes('car.ini', raw);
    expect(doc.activeEntries.has('')).toBe(false);
    const basic = doc.activeEntries.get('BASIC')!;
    expect(basic.has('FOO')).toBe(false);
    expect(basic.get('TOTALMASS')?.rawValue).toBe('270');
  });

  it('replaces duplicate sections entirely (last-wins per actools IniFile.cs)', () => {
    const raw = enc.encode(
      [
        '[SEC]',
        'ONLY_FIRST=1',
        'SHARED=10',
        '[SEC]',
        'SHARED=20',
      ].join('\n') + '\n'
    );
    const doc = parseIniBytes('test.ini', raw);
    expect(doc.duplicateSections).toEqual(['SEC']);
    const sec = doc.activeEntries.get('SEC')!;
    expect(sec.has('ONLY_FIRST')).toBe(false);
    expect(sec.get('SHARED')?.rawValue).toBe('20');
  });

  it('handles empty values (KEY= ;c -> KEY=10 ;c) accurately', () => {
    const raw = enc.encode('[BASIC]\nEMPTY_A= ;comment\nEMPTY_B=\n');
    const doc = parseIniBytes('car.ini', raw);
    const res = patchIniBytes(raw, doc, {
      BASIC: { EMPTY_A: '10', EMPTY_B: '20' },
    });
    expect(new TextDecoder().decode(res.bytes)).toBe('[BASIC]\nEMPTY_A=10 ;comment\nEMPTY_B=20\n');
    verifyPatchedIni(raw, doc, { BASIC: { EMPTY_A: '10', EMPTY_B: '20' } }, undefined, res);
  });

  it('patches single key in UTF-8 anonymized suspensions.ini leaving all other bytes (\\u3000, JP comments, CRLF) identical', () => {
    const files = buildAnonymizedFsaeFiles();
    const raw = files.get('suspensions.ini')!;
    const doc = parseIniBytes('suspensions.ini', raw);

    const patches = { FRONT: { SPRING_RATE: '42500' } };
    const res = patchIniBytes(raw, doc, patches);
    expect(res.changed).toBe(true);
    expect(res.patchedLineIndices.size).toBe(1);
    verifyPatchedIni(raw, doc, patches, undefined, res);

    // Check full-width space lines remained untouched
    const text = new TextDecoder().decode(res.bytes);
    expect(text).toContain('WBCAR_TOP_FRONT=0.330, -0.0200, 0.210\u3000;\u5168\u89D2\u7A7A\u767D\u30C6\u30B9\u30C8');
    expect(text).toContain('SPRING_RATE=42500');
  });

  it('patches single component of vector3 preserving commas and spacing', () => {
    const files = buildAnonymizedFsaeFiles();
    const raw = files.get('car.ini')!;
    const doc = parseIniBytes('car.ini', raw);
    const patches = {
      BASIC: {
        INERTIA: { kind: 'vector3' as const, parts: [null, '1.05', null] as [null, string, null] },
      },
    };
    const res = patchIniBytes(raw, doc, patches);
    verifyPatchedIni(raw, doc, patches, undefined, res);
    expect(new TextDecoder().decode(res.bytes)).toContain('INERTIA=1.250,1.05,2.400\t\t; width,height,length (m)');
  });

  it('patches CP932 INI leaving all non-edited bytes byte-identical (AC-02-2)', () => {
    const raw = buildCp932IniBytes();
    const doc = parseIniBytes('car.ini', raw);
    const patches = { BASIC: { TOTALMASS: '280' } };
    const res = patchIniBytes(raw, doc, patches);
    verifyPatchedIni(raw, doc, patches, undefined, res);
    expect(new TextDecoder('shift_jis').decode(res.bytes)).toContain('TOTALMASS=280 ; 能表 kg');
  });

  it('handles gear COUNT decrease (including duplicate GEAR_k & EOF no-trailing-newline exception) and increase', () => {
    // Test EOF no-trailing-newline deletion & addition
    const rawNoEol = enc.encode(
      ['[GEARS]', 'COUNT=3', 'GEAR_1 = 3.0', 'GEAR_2 = 2.0', 'GEAR_3 = 1.5', 'GEAR_3 = 1.4 ; dup'].join('\r\n')
    );
    const doc = parseIniBytes('drivetrain.ini', rawNoEol);
    expect(inspectDrivetrainGears(doc)).toEqual({
      hasCount: true,
      baseCount: 3,
      hasMissingGearNumbers: false,
      hasExtraGearNumbers: false,
      existingGearNumbers: [1, 2, 3],
    });

    // Decrease 3 -> 2: deletes BOTH GEAR_3 lines AND strips preceding \r\n to keep no trailing newline
    const delRes = patchIniBytes(rawNoEol, doc, undefined, { count: 2, addedGears: {} });
    expect(delRes.eofNewlineException).toBe(true);
    expect(new TextDecoder().decode(delRes.bytes)).toBe('[GEARS]\r\nCOUNT=2\r\nGEAR_1 = 3.0\r\nGEAR_2 = 2.0');
    verifyPatchedIni(rawNoEol, doc, undefined, { count: 2, addedGears: {} }, delRes);

    // Increase 3 -> 4: inherits ' = ' spacing and appends with \r\n without adding final trailing newline
    const addRes = patchIniBytes(rawNoEol, doc, undefined, { count: 4, addedGears: { 4: '1.1' } });
    expect(addRes.eofNewlineException).toBe(true);
    expect(new TextDecoder().decode(addRes.bytes)).toBe(
      '[GEARS]\r\nCOUNT=4\r\nGEAR_1 = 3.0\r\nGEAR_2 = 2.0\r\nGEAR_3 = 1.5\r\nGEAR_3 = 1.4 ; dup\r\nGEAR_4 = 1.1'
    );
    verifyPatchedIni(rawNoEol, doc, undefined, { count: 4, addedGears: { 4: '1.1' } }, addRes);
  });

  it('flags missing gear numbers (gap guard) and extra gears > COUNT so gear count UI disables safely', () => {
    const rawGap = enc.encode('[GEARS]\nCOUNT=3\nGEAR_1=3.0\nGEAR_3=1.5\n');
    const doc = parseIniBytes('drivetrain.ini', rawGap);
    expect(inspectDrivetrainGears(doc).hasMissingGearNumbers).toBe(true);

    const rawExtra = enc.encode('[GEARS]\nCOUNT=2\nGEAR_1=3.0\nGEAR_2=2.0\nGEAR_3=1.5\n');
    const docExtra = parseIniBytes('drivetrain.ini', rawExtra);
    expect(inspectDrivetrainGears(docExtra).hasExtraGearNumbers).toBe(true);
  });

  it('passes verifyPatchedIni when a CP932 INI becomes 100% ASCII after editing or deleting Japanese gear lines (Opus Round 2 N1)', () => {
    // Case 1: CP932 tyres.ini where non-ASCII exists ONLY in NAME=ソフト -> edited to ASCII "Soft"
    const cp932SoftBytes = new Uint8Array([
      ...enc.encode('[FRONT]\r\nNAME='),
      0x83, 0x5c, 0x83, 0x74, 0x83, 0x67, // CP932 "ソフト"
      ...enc.encode('\r\nWIDTH=0.200\r\n'),
    ]);
    const tyresDoc = parseIniBytes('tyres.ini', cp932SoftBytes);
    expect(tyresDoc.decoded.encoding).toBe('shift_jis');
    const tyresPatches = { FRONT: { NAME: 'Soft' } };
    const tyresRes = patchIniBytes(cp932SoftBytes, tyresDoc, tyresPatches);
    verifyPatchedIni(cp932SoftBytes, tyresDoc, tyresPatches, undefined, tyresRes);
    expect(new TextDecoder().decode(tyresRes.bytes)).toBe('[FRONT]\r\nNAME=Soft\r\nWIDTH=0.200\r\n');

    // Case 2: CP932 drivetrain.ini where Japanese comment exists ONLY on deleted GEAR_3 line (;3速)
    const cp932GearBytes = new Uint8Array([
      ...enc.encode('[GEARS]\r\nCOUNT=3\r\nGEAR_1=3.0\r\nGEAR_2=2.0\r\nGEAR_3=1.5 ;3'),
      0x91, 0xac, // CP932 "速"
      ...enc.encode('\r\n'),
    ]);
    const dtDoc = parseIniBytes('drivetrain.ini', cp932GearBytes);
    expect(dtDoc.decoded.encoding).toBe('shift_jis');
    const gearRes = patchIniBytes(cp932GearBytes, dtDoc, undefined, { count: 2, addedGears: {} });
    verifyPatchedIni(cp932GearBytes, dtDoc, undefined, { count: 2, addedGears: {} }, gearRes);
    expect(new TextDecoder().decode(gearRes.bytes)).toBe('[GEARS]\r\nCOUNT=2\r\nGEAR_1=3.0\r\nGEAR_2=2.0\r\n');
  });

  it('rejects oversized/excessive-line INI files as unsupported and caps inspectDrivetrainGears by MAX_FORWARD_GEARS', () => {
    const oversized = new Uint8Array(MAX_EDITABLE_TEXT_BYTES + 1);
    oversized.fill(0x20);
    expect(parseIniBytes('car.ini', oversized).decoded.encoding).toBe('unsupported');

    const manyLines = enc.encode(`[BASIC]\nTOTALMASS=270\n${'\n'.repeat(MAX_EDITABLE_TEXT_LINES)}`);
    expect(parseIniBytes('car.ini', manyLines).decoded.encoding).toBe('unsupported');

    const hugeGears = parseIniBytes(
      'drivetrain.ini',
      enc.encode(`[GEARS]\nCOUNT=${MAX_FORWARD_GEARS + 1000}\nGEAR_1=3.0\n`)
    );
    expect(inspectDrivetrainGears(hugeGears).hasCount).toBe(false);
  });
});
