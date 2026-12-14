import { useEffect, useId, useRef, useState } from 'react';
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
import { HelpTooltip } from './HelpTooltip';

export interface Vector3FieldProps {
  def: ParamDef;
}

export function Vector3Field({ def }: Vector3FieldProps) {
  const state = useWorkspaceState();
  const derived = useWorkspaceDerived();
  const dispatch = useWorkspaceDispatch();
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
      <div className="flex flex-wrap items-baseline justify-between gap-2 bg-[var(--win-surface-subtle)] px-4 py-3 text-sm">
        <div className="flex items-baseline gap-2">
          <span className="text-[var(--win-text-secondary)]">{def.labelJa}</span>
          {isDetail && (
            <code className="font-mono text-xs text-[var(--win-text-secondary)]">{def.key}</code>
          )}
        </div>
        <p className="text-xs text-[var(--win-text-secondary)]">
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
      data-field-target={section ? `${def.file}::${section}::${def.key}` : undefined}
      className={`px-4 py-3 transition-colors ${
        hasError
          ? 'bg-[var(--win-danger-bg)]'
          : isEdited
            ? 'bg-[var(--win-accent-tint)]'
            : 'bg-[var(--win-surface)]'
      }`}
    >
      <div className="flex flex-col gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-sm text-[var(--win-text)]">{def.labelJa}</span>
            <HelpTooltip
              ariaLabel={`${def.labelJa} の解説`}
              tooltipText={def.tooltipJa}
              cautionText={def.cautionJa}
              metaCode={`${def.file} [${section}] ${def.key}`}
              metaNote={`（元の値: ${span.rawValue}）`}
            />
            <code className="break-all font-mono text-xs text-[var(--win-text-secondary)]">
              {def.key}
            </code>
            {isEdited && (
              <span className="text-xs font-bold text-[var(--win-accent)]">変更済</span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="grid flex-1 grid-cols-3 gap-2 sm:max-w-[340px]">
            {([0, 1, 2] as const).map((idx) => {
              const axis = def.vectorAxes?.[idx] ?? {
                labelJa: `軸 ${idx + 1}`,
                unitUi: def.unitUi,
                unitFile: def.unitFile,
              };
              return (
                <div key={idx} className="min-w-0">
                  <label className="block text-xs text-[var(--win-text-secondary)]">
                    {axis.labelJa}
                    {axis.unitUi ? ` (${axis.unitUi})` : ''}
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    maxLength={128}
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
                    className="win-input mt-0.5 w-full px-2 py-1 text-right text-base tabular-nums sm:w-22 sm:text-sm"
                  />
                </div>
              );
            })}
          </div>

          <div className="flex min-w-[68px] shrink-0 justify-end pb-0.5">
            {isEdited && section && (
              <button
                type="button"
                onClick={() =>
                  dispatch({ type: 'RESET_INI_KEY', file: def.file, section, key: def.key })
                }
                title="元ファイルの値に戻す"
                aria-label={`${def.labelJa} を元に戻す`}
                className="win-btn-subtle whitespace-nowrap px-2 text-xs text-[var(--win-accent)]"
              >
                元に戻す
              </button>
            )}
          </div>
        </div>
      </div>

      {hasIssues && (
        <div id={issuesId} className="mt-1.5 space-y-1">
          {fieldIssues.map((iss) => {
            const isErr = iss.origin === 'user-edit' && iss.severity === 'error';
            return (
              <p
                key={iss.id}
                className={`text-xs leading-relaxed ${
                  isErr ? 'font-bold text-[var(--win-danger)]' : 'text-[var(--win-warn)]'
                }`}
              >
                {isErr ? 'エラー：' : '注意：'}
                {iss.messageJa}
              </p>
            );
          })}
        </div>
      )}
    </div>
  );
}
