import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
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
  const titleId = useId();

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
    setApplyLossChecked(!res.evaluation.requiresDoubleLossGuard);
  };

  const handleSaveSnapshot = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    await actions.saveCurrentAsSnapshot(trimmed, memo.trim());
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
      className="fixed inset-0 z-40 flex items-center justify-center bg-[#1f2328]/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-[6px] border border-[var(--wb-border)] bg-[var(--wb-surface)] shadow-lg">
        <div className="flex items-center justify-between border-b border-[var(--wb-border)] bg-[var(--wb-surface-subtle)] px-5 py-3 rounded-t-[5px]">
          <h2 id={titleId} className="text-sm font-bold text-[var(--wb-text)]">
            セッティング・スナップショット管理（JSON 共有）
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="wb-btn-ghost inline-flex h-7 w-7 min-h-0 items-center justify-center p-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto overscroll-contain p-5">
          {/* Import Confirmation Preview (AC-06-3) */}
          {pendingEval ? (
            <div
              data-testid="snapshot-import-preview"
              className="space-y-4 rounded-[4px] border border-[var(--wb-accent-border)] bg-[var(--wb-accent-subtle)]/50 p-4 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[var(--wb-text)]">
                  インポート適用前の確認: {pendingEval.snapshot.name}
                </h3>
                {pendingEval.baseHashMatches ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-[var(--wb-ok)]">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    ベース車両一致 (baseHash 一致)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 font-semibold text-[var(--wb-warn)]">
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                    別ベース車両 (baseHash 不一致)
                  </span>
                )}
              </div>

              {pendingEval.snapshot.memo && (
                <p className="text-[var(--wb-text-secondary)]">メモ: {pendingEval.snapshot.memo}</p>
              )}

              {pendingEval.requiresDoubleLossGuard && pendingEval.doubleLossWarningJa && (
                <div className="rounded-[4px] border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] p-3 space-y-2">
                  <p className="font-semibold text-[var(--wb-warn)]">
                    {pendingEval.doubleLossWarningJa}
                  </p>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--wb-text)]">
                    <input
                      type="checkbox"
                      checked={applyLossChecked}
                      onChange={(e) => setApplyLossChecked(e.target.checked)}
                      className="accent-[var(--wb-accent)]"
                    />
                    <span>
                      駆動損失控除（{pendingEval.snapshot.filePatches.lutEdit?.drivetrainLossPct}%）を再適用する（既定 OFF）
                    </span>
                  </label>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-[4px] border border-[var(--wb-border)] bg-[var(--wb-surface)] p-3">
                  <h4 className="font-bold text-[var(--wb-ok)]">
                    適用可能項目（{pendingEval.applicableItems.length} 件）
                  </h4>
                  {pendingEval.applicableItems.length === 0 ? (
                    <p className="mt-1 text-[var(--wb-text-muted)]">適用可能な変更はありません。</p>
                  ) : (
                    <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto text-[var(--wb-text-secondary)]">
                      {pendingEval.applicableItems.map((it, i) => (
                        <li key={i}>
                          <strong>{it.target}</strong>: {it.descriptionJa}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="rounded-[4px] border border-[var(--wb-border)] bg-[var(--wb-surface)] p-3">
                  <h4 className="font-bold text-[var(--wb-warn)]">
                    適用不可項目（除外: {pendingEval.inapplicableItems.length} 件）
                  </h4>
                  {pendingEval.inapplicableItems.length === 0 ? (
                    <p className="mt-1 text-[var(--wb-text-muted)]">除外された項目はありません。</p>
                  ) : (
                    <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto text-[var(--wb-text-secondary)]">
                      {pendingEval.inapplicableItems.map((it, i) => (
                        <li key={i}>
                          <strong>{it.target}</strong>: {it.reasonJa}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setPendingEval(null)}
                  className="wb-btn-secondary px-3 text-xs"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  data-testid="confirm-apply-snapshot-button"
                  onClick={handleConfirmApply}
                  className="wb-btn-primary px-4 text-xs"
                >
                  確認して適用する
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Save Current Patches as Snapshot */}
              <section className="rounded-[4px] border border-[var(--wb-border)] bg-[var(--wb-surface-subtle)] p-4 space-y-3">
                <h3 className="text-xs font-bold text-[var(--wb-text)]">
                  現在の編集内容（<span className="tabular-nums">{derived.changeCount}</span> 件の変更）をスナップショット保存
                </h3>
                <p className="text-xs leading-relaxed text-[var(--wb-text-secondary)]">
                  JSON には変更差分と軽量メタデータのみが含まれ、ベース車両本体は含まれません。
                  {state.persistenceMode !== 'on' &&
                    '（※ブラウザ自動保存 OFF 中はメモリ保持のため、残したい場合は JSON 書出で保存してください）'}
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    placeholder="スナップショット名（例: スキッドパッド案A）"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={100}
                    className="wb-input px-2.5 text-sm"
                  />
                  <input
                    type="text"
                    placeholder="メモ（任意・変更意図など）"
                    value={memo}
                    onChange={(e) => setMemo(e.target.value)}
                    maxLength={1000}
                    className="wb-input px-2.5 text-sm"
                  />
                </div>
                <button
                  type="button"
                  disabled={!name.trim()}
                  onClick={() => void handleSaveSnapshot()}
                  className="wb-btn-primary inline-flex items-center gap-1.5 px-3.5 text-xs"
                >
                  <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  スナップショットを保存
                </button>
              </section>

              {/* Import Snapshot JSON */}
              <section className="rounded-[4px] border border-[var(--wb-border)] bg-[var(--wb-surface)] p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-[var(--wb-text)]">
                    スナップショット JSON をインポート（上限 1 MB）
                  </h3>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="wb-btn-secondary inline-flex items-center gap-1.5 px-3 text-xs"
                  >
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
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
                  className="wb-input w-full p-2.5 font-mono text-xs"
                />
                <div>
                  <button
                    type="button"
                    disabled={!pasteJson.trim()}
                    onClick={() => evaluateRawJson(pasteJson)}
                    className="wb-btn-secondary px-3 text-xs"
                  >
                    貼り付けた JSON を検証して確認へ進む
                  </button>
                </div>
                {importError && (
                  <p role="alert" className="text-xs font-semibold text-[var(--wb-danger)]">
                    {importError}
                  </p>
                )}
              </section>

              {/* Saved Snapshots List */}
              <section className="space-y-2">
                <h3 className="text-xs font-bold text-[var(--wb-text)]">
                  保存済みスナップショット（<span className="tabular-nums">{state.snapshots.length}</span> 件）
                </h3>
                {state.snapshots.length === 0 ? (
                  <p className="text-xs text-[var(--wb-text-muted)]">
                    保存済みのスナップショットはありません。
                  </p>
                ) : (
                  <ul className="divide-y divide-[var(--wb-border-subtle)] rounded-[4px] border border-[var(--wb-border)] bg-[var(--wb-surface)]">
                    {state.snapshots.map((snap) => (
                      <li
                        key={snap.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[var(--wb-text)]">{snap.name}</p>
                          {snap.memo && (
                            <p className="text-xs text-[var(--wb-text-secondary)]">{snap.memo}</p>
                          )}
                          <p className="text-xs tabular-nums text-[var(--wb-text-muted)]">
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
                            className="wb-btn-secondary border-[var(--wb-accent-border)] bg-[var(--wb-accent-subtle)] px-2.5 text-xs text-[var(--wb-accent)]"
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
                            className="wb-btn-secondary inline-flex items-center gap-1 px-2.5 text-xs"
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            JSON 書出
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(snap)}
                            aria-label={`${snap.name} を削除`}
                            className="wb-btn-danger-text inline-flex h-8 w-8 min-h-0 items-center justify-center p-0"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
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
