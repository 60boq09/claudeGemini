import { describe, expect, it } from 'vitest';
import { MAX_EDITABLE_TEXT_BYTES, MAX_EDITABLE_TEXT_LINES, parseIniBytes } from '../core/iniPatcher';
import {
  isLutEditMatchingDocument,
  normalizeLutEdit,
  parseLutBytes,
  parsePastedLutTable,
  patchLutBytes,
  resolvePowerCurveFile,
  verifyPatchedLut,
} from '../core/lutPatcher';
import type { DatasetFileEntry, LutEditPatch } from '../core/types';
import { buildCp932LutBytes } from './fixtures/cp932Fixtures';

const enc = new TextEncoder();

describe('lutPatcher.ts', () => {
  it('resolves POWER_CURVE from engine.ini with case-insensitive fallback warning flag', () => {
    const files = new Map<string, DatasetFileEntry>([
      ['Power.lut', { normalizedPath: 'Power.lut', originalPath: 'Power.lut', bytes: enc.encode('0|1\n1000|10') }],
    ]);
    const engDoc = parseIniBytes('engine.ini', enc.encode('[HEADER]\nPOWER_CURVE=power.lut\n'));
    const res = resolvePowerCurveFile(files, engDoc);
    expect(res).toEqual({ expectedName: 'power.lut', resolvedPath: 'Power.lut', caseMismatch: true });
  });

  it('row-patches a single point preserving comments, delimiter style, EOL, and no-trailing-newline', () => {
    const raw = enc.encode('; header comment\r\n0 | 1\r\n; mid comment\r\n5000 | 50 ; peak\r\n10000 | 40');
    const doc = parseLutBytes('power.lut', raw);
    expect(doc.delimiterStyle).toBe(' | ');
    expect(doc.interRowCommentCount).toBe(1);
    expect(doc.inlineCommentCount).toBe(1);
    expect(doc.decoded.hasTrailingNewline).toBe(false);

    const edit: LutEditPatch = {
      fileName: 'power.lut',
      mode: 'row-patch',
      rowEdits: { 1: { y: '55' } },
      drivetrainLossPct: null,
    };
    const res = patchLutBytes(raw, doc, edit);
    expect(res.reconstructed).toBe(false);
    expect(new TextDecoder().decode(res.bytes)).toBe(
      '; header comment\r\n0 | 1\r\n; mid comment\r\n5000 | 55 ; peak\r\n10000 | 40'
    );
    verifyPatchedLut(raw, doc, edit, res);
  });

  it('applies non-destructive drivetrain loss deduction in row-patch mode without mutating RPM or comments', () => {
    const raw = enc.encode('0|0\n5000|100 ; crank\n10000|80');
    const doc = parseLutBytes('power.lut', raw);
    const edit: LutEditPatch = {
      fileName: 'power.lut',
      mode: 'row-patch',
      rowEdits: {},
      drivetrainLossPct: 13,
    };
    const res = patchLutBytes(raw, doc, edit);
    expect(res.reconstructed).toBe(false);
    expect(new TextDecoder().decode(res.bytes)).toBe('0|0\n5000|87 ; crank\n10000|69.6');
    verifyPatchedLut(raw, doc, edit, res);

    // Reverting lossPct to null normalizes to undefined (No-Op)
    expect(normalizeLutEdit(doc, { ...edit, drivetrainLossPct: null })).toBeUndefined();
  });

  it('reconstructs preserving preamble, postamble, majorityEol, delimiterStyle, and no-trailing-newline (including CP932)', () => {
    const raw = buildCp932LutBytes();
    const doc = parseLutBytes('power.lut', raw);
    const edit: LutEditPatch = {
      fileName: 'power.lut',
      mode: 'reconstruct',
      reconstructedRows: [
        { x: '0', y: '2' },
        { x: '5000', y: '50' },
        { x: '7500', y: '48' },
        { x: '10000', y: '40' },
      ],
      drivetrainLossPct: null,
    };
    const res = patchLutBytes(raw, doc, edit);
    expect(res.reconstructed).toBe(true);
    // Preamble bytes (CP932 Japanese comment) preserved byte-for-byte
    expect(res.bytes.slice(0, doc.preambleByteEnd)).toEqual(raw.slice(0, doc.preambleByteEnd));
    expect(new TextDecoder('shift_jis').decode(res.bytes)).toBe(
      '; ポ表ソ torque table\r\n0|2\r\n5000|50\r\n7500|48\r\n10000|40'
    );
    verifyPatchedLut(raw, doc, edit, res);
  });

  it('preserves postamble trailing comments on reconstruct and inserts EOL if preamble lacks one', () => {
    const raw = enc.encode('; header\n1000|10\n2000|20\n; footer note\n');
    const doc = parseLutBytes('power.lut', raw);
    const edit: LutEditPatch = {
      fileName: 'power.lut',
      mode: 'reconstruct',
      reconstructedRows: [
        { x: '1000', y: '10' },
        { x: '3000', y: '30' },
      ],
    };
    const res = patchLutBytes(raw, doc, edit);
    expect(new TextDecoder().decode(res.bytes)).toBe('; header\n1000|10\n3000|30\n; footer note\n');
    verifyPatchedLut(raw, doc, edit, res);
  });

  it('parses pasted Excel TSV/CSV tables with full-width chars, thousands commas, headers, unit conversion, and mid-data errors', () => {
    const excelTsv = 'RPM\tTorque\n１，５００\t５．０\n6,000\t10.0';
    const resKgfm = parsePastedLutTable(excelTsv, 'kgfm');
    expect(resKgfm.ok).toBe(true);
    if (resKgfm.ok) {
      expect(resKgfm.skippedHeaderCount).toBe(1);
      expect(resKgfm.rows[0].x).toBe('1500');
      expect(Number(resKgfm.rows[0].y)).toBeCloseTo(49.03, 2);
      expect(resKgfm.rows[1].x).toBe('6000');
      expect(Number(resKgfm.rows[1].y)).toBeCloseTo(98.07, 2);
    }

    const csvQuoted = '"1,000", 20\n"2,000", 30';
    const resLbft = parsePastedLutTable(csvQuoted, 'lbft');
    expect(resLbft.ok).toBe(true);
    if (resLbft.ok) {
      expect(resLbft.rows[0].x).toBe('1000');
      expect(Number(resLbft.rows[0].y)).toBeCloseTo(27.12, 2);
    }

    // Mid-data non-numeric row must error with line number
    const badMid = '1000\t20\nfoo\tbar\n3000\t40';
    const resBad = parsePastedLutTable(badMid, 'Nm');
    expect(resBad.ok).toBe(false);
    if (!resBad.ok) {
      expect(resBad.errorLine).toBe(2);
    }
  });

  it('handles CP932 LUT becoming 100% ASCII on reconstruct (Opus Round 2 N1) and UTF-8 BOM LUT starting with data row without blank line (R-a)', () => {
    // N1 Case 3: CP932 power.lut where Japanese exists ONLY in inline/inter-row comments
    const cp932InlineOnly = new Uint8Array([
      ...enc.encode('1000|20 ;'),
      0x91, 0xac, // CP932 "速"
      ...enc.encode('\r\n; '),
      0x95, 0x5c, // CP932 "表"
      ...enc.encode('\r\n2000|40\r\n'),
    ]);
    const cpDoc = parseLutBytes('power.lut', cp932InlineOnly);
    expect(cpDoc.decoded.encoding).toBe('shift_jis');
    const cpEdit: LutEditPatch = {
      fileName: 'power.lut',
      mode: 'reconstruct',
      reconstructedRows: [
        { x: '1000', y: '25' },
        { x: '2000', y: '45' },
      ],
    };
    const cpRes = patchLutBytes(cp932InlineOnly, cpDoc, cpEdit);
    verifyPatchedLut(cp932InlineOnly, cpDoc, cpEdit, cpRes);
    expect(new TextDecoder().decode(cpRes.bytes)).toBe('1000|25\r\n2000|45\r\n');

    // R-a: UTF-8 with BOM where line 1 is immediately a data row -> NO extra blank line after BOM!
    const bomBytes = new Uint8Array([0xef, 0xbb, 0xbf, ...enc.encode('1000|20\r\n2000|40\r\n')]);
    const bomDoc = parseLutBytes('power.lut', bomBytes);
    expect(bomDoc.decoded.hasBom).toBe(true);
    expect(bomDoc.preambleByteEnd).toBe(3);
    const bomEdit: LutEditPatch = {
      fileName: 'power.lut',
      mode: 'reconstruct',
      reconstructedRows: [
        { x: '1000', y: '22' },
        { x: '3000', y: '50' },
      ],
    };
    const bomRes = patchLutBytes(bomBytes, bomDoc, bomEdit);
    verifyPatchedLut(bomBytes, bomDoc, bomEdit, bomRes);
    expect(bomRes.bytes.slice(0, 3)).toEqual(new Uint8Array([0xef, 0xbb, 0xbf]));
    expect(new TextDecoder().decode(bomRes.bytes.slice(3))).toBe('1000|22\r\n3000|50\r\n');
  });

  it('rejects extreme torque values (>= 1e15 after unit conversion) cleanly without throwing RangeError', () => {
    const res = parsePastedLutTable('1000 200000000000000\n2000 200000000000000', 'kgfm');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errorLine).toBe(1);
      expect(res.messageJa).toContain('許容範囲');
    }
  });

  it('treats identical-row reconstruct patch with no drivetrain loss as unchanged (changed: false)', () => {
    const raw = enc.encode('; header\n1000|10\n2000|20\n');
    const doc = parseLutBytes('power.lut', raw);
    const edit: LutEditPatch = {
      fileName: 'power.lut',
      mode: 'reconstruct',
      reconstructedRows: [
        { x: '1000', y: '10' },
        { x: '2000', y: '20' },
      ],
      drivetrainLossPct: null,
    };
    const res = patchLutBytes(raw, doc, edit);
    expect(res.changed).toBe(false);
    expect(res.reconstructed).toBe(false);
    expect(res.bytes).toEqual(raw);
    verifyPatchedLut(raw, doc, edit, res);
  });

  it('marks oversized/excessive-line LUT files unsupported and matches lutEdit filename safely', () => {
    const oversized = new Uint8Array(MAX_EDITABLE_TEXT_BYTES + 1);
    oversized.fill(0x31);
    expect(parseLutBytes('power.lut', oversized).decoded.encoding).toBe('unsupported');

    const manyLines = enc.encode('1000|20\n'.repeat(MAX_EDITABLE_TEXT_LINES + 1));
    expect(parseLutBytes('power.lut', manyLines).decoded.encoding).toBe('unsupported');

    const doc = parseLutBytes('power.lut', enc.encode('1000|20\n2000|30\n'));
    expect(isLutEditMatchingDocument({ fileName: 'power.lut' }, doc)).toBe(true);
    expect(isLutEditMatchingDocument({ fileName: 'other.lut' }, doc)).toBe(false);
    expect(isLutEditMatchingDocument({ fileName: 'power.lut' }, null)).toBe(false);
  });
});
