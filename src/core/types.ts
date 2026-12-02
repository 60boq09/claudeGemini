/**
 * Leaf type definitions for FSAE × Assetto Corsa Parameter Editor.
 * MUST NOT import any other module under src/core/ to guarantee zero circular dependencies.
 */

export type EditMode = 'easy' | 'detail';
export type TabId = 'body' | 'suspension' | 'powertrain' | 'tyreBrake' | 'review';
export type ZipLayout = 'with-data-folder' | 'flat';
export type DetectedEncoding = 'utf-8' | 'shift_jis' | 'unsupported';
export type EolStyle = '\r\n' | '\n';
export type PersistMode = 'off' | 'on' | 'paused' | 'memory-fallback';

/** Common AC whitespace characters: space, tab, CR, full-width ideographic space */
export const AC_WHITESPACE_RE = /[ \t\r\u3000]/;

export const BYTE_PATCH_PRIORITY = {
  EMPTY_VALUE_INSERT: 10,
  VALUE_OR_LINE_REPLACE: 20,
  TRAILING_LINE_APPEND: 30,
} as const;

export interface DecodedTextFile {
  encoding: DetectedEncoding;
  hasBom: boolean;
  isPureAscii: boolean;
  /** Byte offset after optional 3-byte UTF-8 BOM */
  contentByteOffset: number;
  /** Decoded string without leading UTF-8 BOM */
  text: string;
  /** Length = text.length + 1; maps UTF-16 index i -> byte offset in raw Uint8Array */
  charToByte: Int32Array;
  majorityEol: EolStyle;
  hasTrailingNewline: boolean;
}

export interface ByteReplacement {
  /** Inclusive start byte offset in original Uint8Array */
  byteStart: number;
  /** Exclusive end byte offset in original Uint8Array */
  byteEnd: number;
  /** Deterministic tie-breaker for zero-length insertions at same byteStart (ascending) */
  priority: number;
  replacement: Uint8Array;
}

export interface IniVectorPartSpan {
  raw: string;
  byteStart: number;
  byteEnd: number;
}

export interface IniKeySpan {
  section: string;
  key: string;
  rawValue: string;
  comment: string;
  lineIndex: number;
  lineByteStart: number;
  lineByteEnd: number;
  /** Byte offset right before lineEol (same as lineByteEnd when lineEol === null) */
  lineContentByteEnd: number;
  lineEol: EolStyle | null;
  eqGapBefore: string;
  eqGapAfter: string;
  valByteStart: number;
  valByteEnd: number;
  /** Populated when value splits into 3 comma-separated strict numbers */
  vectorParts?: [IniVectorPartSpan, IniVectorPartSpan, IniVectorPartSpan];
}

export interface IniLineInfo {
  lineIndex: number;
  byteStart: number;
  byteEnd: number;
  contentByteEnd: number;
  eol: EolStyle | null;
}

export interface IniSectionSpan {
  name: string;
  lineIndex: number;
  byteStart: number;
  byteEnd: number;
}

export interface IniParsedDocument {
  fileName: string;
  decoded: DecodedTextFile;
  lines: IniLineInfo[];
  sections: IniSectionSpan[];
  /** Last-wins effective entries: section -> key -> IniKeySpan */
  activeEntries: Map<string, Map<string, IniKeySpan>>;
  /** All occurrences of each key inside the last-wins section (used for duplicate GEAR deletion) */
  allEntriesInActiveSection: Map<string, Map<string, IniKeySpan[]>>;
  duplicateSections: string[];
  duplicateKeys: Array<{ section: string; key: string }>;
}

export interface LutRowSpan {
  rowIndex: number;
  rawX: string;
  rawY: string;
  x: number;
  y: number;
  xByteStart: number;
  xByteEnd: number;
  yByteStart: number;
  yByteEnd: number;
  lineByteStart: number;
  lineByteEnd: number;
  lineContentByteEnd: number;
  lineEol: EolStyle | null;
  hasInlineComment: boolean;
}

export interface LutParsedDocument {
  fileName: string;
  decoded: DecodedTextFile;
  preambleByteEnd: number;
  postambleByteStart: number;
  delimiterStyle: string;
  rows: LutRowSpan[];
  interRowCommentCount: number;
  inlineCommentCount: number;
  interRowBlankCount: number;
  malformedLines: number[];
}

export interface DatasetFileEntry {
  /** Unicode NFC normalized relative POSIX path under data root */
  normalizedPath: string;
  /** Original decoded relative POSIX path preserved for byte/name roundtrip export */
  originalPath: string;
  /** Independent Uint8Array (never a subarray view over a larger buffer) */
  bytes: Uint8Array;
}

export interface ValidationIssue {
  id: string;
  severity: 'error' | 'warning' | 'info';
  origin: 'user-edit' | 'base-data';
  file: string;
  section?: string;
  key?: string;
  messageJa: string;
}

export interface CarDataset {
  sourceKind: 'preset' | 'folder' | 'zip';
  displayName: string;
  baseHash: string;
  /** normalizedPath -> DatasetFileEntry */
  files: Map<string, DatasetFileEntry>;
  /** normalizedPath -> SHA-256 hex */
  fileHashes: Map<string, string>;
  hasSiblingDataAcd: boolean;
  loadWarnings: ValidationIssue[];
}

export type IniFieldPatch =
  | string
  | { kind: 'vector3'; parts: [string | null, string | null, string | null] };

export interface GearsOverride {
  count: number;
  /** Added gears (baseCount < k <= count). Missing key = unentered (triggers error). */
  addedGears: Record<number, string>;
}

