import { parseStrictNumber, trimAcWhitespace } from '../core/codec';
import { inspectDrivetrainGears } from '../core/iniPatcher';
import {
  getLutInputRows,
  normalizeLutEdit,
  type PowerCurveResolution,
} from '../core/lutPatcher';
import { parseWorkspaceDocuments } from '../core/patchApplier';
import {
  LATERAL_GRIP_KEYS,
  LONGITUDINAL_GRIP_KEYS,
  collectGripKeySpecs,
  computeSyncedGripValues,
  type GripAxisDirection,
} from '../core/physics';
import { getDefaultCompoundIndex } from '../core/schema';
import type {
  CarDataset,
  EditMode,
  FilePatches,
  IniFieldPatch,
  IniParsedDocument,
  LutEditPatch,
  LutParsedDocument,
  LutPointRaw,
  PersistMode,
  StoredSnapshot,
  SyncConflictInfo,
  TabId,
  ZipLayout,
} from '../core/types';

export interface NoticeBanner {
  kind: 'info' | 'warning' | 'error';
  messageJa: string;
}

export interface WorkspaceState {
  dataset: CarDataset;
  parsedInis: Map<string, IniParsedDocument>;
  powerCurveResolution: PowerCurveResolution | null;
  parsedLut: LutParsedDocument | null;
  filePatches: FilePatches;
  editMode: EditMode;
  activeTab: TabId;
  selectedCompoundIndex: number;
  zipLayout: ZipLayout;
  dirtySource: 'none' | 'user' | 'sync';
  persistenceMode: PersistMode;
  hasPausedStorageData: boolean;
  syncConflict: SyncConflictInfo | null;
  snapshots: StoredSnapshot[];
  noticeBanner: NoticeBanner | null;
  loadError: string | null;
  loadGeneration: number;
}

export function createEmptyFilePatches(): FilePatches {
  return { iniValues: Object.create(null) };
}

export function createInitialWorkspaceState(dataset: CarDataset): WorkspaceState {
  const docs = parseWorkspaceDocuments(dataset);
  const defaultCompound = getDefaultCompoundIndex(docs.parsedInis.get('tyres.ini'));
  return {
    dataset,
    parsedInis: docs.parsedInis,
    powerCurveResolution: docs.powerCurveResolution,
    parsedLut: docs.parsedLut,
    filePatches: createEmptyFilePatches(),
    editMode: 'easy',
    activeTab: 'body',
    selectedCompoundIndex: defaultCompound,
    zipLayout: 'with-data-folder',
    dirtySource: 'none',
    persistenceMode: 'off',
    hasPausedStorageData: false,
    syncConflict: null,
    snapshots: [],
    noticeBanner: null,
    loadError: null,
    loadGeneration: 0,
  };
}

export function hasAnyPatches(patches: FilePatches): boolean {
  for (const f of Object.keys(patches.iniValues)) {
    if (!Object.hasOwn(patches.iniValues, f)) continue;
    const secs = patches.iniValues[f];
    for (const s of Object.keys(secs)) {
      if (!Object.hasOwn(secs, s)) continue;
      if (Object.keys(secs[s]).length > 0) return true;
    }
  }
  if (patches.gearsOverride !== undefined) return true;
  if (patches.lutEdit !== undefined) return true;
  return false;
}

function cloneIniValues(
  src: Record<string, Record<string, Record<string, IniFieldPatch>>>
): Record<string, Record<string, Record<string, IniFieldPatch>>> {
  const out: Record<string, Record<string, Record<string, IniFieldPatch>>> = Object.create(null);
  for (const f of Object.keys(src)) {
    if (!Object.hasOwn(src, f)) continue;
    const secSrc = src[f];
    const secOut: Record<string, Record<string, IniFieldPatch>> = Object.create(null);
    let hasSec = false;
    for (const s of Object.keys(secSrc)) {
      if (!Object.hasOwn(secSrc, s)) continue;
      const keySrc = secSrc[s];
      const keyOut: Record<string, IniFieldPatch> = Object.create(null);
      let hasKey = false;
      for (const k of Object.keys(keySrc)) {
        if (!Object.hasOwn(keySrc, k)) continue;
        const v = keySrc[k];
        keyOut[k] =
          typeof v === 'string'
            ? v
            : { kind: 'vector3', parts: [v.parts[0], v.parts[1], v.parts[2]] };
        hasKey = true;
      }
      if (hasKey) {
        secOut[s] = keyOut;
        hasSec = true;
      }
    }
    if (hasSec) {
      out[f] = secOut;
    }
  }
  return out;
}

