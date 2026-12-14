import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
} from 'react';
import {
  ArchiveError,
  buildExportZip,
  loadDatasetFromFileList,
  loadDatasetFromWebkitEntries,
  loadDatasetFromZipBlob,
  type WebkitFileSystemEntry,
} from '../core/archive';
import { buildDiffEntries, buildFilePreviews } from '../core/diff';
import { createPresetDataset } from '../core/preset';
import { runSetupConsistencyCheck } from '../core/setupChecker';
import { createSnapshotExportJson } from '../core/snapshot';
import type {
  CarDataset,
  DiffEntry,
  FilePreviewModel,
  SetupCheckResult,
  StoredSnapshot,
} from '../core/types';
import { validateWorkspace, type ValidationResult } from '../core/validator';
import { PersistenceController } from '../storage/persistence';
import {
  createInitialWorkspaceState,
  hasAnyPatches,
  workspaceReducer,
  type WorkspaceAction,
  type WorkspaceState,
} from './workspaceReducer';

export interface WorkspaceDerived {
  validation: ValidationResult;
  setupCheck: SetupCheckResult;
  diffEntries: DiffEntry[];
  hasChanges: boolean;
  changeCount: number;
  /** Lazily computed ONLY when activeTab === 'review' && editMode === 'detail' && no blocking errors */
  filePreviews: FilePreviewModel[] | null;
  previewError: string | null;
}

export interface WorkspaceActions {
  loadFromZip: (blob: Blob, name?: string) => Promise<boolean>;
  loadFromFileList: (files: FileList | File[]) => Promise<boolean>;
  loadFromWebkitEntries: (entries: WebkitFileSystemEntry[]) => Promise<boolean>;
  loadPreset: () => Promise<boolean>;
  enablePersistence: () => Promise<void>;
  disablePersistence: (discardStoredData: boolean) => Promise<void>;
  restorePausedData: () => Promise<void>;
  clearAllBrowserData: () => Promise<void>;
  resolveConflictReloadLatest: () => Promise<void>;
  resolveConflictForceOverwrite: () => Promise<void>;
  resolveConflictContinueMemoryOnly: () => void;
  saveCurrentAsSnapshot: (name: string, memo: string) => Promise<StoredSnapshot>;
  deleteSnapshot: (id: string) => Promise<void>;
  exportZipNow: () => { bytes: Uint8Array; fileName: string; changedFiles: string[] };
}

const WorkspaceStateContext = createContext<WorkspaceState | null>(null);
const WorkspaceDerivedContext = createContext<WorkspaceDerived | null>(null);
const WorkspaceDispatchContext = createContext<Dispatch<WorkspaceAction> | null>(null);
const WorkspaceActionsContext = createContext<WorkspaceActions | null>(null);

export interface WorkspaceProviderProps {
  initialDataset: CarDataset;
  children: ReactNode;
  /** Optional custom PersistenceController factory for tests */
  persistenceOptions?: {
    idbFactory?: IDBFactory;
    storage?: Storage | null;
    channelName?: string;
    debounceMs?: number;
  };
}

