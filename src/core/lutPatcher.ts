import {
  countSignificantDecimals,
  decodeTextFile,
  encodeReplacementBytes,
  formatDecimal,
  isEncodingPreserved,
  parseStrictNumber,
  spliceBytes,
  trimAcWhitespace,
  trimAcWhitespaceBounds,
} from './codec';
import {
  createUnsupportedDecodedText,
  findIniCommentStart,
  MAX_EDITABLE_TEXT_BYTES,
  MAX_EDITABLE_TEXT_LINES,
  PatchVerificationError,
} from './iniPatcher';
import {
  BYTE_PATCH_PRIORITY,
  type ByteReplacement,
  type DatasetFileEntry,
  type IniParsedDocument,
  type LutEditPatch,
  type LutParsedDocument,
  type LutPointRaw,
  type LutRowSpan,
} from './types';

export interface PowerCurveResolution {
  expectedName: string;
  resolvedPath: string | null;
  caseMismatch: boolean;
}

export function isLutEditMatchingDocument(
  lutEdit: Pick<LutEditPatch, 'fileName'> | undefined,
  target: string | Pick<LutParsedDocument, 'fileName'> | null | undefined,
): boolean {
  if (!lutEdit || !target) return false;
  const targetName = typeof target === 'string' ? target : target.fileName;
  return lutEdit.fileName === targetName;
}

/**
 * Resolves POWER_CURVE file referenced in engine.ini [HEADER] (fallback: "power.lut").
 * Prefers exact match, falls back to case-insensitive match with caseMismatch flag.
 */
export function resolvePowerCurveFile(
  files: Map<string, DatasetFileEntry>,
  engineDoc?: IniParsedDocument
): PowerCurveResolution {
  const rawRef = engineDoc?.activeEntries.get('HEADER')?.get('POWER_CURVE')?.rawValue?.trim();
  const expectedName = rawRef && rawRef.length > 0 ? rawRef : 'power.lut';

  if (files.has(expectedName)) {
    return { expectedName, resolvedPath: expectedName, caseMismatch: false };
  }

  const lower = expectedName.toLowerCase();
  for (const key of files.keys()) {
    if (key.toLowerCase() === lower) {
      return { expectedName, resolvedPath: key, caseMismatch: true };
    }
  }

  return { expectedName, resolvedPath: null, caseMismatch: false };
}

/**
 * Parses an Assetto Corsa .lut file following actools LutDataFile.cs rules:
 * - Comments: ';' and '//' (except after ':')
 * - Exactly one '|' separator per data row
 * - Tracks preamble, postamble, majority delimiter style, and inter-row/inline comments
 */