function setIniPatchEntry(
  iniValues: Record<string, Record<string, Record<string, IniFieldPatch>>>,
  file: string,
  section: string,
  key: string,
  value: IniFieldPatch | null
): Record<string, Record<string, Record<string, IniFieldPatch>>> {
  const next = cloneIniValues(iniValues);
  if (value === null) {
    if (next[file]?.[section]) {
      delete next[file][section][key];
      if (Object.keys(next[file][section]).length === 0) {
        delete next[file][section];
      }
      if (Object.keys(next[file]).length === 0) {
        delete next[file];
      }
    }
    return next;
  }

  if (!next[file]) next[file] = Object.create(null);
  if (!next[file][section]) next[file][section] = Object.create(null);
  next[file][section][key] = value;
  return next;
}

export type WorkspaceAction =
  | {
      type: 'LOAD_DATASET_SUCCESS';
      dataset: CarDataset;
      filePatches?: FilePatches;
      dirtySource?: 'none' | 'user' | 'sync';
      snapshots?: StoredSnapshot[];
    }
  | { type: 'LOAD_DATASET_FAILURE'; errorJa: string }
  | { type: 'CLEAR_LOAD_ERROR' }
  | { type: 'INCREMENT_LOAD_GENERATION' }
  | {
      type: 'SET_INI_SCALAR';
      file: string;
      section: string;
      key: string;
      patchValue: string | null;
    }
  | {
      type: 'SET_INI_VECTOR3_PART';
      file: string;
      section: string;
      key: string;
      partIndex: 0 | 1 | 2;
      patchValue: string | null;
    }
  | { type: 'RESET_INI_KEY'; file: string; section: string; key: string }
  | {
      type: 'APPLY_GRIP_MULTIPLIER';
      section: string;
      direction: GripAxisDirection;
      multiplier: number;
    }
  | { type: 'RESET_GRIP_GROUP'; section: string; direction: GripAxisDirection }
  | { type: 'SET_GEAR_COUNT'; count: number }
  | { type: 'SET_ADDED_GEAR_VALUE'; gearNumber: number; value: string }
  | { type: 'RESET_GEARS' }
  | { type: 'SET_LUT_ROW_CELL'; rowIndex: number; col: 'x' | 'y'; value: string }
  | { type: 'ADD_LUT_ROW'; row?: LutPointRaw }
  | { type: 'DELETE_LUT_ROW'; rowIndex: number }
  | { type: 'SORT_LUT_ROWS' }
  | { type: 'REPLACE_LUT_ROWS'; rows: LutPointRaw[] }
  | { type: 'SET_LUT_DRIVETRAIN_LOSS'; lossPct: number | null }
  | { type: 'RESET_LUT' }
  | { type: 'RESET_ALL_PATCHES' }
  | { type: 'APPLY_SNAPSHOT_PATCHES'; filePatches: FilePatches; noticeJa?: string }
  | { type: 'SET_EDIT_MODE'; editMode: EditMode }
  | { type: 'SET_ACTIVE_TAB'; tab: TabId }
  | { type: 'SET_SELECTED_COMPOUND'; compoundIndex: number }
  | { type: 'SET_ZIP_LAYOUT'; layout: ZipLayout }
  | { type: 'SET_PERSISTENCE_STATE'; mode: PersistMode; hasPausedStorageData: boolean }
  | { type: 'SET_SYNC_CONFLICT'; conflict: SyncConflictInfo | null }
  | { type: 'SET_SNAPSHOTS'; snapshots: StoredSnapshot[] }
  | { type: 'ADD_SNAPSHOT'; snapshot: StoredSnapshot }
  | { type: 'DELETE_SNAPSHOT'; id: string }
  | { type: 'SET_NOTICE_BANNER'; notice: NoticeBanner | null };

