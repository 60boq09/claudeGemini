import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  Download,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  MAX_SNAPSHOT_BYTES,
  parseAndEvaluateSnapshotJson,
  serializeSnapshotExportJson,
  stripStoredSnapshotForExport,
  type SnapshotEvaluation,
} from '../../core/snapshot';
import { sanitizeDownloadBaseName } from '../../core/paths';
import type { StoredSnapshot } from '../../core/types';
import {
  useWorkspaceActions,
  useWorkspaceDerived,
  useWorkspaceDispatch,
  useWorkspaceState,
} from '../../state/WorkspaceContext';
import { ConfirmModal } from '../common/ConfirmModal';

export interface SnapshotModalProps {
  open: boolean;
  onClose: () => void;
}

function downloadJsonFile(jsonText: string, fileName: string): void {
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function SnapshotModal({ open, onClose }: SnapshotModalProps) {
  const state = useWorkspaceState();
  const derived = useWorkspaceDerived();
  const dispatch = useWorkspaceDispatch();
  const actions = useWorkspaceActions();

  const [name, setName] = useState('');
  const [memo, setMemo] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [pendingEval, setPendingEval] = useState<SnapshotEvaluation | null>(null);
  const [applyLossChecked, setApplyLossChecked] = useState(true);
  const [pasteJson, setPasteJson] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<StoredSnapshot | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open || deleteTarget !== null) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, deleteTarget]);

  if (!open) return null;

  const evaluateRawJson = (raw: string | Uint8Array) => {
    setImportError(null);
    const res = parseAndEvaluateSnapshotJson(raw, {
      dataset: state.dataset,
      parsedInis: state.parsedInis,
      parsedLut: state.parsedLut,
    });
    if (!res.ok) {
      setPendingEval(null);
      setImportError(res.errorJa);
      return;
    }
    setPendingEval(res.evaluation);
    // Design §4.6: Double-loss guard defaults checkbox to OFF when LUT hash differs
    setApplyLossChecked(!res.evaluation.requiresDoubleLossGuard);
  };

  const handleSaveSnapshot = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    await actions.saveCurrentAsSnapshot(trimmed, memo);
    setName('');
    setMemo('');
  };

  const handleConfirmApply = () => {
    if (!pendingEval) return;
    const finalPatches = pendingEval.buildFinalPatches(applyLossChecked);
    dispatch({
      type: 'APPLY_SNAPSHOT_PATCHES',
      filePatches: finalPatches,
      noticeJa: `スナップショット「${pendingEval.snapshot.name}」の適用可能項目（${pendingEval.applicableItems.length} 件）を反映しました。`,
    });
    setPendingEval(null);
    setPasteJson('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="snapshot-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <h2 id="snapshot-modal-title" className="text-base font-bold text-slate-900">
            スナップショット管理・JSON 共有（差分のみ保存）
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Pending Import Confirmation View (AC-06-3: NEVER auto-overwrites before confirm!) */}
          {pendingEval ? (
            <div
              data-testid="snapshot-import-preview"
              className="space-y-4 rounded-xl border border-indigo-200 bg-indigo-50/40 p-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  インポート適用前の確認：「{pendingEval.snapshot.name}」
                </h3>
                <button
                  type="button"
                  onClick={() => setPendingEval(null)}
                  className="text-xs font-medium text-slate-600 underline"
                >
                  一覧へ戻る
                </button>
              </div>

              {pendingEval.snapshot.memo && (
                <p className="text-xs text-slate-700">メモ: {pendingEval.snapshot.memo}</p>
              )}

              {pendingEval.baseHashMatches ? (
                <p className="inline-flex items-center gap-1.5 rounded-md bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-900">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  ベース車両のハッシュ (baseHash) が完全一致しています。
                </p>
              ) : (
                <div
                  role="alert"
                  className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950"
                >
                  <p className="flex items-center gap-1.5 font-bold">
                    <AlertTriangle className="h-4 w-4 text-amber-600" />
                    別のベース車両で作成されたスナップショットです（baseHash 不一致）
                  </p>
                  <p className="mt-1">
                    適用可能項目のみを反映し、存在しないキーや不整合項目は自動的に除外します。内容を確認してから適用してください。
                  </p>
                </div>
              )}

              {derived.hasChanges && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-950">
                  ※適用すると、現在編集中の変更（<strong>{derived.changeCount} 件</strong>）はすべて破棄され、このスナップショットの内容へ置き換わります。
                </div>
              )}

              {/* Double-deduction Guard (§4.6) */}
              {pendingEval.requiresDoubleLossGuard && pendingEval.doubleLossWarningJa && (
                <div className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-xs text-rose-950 space-y-2">
                  <p className="font-bold">二重控除防止ガード</p>
                  <p>{pendingEval.doubleLossWarningJa}</p>
                  <label className="flex items-center gap-2 font-semibold">
                    <input
                      type="checkbox"
                      checked={applyLossChecked}
                      onChange={(e) => setApplyLossChecked(e.target.checked)}
                      className="accent-rose-600"
                    />
                    駆動損失控除（{pendingEval.snapshot.filePatches.lutEdit?.drivetrainLossPct}%）も適用する
                  </label>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-emerald-200 bg-white p-3">
                  <h4 className="text-xs font-bold text-emerald-800">
                    適用可能項目（{pendingEval.applicableItems.length} 件）
                  </h4>
                  {pendingEval.applicableItems.length === 0 ? (
                    <p className="mt-1 text-xs text-slate-500">なし</p>
                  ) : (
                    <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto text-[11px] text-slate-700">
                      {pendingEval.applicableItems.map((it, idx) => (
                        <li key={idx}>• {it.descriptionJa}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="rounded-lg border border-rose-200 bg-white p-3">
                  <h4 className="text-xs font-bold text-rose-800">
                    適用不可項目（除外: {pendingEval.inapplicableItems.length} 件）
                  </h4>
                  {pendingEval.inapplicableItems.length === 0 ? (
                    <p className="mt-1 text-xs text-slate-500">なし</p>
                  ) : (
                    <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto text-[11px] text-rose-800">
                      {pendingEval.inapplicableItems.map((it, idx) => (
                        <li key={idx}>
                          • <strong>{it.target}</strong>: {it.reasonJa}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingEval(null)}
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  data-testid="confirm-apply-snapshot-button"
                  onClick={handleConfirmApply}
                  className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-indigo-700"
                >
                  確認して適用する
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Create new snapshot */}
              <section className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2.5">
                <h3 className="text-xs font-bold text-slate-800">
                  現在の編集状態をスナップショット保存
                </h3>
                <p className="text-[11px] text-slate-600">
                  保存・JSON 書き出しには編集差分と軽量メタデータのみを含め、ベース車両ファイル本体は含みません。
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    maxLength={100}
                    placeholder="スナップショット名（例: オートクロス仕様案A）"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    maxLength={1000}
                    placeholder="メモ（任意）"
                    value={memo}
                    onChange={(e) => setMemo(e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
                <button
                  type="button"
                  disabled={!name.trim()}
                  onClick={() => void handleSaveSnapshot()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  <BookmarkPlus className="h-3.5 w-3.5" />
                  スナップショットを保存
                </button>
              </section>

              {/* Import Snapshot JSON */}
              <section className="rounded-lg border border-slate-200 bg-white p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-slate-800">
                    スナップショット JSON をインポート（上限 1 MB）
                  </h3>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    .json ファイルを選択
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    className="hidden"
                    data-testid="snapshot-json-file-input"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) {
                        // Pre-check 1 MB limit BEFORE reading file into memory (Part B #15)
                        if (file.size > MAX_SNAPSHOT_BYTES) {
                          setPendingEval(null);
                          setImportError(
                            'スナップショット JSON のサイズが上限（1 MB）を超えています。'
                          );
                          return;
                        }
                        void file
                          .arrayBuffer()
                          .then((buf) => evaluateRawJson(new Uint8Array(buf)))
                          .catch(() => {
                            setPendingEval(null);
                            setImportError(
                              'スナップショットファイルの読み取りに失敗しました。再度選択してください。'
                            );
                          });
                      }
                    }}
                  />
                </div>
                <textarea
                  rows={3}
                  placeholder="または、スナップショット JSON をここに貼り付けて「確認へ進む」を押してください"
                  value={pasteJson}
                  onChange={(e) => setPasteJson(e.target.value)}
                  className="w-full rounded-md border border-slate-300 p-2 font-mono text-[11px]"
                />
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    disabled={!pasteJson.trim()}
                    onClick={() => evaluateRawJson(pasteJson)}
                    className="rounded-md border border-indigo-300 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
                  >
                    貼り付けた JSON を検証して確認へ進む
                  </button>
                </div>
                {importError && (
                  <p role="alert" className="text-xs font-medium text-rose-700">
                    {importError}
                  </p>
                )}
              </section>

              {/* Saved Snapshots List */}
              <section className="space-y-2">
                <h3 className="text-xs font-bold text-slate-800">
                  保存済みスナップショット（{state.snapshots.length} 件）
                </h3>
                {state.snapshots.length === 0 ? (
                  <p className="text-xs text-slate-500">保存済みのスナップショットはありません。</p>
                ) : (
                  <ul className="space-y-2">
                    {state.snapshots.map((snap) => (
                      <li
                        key={snap.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-3"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900">{snap.name}</p>
                          {snap.memo && <p className="text-[11px] text-slate-600">{snap.memo}</p>}
                          <p className="text-[10px] text-slate-400">
                            更新: {new Date(snap.updatedAt).toLocaleString('ja-JP')}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              evaluateRawJson(
                                serializeSnapshotExportJson(stripStoredSnapshotForExport(snap))
                              )
                            }
                            className="rounded-md bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                          >
                            適用確認
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const json = serializeSnapshotExportJson(
                                stripStoredSnapshotForExport(snap)
                              );
                              downloadJsonFile(json, `${sanitizeDownloadBaseName(snap.name)}.json`);
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Download className="h-3 w-3" />
                            JSON 書出
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(snap)}
                            aria-label={`${snap.name} を削除`}
                            className="rounded-md p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}
        </div>
      </div>

      <ConfirmModal
        open={deleteTarget !== null}
        title="スナップショットを削除しますか？"
        confirmLabel="削除する"
        danger
        onConfirm={() => {
          if (deleteTarget) {
            void actions.deleteSnapshot(deleteTarget.id);
          }
          setDeleteTarget(null);
        }}
        onCancel={() => setDeleteTarget(null)}
      >
        <p>
          スナップショット「<strong>{deleteTarget?.name}</strong>」を削除します。この操作は取り消せません。
        </p>
      </ConfirmModal>
    </div>
  );
}