export function parseLutBytes(fileName: string, bytes: Uint8Array): LutParsedDocument {
  const emptyDoc = (decoded: LutParsedDocument['decoded']): LutParsedDocument => ({
    fileName,
    decoded,
    preambleByteEnd: bytes.length,
    postambleByteStart: bytes.length,
    delimiterStyle: '|',
    rows: [],
    interRowCommentCount: 0,
    inlineCommentCount: 0,
    interRowBlankCount: 0,
    malformedLines: [],
  });

  if (bytes.length > MAX_EDITABLE_TEXT_BYTES) {
    return emptyDoc(createUnsupportedDecodedText());
  }

  const decoded = decodeTextFile(bytes);
  if (decoded.encoding === 'unsupported') {
    return emptyDoc(decoded);
  }

  const { text, charToByte } = decoded;
  const rows: LutRowSpan[] = [];
  const malformedLines: number[] = [];
  const delimCounts = new Map<string, number>();

  interface LineRecord {
    lineIndex: number;
    kind: 'data' | 'comment' | 'blank' | 'malformed';
    byteStart: number;
    byteEnd: number;
  }
  const lineRecords: LineRecord[] = [];

  let lineStartChar = 0;
  let lineIndex = 0;

  while (lineStartChar <= text.length) {
    if (lineStartChar === text.length && text.length > 0 && text.charCodeAt(text.length - 1) === 0x0a) {
      break;
    }
    if (lineIndex >= MAX_EDITABLE_TEXT_LINES) {
      return emptyDoc(createUnsupportedDecodedText());
    }

    const lfIdx = text.indexOf('\n', lineStartChar);
    const hasLf = lfIdx !== -1;
    const isCrlf = hasLf && lfIdx > lineStartChar && text.charCodeAt(lfIdx - 1) === 0x0d;
    const lineContentEndChar = hasLf ? (isCrlf ? lfIdx - 1 : lfIdx) : text.length;
    const lineEndChar = hasLf ? lfIdx + 1 : text.length;
    const lineEol = hasLf ? (isCrlf ? '\r\n' : '\n') : null;

    const lineByteStart = charToByte[lineStartChar];
    const lineContentByteEnd = charToByte[lineContentEndChar];
    const lineByteEnd = charToByte[lineEndChar];

    const lineText = text.slice(lineStartChar, lineContentEndChar);
    const commentStart = findIniCommentStart(lineText);
    const hasComment = commentStart < lineText.length;
    const codePart = lineText.slice(0, commentStart);
    const trimmedBounds = trimAcWhitespaceBounds(codePart);

    if (trimmedBounds.start === trimmedBounds.end) {
      lineRecords.push({
        lineIndex,
        kind: hasComment ? 'comment' : 'blank',
        byteStart: lineByteStart,
        byteEnd: lineByteEnd,
      });
    } else {
      // Count '|' characters
      const pipes: number[] = [];
      for (let i = trimmedBounds.start; i < trimmedBounds.end; i++) {
        if (codePart[i] === '|') pipes.push(i);
      }

      if (pipes.length !== 1) {
        malformedLines.push(lineIndex);
        lineRecords.push({
          lineIndex,
          kind: 'malformed',
          byteStart: lineByteStart,
          byteEnd: lineByteEnd,
        });
      } else {
        const pipeIdx = pipes[0];
        const xBounds = trimAcWhitespaceBounds(codePart, trimmedBounds.start, pipeIdx);
        const yBounds = trimAcWhitespaceBounds(codePart, pipeIdx + 1, trimmedBounds.end);
        const rawX = codePart.slice(xBounds.start, xBounds.end);
        const rawY = codePart.slice(yBounds.start, yBounds.end);
        const xNum = parseStrictNumber(rawX);
        const yNum = parseStrictNumber(rawY);

        if (xNum === null || yNum === null) {
          malformedLines.push(lineIndex);
          lineRecords.push({
            lineIndex,
            kind: 'malformed',
            byteStart: lineByteStart,
            byteEnd: lineByteEnd,
          });
        } else {
          const delim = codePart.slice(xBounds.end, yBounds.start);
          delimCounts.set(delim, (delimCounts.get(delim) ?? 0) + 1);
          rows.push({
            rowIndex: rows.length,
            rawX,
            rawY,
            x: xNum,
            y: yNum,
            xByteStart: charToByte[lineStartChar + xBounds.start],
            xByteEnd: charToByte[lineStartChar + xBounds.end],
            yByteStart: charToByte[lineStartChar + yBounds.start],
            yByteEnd: charToByte[lineStartChar + yBounds.end],
            lineByteStart,
            lineByteEnd,
            lineContentByteEnd,
            lineEol,
            hasInlineComment: hasComment,
          });
          lineRecords.push({
            lineIndex,
            kind: 'data',
            byteStart: lineByteStart,
            byteEnd: lineByteEnd,
          });
        }
      }
    }

    lineIndex++;
    if (!hasLf) break;
    lineStartChar = lineEndChar;
  }

  // Determine preamble / postamble and inter-row comment/blank counts
  let firstDataRecIdx = -1;
  let lastDataRecIdx = -1;
  for (let i = 0; i < lineRecords.length; i++) {
    if (lineRecords[i].kind === 'data') {
      if (firstDataRecIdx === -1) firstDataRecIdx = i;
      lastDataRecIdx = i;
    }
  }

  const preambleByteEnd = firstDataRecIdx !== -1 ? lineRecords[firstDataRecIdx].byteStart : bytes.length;
  const postambleByteStart = lastDataRecIdx !== -1 ? lineRecords[lastDataRecIdx].byteEnd : bytes.length;

  let interRowCommentCount = 0;
  let interRowBlankCount = 0;
  if (firstDataRecIdx !== -1 && lastDataRecIdx > firstDataRecIdx) {
    for (let i = firstDataRecIdx + 1; i < lastDataRecIdx; i++) {
      if (lineRecords[i].kind === 'comment') interRowCommentCount++;
      else if (lineRecords[i].kind === 'blank') interRowBlankCount++;
    }
  }

  let inlineCommentCount = 0;
  for (const r of rows) {
    if (r.hasInlineComment) inlineCommentCount++;
  }

  // Majority delimiter style (default "|")
  let delimiterStyle = '|';
  let maxDelimCount = 0;
  for (const [d, count] of delimCounts.entries()) {
    if (count > maxDelimCount) {
      maxDelimCount = count;
      delimiterStyle = d;
    }
  }

  return {
    fileName,
    decoded,
    preambleByteEnd,
    postambleByteStart,
    delimiterStyle,
    rows,
    interRowCommentCount,
    inlineCommentCount,
    interRowBlankCount,
    malformedLines,
  };
}

