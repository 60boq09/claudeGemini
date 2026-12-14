import { useEffect, useId, useRef, useState } from 'react';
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
import { useModalFocusTrap } from '../common/useModalFocusTrap';

export interface SnapshotModalProps {
  open: boolean;
  onClose: () => void;
}

const MAX_PREVIEW_ITEMS = 100;

function downloadJsonFile(jsonText: string, fileName: string): void {
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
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
  const [saving, setSaving] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setPendingEval(null);
    setImportError(null);
    setPasteJson('');
    setDeleteTarget(null);
    setSaving(false);
  }, [open, state.dataset.baseHash]);

  useModalFocusTrap({
    open,
    active: deleteTarget === null && !saving,
    dialogRef,
    onClose,
  });

  if (!open) return null;

  const activePendingEval =
    pendingEval && pendingEval.evaluatedBaseHash === state.dataset.baseHash ? pendingEval : null;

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
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      await actions.saveCurrentAsSnapshot(trimmed, memo.trim());
      setName('');
      setMemo('');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmApply = () => {
    if (!activePendingEval || activePendingEval.evaluatedBaseHash !== state.dataset.baseHash) {
      return;
    }
    const finalPatches = activePendingEval.buildFinalPatches(applyLossChecked);
    dispatch({
      type: 'APPLY_SNAPSHOT_PATCHES',
      filePatches: finalPatches,
      noticeJa: `スナップショット「${activePendingEval.snapshot.name}」の適用可能項目（${activePendingEval.applicableItems.length} 件）を反映しました。`,
    });
    setPendingEval(null);
    setPasteJson('');
    onClose();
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
          className="flex max-h-[calc(100dvh-2rem)] w-full max-w-2xl flex-col overflow-hidden rounded-md border border-[#d6d6d6] bg-[var(--win-surface)] shadow-md"
        >
          <div className="flex items-center justify-between border-b border-[var(--win-border)] px-6 py-4">
            <h2 id={titleId} className="text-base font-bold text-[var(--win-text)]">
              スナップショット管理
            </h2>
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              aria-label="閉じる"
              className="win-btn-subtle inline-flex h-7 w-7 min-h-0 items-center justify-center p-0 text-base leading-none"
            >
              ×
            </button>
          </div>

          <div className="flex-1 divide-y divide-[var(--win-border)] overflow-y-auto overscroll-contain">
            {activePendingEval ? (
              <div
                data-testid="snapshot-import-preview"
                className="space-y-4 p-6 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="min-w-0 break-words text-sm font-bold text-[var(--win-text)] [overflow-wrap:anywhere]">
                    適用前の確認: {activePendingEval.snapshot.name}
                  </h3>
                  {activePendingEval.baseHashMatches ? (
                    <span className="font-bold text-[var(--win-ok)]">
                      ベース車両一致 (baseHash 一致)
                    </span>
                  ) : (
                    <span className="font-bold text-[var(--win-warn)]">
                      別ベース車両 (baseHash 不一致)
                    </span>
                  )}
                </div>

                {activePendingEval.snapshot.memo && (
                  <p className="break-words text-[var(--win-text-secondary)] [overflow-wrap:anywhere]">
                    メモ: {activePendingEval.snapshot.memo}
                  </p>
                )}

                {activePendingEval.requiresDoubleLossGuard && activePendingEval.doubleLossWarningJa && (
                  <div className="space-y-2 rounded border border-[var(--win-warn-border)] bg-[var(--win-warn-bg)] p-3.5">
                    <p className="font-bold text-[var(--win-warn)]">
                      {activePendingEval.doubleLossWarningJa}
                    </p>
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--win-text)]">
                      <input
                        type="checkbox"
                        checked={applyLossChecked}
                        onChange={(e) => setApplyLossChecked(e.target.checked)}
                        className="h-4 w-4 accent-[var(--win-accent)]"
                      />
                      <span>
                        駆動損失控除（{activePendingEval.snapshot.filePatches.lutEdit?.drivetrainLossPct}%）を再適用する（既定オフ）
                      </span>
                    </label>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="rounded border border-[var(--win-border)] bg-[var(--win-surface-subtle)] p-3.5">
                    <h4 className="font-bold text-[var(--win-ok)]">
                      適用可能項目（{activePendingEval.applicableItems.length} 件）
                    </h4>
                    {activePendingEval.applicableItems.length === 0 ? (
                      <p className="mt-1 text-[var(--win-text-secondary)]">適用可能な変更はありません。</p>
                    ) : (
                      <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto text-[var(--win-text)]">
                        {activePendingEval.applicableItems.slice(0, MAX_PREVIEW_ITEMS).map((it, i) => (
                          <li key={i}>
                            <strong>{it.target}</strong>: {it.descriptionJa}
                          </li>
                        ))}
                        {activePendingEval.applicableItems.length > MAX_PREVIEW_ITEMS && (
                          <li className="text-[var(--win-text-secondary)]">
                            ...他 {activePendingEval.applicableItems.length - MAX_PREVIEW_ITEMS} 件（表示上限）
                          </li>
                        )}
                      </ul>
                    )}
                  </div>

                  <div className="rounded border border-[var(--win-border)] bg-[var(--win-surface-subtle)] p-3.5">
                    <h4 className="font-bold text-[var(--win-warn)]">
                      適用不可項目（除外: {activePendingEval.inapplicableItems.length} 件）
                    </h4>
                    {activePendingEval.inapplicableItems.length === 0 ? (
                      <p className="mt-1 text-[var(--win-text-secondary)]">除外された項目はありません。</p>
                    ) : (
                      <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto text-[var(--win-text)]">
                        {activePendingEval.inapplicableItems.slice(0, MAX_PREVIEW_ITEMS).map((it, i) => (
                          <li key={i}>
                            <strong>{it.target}</strong>: {it.reasonJa}
                          </li>
                        ))}
                        {activePendingEval.inapplicableItems.length > MAX_PREVIEW_ITEMS && (
                          <li className="text-[var(--win-text-secondary)]">
                            ...他 {activePendingEval.inapplicableItems.length - MAX_PREVIEW_ITEMS} 件（表示上限）
                          </li>
                        )}
                      </ul>
                    )}
                  </div>
                </div>

                {derived.changeCount > 0 && activePendingEval.applicableItems.length > 0 && (
                  <p className="rounded border border-[var(--win-warn-border)] bg-[var(--win-warn-bg)] px-3.5 py-2.5 text-xs text-[var(--win-warn)]">
                    注意：適用すると、現在の未書き出し変更（<strong className="tabular-nums">{derived.changeCount} 件</strong>）はこのスナップショットの内容で置き換わります。
                  </p>
                )}

                {activePendingEval.applicableItems.length === 0 && (
                  <p className="rounded border border-[var(--win-warn-border)] bg-[var(--win-warn-bg)] px-3.5 py-2.5 text-xs font-bold text-[var(--win-warn)]">
                    この車両に適用できる変更項目が 0 件のため、適用できません（現在の編集内容を保護しています）。
                  </p>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setPendingEval(null)}
                    className="win-btn-secondary px-4 text-xs"
                  >
                    キャンセル
                  </button>
                  <button
                    type="button"
                    data-testid="confirm-apply-snapshot-button"
                    disabled={activePendingEval.applicableItems.length === 0}
                    onClick={handleConfirmApply}
                    className="win-btn-primary px-4 text-xs"
                  >
                    確認して適用する
                  </button>
                </div>
              </div>
            ) : (
            <>
              <section className="space-y-3 p-6">
                <h3 className="text-sm font-bold text-[var(--win-text)]">
                  現在の変更（<span className="tabular-nums">{derived.changeCount}</span> 件）を保存
                </h3>
                <p className="text-xs leading-relaxed text-[var(--win-text-secondary)]">
                  変更差分のみを JSON として保存・共有できます。
                  {state.persistenceMode !== 'on' &&
                    '（自動保存オフ中は、残したい場合に JSON 書出でファイル保存してください）'}
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    aria-label="スナップショット名"
                    placeholder="スナップショット名（例: スキッドパッド案A）"
                    value={name}
                    disabled={saving}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={100}
                    className="win-input px-2.5 text-sm"
                  />
                  <input
                    type="text"
                    aria-label="スナップショットのメモ（任意）"
                    placeholder="メモ（任意）"
                    value={memo}
                    disabled={saving}
                    onChange={(e) => setMemo(e.target.value)}
                    maxLength={1000}
                    className="win-input px-2.5 text-sm"
                  />
                </div>
                <button
                  type="button"
                  disabled={!name.trim() || saving}
                  onClick={() => void handleSaveSnapshot()}
                  className="win-btn-primary px-4 text-xs"
                >
                  {saving ? '保存中...' : 'スナップショットを保存'}
                </button>
              </section>

              <section className="space-y-2.5 p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-[var(--win-text)]">
                    スナップショット JSON をインポート
                  </h3>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="win-btn-secondary px-3 text-xs"
                  >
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
                  aria-label="スナップショット JSON 貼り付け"
                  placeholder="または、スナップショット JSON をここに貼り付けて「確認へ進む」を押してください"
                  value={pasteJson}
                  onChange={(e) => setPasteJson(e.target.value)}
                  className="win-input w-full p-2.5 font-mono text-xs"
                />
                <div>
                  <button
                    type="button"
                    disabled={!pasteJson.trim()}
                    onClick={() => evaluateRawJson(pasteJson)}
                    className="win-btn-secondary px-3 text-xs"
                  >
                    貼り付けた JSON を検証して確認へ進む
                  </button>
                </div>
                {importError && (
                  <p role="alert" className="text-xs font-bold text-[var(--win-danger)]">
                    エラー：{importError}
                  </p>
                )}
              </section>

              <section className="space-y-2.5 p-6">
                <h3 className="text-sm font-bold text-[var(--win-text)]">
                  保存済み一覧（<span className="tabular-nums">{state.snapshots.length}</span> 件）
                </h3>
                {state.snapshots.length === 0 ? (
                  <p className="text-xs text-[var(--win-text-secondary)]">
                    保存済みのスナップショットはありません。
                  </p>
                ) : (
                  <ul className="divide-y divide-[var(--win-divider)] rounded border border-[var(--win-border)]">
                    {state.snapshots.map((snap) => (
                      <li
                        key={snap.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="break-words text-sm font-bold text-[var(--win-text)] [overflow-wrap:anywhere]">
                            {snap.name}
                          </p>
                          {snap.memo && (
                            <p className="break-words text-xs text-[var(--win-text-secondary)] [overflow-wrap:anywhere]">
                              {snap.memo}
                            </p>
                          )}
                          <p className="text-xs tabular-nums text-[var(--win-text-secondary)]">
                            更新: {new Date(snap.updatedAt).toLocaleString('ja-JP')}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              evaluateRawJson(
                                serializeSnapshotExportJson(stripStoredSnapshotForExport(snap))
                              )
                            }
                            className="win-btn-secondary px-2.5 text-xs text-[var(--win-accent)]"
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
                            className="win-btn-secondary px-2.5 text-xs"
                          >
                            JSON 書出
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(snap)}
                            aria-label={`${snap.name} を削除`}
                            className="win-btn-danger-text px-2 text-xs"
                          >
                            削除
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
        <p className="break-words [overflow-wrap:anywhere]">
          スナップショット「<strong>{deleteTarget?.name}</strong>」を削除します。この操作は取り消せません。
        </p>
      </ConfirmModal>
    </>
  );
}
