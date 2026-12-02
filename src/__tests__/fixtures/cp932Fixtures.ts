/**
 * Raw-byte Shift-JIS / CP932 test fixtures containing notorious 2nd-byte trap characters:
 * - '表' = 0x95 0x5C (2nd byte is '\\')
 * - 'ソ' = 0x83 0x5C (2nd byte is '\\')
 * - 'ゾ' = 0x83 0x5D (2nd byte is ']')
 * - 'ー' = 0x81 0x5B (2nd byte is '[')
 * - 'ポ' = 0x83 0x7C (2nd byte is '|')
 * - '能' = 0x94 0x5C (2nd byte is '\\')
 */

function asciiBytes(str: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < str.length; i++) {
    out.push(str.charCodeAt(i));
  }
  return out;
}

export const CP932_BYTES = {
  HYOU: [0x95, 0x5c], // 表 (2nd byte 0x5C = '\')
  SO: [0x83, 0x5c], // ソ (2nd byte 0x5C = '\')
  ZO: [0x83, 0x5d], // ゾ (2nd byte 0x5D = ']')
  CHOUON: [0x81, 0x5b], // ー (2nd byte 0x5B = '[')
  PO: [0x83, 0x7c], // ポ (2nd byte 0x7C = '|')
  NOU: [0x94, 0x5c], // 能 (2nd byte 0x5C = '\')
  TO: [0x83, 0x67], // ト
} as const;

export function buildCp932IniBytes(): Uint8Array {
  const bytes: number[] = [
    ...asciiBytes('[HEADER]\r\n'),
    ...asciiBytes('VERSION=2 ; '),
    ...CP932_BYTES.HYOU,
    ...CP932_BYTES.SO,
    ...CP932_BYTES.CHOUON,
    ...CP932_BYTES.TO,
    ...CP932_BYTES.PO,
    ...CP932_BYTES.ZO,
    ...asciiBytes('\r\n\r\n'),
    ...asciiBytes('[BASIC]\r\n'),
    ...asciiBytes('TOTALMASS=260 ; '),
    ...CP932_BYTES.NOU,
    ...CP932_BYTES.HYOU,
    ...asciiBytes(' kg\r\n'),
    ...asciiBytes('INERTIA=1.20, 0.90, 2.30 ; '),
    ...CP932_BYTES.PO,
    ...CP932_BYTES.CHOUON,
    ...CP932_BYTES.ZO,
    ...asciiBytes('\r\n'),
  ];
  return new Uint8Array(bytes);
}

export function buildCp932LutBytes(): Uint8Array {
  const bytes: number[] = [
    ...asciiBytes('; '),
    ...CP932_BYTES.PO,
    ...CP932_BYTES.HYOU,
    ...CP932_BYTES.SO,
    ...asciiBytes(' torque table\r\n'),
    ...asciiBytes('0|2\r\n'),
    ...asciiBytes('5000|50 ; '),
    ...CP932_BYTES.PO,
    ...asciiBytes('\r\n'),
    ...asciiBytes('10000|40'),
  ];
  return new Uint8Array(bytes);
}