/**
 * Formats an effective torque value with optional drivetrain loss deduction.
 */
export function computeEffectiveTorqueRaw(
  inputYRaw: string,
  origYRaw: string | undefined,
  drivetrainLossPct: number | null | undefined
): string {
  if (drivetrainLossPct == null) {
    return inputYRaw;
  }
  const yNum = parseStrictNumber(inputYRaw);
  if (yNum === null) return inputYRaw;
  const origDecimals = origYRaw !== undefined ? countSignificantDecimals(origYRaw) : countSignificantDecimals(inputYRaw);
  const digits = Math.max(origDecimals, 2);
  const effective = yNum * (1 - drivetrainLossPct / 100);
  return formatDecimal(effective, digits);
}

/**
 * Returns the merged pre-deduction input rows (used for UI editing and row-patch -> reconstruct transition).
 */
export function getLutInputRows(doc: LutParsedDocument, lutEdit?: LutEditPatch): LutPointRaw[] {
  if (!lutEdit) {
    return doc.rows.map((r) => ({ x: r.rawX, y: r.rawY }));
  }
  if (lutEdit.mode === 'reconstruct' && lutEdit.reconstructedRows) {
    return lutEdit.reconstructedRows.map((r) => ({ x: r.x, y: r.y }));
  }
  return doc.rows.map((r) => ({
    x: lutEdit.rowEdits?.[r.rowIndex]?.x ?? r.rawX,
    y: lutEdit.rowEdits?.[r.rowIndex]?.y ?? r.rawY,
  }));
}

/**
 * Returns the effective output rows written to the .lut file (after applying optional drivetrainLossPct).
 */
export function getLutEffectiveRows(doc: LutParsedDocument, lutEdit?: LutEditPatch): LutPointRaw[] {
  const inputRows = getLutInputRows(doc, lutEdit);
  const lossPct = lutEdit?.drivetrainLossPct ?? null;
  if (lossPct == null) return inputRows;

  return inputRows.map((row, idx) => {
    const origY = lutEdit?.mode === 'row-patch' ? doc.rows[idx]?.rawY : undefined;
    return {
      x: row.x,
      y: computeEffectiveTorqueRaw(row.y, origY, lossPct),
    };
  });
}

/**
 * Normalizes a row-patch LutEditPatch by dropping No-Op row edits, returning undefined if fully unchanged.
 */