export function WorkspaceProvider({
  initialDataset,
  children,
  persistenceOptions,
}: WorkspaceProviderProps) {
  const [state, dispatch] = useReducer(
    workspaceReducer,
    initialDataset,
    createInitialWorkspaceState
  );

  // Latest-state ref synced via useLayoutEffect (React 19 concurrent-render safe)
  const stateRef = useRef(state);
  useLayoutEffect(() => {
    stateRef.current = state;
  }, [state]);

  const [pendingAutosave, setPendingAutosave] = useState(false);
  const loadGenRef = useRef(0);
  const controllerRef = useRef<PersistenceController | null>(null);

  useEffect(() => {
    const startupLoadGen = loadGenRef.current;
    const controller = new PersistenceController({
      ...persistenceOptions,
      host: {
        getCurrentDataset: () => stateRef.current.dataset,
        getCurrentPatches: () => stateRef.current.filePatches,
        getCurrentSnapshots: () => stateRef.current.snapshots,
        getDirtySource: () => stateRef.current.dirtySource,
        hasStartupUserActivity: () =>
          stateRef.current.dirtySource === 'user' ||
          hasAnyPatches(stateRef.current.filePatches) ||
          stateRef.current.snapshots.length > 0 ||
          loadGenRef.current !== startupLoadGen,
        getSyncConflict: () => stateRef.current.syncConflict,
        onModeChanged: (mode, hasPausedStorageData) => {
          dispatch({ type: 'SET_PERSISTENCE_STATE', mode, hasPausedStorageData });
        },
        onRestoredFromStorage: ({ dataset, filePatches, snapshots }) => {
          dispatch({
            type: 'LOAD_DATASET_SUCCESS',
            dataset,
            filePatches,
            dirtySource: 'sync',
            snapshots,
          });
        },
        onSnapshotsChanged: (snapshots) => {
          dispatch({ type: 'SET_SNAPSHOTS', snapshots });
        },
        onSyncConflict: (conflict) => {
          dispatch({ type: 'SET_SYNC_CONFLICT', conflict });
        },
        onNotice: (notice) => {
          dispatch({ type: 'SET_NOTICE_BANNER', notice });
        },
        onPendingAutosaveChanged: (pending) => {
          setPendingAutosave(pending);
        },
        onResetToPreset: (noticeJa) => {
          void createPresetDataset()
            .then((preset) => {
              dispatch({
                type: 'LOAD_DATASET_SUCCESS',
                dataset: preset,
                dirtySource: 'sync',
                snapshots: [],
              });
              dispatch({
                type: 'SET_NOTICE_BANNER',
                notice: { kind: 'info', messageJa: noticeJa },
              });
            })
            .catch(() => {
              dispatch({
                type: 'RESET_ALL_PATCHES',
              });
              dispatch({
                type: 'SET_NOTICE_BANNER',
                notice: { kind: 'warning', messageJa: noticeJa },
              });
            });
        },
      },
    });
    controllerRef.current = controller;
    void controller.initOnStartup();

    return () => {
      controller.dispose();
      controllerRef.current = null;
    };
  }, [persistenceOptions]);

  // Schedule debounced autosave whenever user edits filePatches while persistence is ON
  useEffect(() => {
    if (
      state.persistenceMode === 'on' &&
      state.dirtySource === 'user' &&
      state.syncConflict === null
    ) {
      controllerRef.current?.scheduleAutosave();
    }
  }, [state.filePatches, state.persistenceMode, state.dirtySource, state.syncConflict]);

  // Derived selectors (memoized; no byte patching outside review tab!)
  const validation = useMemo<ValidationResult>(() => {
    try {
      return validateWorkspace({
        dataset: state.dataset,
        parsedInis: state.parsedInis,
        parsedLut: state.parsedLut,
        filePatches: state.filePatches,
      });
    } catch {
      const errIssue = {
        id: 'v-fallback-err',
        severity: 'error' as const,
        origin: 'user-edit' as const,
        file: 'car.ini',
        messageJa: '検証処理中に予期しないエラーが発生しました。入力値を確認してください。',
      };
      return {
        issues: [errIssue],
        hasBlockingErrors: true,
        blockingErrors: [errIssue],
        userWarnings: [],
        baseWarnings: [],
        externalLutChecks: [],
      };
    }
  }, [state.dataset, state.parsedInis, state.parsedLut, state.filePatches]);

  const setupCheck = useMemo<SetupCheckResult>(() => {
    try {
      return runSetupConsistencyCheck({
        dataset: state.dataset,
        parsedInis: state.parsedInis,
        filePatches: state.filePatches,
      });
    } catch {
      return {
        hasSetupIni: false,
        items: [],
        notes: ['セットアップ整合性チェック中にエラーが発生しました。'],
      };
    }
  }, [state.dataset, state.parsedInis, state.filePatches]);

  const diffEntries = useMemo<DiffEntry[]>(() => {
    try {
      return buildDiffEntries({
        parsedInis: state.parsedInis,
        parsedLut: state.parsedLut,
        filePatches: state.filePatches,
      });
    } catch {
      return [];
    }
  }, [state.parsedInis, state.parsedLut, state.filePatches]);

  const hasChanges = useMemo(
    () => hasAnyPatches(state.filePatches),
    [state.filePatches]
  );

  // Lazy byte-level preview generation ONLY when on Review tab in Detail mode (Part B #11)
  const previewResult = useMemo<{ previews: FilePreviewModel[] | null; error: string | null }>(() => {
    if (
      state.activeTab !== 'review' ||
      state.editMode !== 'detail' ||
      validation.hasBlockingErrors
    ) {
      return { previews: null, error: null };
    }
    try {
      return {
        previews: buildFilePreviews({
          dataset: state.dataset,
          parsedInis: state.parsedInis,
          parsedLut: state.parsedLut,
          filePatches: state.filePatches,
        }),
        error: null,
      };
    } catch (err) {
      return {
        previews: null,
        error:
          err instanceof Error
            ? `生テキストプレビュー生成エラー: ${err.message}`
            : '生テキストプレビューの生成に失敗しました。',
      };
    }
  }, [
    state.activeTab,
    state.editMode,
    state.dataset,
    state.parsedInis,
    state.parsedLut,
    state.filePatches,
    validation.hasBlockingErrors,
  ]);

  const derived = useMemo<WorkspaceDerived>(
    () => ({
      validation,
      setupCheck,
      diffEntries,
      hasChanges,
      changeCount: diffEntries.length,
      filePreviews: previewResult.previews,
      previewError: previewResult.error,
    }),
    [validation, setupCheck, diffEntries, hasChanges, previewResult]
  );

  // FR-06-1 / Part B M6: beforeunload warning whenever edits are NOT safely persisted
  // (persistence OFF/paused/fallback, syncConflict paused autosave, OR debounced autosave still pending)
  useEffect(() => {
    const needsUnloadGuard =
      (hasChanges && (state.persistenceMode !== 'on' || state.syncConflict !== null)) ||
      pendingAutosave;
    if (!needsUnloadGuard) return;
    const onBeforeUnload = (ev: BeforeUnloadEvent) => {
      ev.preventDefault();
      ev.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [state.persistenceMode, state.syncConflict, hasChanges, pendingAutosave]);

  const commitLoadedDataset = useCallback(async (ds: CarDataset) => {
    dispatch({ type: 'LOAD_DATASET_SUCCESS', dataset: ds, dirtySource: 'none' });
    dispatch({ type: 'SET_NOTICE_BANNER', notice: null });
    if (stateRef.current.persistenceMode === 'on') {
      await controllerRef.current?.persistReplacedBase(ds, { iniValues: Object.create(null) });
    }
  }, []);

  const runGuardedLoad = useCallback(
    async (loader: (isCancelled: () => boolean) => Promise<CarDataset>): Promise<boolean> => {
      const myGen = ++loadGenRef.current;
      dispatch({ type: 'INCREMENT_LOAD_GENERATION' });
      const isCancelled = () => loadGenRef.current !== myGen;
      try {
        const ds = await loader(isCancelled);
        if (isCancelled()) return false;
        await commitLoadedDataset(ds);
        return true;
      } catch (err) {
        if (err instanceof ArchiveError && err.code === 'CANCELLED') {
          return false;
        }
        if (isCancelled()) return false;
        const msg =
          err instanceof Error
            ? err.message
            : 'ファイルの読み込みに失敗しました。フォルダ構成または ZIP 形式を確認してください。';
        dispatch({ type: 'LOAD_DATASET_FAILURE', errorJa: msg });
        return false;
      }
    },
    [commitLoadedDataset]
  );

  const actions = useMemo<WorkspaceActions>(
    () => ({
      loadFromZip: (blob, name) =>
        runGuardedLoad((isCancelled) => loadDatasetFromZipBlob(blob, name, { isCancelled })),

      loadFromFileList: (files) =>
        runGuardedLoad((isCancelled) => loadDatasetFromFileList(files, { isCancelled })),

      loadFromWebkitEntries: (entries) =>
        runGuardedLoad((isCancelled) => loadDatasetFromWebkitEntries(entries, { isCancelled })),

      loadPreset: () => runGuardedLoad(() => createPresetDataset()),

      enablePersistence: async () => {
        await controllerRef.current?.enablePersistence();
      },

      disablePersistence: async (discardStoredData: boolean) => {
        await controllerRef.current?.disablePersistence({ discardStoredData });
      },

      restorePausedData: async () => {
        await controllerRef.current?.restorePausedData();
      },

      clearAllBrowserData: async () => {
        await controllerRef.current?.clearAllBrowserData();
      },

      resolveConflictReloadLatest: async () => {
        await controllerRef.current?.resolveConflictReloadLatest();
      },

      resolveConflictForceOverwrite: async () => {
        await controllerRef.current?.resolveConflictForceOverwrite();
      },

      resolveConflictContinueMemoryOnly: () => {
        controllerRef.current?.resolveConflictContinueMemoryOnly();
      },

      saveCurrentAsSnapshot: async (name: string, memo: string) => {
        const cur = stateRef.current;
        const exportJson = createSnapshotExportJson({
          baseHash: cur.dataset.baseHash,
          fileHashes: cur.dataset.fileHashes,
          name,
          memo,
          filePatches: cur.filePatches,
        });
        const id =
          typeof globalThis.crypto?.randomUUID === 'function'
            ? globalThis.crypto.randomUUID()
            : `snap-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const stored: StoredSnapshot = { id, ...exportJson };
        dispatch({ type: 'ADD_SNAPSHOT', snapshot: stored });
        await controllerRef.current?.saveSnapshot(stored);
        return stored;
      },

      deleteSnapshot: async (id: string) => {
        dispatch({ type: 'DELETE_SNAPSHOT', id });
        await controllerRef.current?.removeSnapshot(id);
      },

      exportZipNow: () => {
        const cur = stateRef.current;
        // Defense-in-depth gate (Part B #12): never build ZIP while blocking user-edit errors exist
        const check = validateWorkspace({
          dataset: cur.dataset,
          parsedInis: cur.parsedInis,
          parsedLut: cur.parsedLut,
          filePatches: cur.filePatches,
        });
        if (check.hasBlockingErrors) {
          throw new Error(
            `編集由来のエラーが ${check.blockingErrors.length} 件残っているため書き出せません。`
          );
        }
        return buildExportZip({
          dataset: cur.dataset,
          filePatches: cur.filePatches,
          layout: cur.zipLayout,
          parsedInis: cur.parsedInis,
          parsedLut: cur.parsedLut,
        });
      },
    }),
    [commitLoadedDataset, runGuardedLoad]
  );

  return (
    <WorkspaceStateContext.Provider value={state}>
      <WorkspaceDerivedContext.Provider value={derived}>
        <WorkspaceDispatchContext.Provider value={dispatch}>
          <WorkspaceActionsContext.Provider value={actions}>
            {children}
          </WorkspaceActionsContext.Provider>
        </WorkspaceDispatchContext.Provider>
      </WorkspaceDerivedContext.Provider>
    </WorkspaceStateContext.Provider>
  );
}

export function useWorkspaceState(): WorkspaceState {
  const ctx = useContext(WorkspaceStateContext);
  if (!ctx) throw new Error('useWorkspaceState must be used inside WorkspaceProvider');
  return ctx;
}

export function useWorkspaceDerived(): WorkspaceDerived {
  const ctx = useContext(WorkspaceDerivedContext);
  if (!ctx) throw new Error('useWorkspaceDerived must be used inside WorkspaceProvider');
  return ctx;
}

export function useWorkspaceDispatch(): Dispatch<WorkspaceAction> {
  const ctx = useContext(WorkspaceDispatchContext);
  if (!ctx) throw new Error('useWorkspaceDispatch must be used inside WorkspaceProvider');
  return ctx;
}

export function useWorkspaceActions(): WorkspaceActions {
  const ctx = useContext(WorkspaceActionsContext);
  if (!ctx) throw new Error('useWorkspaceActions must be used inside WorkspaceProvider');
  return ctx;
}