export interface LutRowEdit {
  x?: string;
  y?: string;
}

export interface LutPointRaw {
  x: string;
  y: string;
}

export interface LutEditPatch {
  /** Resolved normalizedPath of the target LUT file */
  fileName: string;
  mode: 'row-patch' | 'reconstruct';
  /** row-patch only: original rowIndex -> pre-deduction input strings */
  rowEdits?: Record<number, LutRowEdit>;
  /** reconstruct only: full list of pre-deduction input rows */
  reconstructedRows?: LutPointRaw[];
  /** Optional one-shot drivetrain loss deduction (%) applied on export: y * (1 - pct/100) */
  drivetrainLossPct?: number | null;
}

export interface FilePatches {
  iniValues: Record<string, Record<string, Record<string, IniFieldPatch>>>;
  gearsOverride?: GearsOverride;
  lutEdit?: LutEditPatch;
}

export interface SnapshotExportJson {
  schemaVersion: 1;
  baseHash: string;
  fileHashes: Record<string, string>;
  name: string;
  memo: string;
  updatedAt: string;
  filePatches: FilePatches;
}

export interface StoredSnapshot extends SnapshotExportJson {
  id: string;
}

export interface VectorAxisMeta {
  labelJa: string;
  unitUi: string;
  unitFile: string;
}

export type ParamKind = 'number' | 'integer' | 'vector3' | 'string' | 'boolean01' | 'enum';

export interface ParamContext {
  parsedInis: Map<string, IniParsedDocument>;
  selectedCompoundIndex: number;
}

export interface ParamDef {
  id: string;
  tab: Exclude<TabId, 'review'>;
  group: string;
  mode: EditMode;
  file: string;
  resolveSection: (ctx: ParamContext) => string | null;
  key: string;
  resolveKey?: (ctx: ParamContext) => string[];
  kind: ParamKind;
  labelJa: string;
  unitUi: string;
  unitFile: string;
  vectorAxes?: [VectorAxisMeta, VectorAxisMeta, VectorAxisMeta];
  toUi?: (fileVal: number) => number;
  toFile?: (uiVal: number) => number;
  schemaDecimals: number;
  sliderMin?: number;
  sliderMax?: number;
  step?: number;
  hardMin?: number;
  hardMax?: number;
  hardMinExclusive?: boolean;
  hardMaxExclusive?: boolean;
  softMin?: number;
  softMax?: number;
  isEnabled?: (ctx: ParamContext) => { enabled: boolean; reasonJa?: string };
  enumOptions?: Array<{ value: string; labelJa: string }>;
  tooltipJa: string;
  cautionJa?: string;
}

export type DiffEntry =
  | {
      kind: 'ini-key';
      file: string;
      section: string;
      key: string;
      labelJa: string;
      beforeRaw: string;
      afterRaw: string;
      beforeDisplay: string;
      afterDisplay: string;
    }
  | {
      kind: 'gear-count';
      file: 'drivetrain.ini';
      beforeCount: number;
      afterCount: number;
    }
  | {
      kind: 'gear-line';
      file: 'drivetrain.ini';
      action: 'added' | 'deleted';
      gearNumber: number;
      beforeRaw?: string;
      afterRaw?: string;
      eofNewlineException?: boolean;
    }
  | {
      kind: 'lut-row';
      file: string;
      rowIndex: number;
      beforeX: string;
      beforeY: string;
      afterX: string;
      afterY: string;
    }
  | {
      kind: 'lut-reconstruct-table';
      file: string;
      beforeRows: LutPointRaw[];
      afterRows: LutPointRaw[];
      droppedCommentsCount: number;
      droppedBlankOrMalformedCount: number;
      drivetrainLossPct: number | null;
    }
  | {
      kind: 'lut-loss-meta';
      file: string;
      drivetrainLossPct: number;
    };

export interface FilePreviewModel {
  file: string;
  encoding: DetectedEncoding;
  hasBom: boolean;
  majorityEol: EolStyle;
  hasTrailingNewline: boolean;
  bytes: Uint8Array;
  previewText: string | null;
  changed: boolean;
}

export interface SetupCheckItem {
  id: string;
  category: 'changed-out-of-range' | 'base-out-of-range';
  sourceFile: string;
  sourceSection: string;
  sourceKey: string;
  labelJa: string;
  setupSection: string;
  currentValue: number;
  setupMin: number;
  setupMax: number;
  unit: string;
  messageJa: string;
}

export interface SetupCheckResult {
  hasSetupIni: boolean;
  items: SetupCheckItem[];
  notes: string[];
}

export interface TyreCompoundInfo {
  index: number;
  frontSection: string;
  rearSection: string;
  name: string;
  shortName: string;
  isDefault: boolean;
  thermalFrontSection?: string;
  thermalRearSection?: string;
}

export type TabSyncMessage =
  | { type: 'CLEAR_ALL'; senderTabId: string }
  | { type: 'STORAGE_DISCARDED'; senderTabId: string }
  | {
      type: 'PERSIST_MODE_CHANGED';
      senderTabId: string;
      newMode: PersistMode;
      baseHash?: string;
      revision?: number;
    }
  | { type: 'SAVED_REVISION'; senderTabId: string; revision: number; baseHash: string; updatedAt: string }
  | { type: 'BASE_REPLACED'; senderTabId: string; revision: number; baseHash: string; updatedAt: string };

export interface SyncConflictInfo {
  kind: 'autosave' | 'base-replaced' | 'persist-on-mismatch';
  remoteRevision?: number;
  remoteBaseHash?: string;
  messageJa: string;
}