export function normalizeLutEdit(doc: LutParsedDocument, lutEdit: LutEditPatch | undefined): LutEditPatch | undefined {
  if (!lutEdit) return undefined;
  const lossPct = lutEdit.drivetrainLossPct ?? null;

  if (lutEdit.mode === 'reconstruct') {
    const rows = lutEdit.reconstructedRows ?? [];
    if (
      lossPct === null &&
      rows.length === doc.rows.length &&
      rows.every((r, i) => r.x === doc.rows[i].rawX && r.y === doc.rows[i].rawY)
    ) {
      return undefined;
    }
    return {
      fileName: lutEdit.fileName,
      mode: 'reconstruct',
      reconstructedRows: rows,
      drivetrainLossPct: lossPct,
    };
  }

  const cleanedEdits: Record<number, { x?: string; y?: string }> = Object.create(null);
  let hasAnyEdit = false;

  if (lutEdit.rowEdits) {
    for (const key of Object.keys(lutEdit.rowEdits)) {
      if (!Object.hasOwn(lutEdit.rowEdits, key)) continue;
      const idx = Number.parseInt(key, 10);
      const orig = doc.rows[idx];
      if (!orig) continue;
      const edit = lutEdit.rowEdits[idx];
      if (!edit) continue;

      const nextEntry: { x?: string; y?: string } = {};
      if (edit.x !== undefined) {
        const xNum = parseStrictNumber(edit.x);
        const xDigits = Math.max(countSignificantDecimals(orig.rawX), 2);
        const isNoOpX =
          edit.x === orig.rawX ||
          (xNum !== null && formatDecimal(xNum, xDigits) === formatDecimal(orig.x, xDigits));
        if (!isNoOpX) {
          nextEntry.x = edit.x;
        }
      }
      if (edit.y !== undefined) {
        const yNum = parseStrictNumber(edit.y);
        const yDigits = Math.max(countSignificantDecimals(orig.rawY), 2);
        const isNoOpY =
          edit.y === orig.rawY ||
          (yNum !== null && formatDecimal(yNum, yDigits) === formatDecimal(orig.y, yDigits));
        if (!isNoOpY) {
          nextEntry.y = edit.y;
        }
      }
      if (nextEntry.x !== undefined || nextEntry.y !== undefined) {
        cleanedEdits[idx] = nextEntry;
        hasAnyEdit = true;
      }
    }
  }

  if (!hasAnyEdit && lossPct === null) {
    return undefined;
  }

  return {
    fileName: lutEdit.fileName,
    mode: 'row-patch',
    rowEdits: cleanedEdits,
    drivetrainLossPct: lossPct,
  };
}

export interface LutPatchResult {
  bytes: Uint8Array;
  changed: boolean;
  reconstructed: boolean;
  patchedRowIndices: Set<number>;
}

/**
 * Applies LUT edits either via byte-level row-patch (preserving all comments/blanks/EOLs)
 * or reconstruction (preserving preamble, postamble, majorityEol, delimiterStyle, trailing newline).
 */
