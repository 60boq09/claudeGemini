import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ClipboardPaste, X } from 'lucide-react';
import { parsePastedLutTable, type TorqueImportUnit } from '../../core/lutPatcher';
import type { LutPointRaw } from '../../core/types';

export interface LutPasteModalProps {
  open: boolean;
  onClose: () => void;
  onApply: (rows: LutPointRaw[]) => void;
}

export function LutPasteModal({ open, onClose, onApply }: LutPasteModalProps) {
  const [rawText, setRawText] = useState('');
  const [unit, setUnit] = useState<TorqueImportUnit>('Nm');
  const titleId = useId();
  const onCloseRef = useRef(onClose);

  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const parsed = useMemo(() => {
    if (!rawText.trim()) return null;
    return parsePastedLutTable(rawText, unit);
  }, [rawText, unit]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-[#1f2328]/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-[6px] border border-[var(--wb-border)] bg-[var(--wb-surface)] shadow-lg">
        <div className="flex items-center justify-between border-b border-[var(--wb-border)] bg-[var(--wb-surface-subtle)] px-5 py-3 rounded-t-[5px]">
          <h2 id={titleId} className="flex items-center gap-2 text-sm font-bold text-[var(--wb-text)]">
            <ClipboardPaste className="h-4 w-4 text-[var(--wb-accent)]" aria-hidden="true" />
            Excel / CSV / タブ区切りデータの貼付インポート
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

        <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain p-5 text-xs">
          <p className="max-w-[66ch] leading-relaxed text-[var(--wb-text-secondary)]">
            Excel・Google スプレッドシート・シャシダイ CSV から「RPM」「トルク」の 2 列をコピーして貼り付けてください。全角数字や先頭ヘッダ行（最大 2 行）・3 桁カンマに自動対応します。
          </p>

          <fieldset className="flex flex-wrap items-center gap-4">
            <legend className="sr-only">貼り付けデータのトルク単位</legend>
            <span className="font-semibold text-[var(--wb-text)]">トルク単位:</span>
            {([
              ['Nm', 'Nm（そのまま）'],
              ['kgfm', 'kgf·m（×9.80665 → Nm）'],
              ['lbft', 'lb·ft（×1.355818 → Nm）'],
            ] as const).map(([u, label]) => (
              <label
                key={u}
                className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--wb-text)]"
              >
                <input
                  type="radio"
                  name="lut-paste-unit"
                  value={u}
                  checked={unit === u}
                  onChange={() => setUnit(u)}
                  className="accent-[var(--wb-accent)]"
                />
                <span>{label}</span>
              </label>
            ))}
          </fieldset>

          <textarea
            rows={7}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder={'RPM\tTorque\n1000\t24.0\n2000\t32.5\n...'}
            className="wb-input w-full p-2.5 font-mono text-xs"
          />

          {parsed && !parsed.ok && (
            <div
              role="alert"
              className="rounded-[4px] border border-[var(--wb-danger-border)] border-l-4 border-l-[var(--wb-danger)] bg-[var(--wb-danger-bg)] p-3 text-[var(--wb-text)]"
            >
              <p className="font-bold text-[var(--wb-danger)]">
                読み取りエラー（{parsed.errorLine} 行目）
              </p>
              <p className="mt-0.5">{parsed.messageJa}</p>
            </div>
          )}

          {parsed && parsed.ok && (
            <div className="rounded-[4px] border border-[var(--wb-ok-border)] bg-[var(--wb-ok-bg)] p-3 space-y-2">
              <p className="font-semibold text-[var(--wb-ok)]">
                解析成功: <span className="tabular-nums">{parsed.rows.length}</span> 行を検出しました
                {parsed.skippedHeaderCount > 0
                  ? `（先頭ヘッダ ${parsed.skippedHeaderCount} 行を自動スキップ）`
                  : ''}
              </p>
              <div className="max-h-36 overflow-y-auto rounded-[4px] border border-[var(--wb-border)] bg-[var(--wb-surface)]">
                <table className="w-full text-left font-mono text-xs tabular-nums">
                  <thead className="bg-[var(--wb-surface-subtle)] text-[var(--wb-text-secondary)]">
                    <tr>
                      <th className="px-2.5 py-1.5 font-semibold">#</th>
                      <th className="px-2.5 py-1.5 font-semibold">RPM</th>
                      <th className="px-2.5 py-1.5 font-semibold">トルク (Nm)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--wb-border-subtle)]">
                    {parsed.rows.slice(0, 12).map((r, i) => (
                      <tr key={i}>
                        <td className="px-2.5 py-1 text-[var(--wb-text-muted)]">{i + 1}</td>
                        <td className="px-2.5 py-1">{r.x}</td>
                        <td className="px-2.5 py-1">{r.y}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {parsed.rows.length > 12 && (
                <p className="text-xs text-[var(--wb-text-muted)]">
                  ...他 {parsed.rows.length - 12} 行
                </p>
              )}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-[var(--wb-border)] bg-[var(--wb-surface-subtle)] px-5 py-3 rounded-b-[5px]">
          <button
            type="button"
            onClick={onClose}
            className="wb-btn-secondary px-3.5 text-xs"
          >
            キャンセル
          </button>
          <button
            type="button"
            disabled={!parsed || !parsed.ok}
            onClick={() => {
              if (parsed && parsed.ok) {
                onApply(parsed.rows);
                setRawText('');
                onClose();
              }
            }}
            className="wb-btn-primary px-4 text-xs"
          >
            テーブルへ取り込む（再構成）
          </button>
        </div>
      </div>
    </div>
  );
}
