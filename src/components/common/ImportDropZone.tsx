import { useEffect, useId, useRef, useState, type DragEvent } from 'react';
import type { WebkitFileSystemEntry } from '../../core/archive';
import {
  useWorkspaceActions,
  useWorkspaceDerived,
  useWorkspaceState,
} from '../../state/WorkspaceContext';
import { ConfirmModal } from './ConfirmModal';
import { useModalFocusTrap } from './useModalFocusTrap';

export interface ImportDropZoneProps {
  open: boolean;
  onClose: () => void;
}

type PendingLoad =
  | { kind: 'zip'; file: File }
  | { kind: 'fileList'; files: File[] }
  | { kind: 'webkitEntries'; entries: WebkitFileSystemEntry[] }
  | { kind: 'preset' };

export function ImportDropZone({ open, onClose }: ImportDropZoneProps) {
  const state = useWorkspaceState();
  const derived = useWorkspaceDerived();
  const actions = useWorkspaceActions();
  const titleId = useId();

  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [pendingLoad, setPendingLoad] = useState<PendingLoad | null>(null);

  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const loadingRef = useRef(false);

  useEffect(() => {
    if (!open) {
      setPendingLoad(null);
      setDragging(false);
    }
  }, [open]);

  useModalFocusTrap({
    open,
    active: pendingLoad === null && !loading,
    dialogRef,
    onClose,
  });

  if (!open) return null;

  const executeLoad = async (task: PendingLoad) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    try {
      let ok = false;
      if (task.kind === 'zip') {
        ok = await actions.loadFromZip(task.file, task.file.name);
      } else if (task.kind === 'fileList') {
        ok = await actions.loadFromFileList(task.files);
      } else if (task.kind === 'webkitEntries') {
        ok = await actions.loadFromWebkitEntries(task.entries);
      } else {
        ok = await actions.loadPreset();
      }
      if (ok) {
        onClose();
      }
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  };

  const requestLoad = (task: PendingLoad) => {
    if (loading || loadingRef.current) return;
    if (derived.hasChanges) {
      setPendingLoad(task);
      return;
    }
    void executeLoad(task);
  };

  const handleDrop = (ev: DragEvent<HTMLDivElement>) => {
    ev.preventDefault();
    setDragging(false);
    if (loading || loadingRef.current) return;

    const items = ev.dataTransfer?.items;
    if (items && items.length > 0) {
      const entries: WebkitFileSystemEntry[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i] as DataTransferItem & {
          webkitGetAsEntry?: () => WebkitFileSystemEntry | null;
        };
        const entry = item.webkitGetAsEntry?.();
        if (entry) entries.push(entry);
      }
      if (entries.length > 0) {
        requestLoad({ kind: 'webkitEntries', entries });
        return;
      }
    }

    const files = Array.from(ev.dataTransfer?.files ?? []);
    if (files.length === 1 && files[0].name.toLowerCase().endsWith('.zip')) {
      requestLoad({ kind: 'zip', file: files[0] });
    } else if (files.length > 0) {
      requestLoad({ kind: 'fileList', files });
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-40 flex items-center justify-center bg-black/35 p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div
          ref={dialogRef}
          className="flex max-h-[calc(100dvh-2rem)] w-full max-w-xl flex-col overflow-hidden rounded-md border border-[#d6d6d6] bg-[var(--win-surface)] shadow-md"
        >
          <div className="flex shrink-0 items-center justify-between px-6 pt-5 pb-3">
            <h2 id={titleId} className="text-base font-bold text-[var(--win-text)]">
              車両データの読み込み
            </h2>
            <button
              type="button"
              disabled={loading}
              onClick={onClose}
              className="win-btn-subtle inline-flex h-7 w-7 min-h-0 items-center justify-center p-0 text-base leading-none"
              aria-label="閉じる"
            >
              ×
            </button>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-6 pb-5">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              className={`rounded border border-dashed p-6 text-center transition-colors ${
                dragging
                  ? 'border-[var(--win-accent)] bg-[var(--win-accent-tint)]'
                  : 'border-[var(--win-border-control)] bg-[var(--win-surface-subtle)]'
              }`}
            >
              <p className="text-sm font-bold text-[var(--win-text)]">
                展開済みの <code>data</code> フォルダ、または <code>.zip</code> をここへドロップ
              </p>
              <p className="mx-auto mt-1.5 max-w-[52ch] text-xs leading-relaxed text-[var(--win-text-secondary)]">
                ブラウザ内だけで読み込みます。車両フォルダごと選んでも、3D モデル (.kn5) は自動で除外します。
              </p>

              <div className="mt-4 flex flex-wrap justify-center gap-2.5">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => folderInputRef.current?.click()}
                  className="win-btn-primary px-4 text-sm"
                >
                  {loading ? '読み込み中...' : 'data フォルダを選択'}
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => zipInputRef.current?.click()}
                  className="win-btn-secondary px-4 text-sm"
                >
                  .zip ファイルを選択
                </button>
              </div>

              <input
                ref={folderInputRef}
                type="file"
                webkitdirectory=""
                multiple
                className="hidden"
                data-testid="folder-file-input"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = '';
                  if (files.length > 0) {
                    requestLoad({ kind: 'fileList', files });
                  }
                }}
              />
              <input
                ref={zipInputRef}
                type="file"
                accept=".zip,application/zip"
                className="hidden"
                data-testid="zip-file-input"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) {
                    requestLoad({ kind: 'zip', file });
                  }
                }}
              />
            </div>

            {state.loadError && (
              <div
                role="alert"
                className="rounded border border-[var(--win-danger-border)] bg-[var(--win-danger-bg)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--win-text)]"
              >
                <p className="font-bold text-[var(--win-danger)]">読み込みエラー</p>
                <p className="mt-0.5">{state.loadError}</p>
              </div>
            )}

            <details className="win-disclosure text-xs text-[var(--win-text-secondary)]">
              <summary className="font-bold text-[var(--win-text)]">
                フォルダ内に data.acd しかない場合
              </summary>
              <p className="mt-1.5 leading-relaxed">
                <code>data.acd</code> は直接開けません。Content Manager の開発者モードを有効にし、車両画面の「Unpack Data」で展開された <code>data</code> フォルダを読み込んでください。
              </p>
            </details>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--win-border)] bg-[var(--win-canvas)] px-6 py-3.5">
            <button
              type="button"
              disabled={loading}
              onClick={() => requestLoad({ kind: 'preset' })}
              className="text-xs text-[var(--win-accent)] underline underline-offset-2 hover:text-[var(--win-accent-hover)]"
            >
              試用サンプル車両（FSAE ICV 架空データ）を読み込む
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={onClose}
              className="win-btn-secondary px-4 text-sm"
            >
              閉じる
            </button>
          </div>
        </div>
      </div>

      <ConfirmModal
        open={pendingLoad !== null}
        title="編集中の変更を上書きしますか？"
        confirmLabel="破棄して読み込む"
        danger
        onConfirm={() => {
          const task = pendingLoad;
          setPendingLoad(null);
          if (task) void executeLoad(task);
        }}
        onCancel={() => setPendingLoad(null)}
      >
        <p>
          現在 <strong className="tabular-nums">{derived.changeCount} 件</strong> の未書き出しの変更があります。新しい車両データを読み込むと、現在の変更内容は破棄されます。
        </p>
      </ConfirmModal>
    </>
  );
}
