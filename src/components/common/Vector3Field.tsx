import { useEffect, useRef, useState } from 'react';
import { HelpCircle, RotateCcw } from 'lucide-react';
import { parseStrictNumber } from '../../core/codec';
import {
  convertUiInputToFilePatch,
  evaluateParamEditability,
} from '../../core/schema';
import type { ParamContext, ParamDef } from '../../core/types';
import {
  useWorkspaceDerived,
  useWorkspaceDispatch,
  useWorkspaceState,
} from '../../state/WorkspaceContext';

export interface Vector3FieldProps {
  def: ParamDef;
}

export function Vector3Field({ def }: Vector3FieldProps) {
  const state = useWorkspaceState();
  const derived = useWorkspaceDerived();
  const dispatch = useWorkspaceDispatch();
  const [showHelp, setShowHelp] = useState(false);

  const ctx: ParamContext = {
    parsedInis: state.parsedInis,
    selectedCompoundIndex: state.selectedCompoundIndex,
  };
  const editability = evaluateParamEditability(def, ctx);
  const { section, span } = editability;
  const patch = section ? state.filePatches.iniValues[def.file]?.[section]?.[def.key] : undefined;
  const vectorPatch =
    patch && typeof patch === 'object' && patch.kind === 'vector3' ? patch : null;
  const isEdited = vectorPatch !== null;
  const disabled = !editability.editable;

  const canonicalParts: [string, string, string] = span?.vectorParts
    ? [
        vectorPatch?.parts[0] ?? span.vectorParts[0].raw,
        vectorPatch?.parts[1] ?? span.vectorParts[1].raw,
        vectorPatch?.parts[2] ?? span.vectorParts[2].raw,
      ]
    : ['', '', ''];

  const [drafts, setDrafts] = useState<[string, string, string]>(canonicalParts);
  const focusedIdxRef = useRef<0 | 1 | 2 | null>(null);

  useEffect(() => {
    setDrafts((prev) => [
      focusedIdxRef.current === 0 ? prev[0] : canonicalParts[0],
      focusedIdxRef.current === 1 ? prev[1] : canonicalParts[1],
      focusedIdxRef.current === 2 ? prev[2] : canonicalParts[2],
    ]);
  }, [canonicalParts[0], canonicalParts[1], canonicalParts[2], state.dataset.baseHash]);

  useEffect(() => {
    focusedIdxRef.current = null;
    setDrafts([canonicalParts[0], canonicalParts[1], canonicalParts[2]]);
  }, [state.dataset.baseHash, section, def.key]);

  if (disabled || !span?.vectorParts) {
    return (
      <div className="rounded-lg border border-slate-200 bg-slate-100/80 p-3 opacity-80">
        <div className="flex items-center gap-1.5">
          <span className="text-sm font-medium text-slate-600">{def.labelJa}</span>
          <code className="rounded bg-slate-200 px-1.5 py-0.5 text-[11px] text-slate-600">
            {def.key}
          </code>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          {editability.reasonJa ??
            '未定義または 3 成分ベクトルとして解析できないため編集対象外です。'}
        </p>
      </div>
    );
  }

  const fieldIssues = section
    ? derived.validation.issues.filter(
        (iss) => iss.file === def.file && iss.section === section && iss.key === def.key
      )
    : [];
  const hasError = fieldIssues.some((i) => i.origin === 'user-edit' && i.severity === 'error');

  const commitPart = (idx: 0 | 1 | 2, val: string, syncDraft = false) => {
    if (!section || !span?.vectorParts) return;
    const origPart = span.vectorParts[idx].raw;
    const conv = convertUiInputToFilePatch(def, origPart, val);
    if (syncDraft && conv.parseValid) {
      setDrafts((prev) => {
        const next: [string, string, string] = [prev[0], prev[1], prev[2]];
        next[idx] = conv.appliedUiDisplay;
        return next;
      });
    }
    dispatch({
      type: 'SET_INI_VECTOR3_PART',
      file: def.file,
      section,
      key: def.key,
      partIndex: idx,
      patchValue: conv.isNoOp ? null : conv.patchValue,
    });
  };

  return (
    <div
      className={`rounded-lg border p-3 ${
        hasError
          ? 'border-rose-400 bg-rose-50/40'
          : isEdited
            ? 'border-indigo-400 bg-indigo-50/30'
            : 'border-slate-200 bg-white'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-sm font-semibold text-slate-900">{def.labelJa}</span>
          <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-mono text-slate-600">
            {def.key}
          </code>
          {isEdited && (
            <span className="rounded-full bg-indigo-600 px-2 py-0.5 text-[10px] font-semibold text-white">
              変更済み
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setShowHelp((v) => !v)}
            title={def.tooltipJa}
            aria-label={`${def.labelJa} の解説`}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-indigo-600"
          >
            <HelpCircle className="h-4 w-4" />
          </button>
          {isEdited && section && (
            <button
              type="button"
              onClick={() =>
                dispatch({ type: 'RESET_INI_KEY', file: def.file, section, key: def.key })
              }
              title="元ファイルの値に戻す"
              aria-label={`${def.labelJa} を元に戻す`}
              className="rounded p-1 text-slate-500 hover:bg-indigo-100 hover:text-indigo-700"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {showHelp && (
        <div className="mt-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs text-slate-700">
          <p>{def.tooltipJa}</p>
          <p className="mt-1 text-[11px] text-slate-500">
            元値: <code>{span.rawValue}</code>
          </p>
        </div>
      )}

      <div className="mt-2.5 grid grid-cols-3 gap-2">
        {([0, 1, 2] as const).map((idx) => {
          const axis = def.vectorAxes?.[idx] ?? {
            labelJa: `軸 ${idx + 1}`,
            unitUi: def.unitUi,
            unitFile: def.unitFile,
          };
          const partModified = vectorPatch?.parts[idx] != null;
          return (
            <div key={idx}>
              <label className="block text-[11px] font-medium text-slate-600">
                {axis.labelJa} {axis.unitUi ? `(${axis.unitUi})` : ''}
              </label>
              <input
                type="text"
                inputMode="decimal"
                aria-label={`${def.labelJa} ${axis.labelJa}`}
                value={drafts[idx]}
                onFocus={() => {
                  focusedIdxRef.current = idx;
                }}
                onChange={(e) => {
                  const val = e.target.value;
                  const next: [string, string, string] = [drafts[0], drafts[1], drafts[2]];
                  next[idx] = val;
                  setDrafts(next);
                  if (parseStrictNumber(val) !== null) {
                    commitPart(idx, val);
                  }
                }}
                onBlur={() => {
                  focusedIdxRef.current = null;
                  commitPart(idx, drafts[idx], true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    commitPart(idx, drafts[idx], true);
                  }
                }}
                className={`mt-0.5 w-full rounded-md border px-2 py-1 text-xs font-mono text-slate-900 focus:outline-none focus:ring-1 ${
                  partModified
                    ? 'border-indigo-400 bg-indigo-50/40 focus:border-indigo-500 focus:ring-indigo-500'
                    : 'border-slate-300 bg-white focus:border-indigo-500 focus:ring-indigo-500'
                }`}
              />
            </div>
          );
        })}
      </div>

      {fieldIssues.length > 0 && (
        <div className="mt-1.5 space-y-0.5">
          {fieldIssues.map((iss) => (
            <p
              key={iss.id}
              className={`text-xs ${
                iss.origin === 'user-edit' && iss.severity === 'error'
                  ? 'font-medium text-rose-700'
                  : 'text-amber-800'
              }`}
            >
              {iss.messageJa}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
