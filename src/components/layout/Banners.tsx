import { useState } from 'react';
import { AlertTriangle, Info, ShieldAlert, X } from 'lucide-react';
import {
  useWorkspaceActions,
  useWorkspaceDerived,
  useWorkspaceDispatch,
  useWorkspaceState,
} from '../../state/WorkspaceContext';
import { ConfirmModal } from '../common/ConfirmModal';

export interface BannersProps {
  onOpenImport: () => void;
}

export function Banners({ onOpenImport }: BannersProps) {
  const state = useWorkspaceState();
  const derived = useWorkspaceDerived();
  const dispatch = useWorkspaceDispatch();
  const actions = useWorkspaceActions();
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);

  const isInsecure =
    typeof window !== 'undefined' &&
    (!window.isSecureContext || !globalThis.crypto?.subtle);

  return (
    <div className="mx-auto max-w-7xl space-y-2 px-4 pt-3">
      {/* Non-Secure Context Warning (NFR-03 / Design §1.3) */}
      {isInsecure && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs text-rose-900"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <p>
            <strong>HTTPS または localhost で開いてください</strong>（現在の環境では Web Crypto API が制限されているため、ハッシュ検証機能などが利用できません）。
          </p>
        </div>
      )}

      {/* Trial Preset Banner (FR-01-2) */}
      {state.dataset.sourceKind === 'preset' && (
        <div
          data-testid="preset-trial-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-300 bg-sky-50 px-4 py-2.5 text-xs text-sky-950"
        >
          <div className="flex items-start gap-2">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" />
            <div>
              <p className="font-semibold">
                現在「試用サンプル（架空の FSAE ICV データ）」を表示しています（3D モデル・スキン等の車両一式は含まれないため、そのまま単独では AC で走行できません）。
              </p>
              <p className="mt-0.5 text-sky-800">
                チームの実車パラメータを編集する場合は、実車の展開済み <code>data</code> フォルダまたは <code>.zip</code> を読み込んでください。
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenImport}
            className="rounded-md bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-800"
          >
            チーム車両データを読み込む
          </button>
        </div>
      )}

      {/* Sibling data.acd Notice (AC-01-3) */}
      {state.dataset.hasSiblingDataAcd && (
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <p>
            <strong>data.acd が同一車両フォルダ内に検出されました：</strong>
            Assetto Corsa 本体は <code>data.acd</code> が残っていると展開済み <code>data</code> フォルダより優先して読み込みます。書き出した ZIP を反映する際は、<code>data.acd</code> を <code>data.acd.bak</code> にリネーム退避するか、Content Manager の「Pack Data」で再パックしてください。
          </p>
        </div>
      )}

      {/* Load-time Warnings (e.g. Case-duplicate filenames, CP932 ZIP filenames) */}
      {state.dataset.loadWarnings.length > 0 && (
        <div
          data-testid="load-warnings-banner"
          className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950"
        >
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 text-amber-600" />
            <span>読込時の注意事項（{state.dataset.loadWarnings.length} 件）</span>
          </div>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {state.dataset.loadWarnings.map((w) => (
              <li key={w.id}>{w.messageJa}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Multi-Tab Conflict / Persist-On Mismatch Banner (Design §5 / AC-06-2) */}
      {state.syncConflict && (
        <div
          role="alert"
          data-testid="sync-conflict-banner"
          className="rounded-lg border border-rose-400 bg-rose-50 px-4 py-3 text-xs text-rose-950"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <div className="flex-1">
              <p className="font-bold">複数タブ同期の競合を検知しました</p>
              <p className="mt-0.5">{state.syncConflict.messageJa}</p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {state.syncConflict.kind === 'persist-on-mismatch' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setConfirmOverwrite(true)}
                      className="rounded-md bg-rose-600 px-3 py-1 font-semibold text-white hover:bg-rose-700"
                    >
                      このタブの車両で DB を上書きして ON
                    </button>
                    <button
                      type="button"
                      onClick={() => actions.resolveConflictContinueMemoryOnly()}
                      className="rounded-md border border-slate-300 bg-white px-3 py-1 font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      このタブは OFF のまま続行
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        if (derived.hasChanges) {
                          setConfirmReload(true);
                        } else {
                          void actions.resolveConflictReloadLatest();
                        }
                      }}
                      className="rounded-md bg-indigo-600 px-3 py-1 font-semibold text-white hover:bg-indigo-700"
                    >
                      最新を読み直す
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmOverwrite(true)}
                      className="rounded-md bg-rose-600 px-3 py-1 font-semibold text-white hover:bg-rose-700"
                    >
                      このタブの内容で上書き保存
                    </button>
                    <button
                      type="button"
                      onClick={() => actions.resolveConflictContinueMemoryOnly()}
                      className="rounded-md border border-slate-300 bg-white px-3 py-1 font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      自動保存を停止して作業続行
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Load Failure Banner */}
      {state.loadError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-lg border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs text-rose-900"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <span>{state.loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => dispatch({ type: 'CLEAR_LOAD_ERROR' })}
            aria-label="エラー表示を閉じる"
            className="rounded p-0.5 hover:bg-rose-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Notice Banner */}
      {state.noticeBanner && (
        <div
          role="status"
          className={`flex items-start justify-between gap-2 rounded-lg border px-4 py-2.5 text-xs ${
            state.noticeBanner.kind === 'error'
              ? 'border-rose-300 bg-rose-50 text-rose-900'
              : state.noticeBanner.kind === 'warning'
                ? 'border-amber-300 bg-amber-50 text-amber-950'
                : 'border-emerald-300 bg-emerald-50 text-emerald-950'
          }`}
        >
          <span>{state.noticeBanner.messageJa}</span>
          <button
            type="button"
            onClick={() => dispatch({ type: 'SET_NOTICE_BANNER', notice: null })}
            aria-label="通知を閉じる"
            className="rounded p-0.5 hover:bg-black/5"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <ConfirmModal
        open={confirmReload}
        title="このタブの未保存変更を破棄して最新データを読み込みますか？"
        confirmLabel="破棄して最新を読み込む"
        danger
        onConfirm={() => {
          setConfirmReload(false);
          void actions.resolveConflictReloadLatest();
        }}
        onCancel={() => setConfirmReload(false)}
      >
        <p>
          このタブには <strong>{derived.changeCount} 件</strong> の変更があります。ブラウザに保存されている最新データを読み直すと、このタブの未保存変更は破棄されます。
        </p>
      </ConfirmModal>

      <ConfirmModal
        open={confirmOverwrite}
        title="ブラウザ保存データをこのタブの内容で上書きしますか？"
        confirmLabel="上書き保存する"
        danger
        onConfirm={() => {
          setConfirmOverwrite(false);
          void actions.resolveConflictForceOverwrite();
        }}
        onCancel={() => setConfirmOverwrite(false)}
      >
        <p>
          他タブで保存された変更は、このタブの現在の内容で上書きされます（CAS リビジョン検証付きで実行し、確認中にさらに別タブで更新された場合は再度警告します）。
        </p>
      </ConfirmModal>
    </div>
  );
}
