import { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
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
        // Design §3.2: added line reset decrements COUNT to remove that gear
        dispatch({ type: 'SET_GEAR_COUNT', count: entry.gearNumber - 1 });
      } else {
        // deleted line reset restores base count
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
      {/* Summary Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">変更された項目</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{diffEntries.length} 件</p>
        </div>
        <div
          className={`rounded-xl border p-4 ${
            validation.hasBlockingErrors
              ? 'border-rose-300 bg-rose-50'
              : 'border-emerald-200 bg-emerald-50/60'
          }`}
        >
          <p className="text-xs font-medium text-slate-600">書出ブロックエラー（編集由来）</p>
          <p
            className={`mt-1 text-2xl font-bold ${
              validation.hasBlockingErrors ? 'text-rose-700' : 'text-emerald-700'
            }`}
          >
            {validation.blockingErrors.length} 件
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">警告（確認のうえ書出可）</p>
          <p className="mt-1 text-2xl font-bold text-amber-700">
            {validation.userWarnings.length + validation.baseWarnings.length} 件
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">setup.ini 範囲外（参考）</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{setupCheck.items.length} 件</p>
        </div>
      </div>

      {/* Export Box + Dynamic AC Installation Guide (FR-01-4, FR-05-1, FR-05-4) */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <h2 className="text-base font-bold text-slate-900">ZIP ファイルの書き出し</h2>
            <p className="text-xs text-slate-600">
              未編集ファイルおよび未編集行のコメント・文字コード・改行コードは 100% バイト保持して書き出します。
            </p>
            <fieldset className="mt-2 flex flex-wrap gap-4">
              <legend className="sr-only">ZIP 出力形式</legend>
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-slate-800">
                <input
                  type="radio"
                  name="zip-layout"
                  value="with-data-folder"
                  checked={state.zipLayout === 'with-data-folder'}
                  onChange={() =>
                    dispatch({ type: 'SET_ZIP_LAYOUT', layout: 'with-data-folder' })
                  }
                  className="accent-indigo-600"
                />
                <span>
                  <strong>data/ フォルダ入り ZIP（推奨・既定）</strong>
                  <span className="ml-1 text-xs text-slate-500">例: data/car.ini</span>
                </span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-slate-800">
                <input
                  type="radio"
                  name="zip-layout"
                  value="flat"
                  checked={state.zipLayout === 'flat'}
                  onChange={() => dispatch({ type: 'SET_ZIP_LAYOUT', layout: 'flat' })}
                  className="accent-indigo-600"
                />
                <span>
                  <strong>中身のみフラット ZIP</strong>
                  <span className="ml-1 text-xs text-slate-500">例: car.ini</span>
                </span>
              </label>
            </fieldset>
          </div>

          <div className="flex flex-col items-end gap-1.5">
            <button
              type="button"
              data-testid="export-zip-button"
              disabled={validation.hasBlockingErrors}
              onClick={handleDownloadZip}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white shadow-xs hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
            >
              <Download className="h-4 w-4" />
              ZIP をダウンロード
            </button>
            {validation.hasBlockingErrors && (
              <p className="text-xs font-medium text-rose-700">
                編集由来のエラー（{validation.blockingErrors.length} 件）を解消するとダウンロード可能になります。
              </p>
            )}
            {exportSuccessName && (
              <p className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {exportSuccessName} をダウンロードしました。
              </p>
            )}
            {exportError && (
              <p role="alert" className="text-xs font-medium text-rose-700">
                {exportError}
              </p>
            )}
          </div>
        </div>

        {/* Dynamic AC Installation Guide (FR-05-4) */}
        <div
          data-testid="ac-install-guide"
          className="mt-5 rounded-lg border border-indigo-200 bg-indigo-50/50 p-4 text-xs leading-relaxed text-slate-800"
        >
          <h3 className="font-bold text-indigo-950">
            Assetto Corsa への反映手順（
            {state.zipLayout === 'with-data-folder'
              ? 'data/ フォルダ入り ZIP 用'
              : '中身のみフラット ZIP 用'}
            ）
          </h3>

          {state.zipLayout === 'with-data-folder' ? (
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li>
                念のため元の <code>data</code> フォルダおよび <code>data.acd</code> を別フォルダへバックアップします。
              </li>
              <li>
                ダウンロードした ZIP を展開し、中の <strong><code>data</code> フォルダ</strong> を{' '}
                <code>assettocorsa\content\cars\&lt;車両名&gt;\</code> 直下へコピー（上書き）します。
                <span className="block text-amber-900">
                  ※Windows の「すべて展開」を使うと ZIP 名のフォルダが 1 段自動作成されるため、必ずその中にある <code>data</code> フォルダを取り出してください（<code>data\data\</code> の二重フォルダにしないよう注意）。
                </span>
              </li>
            </ol>
          ) : (
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li>
                念のため元の <code>data</code> フォルダおよび <code>data.acd</code> を別フォルダへバックアップします。
              </li>
              <li>
                ダウンロードした ZIP を展開し、中身の<strong>全ファイル</strong>を{' '}
                <code>assettocorsa\content\cars\&lt;車両名&gt;\data\</code> 内へ上書きコピーします。
              </li>
            </ol>
          )}

          <div className="mt-3 border-t border-indigo-200 pt-2.5 space-y-1 text-slate-700">
            <p>
              <strong>① data.acd がある場合の必須対応:</strong> <code>data.acd</code> が残っていると AC 本体は展開済み <code>data</code> フォルダを読み込みません。<code>data.acd</code> を <code>data.acd.bak</code> へリネーム退避するか、Content Manager 開発者モードの「Pack Data」で再パックしてください（<strong>既存 <code>data.acd</code> が上書きされるため事前バックアップ必須</strong>）。
            </p>
            <p>
              <strong>② オンライン対戦・サーバーの注意:</strong> 物理ファイルを変更するとチェックサムが変わるため、同じ車両データを全員・サーバー側にも反映してください。
            </p>
            <p>
              <strong>③ 反映確認方法:</strong> AC 起動後、Showroom やゲーム内の Car Physics / Suspension アプリで重量・バネ・ギア比・パワー出力が更新されていることを確認できます。
            </p>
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
              className="rounded-xl border border-rose-300 bg-rose-50 p-4"
            >
              <h3 className="flex items-center gap-1.5 text-sm font-bold text-rose-900">
                <AlertCircle className="h-4 w-4 text-rose-600" />
                編集由来のエラー（書き出し前に修正が必要: {validation.blockingErrors.length} 件）
              </h3>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-rose-900">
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
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4">
              <h3 className="flex items-center gap-1.5 text-sm font-bold text-amber-950">
                <AlertTriangle className="h-4 w-4 text-amber-600" />
                編集項目に関する警告（確認のうえ書き出し可能: {validation.userWarnings.length} 件）
              </h3>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-amber-950">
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
            <details className="rounded-xl border border-slate-200 bg-white p-4">
              <summary className="cursor-pointer text-sm font-semibold text-slate-800">
                元データ由来の読込時警告（{validation.baseWarnings.length} 件・書き出しはブロックしません）
              </summary>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-700">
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

      {/* setup.ini Read-Only Consistency Check (FR-05-2 / AC-05-2) */}
      {setupCheck.hasSetupIni && (
        <section
          data-testid="setup-check-section"
          className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3"
        >
          <div>
            <h2 className="text-base font-bold text-slate-900">
              setup.ini 範囲整合チェック（読取専用・参考チェック）
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              書き出し自体はブロックしません。範囲外の値は AC ゲーム内セットアップ画面でクランプ・上書きされる可能性があります。
            </p>
          </div>

          {changedSetupItems.length > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3.5">
              <h3 className="text-xs font-bold text-amber-950">
                今回の変更で範囲外になった項目（{changedSetupItems.length} 件）
              </h3>
              <ul className="mt-1.5 space-y-1 text-xs text-amber-950">
                {changedSetupItems.map((it) => (
                  <li key={it.id}>
                    <strong>{it.labelJa}</strong>（現在値: {it.currentValue} {it.unit}）— {it.messageJa}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {baseSetupItems.length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
              <h3 className="text-xs font-bold text-slate-800">
                元データから範囲外だった項目（参考・{baseSetupItems.length} 件）
              </h3>
              <ul className="mt-1.5 space-y-1 text-xs text-slate-700">
                {baseSetupItems.map((it) => (
                  <li key={it.id}>
                    <strong>{it.labelJa}</strong>（現在値: {it.currentValue} {it.unit}）— {it.messageJa}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {changedSetupItems.length === 0 && baseSetupItems.length === 0 && (
            <p className="text-xs font-medium text-emerald-700">
              比較対象項目はすべて setup.ini の設定範囲内です。
            </p>
          )}

          {setupCheck.notes.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-5 text-xs text-slate-500">
              {setupCheck.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Structured Diff Table (FR-05-3) */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900">
            変更差分プレビュー（{diffEntries.length} 件）
          </h2>
          {diffEntries.length > 0 && (
            <button
              type="button"
              onClick={() => setConfirmResetAll(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              すべての変更をリセット
            </button>
          )}
        </div>

        {diffEntries.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">
            まだ変更はありません（このまま書き出すと全ファイル 100% バイト一致で出力されます）。
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="px-3 py-2 font-semibold">ファイル</th>
                  <th className="px-3 py-2 font-semibold">項目 / キー</th>
                  <th className="px-3 py-2 font-semibold">変更前</th>
                  <th className="px-3 py-2 font-semibold">変更後</th>
                  <th className="px-3 py-2 text-right font-semibold">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {diffEntries.map((entry, idx) => {
                  if (entry.kind === 'ini-key') {
                    return (
                      <tr key={`${entry.file}-${entry.section}-${entry.key}-${idx}`}>
                        <td className="px-3 py-2 font-mono text-slate-700">{entry.file}</td>
                        <td className="px-3 py-2">
                          <span className="font-semibold text-slate-900">{entry.labelJa}</span>
                          <span className="ml-1.5 font-mono text-[11px] text-slate-500">
                            [{entry.section}] {entry.key}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-600">
                          {entry.beforeDisplay}
                          <span className="block text-[10px] text-slate-400">{entry.beforeRaw}</span>
                        </td>
                        <td className="px-3 py-2 font-mono font-semibold text-indigo-700">
                          {entry.afterDisplay}
                          <span className="block text-[10px] text-indigo-500">{entry.afterRaw}</span>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => handleResetDiffEntry(entry)}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-0.5 text-[11px] text-slate-700 hover:bg-slate-100"
                          >
                            <RotateCcw className="h-3 w-3" />
                            戻す
                          </button>
                        </td>
                      </tr>
                    );
                  }

                  if (entry.kind === 'gear-count') {
                    return (
                      <tr key={`gear-count-${idx}`}>
                        <td className="px-3 py-2 font-mono text-slate-700">drivetrain.ini</td>
                        <td className="px-3 py-2 font-semibold text-slate-900">
                          前進ギア段数 ([GEARS] COUNT)
                        </td>
                        <td className="px-3 py-2 font-mono">{entry.beforeCount} 段</td>
                        <td className="px-3 py-2 font-mono font-semibold text-indigo-700">
                          {entry.afterCount} 段
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => handleResetDiffEntry(entry)}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-0.5 text-[11px] text-slate-700 hover:bg-slate-100"
                          >
                            <RotateCcw className="h-3 w-3" />
                            段数を戻す
                          </button>
                        </td>
                      </tr>
                    );
                  }

                  if (entry.kind === 'gear-line') {
                    return (
                      <tr key={`gear-line-${entry.gearNumber}-${idx}`}>
                        <td className="px-3 py-2 font-mono text-slate-700">drivetrain.ini</td>
                        <td className="px-3 py-2">
                          <span className="font-semibold text-slate-900">
                            GEAR_{entry.gearNumber} 行の{entry.action === 'added' ? '追加' : '削除'}
                          </span>
                          {entry.eofNewlineException && (
                            <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-900">
                              末尾改行例外適用
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-600">
                          {entry.beforeRaw ?? '—'}
                        </td>
                        <td className="px-3 py-2 font-mono font-semibold text-indigo-700">
                          {entry.action === 'deleted' ? '(行削除)' : entry.afterRaw}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => handleResetDiffEntry(entry)}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-0.5 text-[11px] text-slate-700 hover:bg-slate-100"
                          >
                            <RotateCcw className="h-3 w-3" />
                            戻す
                          </button>
                        </td>
                      </tr>
                    );
                  }

                  if (entry.kind === 'lut-loss-meta') {
                    return (
                      <tr key={`lut-loss-${idx}`} className="bg-sky-50/40">
                        <td className="px-3 py-2 font-mono text-slate-700">{entry.file}</td>
                        <td className="px-3 py-2 font-semibold text-sky-900">
                          駆動損失控除（非破壊書出変換）
                        </td>
                        <td className="px-3 py-2">控除なし</td>
                        <td className="px-3 py-2 font-semibold text-sky-800">
                          −{entry.drivetrainLossPct}%（ホイール実効値として書出）
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              dispatch({ type: 'SET_LUT_DRIVETRAIN_LOSS', lossPct: null })
                            }
                            className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-0.5 text-[11px] text-slate-700 hover:bg-slate-100"
                          >
                            <RotateCcw className="h-3 w-3" />
                            控除取消
                          </button>
                        </td>
                      </tr>
                    );
                  }

                  if (entry.kind === 'lut-row') {
                    return (
                      <tr key={`lut-row-${entry.rowIndex}-${idx}`}>
                        <td className="px-3 py-2 font-mono text-slate-700">{entry.file}</td>
                        <td className="px-3 py-2">
                          トルクカーブ 行 {entry.rowIndex + 1}（行パッチ）
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-600">
                          {entry.beforeX} | {entry.beforeY}
                        </td>
                        <td className="px-3 py-2 font-mono font-semibold text-indigo-700">
                          {entry.afterX} | {entry.afterY}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => handleResetDiffEntry(entry)}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-0.5 text-[11px] text-slate-700 hover:bg-slate-100"
                          >
                            <RotateCcw className="h-3 w-3" />
                            LUT 戻す
                          </button>
                        </td>
                      </tr>
                    );
                  }

                  // lut-reconstruct-table
                  return (
                    <tr key={`lut-recon-${idx}`} className="bg-amber-50/40">
                      <td className="px-3 py-2 font-mono text-slate-700 align-top">{entry.file}</td>
                      <td className="px-3 py-2 align-top">
                        <span className="font-semibold text-amber-950">
                          LUT 再構成あり（{entry.beforeRows.length} 点 → {entry.afterRows.length} 点）
                        </span>
                        {entry.drivetrainLossPct !== null && (
                          <span className="mt-1 block text-sky-800">
                            駆動損失控除 −{entry.drivetrainLossPct}% 適用済み
                          </span>
                        )}
                        {(entry.droppedCommentsCount > 0 ||
                          entry.droppedBlankOrMalformedCount > 0) && (
                          <span className="mt-1 block text-[11px] text-amber-800">
                            ※行間コメント {entry.droppedCommentsCount} 件・空行/不正行{' '}
                            {entry.droppedBlankOrMalformedCount} 件は再構成により整理されます（先頭・末尾コメントは保持）。
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-600 align-top">
                        {entry.beforeRows.slice(0, 6).map((r, i) => (
                          <div key={i}>
                            {r.x} | {r.y}
                          </div>
                        ))}
                        {entry.beforeRows.length > 6 && (
                          <div className="text-slate-400">...他 {entry.beforeRows.length - 6} 行</div>
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] font-semibold text-indigo-700 align-top">
                        {entry.afterRows.slice(0, 6).map((r, i) => (
                          <div key={i}>
                            {r.x} | {r.y}
                          </div>
                        ))}
                        {entry.afterRows.length > 6 && (
                          <div className="text-indigo-400">...他 {entry.afterRows.length - 6} 行</div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right align-top">
                        <button
                          type="button"
                          onClick={() => handleResetDiffEntry(entry)}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-0.5 text-[11px] text-slate-700 hover:bg-slate-100"
                        >
                          <RotateCcw className="h-3 w-3" />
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
        <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-xs text-rose-900">
          <p className="font-bold">生テキストプレビューの生成に失敗しました</p>
          <p className="mt-0.5">{previewError}</p>
        </div>
      )}

      {/* Detail Mode Only: Raw File Text Preview & Single-File Download (FR-05-3) */}
      {state.editMode === 'detail' && filePreviews && filePreviews.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 text-base font-bold text-slate-900">
              <FileCode2 className="h-4 w-4 text-indigo-600" />
              生テキストプレビュー・単体ダウンロード（詳細モード）
            </h2>
            <div className="flex items-center gap-2">
              <select
                aria-label="プレビュー対象ファイル"
                value={activePreview?.file ?? ''}
                onChange={(e) => setSelectedPreviewFile(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-mono"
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
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  このファイルを単体保存
                </button>
              )}
            </div>
          </div>

          {activePreview && (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2 text-[11px] text-slate-600">
                <span className="rounded bg-slate-100 px-2 py-0.5">
                  文字コード: <strong>{activePreview.encoding}</strong>
                  {activePreview.hasBom ? ' (BOM あり)' : ''}
                </span>
                <span className="rounded bg-slate-100 px-2 py-0.5">
                  改行: <strong>{activePreview.majorityEol === '\r\n' ? 'CRLF' : 'LF'}</strong>
                </span>
                <span className="rounded bg-slate-100 px-2 py-0.5">
                  末尾改行: <strong>{activePreview.hasTrailingNewline ? 'あり' : 'なし'}</strong>
                </span>
                <span className="rounded bg-slate-100 px-2 py-0.5">
                  サイズ: <strong>{activePreview.bytes.byteLength} B</strong>
                </span>
              </div>

              {activePreview.previewText !== null ? (
                <pre className="max-h-96 overflow-auto rounded-lg border border-slate-200 bg-slate-900 p-3.5 font-mono text-xs leading-relaxed text-slate-100">
                  {activePreview.previewText}
                </pre>
              ) : (
                <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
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
          現在のすべてのパラメータ変更（{diffEntries.length} 件）を取り消し、読み込んだ直後の初期状態に戻します。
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
          現在 <strong>{warningCountForExport} 件</strong> の警告（編集範囲警告・読込時警告・setup.ini 範囲外など）が表示されています。内容を確認したうえで ZIP を書き出しますか？
        </p>
      </ConfirmModal>
    </div>
  );
}