export function patchLutBytes(
  originalBytes: Uint8Array,
  doc: LutParsedDocument,
  lutEdit: LutEditPatch | undefined
): LutPatchResult {
  const patchedRowIndices = new Set<number>();

  if (!lutEdit || doc.decoded.encoding === 'unsupported') {
    return { bytes: originalBytes.slice(), changed: false, reconstructed: false, patchedRowIndices };
  }

  const encoding = doc.decoded.encoding;

  if (lutEdit.mode === 'row-patch') {
    const replacements: ByteReplacement[] = [];
    const lossPct = lutEdit.drivetrainLossPct ?? null;

    for (const row of doc.rows) {
      const edit = lutEdit.rowEdits?.[row.rowIndex];
      const nextX = edit?.x ?? row.rawX;
      const inputY = edit?.y ?? row.rawY;
      const nextY = computeEffectiveTorqueRaw(inputY, row.rawY, lossPct);

      let rowChanged = false;
      if (nextX !== row.rawX) {
        replacements.push({
          byteStart: row.xByteStart,
          byteEnd: row.xByteEnd,
          priority: BYTE_PATCH_PRIORITY.VALUE_OR_LINE_REPLACE,
          replacement: encodeReplacementBytes(nextX, encoding),
        });
        rowChanged = true;
      }
      if (nextY !== row.rawY) {
        replacements.push({
          byteStart: row.yByteStart,
          byteEnd: row.yByteEnd,
          priority: BYTE_PATCH_PRIORITY.VALUE_OR_LINE_REPLACE,
          replacement: encodeReplacementBytes(nextY, encoding),
        });
        rowChanged = true;
      }
      if (rowChanged) {
        patchedRowIndices.add(row.rowIndex);
      }
    }

    const outBytes = spliceBytes(originalBytes, replacements, encoding);
    return {
      bytes: outBytes,
      changed: replacements.length > 0,
      reconstructed: false,
      patchedRowIndices,
    };
  }

  // Reconstruct mode (FR-02-3 rules ①-⑤)
  const effectiveRows = getLutEffectiveRows(doc, lutEdit);
  if (
    lutEdit.drivetrainLossPct == null &&
    effectiveRows.length === doc.rows.length &&
    effectiveRows.every((r, i) => r.x === doc.rows[i].rawX && r.y === doc.rows[i].rawY)
  ) {
    return { bytes: originalBytes.slice(), changed: false, reconstructed: false, patchedRowIndices };
  }
  const eol = doc.decoded.majorityEol;
  // R7: Ensure ASCII delimiter when encoding is shift_jis (e.g. if original used \u3000 around '|')
  const delim =
    encoding === 'shift_jis'
      ? doc.delimiterStyle.replace(/[^\x00-\x7f]/g, ' ')
      : doc.delimiterStyle;
  const preamble = originalBytes.subarray(0, doc.preambleByteEnd);
  const postamble = originalBytes.subarray(doc.postambleByteStart);

  const chunks: Uint8Array[] = [];
  if (preamble.byteLength > 0) {
    chunks.push(preamble);
    // R-a: Only insert EOL when preamble actually contains content beyond BOM (not BOM-only!)
    // and does not already end with '\n', so first data row does not concatenate onto comment.
    if (
      preamble.byteLength > doc.decoded.contentByteOffset &&
      preamble[preamble.byteLength - 1] !== 0x0a &&
      effectiveRows.length > 0
    ) {
      chunks.push(encodeReplacementBytes(eol, encoding));
    }
  }

  if (effectiveRows.length > 0) {
    const bodyText = effectiveRows.map((r) => `${r.x}${delim}${r.y}`).join(eol);
    chunks.push(encodeReplacementBytes(bodyText, encoding));
    if (postamble.byteLength > 0) {
      chunks.push(encodeReplacementBytes(eol, encoding));
    } else if (doc.decoded.hasTrailingNewline) {
      chunks.push(encodeReplacementBytes(eol, encoding));
    }
  }

  if (postamble.byteLength > 0) {
    chunks.push(postamble);
  }

  let totalLen = 0;
  for (const c of chunks) totalLen += c.byteLength;
  const outBytes = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    outBytes.set(c, pos);
    pos += c.byteLength;
  }

  return {
    bytes: outBytes,
    changed: true,
    reconstructed: true,
    patchedRowIndices,
  };
}

/**
 * Pre-export self-verification for patched LUT files (NFR-05 safety net).
 */