export function workspaceReducer(state: WorkspaceState, action: WorkspaceAction): WorkspaceState {
  switch (action.type) {
    case 'LOAD_DATASET_SUCCESS': {
      const docs = parseWorkspaceDocuments(action.dataset);
      const defaultCompound = getDefaultCompoundIndex(docs.parsedInis.get('tyres.ini'));
      return {
        ...state,
        dataset: action.dataset,
        parsedInis: docs.parsedInis,
        powerCurveResolution: docs.powerCurveResolution,
        parsedLut: docs.parsedLut,
        filePatches: action.filePatches
          ? {
              iniValues: cloneIniValues(action.filePatches.iniValues),
              ...(action.filePatches.gearsOverride
                ? {
                    gearsOverride: {
                      count: action.filePatches.gearsOverride.count,
                      addedGears: { ...action.filePatches.gearsOverride.addedGears },
                    },
                  }
                : {}),
              ...(action.filePatches.lutEdit ? { lutEdit: { ...action.filePatches.lutEdit } } : {}),
            }
          : createEmptyFilePatches(),
        selectedCompoundIndex: defaultCompound,
        dirtySource: action.dirtySource ?? 'none',
        snapshots: action.snapshots ?? state.snapshots,
        loadError: null,
      };
    }

    case 'LOAD_DATASET_FAILURE': {
      // AC-01-2: Failure MUST NOT alter existing dataset or patches!
      return {
        ...state,
        loadError: action.errorJa,
      };
    }

    case 'CLEAR_LOAD_ERROR':
      return { ...state, loadError: null };

    case 'INCREMENT_LOAD_GENERATION':
      return { ...state, loadGeneration: state.loadGeneration + 1 };

    case 'SET_INI_SCALAR': {
      const nextIni = setIniPatchEntry(
        state.filePatches.iniValues,
        action.file,
        action.section,
        action.key,
        action.patchValue
      );
      return {
        ...state,
        filePatches: { ...state.filePatches, iniValues: nextIni },
        dirtySource: 'user',
      };
    }

    case 'SET_INI_VECTOR3_PART': {
      const existing =
        state.filePatches.iniValues[action.file]?.[action.section]?.[action.key];
      const parts: [string | null, string | null, string | null] =
        existing && typeof existing === 'object' && existing.kind === 'vector3'
          ? [existing.parts[0], existing.parts[1], existing.parts[2]]
          : [null, null, null];
      parts[action.partIndex] = action.patchValue;
      const allNull = parts[0] === null && parts[1] === null && parts[2] === null;
      const nextIni = setIniPatchEntry(
        state.filePatches.iniValues,
        action.file,
        action.section,
        action.key,
        allNull ? null : { kind: 'vector3', parts }
      );
      return {
        ...state,
        filePatches: { ...state.filePatches, iniValues: nextIni },
        dirtySource: 'user',
      };
    }

    case 'RESET_INI_KEY': {
      const nextIni = setIniPatchEntry(
        state.filePatches.iniValues,
        action.file,
        action.section,
        action.key,
        null
      );
      return {
        ...state,
        filePatches: { ...state.filePatches, iniValues: nextIni },
        dirtySource: 'user',
      };
    }

    case 'APPLY_GRIP_MULTIPLIER': {
      const tyresDoc = state.parsedInis.get('tyres.ini');
      const secPatches = state.filePatches.iniValues['tyres.ini']?.[action.section];
      const specs = collectGripKeySpecs(tyresDoc, action.section, action.direction, secPatches);
      if (specs.length === 0) return state;

      const computed = computeSyncedGripValues(specs, action.multiplier);
      let nextIni = state.filePatches.iniValues;
      for (const spec of specs) {
        nextIni = setIniPatchEntry(
          nextIni,
          'tyres.ini',
          action.section,
          spec.key,
          computed[spec.key] ?? null
        );
      }
      return {
        ...state,
        filePatches: { ...state.filePatches, iniValues: nextIni },
        dirtySource: 'user',
      };
    }

    case 'RESET_GRIP_GROUP': {
      const keys =
        action.direction === 'longitudinal' ? LONGITUDINAL_GRIP_KEYS : LATERAL_GRIP_KEYS;
      let nextIni = state.filePatches.iniValues;
      for (const k of keys) {
        nextIni = setIniPatchEntry(nextIni, 'tyres.ini', action.section, k, null);
      }
      return {
        ...state,
        filePatches: { ...state.filePatches, iniValues: nextIni },
        dirtySource: 'user',
      };
    }

    case 'SET_GEAR_COUNT': {
      const dtDoc = state.parsedInis.get('drivetrain.ini');
      if (!dtDoc) return state;
      const gearInfo = inspectDrivetrainGears(dtDoc);
      if (
        !gearInfo.hasCount ||
        gearInfo.hasMissingGearNumbers ||
        gearInfo.hasExtraGearNumbers ||
        gearInfo.baseCount === null
      ) {
        return state;
      }

      const maxAllowed = Math.max(8, gearInfo.baseCount);
      const nextCount = Math.max(1, Math.min(maxAllowed, Math.round(action.count)));

      // §4.2: Immediately purge any GEAR_k (k > nextCount) from BOTH iniValues and addedGears
      let nextIni = cloneIniValues(state.filePatches.iniValues);
      const gearPatches = nextIni['drivetrain.ini']?.['GEARS'];
      if (gearPatches) {
        for (const k of Object.keys(gearPatches)) {
          const m = /^GEAR_([1-9]\d*)$/.exec(k);
          if (m && Number(m[1]) > nextCount) {
            nextIni = setIniPatchEntry(nextIni, 'drivetrain.ini', 'GEARS', k, null);
          }
        }
      }

      const prevAdded = state.filePatches.gearsOverride?.addedGears ?? {};
      const nextAdded: Record<number, string> = Object.create(null);
      for (const kStr of Object.keys(prevAdded)) {
        if (!Object.hasOwn(prevAdded, kStr)) continue;
        const kNum = Number(kStr);
        if (kNum > gearInfo.baseCount && kNum <= nextCount) {
          nextAdded[kNum] = prevAdded[kNum];
        }
      }

      const shouldClearOverride =
        nextCount === gearInfo.baseCount && Object.keys(nextAdded).length === 0;

      return {
        ...state,
        filePatches: {
          ...state.filePatches,
          iniValues: nextIni,
          gearsOverride: shouldClearOverride
            ? undefined
            : { count: nextCount, addedGears: nextAdded },
        },
        dirtySource: 'user',
      };
    }

    case 'SET_ADDED_GEAR_VALUE': {
      const ov = state.filePatches.gearsOverride;
      if (!ov) return state;
      const nextAdded: Record<number, string> = Object.create(null);
      for (const k of Object.keys(ov.addedGears)) {
        if (!Object.hasOwn(ov.addedGears, k)) continue;
        nextAdded[Number(k)] = ov.addedGears[Number(k)];
      }
      const trimmed = trimAcWhitespace(action.value);
      if (trimmed === '') {
        delete nextAdded[action.gearNumber];
      } else {
        nextAdded[action.gearNumber] = trimmed;
      }
      return {
        ...state,
        filePatches: {
          ...state.filePatches,
          gearsOverride: { count: ov.count, addedGears: nextAdded },
        },
        dirtySource: 'user',
      };
    }

    case 'RESET_GEARS': {
      return {
        ...state,
        filePatches: {
          ...state.filePatches,
          gearsOverride: undefined,
        },
        dirtySource: 'user',
      };
    }

    case 'SET_LUT_ROW_CELL': {
      const lut = state.parsedLut;
      if (!lut || lut.decoded.encoding === 'unsupported') return state;
      const cur = state.filePatches.lutEdit;
      const trimmed = trimAcWhitespace(action.value);

      if (cur?.mode === 'reconstruct') {
        const rows = (cur.reconstructedRows ?? []).map((r, i) =>
          i === action.rowIndex ? { ...r, [action.col]: trimmed } : r
        );
        const normalized = normalizeLutEdit(lut, {
          fileName: lut.fileName,
          mode: 'reconstruct',
          reconstructedRows: rows,
          drivetrainLossPct: cur.drivetrainLossPct ?? null,
        });
        return {
          ...state,
          filePatches: {
            ...state.filePatches,
            lutEdit: normalized,
          },
          dirtySource: 'user',
        };
      }

      // row-patch mode
      const nextRowEdits: Record<number, { x?: string; y?: string }> = Object.create(null);
      if (cur?.rowEdits) {
        for (const k of Object.keys(cur.rowEdits)) {
          if (!Object.hasOwn(cur.rowEdits, k)) continue;
          const idx = Number(k);
          nextRowEdits[idx] = { ...cur.rowEdits[idx] };
        }
      }
      const prevRow = nextRowEdits[action.rowIndex] ?? {};
      nextRowEdits[action.rowIndex] = { ...prevRow, [action.col]: trimmed };

      const normalized = normalizeLutEdit(lut, {
        fileName: lut.fileName,
        mode: 'row-patch',
        rowEdits: nextRowEdits,
        drivetrainLossPct: cur?.drivetrainLossPct ?? null,
      });

      return {
        ...state,
        filePatches: { ...state.filePatches, lutEdit: normalized },
        dirtySource: 'user',
      };
    }

    case 'ADD_LUT_ROW': {
      const lut = state.parsedLut;
      if (!lut || lut.decoded.encoding === 'unsupported') return state;
      const rows = getLutInputRows(lut, state.filePatches.lutEdit);
      let newRow = action.row;
      if (!newRow) {
        const last = rows[rows.length - 1];
        const lastX = last ? parseStrictNumber(last.x) : null;
        newRow = {
          x: lastX !== null ? String(lastX + 500) : '1000',
          y: last ? last.y : '0',
        };
      }
      const nextEdit = normalizeLutEdit(lut, {
        fileName: lut.fileName,
        mode: 'reconstruct',
        reconstructedRows: [...rows, newRow],
        drivetrainLossPct: state.filePatches.lutEdit?.drivetrainLossPct ?? null,
      });
      return {
        ...state,
        filePatches: { ...state.filePatches, lutEdit: nextEdit },
        dirtySource: 'user',
      };
    }

    case 'DELETE_LUT_ROW': {
      const lut = state.parsedLut;
      if (!lut || lut.decoded.encoding === 'unsupported') return state;
      const rows = getLutInputRows(lut, state.filePatches.lutEdit).filter(
        (_, i) => i !== action.rowIndex
      );
      const nextEdit = normalizeLutEdit(lut, {
        fileName: lut.fileName,
        mode: 'reconstruct',
        reconstructedRows: rows,
        drivetrainLossPct: state.filePatches.lutEdit?.drivetrainLossPct ?? null,
      });
      return {
        ...state,
        filePatches: { ...state.filePatches, lutEdit: nextEdit },
        dirtySource: 'user',
      };
    }

    case 'SORT_LUT_ROWS': {
      const lut = state.parsedLut;
      if (!lut || lut.decoded.encoding === 'unsupported') return state;
      const rows = [...getLutInputRows(lut, state.filePatches.lutEdit)].sort((a, b) => {
        const xa = parseStrictNumber(a.x) ?? Number.POSITIVE_INFINITY;
        const xb = parseStrictNumber(b.x) ?? Number.POSITIVE_INFINITY;
        return xa - xb;
      });
      const nextEdit = normalizeLutEdit(lut, {
        fileName: lut.fileName,
        mode: 'reconstruct',
        reconstructedRows: rows,
        drivetrainLossPct: state.filePatches.lutEdit?.drivetrainLossPct ?? null,
      });
      return {
        ...state,
        filePatches: { ...state.filePatches, lutEdit: nextEdit },
        dirtySource: 'user',
      };
    }

    case 'REPLACE_LUT_ROWS': {
      const lut = state.parsedLut;
      if (!lut || lut.decoded.encoding === 'unsupported') return state;
      const nextEdit = normalizeLutEdit(lut, {
        fileName: lut.fileName,
        mode: 'reconstruct',
        reconstructedRows: action.rows.map((r) => ({ x: r.x, y: r.y })),
        drivetrainLossPct: state.filePatches.lutEdit?.drivetrainLossPct ?? null,
      });
      return {
        ...state,
        filePatches: { ...state.filePatches, lutEdit: nextEdit },
        dirtySource: 'user',
      };
    }

    case 'SET_LUT_DRIVETRAIN_LOSS': {
      const lut = state.parsedLut;
      if (!lut || lut.decoded.encoding === 'unsupported') return state;
      const cur = state.filePatches.lutEdit;
      const candidate: LutEditPatch =
        cur?.mode === 'reconstruct'
          ? {
              fileName: lut.fileName,
              mode: 'reconstruct',
              reconstructedRows: cur.reconstructedRows ?? [],
              drivetrainLossPct: action.lossPct,
            }
          : {
              fileName: lut.fileName,
              mode: 'row-patch',
              rowEdits: cur?.rowEdits ?? Object.create(null),
              drivetrainLossPct: action.lossPct,
            };
      const normalized = normalizeLutEdit(lut, candidate);
      return {
        ...state,
        filePatches: { ...state.filePatches, lutEdit: normalized },
        dirtySource: 'user',
      };
    }

    case 'RESET_LUT':
      return {
        ...state,
        filePatches: { ...state.filePatches, lutEdit: undefined },
        dirtySource: 'user',
      };

    case 'RESET_ALL_PATCHES':
      return {
        ...state,
        filePatches: createEmptyFilePatches(),
        dirtySource: 'user',
      };

    case 'APPLY_SNAPSHOT_PATCHES':
      return {
        ...state,
        filePatches: {
          iniValues: cloneIniValues(action.filePatches.iniValues),
          ...(action.filePatches.gearsOverride
            ? {
                gearsOverride: {
                  count: action.filePatches.gearsOverride.count,
                  addedGears: { ...action.filePatches.gearsOverride.addedGears },
                },
              }
            : {}),
          ...(action.filePatches.lutEdit ? { lutEdit: { ...action.filePatches.lutEdit } } : {}),
        },
        dirtySource: 'user',
        noticeBanner: action.noticeJa
          ? { kind: 'info', messageJa: action.noticeJa }
          : state.noticeBanner,
      };

    case 'SET_EDIT_MODE':
      return { ...state, editMode: action.editMode };

    case 'SET_ACTIVE_TAB':
      return { ...state, activeTab: action.tab };

    case 'SET_SELECTED_COMPOUND':
      return { ...state, selectedCompoundIndex: action.compoundIndex };

    case 'SET_ZIP_LAYOUT':
      return { ...state, zipLayout: action.layout };

    case 'SET_PERSISTENCE_STATE':
      return {
        ...state,
        persistenceMode: action.mode,
        hasPausedStorageData: action.hasPausedStorageData,
      };

    case 'SET_SYNC_CONFLICT':
      return { ...state, syncConflict: action.conflict };

    case 'SET_SNAPSHOTS':
      return { ...state, snapshots: action.snapshots };

    case 'ADD_SNAPSHOT':
      return { ...state, snapshots: [action.snapshot, ...state.snapshots] };

    case 'DELETE_SNAPSHOT':
      return { ...state, snapshots: state.snapshots.filter((s) => s.id !== action.id) };

    case 'SET_NOTICE_BANNER':
      return { ...state, noticeBanner: action.notice };
  }
}
