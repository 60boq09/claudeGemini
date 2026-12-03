import { useEffect, useId, useLayoutEffect, useRef, useState, type DragEvent } from 'react';
import { FileArchive, FolderOpen, Upload, X } from 'lucide-react';
import type { WebkitFileSystemEntry } from '../../core/archive';
import {
  useWorkspaceActions,
  useWorkspaceDerived,
  useWorkspaceState,
} from '../../state/WorkspaceContext';
import { ConfirmModal } from './ConfirmModal';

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
  const onCloseRef = useRef(onClose);

  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open || pendingLoad !== null) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, pendingLoad]);

  if (!open) return null;

  const executeLoad = async (task: PendingLoad) => {
    setLoading(true);
    try {
      let ok = true;
      if (task.kind === 'zip') {
        ok = await actions.loadFromZip(task.file, task.file.name);
      } else if (task.kind === 'fileList') {
        ok = await actions.loadFromFileList(task.files);
      } else if (task.kind === 'webkitEntries') {
        ok = await actions.loadFromWebkitEntries(task.entries);
      } else {
        await actions.loadPreset();
      }
      if (ok) {
        onClose();
      }
    } finally {
      setLoading(false);
    }
  };

  const requestLoad = (task: PendingLoad) => {
    if (derived.hasChanges) {
      setPendingLoad(task);
      return;
    }
    void executeLoad(task);
  };

  const handleDrop = (ev: DragEvent<HTMLDivElement>) => {
    ev.preventDefault();
    setDragging(false);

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
        className="fixed inset-0 z-40 flex items-center justify-center bg-[#1f2328]/45 p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="w-full max-w-xl rounded-[6px] border border-[var(--wb-border)] bg-[var(--wb-surface)] shadow-lg">
          <div className="flex items-center justify-between border-b border-[var(--wb-border)] bg-[var(--wb-surface-subtle)] px-5 py-3 rounded-t-[5px]">
            <h2 id={titleId} className="text-sm font-bold text-[var(--wb-text)]">
              車両データの読み込み（data フォルダ / .zip）
            </h2>
            <button
              type="button"
              onClick={onClose}
              className="wb-btn-ghost inline-flex h-7 w-7 min-h-0 items-center justify-center p-0"
              aria-label="閉じる"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="p-5 space-y-4">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              className={`rounded-[4px] border-2 border-dashed p-6 text-center transition-colors ${
                dragging
                  ? 'border-[var(--wb-accent)] bg-[var(--wb-accent-subtle)]'
                  : 'border-[var(--wb-border-strong)] bg-[var(--wb-surface-subtle)]'
              }`}
            >
              <Upload
                className="mx-auto h-7 w-7 text-[var(--wb-accent)]"
                aria-hidden="true"
              />
              <p className="mt-2.5 text-sm font-semibold text-[var(--wb-text)]">
                展開済み <code>data</code> フォルダ、車両フォルダ、または <code>.zip</code> をここへドロップ
              </p>
              <p className="mx-auto mt-1 max-w-[54ch] text-xs leading-relaxed text-[var(--wb-text-secondary)]">
                処理はすべてお使いのブラウザ内で完結します。親フォルダ内の大きな 3D モデル (.kn5) は読み込まずに自動でスキップします。
              </p>

              <div className="mt-4 flex flex-wrap justify-center gap-2.5">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => folderInputRef.current?.click()}
                  className="wb-btn-primary inline-flex items-center gap-1.5 px-4 text-sm"
                >
                  <FolderOpen className="h-4 w-4" aria-hidden="true" />
                  {loading ? '読み込み中...' : 'data フォルダを選択'}
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => zipInputRef.current?.click()}
                  className="wb-btn-secondary inline-flex items-center gap-1.5 px-4 text-sm"
                >
                  <FileArchive className="h-4 w-4" aria-hidden="true" />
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
                className="rounded-[4px] border border-[var(--wb-danger-border)] border-l-4 border-l-[var(--wb-danger)] bg-[var(--wb-danger-bg)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--wb-text)]"
              >
                <p className="font-bold text-[var(--wb-danger)]">読み込みエラー</p>
                <p className="mt-0.5">{state.loadError}</p>
              </div>
            )}

            <details className="wb-disclosure rounded-[4px] border border-[var(--wb-border)] bg-[var(--wb-surface-subtle)] px-3.5 py-2.5 text-xs text-[var(--wb-text-secondary)]">
              <summary className="font-semibold text-[var(--wb-text)]">
                フォルダ内に data.acd しかない場合の手順
              </summary>
              <p className="mt-1.5 leading-relaxed">
                Assetto Corsa の暗号化アーカイブ <code>data.acd</code> は直接開けません。Content Manager
                で開発者モードを有効にし、車両画面の「Unpack Data」を実行して生成された <code>data</code>{' '}
                フォルダを読み込んでください。
              </p>
            </details>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--wb-border-subtle)] pt-3">
              <button
                type="button"
                disabled={loading}
                onClick={() => requestLoad({ kind: 'preset' })}
                className="text-xs font-medium text-[var(--wb-accent)] underline underline-offset-2 hover:text-[var(--wb-accent-hover)]"
              >
                試用サンプル車両（FSAE ICV 架空データ）を読み込む
              </button>
              <button
                type="button"
                onClick={onClose}
                className="wb-btn-secondary px-3.5 text-sm"
              >
                閉じる
              </button>
            </div>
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
