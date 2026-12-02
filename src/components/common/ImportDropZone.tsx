import { useEffect, useRef, useState, type DragEvent } from 'react';
import { FolderOpen, FileArchive, Upload, X } from 'lucide-react';
import type { WebkitFileSystemEntry } from '../../core/archive';
import { useWorkspaceActions, useWorkspaceDerived, useWorkspaceState } from '../../state/WorkspaceContext';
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

  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [pendingLoad, setPendingLoad] = useState<PendingLoad | null>(null);

  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open || pendingLoad !== null) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, pendingLoad, onClose]);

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
    // AC-01-3: Prompt confirmation before overwriting unsaved edits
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
        className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-modal-title"
      >
        <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <h2 id="import-modal-title" className="text-base font-bold text-slate-900">
              車両データの読み込み（data フォルダ / .zip）
            </h2>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              aria-label="閉じる"
            >
              <X className="h-4 w-4" />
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
              className={`rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
                dragging
                  ? 'border-indigo-500 bg-indigo-50'
                  : 'border-slate-300 bg-slate-50 hover:border-slate-400'
              }`}
            >
              <Upload className="mx-auto h-9 w-9 text-indigo-600" />
              <p className="mt-2 text-sm font-semibold text-slate-900">
                展開済み <code className="rounded bg-slate-200 px-1">data</code> フォルダ、車両フォルダ、または{' '}
                <code className="rounded bg-slate-200 px-1">.zip</code> をドラッグ＆ドロップ
              </p>
              <p className="mt-1 text-xs text-slate-600">
                全処理はブラウザ内で完結し、外部サーバーへ一切送信されません。親フォルダ内の大きな 3D モデル (.kn5) は読み込まずにスキップします。
              </p>

              <div className="mt-4 flex flex-wrap justify-center gap-2.5">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => folderInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  <FolderOpen className="h-4 w-4" />
                  data フォルダを選択
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => zipInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                >
                  <FileArchive className="h-4 w-4" />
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
                className="rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800"
              >
                <p className="font-semibold">読み込みエラー</p>
                <p className="mt-0.5">{state.loadError}</p>
              </div>
            )}

            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 space-y-1">
              <p className="font-semibold text-slate-800">data.acd しかない場合</p>
              <p>
                Assetto Corsa の暗号化アーカイブ <code>data.acd</code> は直接開けません。Content Manager
                で開発者モードを有効にし、車両画面の「Unpack Data」を実行して生成された <code>data</code>{' '}
                フォルダを読み込んでください。
              </p>
            </div>

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                disabled={loading}
                onClick={() => requestLoad({ kind: 'preset' })}
                className="text-xs font-medium text-indigo-700 hover:underline"
              >
                試用サンプル車両（FSAE ICV 架空データ）を読み込む
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100"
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
          現在 <strong>{derived.changeCount} 件</strong> の未書き出しの変更があります。新しい車両データを読み込むと、現在の変更内容は破棄されます。
        </p>
      </ConfirmModal>
    </>
  );
}
