import { useEffect, useMemo, useState } from 'react';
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

  const parsed = useMemo(() => {
    if (!rawText.trim()) return null;
    return parsePastedLutTable(rawText, unit);
  }, [rawText, unit]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lut-paste-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <h2 id="lut-paste-title" className="flex items-center gap-2 text-base font-bold text-slate-900">
            <ClipboardPaste className="h-4 w-4 text-indigo-600" />
            Excel / CSV / タブ区切りデータの貼付インポート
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

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          <p className="text-slate-600">
            Excel・Google スプレッドシート・シャシダイ CSV から「RPM」「トルク」の 2 列をコピーして貼り付けてください。全角数字や先頭ヘッダ行（最大 2 行）・3 桁カンマに自動対応します。
          </p>

          <div className="flex flex-wrap items-center gap-4">
            <span className="font-semibold text-slate-800">貼り付けデータのトルク単位:</span>
            {([
              ['Nm', 'Nm（そのまま）'],
              ['kgfm', 'kgf·m（×9.80665 → Nm）'],
              ['lbft', 'lb·ft（×1.355818 → Nm）'],
            ] as const).map(([u, label]) => (
              <label key={u} className="inline-flex cursor-pointer items-center gap-1.5 text-slate-800">
                <input
                  type="radio"
                  name="lut-paste-unit"
                  value={u}
                  checked={unit === u}
                  onChange={() => setUnit(u)}
                  className="accent-indigo-600"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>

          <textarea
            rows={7}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder={'RPM\tTorque\n1000\t24.0\n2000\t32.5\n...'}
            className="w-full rounded-lg border border-slate-300 p-2.5 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />

          {parsed && !parsed.ok && (
            <div role="alert" className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-rose-900">
              <p className="font-bold">読み取りエラー（{parsed.errorLine} 行目）</p>
              <p className="mt-0.5">{parsed.messageJa}</p>
            </div>
          )}

          {parsed && parsed.ok && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 space-y-2">
              <p className="font-semibold text-emerald-900">
                解析成功: {parsed.rows.length} 行を検出しました
                {parsed.skippedHeaderCount > 0 ? `（先頭ヘッダ ${parsed.skippedHeaderCount} 行を自動スキップ）` : ''}
              </p>
              <div className="max-h-36 overflow-y-auto rounded border border-slate-200 bg-white">
                <table className="w-full text-left font-mono text-[11px]">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-2 py-1">#</th>
                      <th className="px-2 py-1">RPM</th>
                      <th className="px-2 py-1">トルク (Nm)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {parsed.rows.slice(0, 12).map((r, i) => (
                      <tr key={i}>
                        <td className="px-2 py-1 text-slate-400">{i + 1}</td>
                        <td className="px-2 py-1">{r.x}</td>
                        <td className="px-2 py-1">{r.y}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {parsed.rows.length > 12 && (
                <p className="text-[11px] text-slate-500">...他 {parsed.rows.length - 12} 行</p>
              )}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 rounded-b-xl">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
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
            className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            テーブルへ取り込む（再構成）
          </button>
        </div>
      </div>
    </div>
  );
}