export function verifyPatchedLut(
  originalBytes: Uint8Array,
  origDoc: LutParsedDocument,
  lutEdit: LutEditPatch | undefined,
  result: LutPatchResult
): void {
  if (!result.changed) {
    if (result.bytes.byteLength !== originalBytes.byteLength) {
      throw new PatchVerificationError(`${origDoc.fileName}: 無変更のはずですがバイト長が変化しました。`);
    }
    for (let i = 0; i < originalBytes.byteLength; i++) {
      if (originalBytes[i] !== result.bytes[i]) {
        throw new PatchVerificationError(`${origDoc.fileName}: 無変更のはずですがバイト ${i} が変化しました。`);
      }
    }
    return;
  }

  const reparsed = parseLutBytes(origDoc.fileName, result.bytes);
  if (!isEncodingPreserved(origDoc.decoded, reparsed.decoded)) {
    throw new PatchVerificationError(`${origDoc.fileName}: エンコーディングまたは BOM が変化しました。`);
  }

  const expectedRows = getLutEffectiveRows(origDoc, lutEdit);
  if (reparsed.rows.length !== expectedRows.length) {
    throw new PatchVerificationError(
      `${origDoc.fileName}: 再パース行数が一致しません (期待: ${expectedRows.length}, 実際: ${reparsed.rows.length})`
    );
  }
  for (let i = 0; i < expectedRows.length; i++) {
    if (reparsed.rows[i].rawX !== expectedRows[i].x || reparsed.rows[i].rawY !== expectedRows[i].y) {
      throw new PatchVerificationError(
        `${origDoc.fileName}: 行 ${i + 1} の検証不一致 (期待: ${expectedRows[i].x}|${expectedRows[i].y}, 実際: ${reparsed.rows[i].rawX}|${reparsed.rows[i].rawY})`
      );
    }
  }

  const assertSlicesEqual = (a: Uint8Array, b: Uint8Array, label: string) => {
    if (a.byteLength !== b.byteLength) {
      throw new PatchVerificationError(`${origDoc.fileName}: ${label} のバイト長が変化しました。`);
    }
    for (let i = 0; i < a.byteLength; i++) {
      if (a[i] !== b[i]) {
        throw new PatchVerificationError(`${origDoc.fileName}: ${label} のバイトが変化しました。`);
      }
    }
  };

  if (!result.reconstructed) {
    // Row-patch mode: assert preamble, postamble, all inter-row comments/blanks, AND untouched rows are byte-identical
    assertSlicesEqual(
      originalBytes.subarray(0, origDoc.preambleByteEnd),
      result.bytes.subarray(0, reparsed.preambleByteEnd),
      '先頭コメント/空行 (preamble)'
    );
    assertSlicesEqual(
      originalBytes.subarray(origDoc.postambleByteStart),
      result.bytes.subarray(reparsed.postambleByteStart),
      '末尾コメント/空行 (postamble)'
    );
    for (let i = 0; i < origDoc.rows.length; i++) {
      const oRow = origDoc.rows[i];
      const nRow = reparsed.rows[i];
      // Verify inter-row gap (comments / blank lines / malformed lines) between row i-1 and row i
      if (i > 0) {
        assertSlicesEqual(
          originalBytes.subarray(origDoc.rows[i - 1].lineByteEnd, oRow.lineByteStart),
          result.bytes.subarray(reparsed.rows[i - 1].lineByteEnd, nRow.lineByteStart),
          `行 ${i}〜${i + 1} 間のコメント/空行`
        );
      }
      if (result.patchedRowIndices.has(i)) continue;
      assertSlicesEqual(
        originalBytes.subarray(oRow.lineByteStart, oRow.lineByteEnd),
        result.bytes.subarray(nRow.lineByteStart, nRow.lineByteEnd),
        `未編集データ行 ${i + 1}`
      );
    }
  } else {
    // Reconstruct mode: assert preamble (including exact boundary without BOM blank line), postamble, and trailing newline (FR-02-3 ①, ③)
    const origPre = originalBytes.subarray(0, origDoc.preambleByteEnd);
    const origPost = originalBytes.subarray(origDoc.postambleByteStart);
    assertSlicesEqual(origPre, result.bytes.subarray(0, origPre.byteLength), '再構成 preamble');
    const insertedPreambleEol =
      origPre.byteLength > origDoc.decoded.contentByteOffset &&
      origPre[origPre.byteLength - 1] !== 0x0a &&
      expectedRows.length > 0;
    const expectedPreambleEnd =
      origPre.byteLength + (insertedPreambleEol ? origDoc.decoded.majorityEol.length : 0);
    if (expectedRows.length > 0 && reparsed.preambleByteEnd !== expectedPreambleEnd) {
      throw new PatchVerificationError(
        `${origDoc.fileName}: 再構成後の先頭位置が一致しません (期待: ${expectedPreambleEnd}, 実際: ${reparsed.preambleByteEnd})`
      );
    }
    if (origPost.byteLength > 0) {
      assertSlicesEqual(
        origPost,
        result.bytes.subarray(result.bytes.byteLength - origPost.byteLength),
        '再構成 postamble'
      );
      if (expectedRows.length > 0 && reparsed.postambleByteStart !== result.bytes.byteLength - origPost.byteLength) {
        throw new PatchVerificationError(
          `${origDoc.fileName}: 再構成後の末尾コメント開始位置が変化しました。`
        );
      }
    } else if (expectedRows.length > 0 && reparsed.decoded.hasTrailingNewline !== origDoc.decoded.hasTrailingNewline) {
      throw new PatchVerificationError(`${origDoc.fileName}: 再構成後の末尾改行の有無が変化しました。`);
    }
  }
}

