import { useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, HelpCircle, RotateCcw } from 'lucide-react';
import { parseStrictNumber } from '../../core/codec';
import {
  convertUiInputToFilePatch,
  evaluateParamEditability,
  formatFileNumberForUi,
} from '../../core/schema';
import type { ParamContext, ParamDef } from '../../core/types';
import {
  useWorkspaceDerived,
  useWorkspaceDispatch,
  useWorkspaceState,
} from '../../state/WorkspaceContext';

export interface ParamFieldProps {
  def: ParamDef;
  /** Optional key override (used for dynamic GEAR_1..N) */
  keyOverride?: string;
  /** Optional label override (used for dynamic GEAR_1..N) */
  labelOverride?: string;
  /** Optional extra hint displayed below the label (e.g. rear share %, outer diameter mm) */
  extraHint?: string;
}

export function ParamField({
  def,
  keyOverride,
  labelOverride,
  extraHint,
}: ParamFieldProps) {
  const state = useWorkspaceState();
  const derived = useWorkspaceDerived();
  const dispatch = useWorkspaceDispatch();
  const inputId = useId();
  const issuesId = useId();
  const isDetail = state.editMode === 'detail';

  const ctx: ParamContext = {
    parsedInis: state.parsedInis,
    selectedCompoundIndex: state.selectedCompoundIndex,
  };
  const keyName = keyOverride ?? def.key;
  const labelJa = labelOverride ?? def.labelJa;

  const editability = evaluateParamEditability(def, ctx, keyOverride);
  const { section, span } = editability;
  const patch = section ? state.filePatches.iniValues[def.file]?.[section]?.[keyName] : undefined;
  const isEdited = patch !== undefined;
  const isDisabled = !editability.editable;

  // Derive canonical display string from effective raw value
  const effectiveRaw = typeof patch === 'string' ? patch : span?.rawValue ?? '';
  const canonicalDisplay = (() => {
    if (!span) return '';
    if (def.kind === 'string' || def.kind === 'enum' || def.kind === 'boolean01') {
      return effectiveRaw;
    }
    const num = parseStrictNumber(effectiveRaw);
    if (num === null) return effectiveRaw;
    return formatFileNumberForUi(def, num, span.rawValue);
  })();

  const [draft, setDraft] = useState(canonicalDisplay);
  const [showHelp, setShowHelp] = useState(false);
  const isFocusedRef = useRef(false);

  // Sync draft on external changes (reset / snapshot / mode switch), NEVER clobbering active typing
  useEffect(() => {
    if (!isFocusedRef.current) {
      setDraft(canonicalDisplay);
    }
  }, [canonicalDisplay, state.dataset.baseHash, section, keyName]);

  // Reset focus lock when switching base dataset or target key
  useEffect(() => {
    isFocusedRef.current = false;
    setDraft(canonicalDisplay);
  }, [state.dataset.baseHash, section, keyName]);

  // Collect field-specific validation issues
  const fieldIssues = section
    ? derived.validation.issues.filter(
        (iss) => iss.file === def.file && iss.section === section && iss.key === keyName
      )
    : [];
  const hasError = fieldIssues.some((i) => i.origin === 'user-edit' && i.severity === 'error');
  const hasIssues = fieldIssues.length > 0;

  const commitUiValue = (rawUiStr: string) => {
    if (!section || !span || isDisabled) return;
    const conv = convertUiInputToFilePatch(def, span.rawValue, rawUiStr);
    if (conv.parseValid) {
      setDraft(conv.appliedUiDisplay);
    }
    dispatch({
      type: 'SET_INI_SCALAR',
      file: def.file,
      section,
      key: keyName,
      patchValue: conv.isNoOp ? null : conv.patchValue,
    });
  };

  if (isDisabled || !span) {
    const disabledReason =
      editability.reasonJa ?? '未定義（元ファイルに存在しないため編集対象外）';

    return (
      <div
        className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-l-[3px] border-l-transparent bg-[var(--wb-surface-subtle)] px-4 py-2.5 text-sm"
        data-param-id={def.id}
        data-param-disabled="true"
      >
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="font-medium text-[var(--wb-text-muted)]">{labelJa}</span>
          {isDetail && (
            <code className="font-mono text-xs text-[var(--wb-text-muted)]">{keyName}</code>
          )}
        </div>
        <p className="text-xs text-[var(--wb-text-muted)]">{disabledReason}</p>
      </div>
    );
  }

  const sliderNum = parseStrictNumber(draft);
  const showSlider =
    def.sliderMin !== undefined &&
    def.sliderMax !== undefined &&
    (def.kind === 'number' || def.kind === 'integer');

  return (
    <div
      className={`border-l-[3px] px-4 py-3 transition-colors ${
        hasError
          ? 'border-l-[var(--wb-danger)] bg-[var(--wb-danger-bg)]/70'
          : isEdited
            ? 'border-l-[var(--wb-accent)] bg-[var(--wb-accent-subtle)]/55'
            : 'border-l-transparent bg-[var(--wb-surface)]'
      }`}
      data-param-id={def.id}
      data-param-edited={isEdited ? 'true' : 'false'}
    >
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        {/* Left: Label, optional detail key, help toggle, and extra hint */}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <label htmlFor={inputId} className="text-sm font-medium text-[var(--wb-text)]">
              {labelJa}
            </label>
            <button
              type="button"
              onClick={() => setShowHelp((v) => !v)}
              title={def.tooltipJa}
              aria-label={`${labelJa} の解説を表示`}
              aria-expanded={showHelp}
              className={`wb-btn-ghost inline-flex h-6 w-6 min-h-0 items-center justify-center p-0 ${
                showHelp ? 'bg-[var(--wb-surface-muted)] text-[var(--wb-accent)]' : 'text-[var(--wb-text-muted)]'
              }`}
            >
              <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            {isDetail && (
              <code className="font-mono text-xs text-[var(--wb-text-muted)]">{keyName}</code>
            )}
            {isEdited && (
              <span className="text-xs font-semibold text-[var(--wb-accent)]">変更済</span>
            )}
          </div>
          {extraHint && (
            <p className="mt-0.5 text-xs tabular-nums text-[var(--wb-text-secondary)]">
              {extraHint}
            </p>
          )}
        </div>

        {/* Right: Aligned input / slider / unit / fixed reset slot */}
        <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap sm:justify-end">
          {def.kind === 'boolean01' ? (
            <div className="flex items-center gap-2.5">
              <button
                id={inputId}
                type="button"
                role="switch"
                aria-checked={draft === '1'}
                onClick={() => commitUiValue(draft === '1' ? '0' : '1')}
                className={`relative inline-flex h-6 w-11 items-center rounded-full border transition-colors ${
                  draft === '1'
                    ? 'border-[var(--wb-accent)] bg-[var(--wb-accent)]'
                    : 'border-[var(--wb-border-strong)] bg-[var(--wb-surface-muted)]'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                    draft === '1' ? 'translate-x-5.5' : 'translate-x-0.5'
                  }`}
                />
              </button>
              <span className="min-w-[3.75rem] font-mono text-xs font-medium text-[var(--wb-text)]">
                {draft === '1' ? 'ON (1)' : 'OFF (0)'}
              </span>
            </div>
          ) : def.kind === 'enum' && def.enumOptions ? (
            <select
              id={inputId}
              value={draft}
              aria-invalid={hasError ? 'true' : undefined}
              aria-describedby={hasIssues ? issuesId : undefined}
              onChange={(e) => {
                setDraft(e.target.value);
                commitUiValue(e.target.value);
              }}
              className="wb-input w-full px-2.5 text-base sm:w-52 sm:text-sm"
            >
              {!def.enumOptions.some((o) => o.value === draft) && (
                <option value={draft}>{draft}（元データ値）</option>
              )}
              {def.enumOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.labelJa}
                </option>
              ))}
            </select>
          ) : (
            <>
              {showSlider && (
                <input
                  type="range"
                  aria-label={`${labelJa} スライダー`}
                  min={def.sliderMin}
                  max={def.sliderMax}
                  step={def.step ?? 1}
                  value={
                    sliderNum !== null
                      ? Math.max(def.sliderMin!, Math.min(def.sliderMax!, sliderNum))
                      : def.sliderMin
                  }
                  onChange={(e) => {
                    setDraft(e.target.value);
                    commitUiValue(e.target.value);
                  }}
                  className="param-slider w-28 sm:w-32"
                />
              )}
              <div className="flex items-center gap-1.5">
                <input
                  id={inputId}
                  type="text"
                  inputMode={def.kind === 'string' ? 'text' : 'decimal'}
                  spellCheck={def.kind === 'string' ? undefined : false}
                  value={draft}
                  aria-invalid={hasError ? 'true' : undefined}
                  aria-describedby={hasIssues ? issuesId : undefined}
                  onFocus={() => {
                    isFocusedRef.current = true;
                  }}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDraft(val);
                    if (def.kind === 'string') {
                      if (section && span) {
                        const conv = convertUiInputToFilePatch(def, span.rawValue, val);
                        dispatch({
                          type: 'SET_INI_SCALAR',
                          file: def.file,
                          section,
                          key: keyName,
                          patchValue: conv.isNoOp ? null : conv.patchValue,
                        });
                      }
                    } else if (parseStrictNumber(val) !== null) {
                      if (section && span) {
                        const conv = convertUiInputToFilePatch(def, span.rawValue, val);
                        dispatch({
                          type: 'SET_INI_SCALAR',
                          file: def.file,
                          section,
                          key: keyName,
                          patchValue: conv.isNoOp ? null : conv.patchValue,
                        });
                      }
                    }
                  }}
                  onBlur={() => {
                    isFocusedRef.current = false;
                    commitUiValue(draft);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      commitUiValue(draft);
                    }
                  }}
                  className={`wb-input px-2.5 py-1 text-base sm:text-sm ${
                    def.kind === 'string'
                      ? 'w-52 text-left'
                      : 'w-28 text-right font-mono'
                  }`}
                />
                <span className="min-w-[3.25rem] text-xs font-medium text-[var(--wb-text-secondary)]">
                  {def.unitUi ?? ''}
                </span>
              </div>
            </>
          )}

          {/* Fixed-width reset button slot so column alignment never jumps */}
          <div className="flex w-8 shrink-0 justify-end">
            {isEdited && section && (
              <button
                type="button"
                onClick={() => {
                  isFocusedRef.current = false;
                  dispatch({ type: 'RESET_INI_KEY', file: def.file, section, key: keyName });
                }}
                title="元ファイルの値に戻す"
                aria-label={`${labelJa} を元に戻す`}
                className="wb-btn-ghost inline-flex h-8 w-8 min-h-0 items-center justify-center p-0 text-[var(--wb-accent)]"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Progressive Disclosure Help Note */}
      {showHelp && (
        <div className="mt-2.5 max-w-[68ch] rounded-[4px] border border-[var(--wb-border)] bg-[var(--wb-surface-subtle)] px-3 py-2 text-xs leading-relaxed text-[var(--wb-text-secondary)]">
          <p>{def.tooltipJa}</p>
          {def.cautionJa && (
            <p className="mt-1 font-semibold text-[var(--wb-warn)]">注意: {def.cautionJa}</p>
          )}
          <p className="mt-1 font-mono text-xs text-[var(--wb-text-muted)]">
            {def.file} [{section}] {keyName}（元値: {span.rawValue}
            {def.unitFile ? ` ${def.unitFile}` : ''}）
          </p>
        </div>
      )}

      {/* Field-level validation issues (icon + text, never color alone) */}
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
