import { useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, HelpCircle, RotateCcw } from 'lucide-react';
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
  const issuesId = useId();
  const isDetail = state.editMode === 'detail';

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
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-l-[3px] border-l-transparent bg-[var(--wb-surface-subtle)] px-4 py-2.5 text-sm">
        <div className="flex items-baseline gap-2">
          <span className="font-medium text-[var(--wb-text-muted)]">{def.labelJa}</span>
          {isDetail && (
            <code className="font-mono text-xs text-[var(--wb-text-muted)]">{def.key}</code>
          )}
        </div>
        <p className="text-xs text-[var(--wb-text-muted)]">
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
  const hasIssues = fieldIssues.length > 0;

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
      className={`border-l-[3px] px-4 py-3 transition-colors ${
        hasError
          ? 'border-l-[var(--wb-danger)] bg-[var(--wb-danger-bg)]/70'
          : isEdited
            ? 'border-l-[var(--wb-accent)] bg-[var(--wb-accent-subtle)]/55'
            : 'border-l-transparent bg-[var(--wb-surface)]'
      }`}
    >
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between lg:gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-sm font-medium text-[var(--wb-text)]">{def.labelJa}</span>
            <button
              type="button"
              onClick={() => setShowHelp((v) => !v)}
              title={def.tooltipJa}
              aria-label={`${def.labelJa} の解説`}
              aria-expanded={showHelp}
              className="wb-btn-ghost inline-flex h-6 w-6 min-h-0 items-center justify-center p-0 text-[var(--wb-text-muted)]"
            >
              <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <code className="font-mono text-xs text-[var(--wb-text-muted)]">{def.key}</code>
            {isEdited && (
              <span className="text-xs font-semibold text-[var(--wb-accent)]">変更済</span>
            )}
          </div>
        </div>

        <div className="flex items-end gap-2">
          <div className="grid flex-1 grid-cols-3 gap-2 sm:flex-none">
            {([0, 1, 2] as const).map((idx) => {
              const axis = def.vectorAxes?.[idx] ?? {
                labelJa: `軸 ${idx + 1}`,
                unitUi: def.unitUi,
                unitFile: def.unitFile,
              };
              const partModified = vectorPatch?.parts[idx] != null;
              return (
                <div key={idx} className="min-w-0">
                  <label className="block text-xs font-medium text-[var(--wb-text-secondary)]">
                    {axis.labelJa}
                    {axis.unitUi ? ` (${axis.unitUi})` : ''}
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    spellCheck={false}
                    aria-label={`${def.labelJa} ${axis.labelJa}`}
                    aria-invalid={hasError ? 'true' : undefined}
                    aria-describedby={hasIssues ? issuesId : undefined}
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
                    className={`wb-input mt-0.5 w-full px-2 py-1 text-right font-mono text-base sm:w-24 sm:text-sm ${
                      partModified ? 'border-[var(--wb-accent)] bg-[var(--wb-accent-subtle)]/40' : ''
                    }`}
                  />
                </div>
              );
            })}
          </div>

          <div className="flex w-8 shrink-0 justify-end pb-0.5">
            {isEdited && section && (
              <button
                type="button"
                onClick={() =>
                  dispatch({ type: 'RESET_INI_KEY', file: def.file, section, key: def.key })
                }
                title="元ファイルの値に戻す"
                aria-label={`${def.labelJa} を元に戻す`}
                className="wb-btn-ghost inline-flex h-8 w-8 min-h-0 items-center justify-center p-0 text-[var(--wb-accent)]"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>

      {showHelp && (
        <div className="mt-2.5 max-w-[68ch] rounded-[4px] border border-[var(--wb-border)] bg-[var(--wb-surface-subtle)] px-3 py-2 text-xs leading-relaxed text-[var(--wb-text-secondary)]">
          <p>{def.tooltipJa}</p>
          <p className="mt-1 font-mono text-xs text-[var(--wb-text-muted)]">
            元値: {span.rawValue}
          </p>
        </div>
      )}

      {hasIssues && (
        <div id={issuesId} className="mt-2 space-y-1">
          {fieldIssues.map((iss) => {
            const isErr = iss.origin === 'user-edit' && iss.severity === 'error';
            return (
              <p
                key={iss.id}
                className={`flex items-start gap-1.5 text-xs leading-relaxed ${
                  isErr ? 'font-semibold text-[var(--wb-danger)]' : 'text-[var(--wb-warn)]'
                }`}
              >
                {isErr ? (
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>{iss.messageJa}</span>
              </p>
            );
          })}
        </div>
      )}
    </div>
  );
}