export type TorqueImportUnit = 'Nm' | 'kgfm' | 'lbft';

const TORQUE_UNIT_FACTORS: Record<TorqueImportUnit, number> = {
  Nm: 1,
  kgfm: 9.80665,
  lbft: 1.3558179483,
};

export type LutPasteResult =
  | { ok: true; rows: LutPointRaw[]; skippedHeaderCount: number }
  | { ok: false; errorLine: number; messageJa: string };

function normalizeFullWidthForPaste(input: string): string {
  return input
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/．/g, '.')
    .replace(/，/g, ',')
    .replace(/[－−]/g, '-')
    .replace(/＋/g, '+')
    .replace(/｜/g, '|')
    .replace(/；/g, ';')
    .replace(/\u3000/g, ' ');
}

interface ParsedCsvField {
  value: string;
  quoted: boolean;
}

function splitCsvLine(line: string): ParsedCsvField[] {
  const fields: ParsedCsvField[] = [];
  let cur = '';
  let inQuotes = false;
  let sawQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
        sawQuotes = true;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push({ value: cur.trim(), quoted: sawQuotes });
      cur = '';
      sawQuotes = false;
    } else {
      cur += ch;
    }
  }
  fields.push({ value: cur.trim(), quoted: sawQuotes });
  return fields;
}

function hasUnquotedComma(line: string): boolean {
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ',' && !inQuotes) return true;
  }
  return false;
}

const THOUSANDS_COMMA_RE = /^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;

function cleanNumericToken(token: string, allowThousandsComma: boolean): string {
  let s = trimAcWhitespace(token);
  let wasQuoted = false;
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    s = s.slice(1, -1).trim();
    wasQuoted = true;
  }
  if ((wasQuoted || allowThousandsComma) && THOUSANDS_COMMA_RE.test(s)) {
    s = s.replace(/,/g, '');
  }
  return s;
}

/**
 * Parses pasted Excel / CSV / TSV / pipe-delimited torque curve data:
 * - Normalizes full-width digits and symbols
 * - Detects delimiter ONCE across the entire block (\t -> | -> ; -> , -> whitespace)
 * - Strips thousands commas safely
 * - Skips up to 2 leading non-numeric header lines; mid-data non-numeric rows return line-numbered error
 * - Converts torque unit to Nm
 */
