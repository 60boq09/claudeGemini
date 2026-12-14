import { useState } from 'react';
import { detectTyreCompounds, matchParamDefForTarget } from '../../core/schema';
import type { DiffEntry, TabId, ValidationIssue } from '../../core/types';
import {
  useWorkspaceActions,
  useWorkspaceDerived,
  useWorkspaceDispatch,
  useWorkspaceState,
} from '../../state/WorkspaceContext';
import { ConfirmModal } from '../common/ConfirmModal';

const MAX_RENDERED_ISSUES = 100;
const MAX_RENDERED_DIFFS = 200;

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
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function ReviewExportTab() {
  const state = useWorkspaceState();
  const derived = useWorkspaceDerived();
  const dispatch = useWorkspaceDispatch();
  const actions = useWorkspaceActions();

  const [exportError, setExportError] = useState<string | null>(null);
  const [exportSuccessName, setExportSuccessName] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [confirmWarningExport, setConfirmWarningExport] = useState(false);
  const [selectedPreviewFile, setSelectedPreviewFile] = useState<string>('car.ini');

  const { validation, setupCheck, diffEntries, filePreviews, previewError } = derived;
  const changedSetupItems = setupCheck.items.filter((i) => i.category === 'changed-out-of-range');
  const baseSetupItems = setupCheck.items.filter((i) => i.category === 'base-out-of-range');
  const warningCountForExport =
    validation.userWarnings.length + validation.baseWarnings.length + changedSetupItems.length;

  const executeDownloadZip = () => {
    if (exporting) return;
    setExporting(true);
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
    } finally {
      setExporting(false);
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

  const resolveIssueTab = (
    issue: ValidationIssue
  ): { tab: TabId; needsDetail: boolean; compoundIndex?: number; selector: string | null } | null => {
    if (state.parsedLut && issue.file === state.parsedLut.fileName) {
      return { tab: 'powertrain', needsDetail: false, selector: '[data-lut-table="true"]' };
    }
    let compoundIndex: number | undefined;
    if (issue.file === 'tyres.ini' && issue.section) {
      const compounds = detectTyreCompounds(state.parsedInis.get('tyres.ini'));
      const matched = compounds.find(
        (c) =>
          c.frontSection === issue.section ||
          c.rearSection === issue.section ||
          c.thermalFrontSection === issue.section ||
          c.thermalRearSection === issue.section
      );
      if (matched) compoundIndex = matched.index;
    }
    if (issue.section && issue.key) {
      const def = matchParamDefForTarget(issue.file, issue.section, issue.key, state.parsedInis);
      const rawTarget = `${issue.file}::${issue.section}::${issue.key}`;
      const escaped =
        typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
          ? CSS.escape(rawTarget)
          : rawTarget.replace(/["\\]/g, '\\$&');
      const selector = `[data-field-target="${escaped}"]`;
      if (def) {
        return { tab: def.tab, needsDetail: def.mode === 'detail', compoundIndex, selector };
      }
      if (issue.file === 'drivetrain.ini' && issue.section === 'GEARS') {
        return { tab: 'powertrain', needsDetail: false, selector };
      }
    }
    if (issue.file === 'car.ini') return { tab: 'body', needsDetail: false, selector: null };
    if (issue.file === 'suspensions.ini') return { tab: 'suspension', needsDetail: false, selector: null };
    if (issue.file === 'engine.ini' || issue.file === 'drivetrain.ini') {
      return { tab: 'powertrain', needsDetail: false, selector: null };
    }
    if (issue.file === 'tyres.ini' || issue.file === 'brakes.ini') {
      return { tab: 'tyreBrake', needsDetail: false, compoundIndex, selector: null };
    }
    return null;
  };

  const handleJumpToIssue = (issue: ValidationIssue) => {
    const target = resolveIssueTab(issue);
    if (!target) return;
    if (target.needsDetail && state.editMode !== 'detail') {
      dispatch({ type: 'SET_EDIT_MODE', editMode: 'detail' });
    }
    if (target.compoundIndex !== undefined && state.selectedCompoundIndex !== target.compoundIndex) {
      dispatch({ type: 'SET_SELECTED_COMPOUND', compoundIndex: target.compoundIndex });
    }
    dispatch({ type: 'SET_ACTIVE_TAB', tab: target.tab });
    const scrollToTop = () => {
      if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
    };
    if (target.selector) {
      const sel = target.selector;
      window.setTimeout(() => {
        const el = document.querySelector<HTMLElement>(sel);
        if (!el) {
          scrollToTop();
          return;
        }
        el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
        const focusable =
          el.querySelector<HTMLElement>(
            'input:not([type="range"]):not([type="hidden"]), select, textarea'
          ) ?? el.querySelector<HTMLElement>('input, button');
        focusable?.focus();
      }, 40);
    } else {
      scrollToTop();
    }
  };

  const activePreview =
    filePreviews?.find((p) => p.file === selectedPreviewFile) ?? filePreviews?.[0] ?? null;

  return (
    <div className="space-y-6">
      {/* Compact Summary Strip */}
      <dl className="win-card grid grid-cols-2 divide-x divide-y divide-[var(--win-divider)] overflow-hidden sm:grid-cols-4 sm:divide-y-0">
        <div className="px-4 py-3">
          <dt className="text-xs text-[var(--win-text-secondary)]">変更された項目</dt>
          <dd className="mt-0.5 text-lg font-bold tabular-nums text-[var(--win-text)]">
            {diffEntries.length} <span className="text-xs font-normal text-[var(--win-text-secondary)]">件</span>
          </dd>
        </div>
        <div
          className={`px-4 py-3 ${
            validation.hasBlockingErrors ? 'bg-[var(--win-danger-bg)]' : ''
          }`}
        >
          <dt className="text-xs text-[var(--win-text-secondary)]">書出ブロックエラー</dt>
          <dd
            className={`mt-0.5 flex items-baseline gap-1.5 text-lg font-bold tabular-nums ${
              validation.hasBlockingErrors ? 'text-[var(--win-danger)]' : 'text-[var(--win-ok)]'
            }`}
          >
            <span>{validation.blockingErrors.length}</span>
            <span className="text-xs font-bold">
              {validation.hasBlockingErrors ? '件（要修正）' : '件（書出可）'}
            </span>
          </dd>
        </div>
        <div className="px-4 py-3">
          <dt className="text-xs text-[var(--win-text-secondary)]">警告</dt>
          <dd
            className={`mt-0.5 text-lg font-bold tabular-nums ${
              validation.userWarnings.length + validation.baseWarnings.length > 0
                ? 'text-[var(--win-warn)]'
                : 'text-[var(--win-text)]'
            }`}
          >
            {validation.userWarnings.length + validation.baseWarnings.length}{' '}
            <span className="text-xs font-normal text-[var(--win-text-secondary)]">件</span>
          </dd>
        </div>
        <div className="px-4 py-3">
          <dt className="text-xs text-[var(--win-text-secondary)]">setup.ini 範囲外（参考）</dt>
          <dd className="mt-0.5 text-lg font-bold tabular-nums text-[var(--win-text)]">
            {setupCheck.items.length}{' '}
            <span className="text-xs font-normal text-[var(--win-text-secondary)]">件</span>
          </dd>
        </div>
      </dl>

      {/* ZIP Export & AC Install Guide */}
      <section>
        <h3 className="mb-2 text-sm font-bold text-[var(--win-text)]">ZIP ファイルの書き出し</h3>
        <div className="win-card overflow-hidden">
          <div className="flex flex-wrap items-start justify-between gap-4 p-5">
            <fieldset className="space-y-2">
              <legend className="text-xs font-bold text-[var(--win-text-secondary)]">
                フォルダ構成
              </legend>
              <div className="flex flex-wrap gap-x-6 gap-y-2 pt-0.5">
                <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-[var(--win-text)]">
                  <input
                    type="radio"
                    name="zip-layout"
                    value="with-data-folder"
                    checked={state.zipLayout === 'with-data-folder'}
                    onChange={() =>
                      dispatch({ type: 'SET_ZIP_LAYOUT', layout: 'with-data-folder' })
                    }
                    className="accent-[var(--win-accent)]"
                  />
                  <span>
                    <strong>data/ フォルダ入り ZIP（推奨）</strong>
                    <span className="ml-1.5 font-mono text-xs text-[var(--win-text-secondary)]">
                      data/car.ini
                    </span>
                  </span>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-[var(--win-text)]">
                  <input
                    type="radio"
                    name="zip-layout"
                    value="flat"
                    checked={state.zipLayout === 'flat'}
                    onChange={() => dispatch({ type: 'SET_ZIP_LAYOUT', layout: 'flat' })}
                    className="accent-[var(--win-accent)]"
                  />
                  <span>
                    <strong>中身のみフラット ZIP</strong>
                    <span className="ml-1.5 font-mono text-xs text-[var(--win-text-secondary)]">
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
                disabled={validation.hasBlockingErrors || exporting}
                onClick={handleDownloadZip}
                className="win-btn-primary min-h-[38px] px-5 text-sm"
              >
                {exporting ? 'ZIP 生成中...' : 'ZIP をダウンロード'}
              </button>
              {validation.hasBlockingErrors && (
                <p className="text-xs font-bold text-[var(--win-danger)]">
                  エラー（{validation.blockingErrors.length} 件）を修正すると書き出せます。
                </p>
              )}
              {exportSuccessName && (
                <p role="status" className="text-xs font-bold text-[var(--win-ok)]">
                  {exportSuccessName} のダウンロードを開始しました。
                </p>
              )}
              {exportError && (
                <p role="alert" className="text-xs font-bold text-[var(--win-danger)]">
                  {exportError}
                </p>
              )}
            </div>
          </div>

          <div
            data-testid="ac-install-guide"
            className="border-t border-[var(--win-divider)] bg-[var(--win-surface-subtle)] px-5 py-4 text-xs leading-relaxed text-[var(--win-text)]"
          >
            <h4 className="font-bold text-[var(--win-text)]">
              Assetto Corsa への反映手順（
              {state.zipLayout === 'with-data-folder'
                ? 'data/ フォルダ入り ZIP 用'
                : '中身のみフラット ZIP 用'}
              ）
            </h4>

            <ol className="mt-2 max-w-[84ch] list-decimal space-y-1.5 pl-5">
              <li>
                元に戻せるよう、現在の <code>data</code> フォルダと <code>data.acd</code> を別場所へバックアップします。
              </li>
              {state.zipLayout === 'with-data-folder' ? (
                <li>
                  ダウンロードした ZIP を展開し、中の <strong><code>data</code> フォルダ</strong> を{' '}
                  <code>assettocorsa\content\cars\&lt;車両名&gt;\</code> 直下へ上書きコピーします。
                  <span className="mt-0.5 block text-[var(--win-warn)]">
                    Windows の「すべて展開」ではフォルダが 1 段多く作られるため、中にある <code>data</code> フォルダを取り出してください（<code>data\data\</code> の二重化に注意）。
                  </span>
                </li>
              ) : (
                <li>
                  ダウンロードした ZIP を展開し、中身の<strong>全ファイル</strong>を{' '}
                  <code>assettocorsa\content\cars\&lt;車両名&gt;\data\</code> 内へ上書きコピーします。
                </li>
              )}
              <li>
                <strong><code>data.acd</code> の扱い：</strong>
                <code>data.acd</code> が残っていると AC 本体は展開済み <code>data</code> を読み込みません。<code>data.acd.bak</code> へリネーム退避するか、Content Manager の「Pack Data」で再パックしてください。
              </li>
              <li>
                <strong>反映確認：</strong>
                AC 起動後、Showroom や Car Physics / Suspension アプリで数値変更を確認します。
              </li>
            </ol>

            <p className="mt-3 max-w-[84ch] border-t border-[var(--win-border)] pt-2.5 text-[var(--win-text-secondary)]">
              <strong className="text-[var(--win-text)]">注意（オンライン走行）：</strong>
              チェックサムが変わるため、サーバー側・参加者全員に同じファイルを反映してください。
            </p>
          </div>
        </div>
      </section>

      {/* Validation Issues (or explicit OK confirmation when 0 issues) */}
      {validation.blockingErrors.length === 0 &&
      validation.userWarnings.length === 0 &&
      validation.baseWarnings.length === 0 ? (
        <div
          data-testid="validation-ok-banner"
          className="win-card flex items-center justify-between gap-2 px-4 py-3 text-xs"
        >
          <span className="font-bold text-[var(--win-ok)]">
            検証結果：エラー・警告はありません（このまま ZIP を書き出せます）
          </span>
        </div>
      ) : (
        <section className="space-y-3">
          {validation.blockingErrors.length > 0 && (
            <div
              role="alert"
              className="rounded border border-[var(--win-danger-border)] bg-[var(--win-danger-bg)] p-4"
            >
              <h3 className="text-xs font-bold text-[var(--win-danger)]">
                編集由来のエラー（書き出し前に修正が必要: {validation.blockingErrors.length} 件）
              </h3>
              <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-[var(--win-text)]">
                {validation.blockingErrors.slice(0, MAX_RENDERED_ISSUES).map((e) => {
                  const jumpTarget = resolveIssueTab(e);
                  return (
                    <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-2">
                      <span>
                        • <code>{e.file}</code>
                        {e.section ? ` [${e.section}]` : ''}
                        {e.key ? ` ${e.key}` : ''}: {e.messageJa}
                      </span>
                      {jumpTarget && (
                        <button
                          type="button"
                          onClick={() => handleJumpToIssue(e)}
                          className="win-btn-secondary min-h-[24px] shrink-0 px-2 text-xs text-[var(--win-accent)]"
                        >
                          該当項目へ移動
                        </button>
                      )}
                    </li>
                  );
                })}
                {validation.blockingErrors.length > MAX_RENDERED_ISSUES && (
                  <li className="text-[var(--win-text-secondary)]">
                    ...他 {validation.blockingErrors.length - MAX_RENDERED_ISSUES} 件を省略しています
                  </li>
                )}
              </ul>
            </div>
          )}

          {validation.userWarnings.length > 0 && (
            <div className="rounded border border-[var(--win-warn-border)] bg-[var(--win-warn-bg)] p-4">
              <h3 className="text-xs font-bold text-[var(--win-warn)]">
                編集項目に関する警告（確認のうえ書き出し可能: {validation.userWarnings.length} 件）
              </h3>
              <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-[var(--win-text)]">
                {validation.userWarnings.slice(0, MAX_RENDERED_ISSUES).map((w) => {
                  const jumpTarget = resolveIssueTab(w);
                  return (
                    <li key={w.id} className="flex flex-wrap items-baseline justify-between gap-2">
                      <span>
                        • <code>{w.file}</code>
                        {w.section ? ` [${w.section}]` : ''}: {w.messageJa}
                      </span>
                      {jumpTarget && (
                        <button
                          type="button"
                          onClick={() => handleJumpToIssue(w)}
                          className="win-btn-secondary min-h-[24px] shrink-0 px-2 text-xs text-[var(--win-accent)]"
                        >
                          該当項目へ移動
                        </button>
                      )}
                    </li>
                  );
                })}
                {validation.userWarnings.length > MAX_RENDERED_ISSUES && (
                  <li className="text-[var(--win-text-secondary)]">
                    ...他 {validation.userWarnings.length - MAX_RENDERED_ISSUES} 件を省略しています
                  </li>
                )}
              </ul>
            </div>
          )}

          {validation.baseWarnings.length > 0 && (
            <details className="win-disclosure win-card p-4">
              <summary className="text-xs font-bold text-[var(--win-text)]">
                元データ由来の読込時警告（{validation.baseWarnings.length} 件・書き出しブロックなし）
              </summary>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-[var(--win-text-secondary)]">
                {validation.baseWarnings.slice(0, MAX_RENDERED_ISSUES).map((w) => (
                  <li key={w.id}>
                    <code>{w.file}</code>
                    {w.section ? ` [${w.section}]` : ''}: {w.messageJa}
                  </li>
                ))}
                {validation.baseWarnings.length > MAX_RENDERED_ISSUES && (
                  <li>
                    ...他 {validation.baseWarnings.length - MAX_RENDERED_ISSUES} 件を省略しています
                  </li>
                )}
              </ul>
            </details>
          )}
        </section>
      )}

      {/* setup.ini Consistency Check */}
      {setupCheck.hasSetupIni && (
        <section data-testid="setup-check-section">
          <h3 className="mb-2 text-sm font-bold text-[var(--win-text)]">
            setup.ini 範囲整合チェック（参考）
          </h3>
          <div className="win-card divide-y divide-[var(--win-divider)] overflow-hidden text-xs">
            {changedSetupItems.length > 0 && (
              <div className="bg-[var(--win-warn-bg)] p-4">
                <h4 className="font-bold text-[var(--win-warn)]">
                  今回の変更で範囲外になった項目（{changedSetupItems.length} 件）
                </h4>
                <ul className="mt-1.5 space-y-1 leading-relaxed text-[var(--win-text)]">
                  {changedSetupItems.map((it) => (
                    <li key={it.id}>
                      <strong>{it.labelJa}</strong>（現在値:{' '}
                      <span className="tabular-nums">
                        {it.currentValue} {it.unit}
                      </span>
                      ）— {it.messageJa}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {baseSetupItems.length > 0 && (
              <div className="bg-[var(--win-surface-subtle)] p-4">
                <h4 className="font-bold text-[var(--win-text)]">
                  元データから範囲外だった項目（参考・{baseSetupItems.length} 件）
                </h4>
                <ul className="mt-1.5 space-y-1 leading-relaxed text-[var(--win-text-secondary)]">
                  {baseSetupItems.map((it) => (
                    <li key={it.id}>
                      <strong>{it.labelJa}</strong>（現在値:{' '}
                      <span className="tabular-nums">
                        {it.currentValue} {it.unit}
                      </span>
                      ）— {it.messageJa}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {changedSetupItems.length === 0 && baseSetupItems.length === 0 && (
              <p className="px-4 py-3 font-bold text-[var(--win-ok)]">
                比較対象項目はすべて setup.ini の設定範囲内です。
              </p>
            )}

            {setupCheck.notes.length > 0 && (
              <ul className="list-disc space-y-0.5 px-8 py-3 text-[var(--win-text-secondary)]">
                {setupCheck.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {/* Structured Diff Table */}
      <section>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[var(--win-text)]">
            変更差分一覧（<span className="tabular-nums">{diffEntries.length}</span> 件）
          </h3>
          {diffEntries.length > 0 && (
            <button
              type="button"
              onClick={() => setConfirmResetAll(true)}
              className="win-btn-danger-text px-2 text-xs"
            >
              すべての変更をリセット
            </button>
          )}
        </div>

        <div className="win-card overflow-hidden">
          {diffEntries.length === 0 ? (
            <p className="px-4 py-3.5 text-sm text-[var(--win-text-secondary)]">
              まだ変更はありません。
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-[var(--win-border)] bg-[var(--win-surface-subtle)] text-[var(--win-text-secondary)]">
                    <th className="px-4 py-2.5 font-bold">ファイル</th>
                    <th className="px-3 py-2.5 font-bold">項目 / キー</th>
                    <th className="px-3 py-2.5 font-bold">変更前</th>
                    <th className="px-3 py-2.5 font-bold">変更後</th>
                    <th className="px-4 py-2.5 text-right font-bold">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--win-divider)]">
                  {diffEntries.slice(0, MAX_RENDERED_DIFFS).map((entry, idx) => {
                    if (entry.kind === 'ini-key') {
                      return (
                        <tr key={`${entry.file}-${entry.section}-${entry.key}-${idx}`}>
                          <td className="px-4 py-2.5 text-[var(--win-text-secondary)]">
                            {entry.file}
                          </td>
                          <td className="px-3 py-2.5">
                            <span className="font-bold text-[var(--win-text)]">
                              {entry.labelJa}
                            </span>
                            <span className="ml-2 font-mono text-xs text-[var(--win-text-secondary)]">
                              [{entry.section}] {entry.key}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-[var(--win-text-secondary)]">
                            {entry.beforeDisplay}
                            <span className="block font-mono text-xs text-[var(--win-text-secondary)]">
                              {entry.beforeRaw}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 font-bold text-[var(--win-accent)]">
                            {entry.afterDisplay}
                            <span className="block font-mono text-xs font-normal text-[var(--win-text-secondary)]">
                              {entry.afterRaw}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => handleResetDiffEntry(entry)}
                              className="win-btn-secondary min-h-[28px] px-2.5 text-xs"
                            >
                              戻す
                            </button>
                          </td>
                        </tr>
                      );
                    }

                    if (entry.kind === 'gear-count') {
                      return (
                        <tr key={`gear-count-${idx}`}>
                          <td className="px-4 py-2.5 text-[var(--win-text-secondary)]">
                            drivetrain.ini
                          </td>
                          <td className="px-3 py-2.5 font-bold text-[var(--win-text)]">
                            前進ギア段数 ([GEARS] COUNT)
                          </td>
                          <td className="px-3 py-2.5">{entry.beforeCount} 段</td>
                          <td className="px-3 py-2.5 font-bold text-[var(--win-accent)]">
                            {entry.afterCount} 段
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => handleResetDiffEntry(entry)}
                              className="win-btn-secondary min-h-[28px] px-2.5 text-xs"
                            >
                              段数を戻す
                            </button>
                          </td>
                        </tr>
                      );
                    }

                    if (entry.kind === 'gear-line') {
                      return (
                        <tr key={`gear-line-${entry.gearNumber}-${idx}`}>
                          <td className="px-4 py-2.5 text-[var(--win-text-secondary)]">
                            drivetrain.ini
                          </td>
                          <td className="px-3 py-2.5">
                            <span className="font-bold text-[var(--win-text)]">
                              GEAR_{entry.gearNumber} 行の{entry.action === 'added' ? '追加' : '削除'}
                            </span>
                            {entry.eofNewlineException && (
                              <span className="ml-2 text-xs text-[var(--win-warn)]">
                                (末尾改行例外適用)
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-[var(--win-text-secondary)]">
                            {entry.beforeRaw ?? '—'}
                          </td>
                          <td className="px-3 py-2.5 font-bold text-[var(--win-accent)]">
                            {entry.action === 'deleted' ? '(行削除)' : entry.afterRaw}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => handleResetDiffEntry(entry)}
                              className="win-btn-secondary min-h-[28px] px-2.5 text-xs"
                            >
                              戻す
                            </button>
                          </td>
                        </tr>
                      );
                    }

                    if (entry.kind === 'lut-loss-meta') {
                      return (
                        <tr key={`lut-loss-${idx}`} className="bg-[var(--win-accent-tint)]">
                          <td className="px-4 py-2.5 text-[var(--win-text-secondary)]">
                            {entry.file}
                          </td>
                          <td className="px-3 py-2.5 font-bold text-[var(--win-text)]">
                            駆動損失控除
                          </td>
                          <td className="px-3 py-2.5">控除なし</td>
                          <td className="px-3 py-2.5 font-bold text-[var(--win-accent)]">
                            −{entry.drivetrainLossPct}%（ホイール実効値として書出）
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                dispatch({ type: 'SET_LUT_DRIVETRAIN_LOSS', lossPct: null })
                              }
                              className="win-btn-secondary min-h-[28px] px-2.5 text-xs"
                            >
                              控除取消
                            </button>
                          </td>
                        </tr>
                      );
                    }

                    if (entry.kind === 'lut-row') {
                      return (
                        <tr key={`lut-row-${entry.rowIndex}-${idx}`}>
                          <td className="px-4 py-2.5 text-[var(--win-text-secondary)]">
                            {entry.file}
                          </td>
                          <td className="px-3 py-2.5">
                            トルクカーブ 行 {entry.rowIndex + 1}
                          </td>
                          <td className="px-3 py-2.5 text-[var(--win-text-secondary)]">
                            {entry.beforeX} | {entry.beforeY}
                          </td>
                          <td className="px-3 py-2.5 font-bold text-[var(--win-accent)]">
                            {entry.afterX} | {entry.afterY}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => handleResetDiffEntry(entry)}
                              className="win-btn-secondary min-h-[28px] px-2.5 text-xs"
                            >
                              LUT 戻す
                            </button>
                          </td>
                        </tr>
                      );
                    }

                    return (
                      <tr key={`lut-recon-${idx}`} className="bg-[var(--win-warn-bg)]">
                        <td className="px-4 py-2.5 align-top text-[var(--win-text-secondary)]">
                          {entry.file}
                        </td>
                        <td className="px-3 py-2.5 align-top">
                          <span className="font-bold text-[var(--win-text)]">
                            LUT 再構成あり（{entry.beforeRows.length} 点 → {entry.afterRows.length} 点）
                          </span>
                          {entry.drivetrainLossPct !== null && (
                            <span className="mt-1 block text-[var(--win-accent)]">
                              駆動損失控除 −{entry.drivetrainLossPct}% 適用済み
                            </span>
                          )}
                          {(entry.droppedCommentsCount > 0 ||
                            entry.droppedBlankOrMalformedCount > 0) && (
                            <span className="mt-1 block text-[var(--win-warn)]">
                              行間コメント {entry.droppedCommentsCount} 件・空行/不正行{' '}
                              {entry.droppedBlankOrMalformedCount} 件は整理されます。
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 align-top text-[var(--win-text-secondary)]">
                          {entry.beforeRows.slice(0, 6).map((r, i) => (
                            <div key={i}>
                              {r.x} | {r.y}
                            </div>
                          ))}
                          {entry.beforeRows.length > 6 && (
                            <div className="text-[var(--win-text-secondary)]">
                              ...他 {entry.beforeRows.length - 6} 行
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 align-top font-bold text-[var(--win-accent)]">
                          {entry.afterRows.slice(0, 6).map((r, i) => (
                            <div key={i}>
                              {r.x} | {r.y}
                            </div>
                          ))}
                          {entry.afterRows.length > 6 && (
                            <div className="text-[var(--win-text-secondary)]">
                              ...他 {entry.afterRows.length - 6} 行
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right align-top">
                          <button
                            type="button"
                            onClick={() => handleResetDiffEntry(entry)}
                            className="win-btn-secondary min-h-[28px] px-2.5 text-xs"
                          >
                            LUT 戻す
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {diffEntries.length > MAX_RENDERED_DIFFS && (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-4 py-2 text-center text-xs text-[var(--win-text-secondary)]"
                      >
                        ...他 {diffEntries.length - MAX_RENDERED_DIFFS} 件を省略しています
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Detail Mode Only: Preview error alert */}
      {state.editMode === 'detail' && previewError && (
        <div
          role="alert"
          className="rounded border border-[var(--win-danger-border)] bg-[var(--win-danger-bg)] p-4 text-xs text-[var(--win-text)]"
        >
          <p className="font-bold text-[var(--win-danger)]">生テキストプレビューの生成に失敗しました</p>
          <p className="mt-0.5">{previewError}</p>
        </div>
      )}

      {/* Detail Mode Only: Raw File Text Preview */}
      {state.editMode === 'detail' && filePreviews && filePreviews.length > 0 && (
        <section>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[var(--win-text)]">
              生テキストプレビュー・単体保存
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="プレビュー対象ファイル"
                value={activePreview?.file ?? ''}
                onChange={(e) => setSelectedPreviewFile(e.target.value)}
                className="win-input min-h-[28px] px-2 font-mono text-xs"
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
                  className="win-btn-secondary min-h-[28px] px-3 text-xs"
                >
                  このファイルを単体保存
                </button>
              )}
            </div>
          </div>

          {activePreview && (
            <div className="win-card space-y-2.5 p-4">
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums text-[var(--win-text-secondary)]">
                <span>
                  文字コード: <strong>{activePreview.encoding}</strong>
                  {activePreview.hasBom ? ' (BOM あり)' : ''}
                </span>
                <span>
                  改行: <strong>{activePreview.majorityEol === '\r\n' ? 'CRLF' : 'LF'}</strong>
                </span>
                <span>
                  末尾改行: <strong>{activePreview.hasTrailingNewline ? 'あり' : 'なし'}</strong>
                </span>
                <span>
                  サイズ: <strong>{activePreview.bytes.byteLength} B</strong>
                </span>
              </div>

              {activePreview.previewText !== null ? (
                <pre className="max-h-96 overflow-auto rounded border border-[var(--win-border)] bg-[#fafafa] p-3.5 font-mono text-xs leading-relaxed text-[var(--win-text)]">
                  {activePreview.previewText}
                </pre>
              ) : (
                <p className="rounded border border-[var(--win-warn-border)] bg-[var(--win-warn-bg)] p-3 text-xs text-[var(--win-warn)]">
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
