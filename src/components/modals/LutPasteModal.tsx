import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { parsePastedLutTable, type TorqueImportUnit } from '../../core/lutPatcher';
import type { LutPointRaw } from '../../core/types';
import { useModalFocusTrap } from '../common/useModalFocusTrap';

const MAX_PASTE_CHARS = 200_000;

export interface LutPasteModalProps {
  open: boolean;
  baseHash?: string;
  onClose: () => void;
  onApply: (rows: LutPointRaw[]) => void;
}

export function LutPasteModal({ open, baseHash, onClose, onApply }: LutPasteModalProps) {
  const [rawText, setRawText] = useState('');
  const [unit, setUnit] = useState<TorqueImportUnit>('Nm');
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setRawText('');
    setUnit('Nm');
  }, [open, baseHash]);

  useModalFocusTrap({
    open,
    dialogRef,
    onClose,
  });

  const parsed = useMemo(() => {
    if (!rawText.trim()) return null;
    if (rawText.length > MAX_PASTE_CHARS) {
      return {
        ok: false as const,
        errorLine: 1,
        messageJa: `貼り付け文字数が上限（${MAX_PASTE_CHARS.toLocaleString('en-US')} 文字）を超えています。`,
      };
    }
    try {
      return parsePastedLutTable(rawText, unit);
    } catch {
      return {
        ok: false as const,
        errorLine: 1,
        messageJa: '貼り付けデータの解析中に予期しない数値形式が検出されました。入力値を確認してください。',
      };
    }
  }, [rawText, unit]);

  if (!open) return null;

  return (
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
            Excel / CSV データの貼付インポート
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="win-btn-subtle inline-flex h-7 w-7 min-h-0 items-center justify-center p-0 text-base leading-none"
          >
            ×
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain p-6 text-xs">
          <p className="max-w-[66ch] leading-relaxed text-[var(--win-text-secondary)]">
            Excel や CSV から「RPM」「トルク」の 2 列をコピーして貼り付けてください。全角数字や先頭ヘッダ行（最大 2 行）・3 桁カンマに自動対応します。
          </p>

          <fieldset className="flex flex-wrap items-center gap-4">
            <legend className="sr-only">貼り付けデータのトルク単位</legend>
            <span className="font-bold text-[var(--win-text)]">トルク単位:</span>
            {([
              ['Nm', 'Nm（そのまま）'],
              ['kgfm', 'kgf·m（×9.80665 → Nm）'],
              ['lbft', 'lb·ft（×1.355818 → Nm）'],
            ] as const).map(([u, label]) => (
              <label
                key={u}
                className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--win-text)]"
              >
                <input
                  type="radio"
                  name="lut-paste-unit"
                  value={u}
                  checked={unit === u}
                  onChange={() => setUnit(u)}
                  className="accent-[var(--win-accent)]"
                />
                <span>{label}</span>
              </label>
            ))}
          </fieldset>

          <textarea
            rows={7}
            aria-label="トルクカーブ表データの貼り付け欄"
            maxLength={MAX_PASTE_CHARS}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder={'RPM\tTorque\n1000\t24.0\n2000\t32.5\n...'}
            className="win-input w-full p-2.5 font-mono text-xs"
          />

          {parsed && !parsed.ok && (
            <div
              role="alert"
              className="rounded border border-[var(--win-danger-border)] bg-[var(--win-danger-bg)] p-3 text-[var(--win-text)]"
            >
              <p className="font-bold text-[var(--win-danger)]">
                読み取りエラー（{parsed.errorLine} 行目）
              </p>
              <p className="mt-0.5">{parsed.messageJa}</p>
            </div>
          )}

          {parsed && parsed.ok && (
            <div className="space-y-2 rounded border border-[var(--win-ok-border)] bg-[var(--win-ok-bg)] p-3">
              <p className="font-bold text-[var(--win-ok)]">
                <span className="tabular-nums">{parsed.rows.length}</span> 行を読み取りました
                {parsed.skippedHeaderCount > 0
                  ? `（先頭ヘッダ ${parsed.skippedHeaderCount} 行をスキップ）`
                  : ''}
              </p>
              <div className="max-h-36 overflow-y-auto rounded border border-[var(--win-border)] bg-[var(--win-surface)]">
                <table className="w-full border-collapse text-left text-xs tabular-nums">
                  <thead className="border-b border-[var(--win-border)] bg-[var(--win-surface-subtle)] text-[var(--win-text-secondary)]">
                    <tr>
                      <th className="px-3 py-1.5 font-bold">#</th>
                      <th className="px-3 py-1.5 font-bold">RPM</th>
                      <th className="px-3 py-1.5 font-bold">トルク (Nm)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--win-divider)]">
                    {parsed.rows.slice(0, 12).map((r, i) => (
                      <tr key={i}>
                        <td className="px-3 py-1 text-[var(--win-text-secondary)]">{i + 1}</td>
                        <td className="px-3 py-1">{r.x}</td>
                        <td className="px-3 py-1">{r.y}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {parsed.rows.length > 12 && (
                <p className="text-xs text-[var(--win-text-secondary)]">
                  ...他 {parsed.rows.length - 12} 行
                </p>
              )}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-[var(--win-border)] bg-[var(--win-canvas)] px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="win-btn-secondary px-4 text-xs"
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
            className="win-btn-primary px-4 text-xs"
          >
            テーブルへ取り込む
          </button>
        </div>
      </div>
    </div>
  );
}
