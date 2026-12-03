import { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Download,
  FileCode2,
  RotateCcw,
} from 'lucide-react';
import type { DiffEntry } from '../../core/types';
import {
  useWorkspaceActions,
  useWorkspaceDerived,
  useWorkspaceDispatch,
  useWorkspaceState,
} from '../../state/WorkspaceContext';
import { ConfirmModal } from '../common/ConfirmModal';

function triggerBlobDownload(bytes: Uint8Array, fileName: string, mime: string): void {
  const blob = new Blob(
    [bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer],
    { type: mime }
  );
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ReviewExportTab() {
  const state = useWorkspaceState();
  const derived = useWorkspaceDerived();
  const dispatch = useWorkspaceDispatch();
  const actions = useWorkspaceActions();

  const [exportError, setExportError] = useState<string | null>(null);
  const [exportSuccessName, setExportSuccessName] = useState<string | null>(null);
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [confirmWarningExport, setConfirmWarningExport] = useState(false);
  const [selectedPreviewFile, setSelectedPreviewFile] = useState<string>('car.ini');

  const { validation, setupCheck, diffEntries, filePreviews, previewError } = derived;
  const changedSetupItems = setupCheck.items.filter((i) => i.category === 'changed-out-of-range');
  const baseSetupItems = setupCheck.items.filter((i) => i.category === 'base-out-of-range');
  const warningCountForExport =
    validation.userWarnings.length + validation.baseWarnings.length + changedSetupItems.length;

  const executeDownloadZip = () => {
    setExportError(null);
    setExportSuccessName(null);
    try {
      const result = actions.exportZipNow();
      triggerBlobDownload(result.bytes, result.fileName, 'application/zip');
      setExportSuccessName(result.fileName);
    } catch (err) {
      setExportError(
        err instanceof Error
          ? `書き出し前自己検証または ZIP 生成でエラーが発生しました: ${err.message}`
          : 'ZIP 生成中に予期せぬエラーが発生しました。'
      );
    }
  };

  const handleDownloadZip = () => {
    if (warningCountForExport > 0) {
      setConfirmWarningExport(true);
      return;
    }
    executeDownloadZip();
  };

  const handleResetDiffEntry = (entry: DiffEntry) => {
    if (entry.kind === 'ini-key') {
      dispatch({
        type: 'RESET_INI_KEY',
        file: entry.file,
        section: entry.section,
        key: entry.key,
      });
    } else if (entry.kind === 'gear-count') {
      dispatch({ type: 'RESET_GEARS' });
    } else if (entry.kind === 'gear-line') {
      if (entry.action === 'added') {
        dispatch({ type: 'SET_GEAR_COUNT', count: entry.gearNumber - 1 });
      } else {
        dispatch({ type: 'RESET_GEARS' });
      }
    } else if (
      entry.kind === 'lut-row' ||
      entry.kind === 'lut-reconstruct-table' ||
      entry.kind === 'lut-loss-meta'
    ) {
      dispatch({ type: 'RESET_LUT' });
    }
  };

  const activePreview =
    filePreviews?.find((p) => p.file === selectedPreviewFile) ?? filePreviews?.[0] ?? null;

  return (
    <div className="space-y-6">
      {/* Unified 4-column Status Strip (replaces 4 floating KPI cards) */}
      <dl className="wb-sheet grid grid-cols-2 divide-x divide-y divide-[var(--wb-border-subtle)] overflow-hidden sm:grid-cols-4 sm:divide-y-0">
        <div className="px-4 py-3">
          <dt className="text-xs font-medium text-[var(--wb-text-muted)]">変更された項目</dt>
          <dd className="mt-1 font-mono text-xl font-bold tabular-nums text-[var(--wb-text)]">
            {diffEntries.length} <span className="text-xs font-normal text-[var(--wb-text-muted)]">件</span>
          </dd>
        </div>
        <div
          className={`px-4 py-3 ${
            validation.hasBlockingErrors ? 'bg-[var(--wb-danger-bg)]' : 'bg-[var(--wb-ok-bg)]/60'
          }`}
        >
          <dt className="text-xs font-medium text-[var(--wb-text-secondary)]">
            書出ブロックエラー
          </dt>
          <dd
            className={`mt-1 flex items-baseline gap-1.5 font-mono text-xl font-bold tabular-nums ${
              validation.hasBlockingErrors ? 'text-[var(--wb-danger)]' : 'text-[var(--wb-ok)]'
            }`}
          >
            <span>{validation.blockingErrors.length}</span>
            <span className="font-sans text-xs font-semibold">
              {validation.hasBlockingErrors ? '件（要修正）' : '件（書出可）'}
            </span>
          </dd>
        </div>
        <div className="px-4 py-3">
          <dt className="text-xs font-medium text-[var(--wb-text-muted)]">警告（確認後書出可）</dt>
          <dd
            className={`mt-1 font-mono text-xl font-bold tabular-nums ${
              validation.userWarnings.length + validation.baseWarnings.length > 0
                ? 'text-[var(--wb-warn)]'
                : 'text-[var(--wb-text)]'
            }`}
          >
            {validation.userWarnings.length + validation.baseWarnings.length}{' '}
            <span className="text-xs font-normal text-[var(--wb-text-muted)]">件</span>
          </dd>
        </div>
        <div className="px-4 py-3">
          <dt className="text-xs font-medium text-[var(--wb-text-muted)]">setup.ini 範囲外（参考）</dt>
          <dd className="mt-1 font-mono text-xl font-bold tabular-nums text-[var(--wb-text)]">
            {setupCheck.items.length}{' '}
            <span className="text-xs font-normal text-[var(--wb-text-muted)]">件</span>
          </dd>
        </div>
      </dl>

      {/* Primary Action Sheet: ZIP Export + Clear AC Install Guide */}
      <section className="wb-sheet overflow-hidden">
        <div className="wb-sheet-header flex items-baseline justify-between gap-2">
          <h2 className="text-sm font-bold text-[var(--wb-text)]">ZIP ファイルの書き出し</h2>
          <span className="text-xs text-[var(--wb-text-muted)]">
            未編集ファイル・未編集行は 100% バイト保持
          </span>
        </div>

        <div className="p-5 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <fieldset className="space-y-2">
              <legend className="text-xs font-semibold text-[var(--wb-text-secondary)]">
                ZIP のフォルダ構成を選択
              </legend>
              <div className="flex flex-wrap gap-x-6 gap-y-2 pt-0.5">
                <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-[var(--wb-text)]">
                  <input
                    type="radio"
                    name="zip-layout"
                    value="with-data-folder"
                    checked={state.zipLayout === 'with-data-folder'}
                    onChange={() =>
                      dispatch({ type: 'SET_ZIP_LAYOUT', layout: 'with-data-folder' })
                    }
                    className="accent-[var(--wb-accent)]"
                  />
                  <span>
                    <strong>data/ フォルダ入り ZIP（推奨・既定）</strong>
                    <span className="ml-1.5 font-mono text-xs text-[var(--wb-text-muted)]">
                      data/car.ini
                    </span>
                  </span>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-[var(--wb-text)]">
                  <input
                    type="radio"
                    name="zip-layout"
                    value="flat"
                    checked={state.zipLayout === 'flat'}
                    onChange={() => dispatch({ type: 'SET_ZIP_LAYOUT', layout: 'flat' })}
                    className="accent-[var(--wb-accent)]"
                  />
                  <span>
                    <strong>中身のみフラット ZIP</strong>
                    <span className="ml-1.5 font-mono text-xs text-[var(--wb-text-muted)]">
                      car.ini
                    </span>
                  </span>
                </label>
              </div>
            </fieldset>

            <div className="flex flex-col items-start gap-1.5 sm:items-end">
              <button
                type="button"
                data-testid="export-zip-button"
                disabled={validation.hasBlockingErrors}
                onClick={handleDownloadZip}
                className="wb-btn-primary inline-flex min-h-[42px] items-center gap-2 px-5 text-sm"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                ZIP をダウンロード
              </button>
              {validation.hasBlockingErrors && (
                <p className="text-xs font-semibold text-[var(--wb-danger)]">
                  編集由来のエラー（{validation.blockingErrors.length} 件）を修正すると書き出せます。
                </p>
              )}
              {exportSuccessName && (
                <p
                  role="status"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--wb-ok)]"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {exportSuccessName} をダウンロードしました。
                </p>
              )}
              {exportError && (
                <p role="alert" className="text-xs font-semibold text-[var(--wb-danger)]">
                  {exportError}
                </p>
              )}
            </div>
          </div>

          {/* Dynamic AC Installation Guide (FR-05-4) */}
          <div
            data-testid="ac-install-guide"
            className="rounded-[4px] border border-[var(--wb-border)] border-l-4 border-l-[var(--wb-accent)] bg-[var(--wb-surface-subtle)] p-4 text-xs leading-relaxed text-[var(--wb-text)]"
          >
            <h3 className="text-sm font-bold text-[var(--wb-text)]">
              Assetto Corsa への反映手順（
              {state.zipLayout === 'with-data-folder'
                ? 'data/ フォルダ入り ZIP 用'
                : '中身のみフラット ZIP 用'}
              ）
            </h3>

            {state.zipLayout === 'with-data-folder' ? (
              <ol className="mt-2 max-w-[70ch] list-decimal space-y-1.5 pl-5">
                <li>
                  元に戻せるよう、現在の <code>data</code> フォルダおよび <code>data.acd</code> を別場所へバックアップします。
                </li>
                <li>
                  ダウンロードした ZIP を展開し、中の <strong><code>data</code> フォルダ</strong> を{' '}
                  <code>assettocorsa\content\cars\&lt;車両名&gt;\</code> 直下へ上書きコピーします。
                  <span className="mt-0.5 block text-[var(--wb-warn)]">
                    ※Windows の「すべて展開」では ZIP 名フォルダが 1 段作られるため、中にある <code>data</code> フォルダを取り出してください（<code>data\data\</code> の二重化に注意）。
                  </span>
                </li>
              </ol>
            ) : (
              <ol className="mt-2 max-w-[70ch] list-decimal space-y-1.5 pl-5">
                <li>
                  元に戻せるよう、現在の <code>data</code> フォルダおよび <code>data.acd</code> を別場所へバックアップします。
                </li>
                <li>
                  ダウンロードした ZIP を展開し、中身の<strong>全ファイル</strong>を{' '}
                  <code>assettocorsa\content\cars\&lt;車両名&gt;\data\</code> 内へ上書きコピーします。
                </li>
              </ol>
            )}

            <div className="mt-3 max-w-[72ch] space-y-1 border-t border-[var(--wb-border)] pt-2.5 text-[var(--wb-text-secondary)]">
              <p>
                <strong className="text-[var(--wb-text)]">① data.acd の扱い（必須）：</strong>
                <code>data.acd</code> が残っていると AC 本体は展開済み <code>data</code> フォルダを読み込みません。<code>data.acd.bak</code> へリネーム退避するか、Content Manager の「Pack Data」で再パックしてください。
              </p>
              <p>
                <strong className="text-[var(--wb-text)]">② オンライン走行：</strong>
                チェックサムが変わるため、サーバー側・参加者全員に同じファイルを反映してください。
              </p>
              <p>
                <strong className="text-[var(--wb-text)]">③ 反映確認：</strong>
                AC 起動後、Showroom や Car Physics / Suspension アプリで数値変更を確認できます。
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Validation Issues */}
      {(validation.blockingErrors.length > 0 ||
        validation.userWarnings.length > 0 ||
        validation.baseWarnings.length > 0) && (
        <section className="space-y-3">
          {validation.blockingErrors.length > 0 && (
            <div
              role="alert"
              className="rounded-[4px] border border-[var(--wb-danger-border)] border-l-4 border-l-[var(--wb-danger)] bg-[var(--wb-danger-bg)] p-4"
            >
              <h3 className="flex items-center gap-1.5 text-sm font-bold text-[var(--wb-danger)]">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                編集由来のエラー（書き出し前に修正が必要: {validation.blockingErrors.length} 件）
              </h3>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-[var(--wb-text)]">
                {validation.blockingErrors.map((e) => (
                  <li key={e.id}>
                    <code>{e.file}</code>
                    {e.section ? ` [${e.section}]` : ''}
                    {e.key ? ` ${e.key}` : ''}: {e.messageJa}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {validation.userWarnings.length > 0 && (
            <div className="rounded-[4px] border border-[var(--wb-warn-border)] border-l-4 border-l-[#b4690e] bg-[var(--wb-warn-bg)] p-4">
              <h3 className="flex items-center gap-1.5 text-sm font-bold text-[var(--wb-warn)]">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                編集項目に関する警告（確認のうえ書き出し可能: {validation.userWarnings.length} 件）
              </h3>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-[var(--wb-text)]">
                {validation.userWarnings.map((w) => (
                  <li key={w.id}>
                    <code>{w.file}</code>
                    {w.section ? ` [${w.section}]` : ''}: {w.messageJa}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {validation.baseWarnings.length > 0 && (
            <details className="wb-disclosure wb-sheet group p-4">
              <summary className="flex items-center gap-2 text-sm font-semibold text-[var(--wb-text)]">
                <ChevronRight
                  className="h-4 w-4 text-[var(--wb-text-muted)] transition-transform group-open:rotate-90"
                  aria-hidden="true"
                />
                元データ由来の読込時警告（{validation.baseWarnings.length} 件・書き出しはブロックしません）
              </summary>
              <ul className="mt-2 list-disc space-y-1 pl-9 text-xs leading-relaxed text-[var(--wb-text-secondary)]">
                {validation.baseWarnings.map((w) => (
                  <li key={w.id}>
                    <code>{w.file}</code>
                    {w.section ? ` [${w.section}]` : ''}: {w.messageJa}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      {/* setup.ini Read-Only Consistency Check */}
      {setupCheck.hasSetupIni && (
        <section data-testid="setup-check-section" className="wb-sheet overflow-hidden">
          <div className="wb-sheet-header flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-bold text-[var(--wb-text)]">
              setup.ini 範囲整合チェック（読取専用・参考）
            </h2>
            <span className="text-xs text-[var(--wb-text-muted)]">
              書き出しブロックなし・ゲーム内セットアップ画面でのクランプ注意
            </span>
          </div>

          <div className="p-4 space-y-3 text-xs">
            {changedSetupItems.length > 0 && (
              <div className="rounded-[4px] border border-[var(--wb-warn-border)] border-l-4 border-l-[#b4690e] bg-[var(--wb-warn-bg)] p-3.5">
                <h3 className="font-bold text-[var(--wb-warn)]">
                  今回の変更で範囲外になった項目（{changedSetupItems.length} 件）
                </h3>
                <ul className="mt-1.5 space-y-1 leading-relaxed text-[var(--wb-text)]">
                  {changedSetupItems.map((it) => (
                    <li key={it.id}>
                      <strong>{it.labelJa}</strong>（現在値: <span className="font-mono tabular-nums">{it.currentValue} {it.unit}</span>）— {it.messageJa}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {baseSetupItems.length > 0 && (
              <div className="rounded-[4px] border border-[var(--wb-border)] bg-[var(--wb-surface-subtle)] p-3.5">
                <h3 className="font-bold text-[var(--wb-text)]">
                  元データから範囲外だった項目（参考・{baseSetupItems.length} 件）
                </h3>
                <ul className="mt-1.5 space-y-1 leading-relaxed text-[var(--wb-text-secondary)]">
                  {baseSetupItems.map((it) => (
                    <li key={it.id}>
                      <strong>{it.labelJa}</strong>（現在値: <span className="font-mono tabular-nums">{it.currentValue} {it.unit}</span>）— {it.messageJa}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {changedSetupItems.length === 0 && baseSetupItems.length === 0 && (
              <p className="flex items-center gap-1.5 font-medium text-[var(--wb-ok)]">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                比較対象項目はすべて setup.ini の設定範囲内です。
              </p>
            )}

            {setupCheck.notes.length > 0 && (
              <ul className="list-disc space-y-0.5 pl-5 text-[var(--wb-text-muted)]">
                {setupCheck.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {/* Structured Diff Table */}
      <section className="wb-sheet overflow-hidden">
        <div className="wb-sheet-header flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[var(--wb-text)]">
            変更差分一覧（<span className="tabular-nums">{diffEntries.length}</span> 件）
          </h2>
          {diffEntries.length > 0 && (
            <button
              type="button"
              onClick={() => setConfirmResetAll(true)}
              className="wb-btn-danger-text inline-flex items-center gap-1 px-2.5 text-xs"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              すべての変更をリセット
            </button>
          )}
        </div>

        {diffEntries.length === 0 ? (
          <p className="p-4 text-sm text-[var(--wb-text-secondary)]">
            まだ変更はありません（このまま書き出すと全ファイル 100% バイト一致で出力されます）。
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[var(--wb-border)] bg-[var(--wb-surface-subtle)] text-[var(--wb-text-secondary)]">
                  <th className="px-4 py-2.5 font-semibold">ファイル</th>
                  <th className="px-4 py-2.5 font-semibold">項目 / キー</th>
                  <th className="px-4 py-2.5 font-semibold">変更前</th>
                  <th className="px-4 py-2.5 font-semibold">変更後</th>
                  <th className="px-4 py-2.5 text-right font-semibold">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--wb-border-subtle)]">
                {diffEntries.map((entry, idx) => {
                  if (entry.kind === 'ini-key') {
                    return (
                      <tr key={`${entry.file}-${entry.section}-${entry.key}-${idx}`}>
                        <td className="px-4 py-2.5 font-mono text-[var(--wb-text-secondary)]">
                          {entry.file}
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="font-semibold text-[var(--wb-text)]">
                            {entry.labelJa}
                          </span>
                          <span className="ml-2 font-mono text-xs text-[var(--wb-text-muted)]">
                            [{entry.section}] {entry.key}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[var(--wb-text-secondary)]">
                          {entry.beforeDisplay}
                          <span className="block text-xs text-[var(--wb-text-muted)]">
                            {entry.beforeRaw}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-mono font-semibold text-[var(--wb-accent)]">
                          {entry.afterDisplay}
                          <span className="block text-xs font-normal text-[var(--wb-text-secondary)]">
                            {entry.afterRaw}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleResetDiffEntry(entry)}
                            className="wb-btn-secondary inline-flex min-h-[28px] items-center gap-1 px-2.5 text-xs"
                          >
                            <RotateCcw className="h-3 w-3" aria-hidden="true" />
                            戻す
                          </button>
                        </td>
                      </tr>
                    );
                  }

                  if (entry.kind === 'gear-count') {
                    return (
                      <tr key={`gear-count-${idx}`}>
                        <td className="px-4 py-2.5 font-mono text-[var(--wb-text-secondary)]">
                          drivetrain.ini
                        </td>
                        <td className="px-4 py-2.5 font-semibold text-[var(--wb-text)]">
                          前進ギア段数 ([GEARS] COUNT)
                        </td>
                        <td className="px-4 py-2.5 font-mono">{entry.beforeCount} 段</td>
                        <td className="px-4 py-2.5 font-mono font-semibold text-[var(--wb-accent)]">
                          {entry.afterCount} 段
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleResetDiffEntry(entry)}
                            className="wb-btn-secondary inline-flex min-h-[28px] items-center gap-1 px-2.5 text-xs"
                          >
                            <RotateCcw className="h-3 w-3" aria-hidden="true" />
                            段数を戻す
                          </button>
                        </td>
                      </tr>
                    );
                  }

                  if (entry.kind === 'gear-line') {
                    return (
                      <tr key={`gear-line-${entry.gearNumber}-${idx}`}>
                        <td className="px-4 py-2.5 font-mono text-[var(--wb-text-secondary)]">
                          drivetrain.ini
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="font-semibold text-[var(--wb-text)]">
                            GEAR_{entry.gearNumber} 行の{entry.action === 'added' ? '追加' : '削除'}
                          </span>
                          {entry.eofNewlineException && (
                            <span className="ml-2 text-xs font-medium text-[var(--wb-warn)]">
                              (末尾改行例外適用)
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[var(--wb-text-secondary)]">
                          {entry.beforeRaw ?? '—'}
                        </td>
                        <td className="px-4 py-2.5 font-mono font-semibold text-[var(--wb-accent)]">
                          {entry.action === 'deleted' ? '(行削除)' : entry.afterRaw}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleResetDiffEntry(entry)}
                            className="wb-btn-secondary inline-flex min-h-[28px] items-center gap-1 px-2.5 text-xs"
                          >
                            <RotateCcw className="h-3 w-3" aria-hidden="true" />
                            戻す
                          </button>
                        </td>
                      </tr>
                    );
                  }

                  if (entry.kind === 'lut-loss-meta') {
                    return (
                      <tr key={`lut-loss-${idx}`} className="bg-[var(--wb-accent-subtle)]/40">
                        <td className="px-4 py-2.5 font-mono text-[var(--wb-text-secondary)]">
                          {entry.file}
                        </td>
                        <td className="px-4 py-2.5 font-semibold text-[var(--wb-text)]">
                          駆動損失控除（非破壊書出変換）
                        </td>
                        <td className="px-4 py-2.5">控除なし</td>
                        <td className="px-4 py-2.5 font-semibold text-[var(--wb-accent)]">
                          −{entry.drivetrainLossPct}%（ホイール実効値として書出）
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              dispatch({ type: 'SET_LUT_DRIVETRAIN_LOSS', lossPct: null })
                            }
                            className="wb-btn-secondary inline-flex min-h-[28px] items-center gap-1 px-2.5 text-xs"
                          >
                            <RotateCcw className="h-3 w-3" aria-hidden="true" />
                            控除取消
                          </button>
                        </td>
                      </tr>
                    );
                  }

                  if (entry.kind === 'lut-row') {
                    return (
                      <tr key={`lut-row-${entry.rowIndex}-${idx}`}>
                        <td className="px-4 py-2.5 font-mono text-[var(--wb-text-secondary)]">
                          {entry.file}
                        </td>
                        <td className="px-4 py-2.5">
                          トルクカーブ 行 {entry.rowIndex + 1}（行パッチ）
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[var(--wb-text-secondary)]">
                          {entry.beforeX} | {entry.beforeY}
                        </td>
                        <td className="px-4 py-2.5 font-mono font-semibold text-[var(--wb-accent)]">
                          {entry.afterX} | {entry.afterY}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleResetDiffEntry(entry)}
                            className="wb-btn-secondary inline-flex min-h-[28px] items-center gap-1 px-2.5 text-xs"
                          >
                            <RotateCcw className="h-3 w-3" aria-hidden="true" />
                            LUT 戻す
                          </button>
                        </td>
                      </tr>
                    );
                  }

                  return (
                    <tr key={`lut-recon-${idx}`} className="bg-[var(--wb-warn-bg)]/60">
                      <td className="px-4 py-2.5 align-top font-mono text-[var(--wb-text-secondary)]">
                        {entry.file}
                      </td>
                      <td className="px-4 py-2.5 align-top">
                        <span className="font-semibold text-[var(--wb-text)]">
                          LUT 再構成あり（{entry.beforeRows.length} 点 → {entry.afterRows.length} 点）
                        </span>
                        {entry.drivetrainLossPct !== null && (
                          <span className="mt-1 block text-[var(--wb-accent)]">
                            駆動損失控除 −{entry.drivetrainLossPct}% 適用済み
                          </span>
                        )}
                        {(entry.droppedCommentsCount > 0 ||
                          entry.droppedBlankOrMalformedCount > 0) && (
                          <span className="mt-1 block text-[var(--wb-warn)]">
                            ※行間コメント {entry.droppedCommentsCount} 件・空行/不正行{' '}
                            {entry.droppedBlankOrMalformedCount} 件は整理されます（先頭・末尾コメントは保持）。
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 align-top font-mono text-[var(--wb-text-secondary)]">
                        {entry.beforeRows.slice(0, 6).map((r, i) => (
                          <div key={i}>
                            {r.x} | {r.y}
                          </div>
                        ))}
                        {entry.beforeRows.length > 6 && (
                          <div className="text-[var(--wb-text-muted)]">
                            ...他 {entry.beforeRows.length - 6} 行
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 align-top font-mono font-semibold text-[var(--wb-accent)]">
                        {entry.afterRows.slice(0, 6).map((r, i) => (
                          <div key={i}>
                            {r.x} | {r.y}
                          </div>
                        ))}
                        {entry.afterRows.length > 6 && (
                          <div className="text-[var(--wb-text-muted)]">
                            ...他 {entry.afterRows.length - 6} 行
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right align-top">
                        <button
                          type="button"
                          onClick={() => handleResetDiffEntry(entry)}
                          className="wb-btn-secondary inline-flex min-h-[28px] items-center gap-1 px-2.5 text-xs"
                        >
                          <RotateCcw className="h-3 w-3" aria-hidden="true" />
                          LUT 戻す
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Detail Mode Only: Preview error alert */}
      {state.editMode === 'detail' && previewError && (
        <div
          role="alert"
          className="rounded-[4px] border border-[var(--wb-danger-border)] border-l-4 border-l-[var(--wb-danger)] bg-[var(--wb-danger-bg)] p-4 text-xs text-[var(--wb-text)]"
        >
          <p className="font-bold text-[var(--wb-danger)]">生テキストプレビューの生成に失敗しました</p>
          <p className="mt-0.5">{previewError}</p>
        </div>
      )}

      {/* Detail Mode Only: Raw File Text Preview & Single-File Download */}
      {state.editMode === 'detail' && filePreviews && filePreviews.length > 0 && (
        <section className="wb-sheet overflow-hidden">
          <div className="wb-sheet-header flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 text-sm font-bold text-[var(--wb-text)]">
              <FileCode2 className="h-4 w-4 text-[var(--wb-accent)]" aria-hidden="true" />
              生テキストプレビュー・単体ダウンロード（詳細モード）
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="プレビュー対象ファイル"
                value={activePreview?.file ?? ''}
                onChange={(e) => setSelectedPreviewFile(e.target.value)}
                className="wb-input min-h-[30px] px-2.5 font-mono text-xs"
              >
                {filePreviews.map((p) => (
                  <option key={p.file} value={p.file}>
                    {p.file} {p.changed ? '(変更あり)' : '(未変更)'}
                  </option>
                ))}
              </select>
              {activePreview && (
                <button
                  type="button"
                  onClick={() =>
                    triggerBlobDownload(
                      activePreview.bytes,
                      activePreview.file.split('/').pop() || activePreview.file,
                      'application/octet-stream'
                    )
                  }
                  className="wb-btn-secondary inline-flex min-h-[30px] items-center gap-1 px-2.5 text-xs"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  このファイルを単体保存
                </button>
              )}
            </div>
          </div>

          {activePreview && (
            <div className="p-4 space-y-2.5">
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums text-[var(--wb-text-secondary)]">
                <span>
                  文字コード: <strong className="font-mono">{activePreview.encoding}</strong>
                  {activePreview.hasBom ? ' (BOM あり)' : ''}
                </span>
                <span>
                  改行:{' '}
                  <strong className="font-mono">
                    {activePreview.majorityEol === '\r\n' ? 'CRLF' : 'LF'}
                  </strong>
                </span>
                <span>
                  末尾改行: <strong>{activePreview.hasTrailingNewline ? 'あり' : 'なし'}</strong>
                </span>
                <span>
                  サイズ: <strong className="font-mono">{activePreview.bytes.byteLength} B</strong>
                </span>
              </div>

              {activePreview.previewText !== null ? (
                <pre className="max-h-96 overflow-auto rounded-[4px] border border-[var(--wb-border)] bg-[#1f2328] p-3.5 font-mono text-xs leading-relaxed text-[#e6edf3]">
                  {activePreview.previewText}
                </pre>
              ) : (
                <p className="rounded-[4px] border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] p-3 text-xs text-[var(--wb-warn)]">
                  未対応の文字コードまたはバイナリファイルのためテキストプレビューを表示できません（元バイト列はそのまま保持されます）。
                </p>
              )}
            </div>
          )}
        </section>
      )}

      <ConfirmModal
        open={confirmResetAll}
        title="すべての変更をリセットしますか？"
        confirmLabel="すべて元に戻す"
        danger
        onConfirm={() => {
          setConfirmResetAll(false);
          dispatch({ type: 'RESET_ALL_PATCHES' });
        }}
        onCancel={() => setConfirmResetAll(false)}
      >
        <p>
          現在のすべてのパラメータ変更（<span className="tabular-nums">{diffEntries.length}</span> 件）を取り消し、読み込んだ直後の初期状態に戻します。
        </p>
      </ConfirmModal>

      <ConfirmModal
        open={confirmWarningExport}
        title="警告を確認のうえ ZIP をダウンロードしますか？"
        confirmLabel="警告を確認してダウンロード"
        onConfirm={() => {
          setConfirmWarningExport(false);
          executeDownloadZip();
        }}
        onCancel={() => setConfirmWarningExport(false)}
      >
        <p>
          現在 <strong className="tabular-nums">{warningCountForExport} 件</strong> の警告（編集範囲警告・読込時警告・setup.ini 範囲外など）が表示されています。内容を確認したうえで ZIP を書き出しますか？
        </p>
      </ConfirmModal>
    </div>
  );
}