export function parsePastedLutTable(rawText: string, unit: TorqueImportUnit = 'Nm'): LutPasteResult {
  const normalized = normalizeFullWidthForPaste(rawText);
  const rawLines = normalized.split(/\r?\n/);

  const nonEmptyLines: Array<{ lineNo: number; text: string }> = [];
  for (let i = 0; i < rawLines.length; i++) {
    const t = rawLines[i].trim();
    if (t.length === 0) continue;
    nonEmptyLines.push({ lineNo: i + 1, text: t });
  }

  if (nonEmptyLines.length === 0) {
    return { ok: false, errorLine: 1, messageJa: '貼り付けデータが空です。' };
  }

  // Detect delimiter once across the whole block
  let delimiter: '\t' | '|' | ';' | ',' | 'ws' = 'ws';
  if (nonEmptyLines.some((l) => l.text.includes('\t'))) delimiter = '\t';
  else if (nonEmptyLines.some((l) => l.text.includes('|'))) delimiter = '|';
  else if (nonEmptyLines.some((l) => l.text.includes(';'))) delimiter = ';';
  else if (nonEmptyLines.some((l) => hasUnquotedComma(l.text))) delimiter = ',';

  const factor = TORQUE_UNIT_FACTORS[unit];
  const rows: LutPointRaw[] = [];
  let dataStarted = false;
  let skippedHeaderCount = 0;

  for (const entry of nonEmptyLines) {
    let rawX = '';
    let rawY = '';
    if (delimiter === ',') {
      const fields = splitCsvLine(entry.text);
      if (fields.length >= 2) {
        rawX = cleanNumericToken(fields[0].value, fields[0].quoted);
        rawY = cleanNumericToken(fields[1].value, fields[1].quoted);
      }
    } else if (delimiter === 'ws') {
      const tokens = entry.text.split(/\s+/).filter(Boolean);
      if (tokens.length >= 2) {
        rawX = cleanNumericToken(tokens[0], true);
        rawY = cleanNumericToken(tokens[1], true);
      }
    } else {
      const tokens = entry.text.split(delimiter).map((s) => s.trim());
      if (tokens.length >= 2) {
        rawX = cleanNumericToken(tokens[0], true);
        rawY = cleanNumericToken(tokens[1], true);
      }
    }
    const xNum = parseStrictNumber(rawX);
    const yNum = parseStrictNumber(rawY);

    if (xNum === null || yNum === null) {
      if (!dataStarted && skippedHeaderCount < 2) {
        skippedHeaderCount++;
        continue;
      }
      return {
        ok: false,
        errorLine: entry.lineNo,
        messageJa: `${entry.lineNo} 行目を数値（RPM とトルクの 2 列）として読み取れませんでした: "${entry.text}"`,
      };
    }

    dataStarted = true;
    const yConverted = yNum * factor;
    if (
      !Number.isFinite(xNum) ||
      !Number.isFinite(yConverted) ||
      Math.abs(xNum) >= 1e15 ||
      Math.abs(yConverted) >= 1e15
    ) {
      return {
        ok: false,
        errorLine: entry.lineNo,
        messageJa: `${entry.lineNo} 行目の数値が許容範囲（±1e15 未満）を超えています: "${entry.text}"`,
      };
    }
    const xFormatted = formatDecimal(xNum, Math.min(countSignificantDecimals(rawX), 2));
    const yDigits = unit === 'Nm' ? Math.max(countSignificantDecimals(rawY), 2) : 2;
    const yFormatted = formatDecimal(yConverted, yDigits);

    rows.push({ x: xFormatted, y: yFormatted });
  }

  if (rows.length < 2) {
    return {
      ok: false,
      errorLine: 1,
      messageJa: '有効なデータ行が 2 行未満です。RPM とトルクの 2 列データを貼り付けてください。',
    };
  }
  if (rows.length > 1000) {
    return {
      ok: false,
      errorLine: 1001,
      messageJa: '行数が上限（1,000 行）を超えています。',
    };
  }

  return { ok: true, rows, skippedHeaderCount };
}
