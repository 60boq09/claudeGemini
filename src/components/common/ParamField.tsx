import { useEffect, useId, useRef, useState } from 'react';
import { HelpCircle, RotateCcw } from 'lucide-react';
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
  /** Optional extra hint displayed below the input (e.g. rear share %, outer diameter mm) */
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

  // Sync draft on external changes (reset / snapshot / mode switch), NEVER clobbering active typing (e.g. "12." -> "12.8")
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
  const hasWarning = !hasError && fieldIssues.length > 0;

  const commitUiValue = (rawUiStr: string) => {
    if (!section || !span || isDisabled) return;
    const conv = convertUiInputToFilePatch(def, span.rawValue, rawUiStr);
    // Sync rounded display value back to input (FR-02-1: integer rounding No-Op visibility)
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
        className="rounded-lg border border-slate-200 bg-slate-100/80 p-3 opacity-80"
        data-param-id={def.id}
        data-param-disabled="true"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-medium text-slate-600">{labelJa}</span>
              <code className="rounded bg-slate-200 px-1.5 py-0.5 text-[11px] text-slate-600">
                {keyName}
              </code>
            </div>
            <p className="mt-1 text-xs text-slate-500">{disabledReason}</p>
          </div>
        </div>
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
      className={`rounded-lg border p-3 transition-colors ${
        hasError
          ? 'border-rose-400 bg-rose-50/40'
          : isEdited
            ? 'border-indigo-400 bg-indigo-50/30'
            : 'border-slate-200 bg-white'
      }`}
      data-param-id={def.id}
      data-param-edited={isEdited ? 'true' : 'false'}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <label htmlFor={inputId} className="text-sm font-semibold text-slate-900">
              {labelJa}
            </label>
            <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-mono text-slate-600">
              {keyName}
            </code>
            {def.unitUi && (
              <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[11px] font-medium text-sky-800 border border-sky-200">
                {def.unitUi}
              </span>
            )}
            {isEdited && (
              <span className="rounded-full bg-indigo-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                変更済み
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setShowHelp((v) => !v)}
            title={def.tooltipJa}
            aria-label={`${labelJa} の解説を表示`}
            aria-expanded={showHelp}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-indigo-600"
          >
            <HelpCircle className="h-4 w-4" />
          </button>
          {isEdited && section && (
            <button
              type="button"
              onClick={() => {
                isFocusedRef.current = false;
                dispatch({ type: 'RESET_INI_KEY', file: def.file, section, key: keyName });
              }}
              title="元ファイルの値に戻す"
              aria-label={`${labelJa} を元に戻す`}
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
          {def.cautionJa && (
            <p className="mt-1 font-medium text-amber-800">注意: {def.cautionJa}</p>
          )}
          <p className="mt-1 text-[11px] text-slate-500">
            対象: <code>{def.file}</code> [{section}] <code>{keyName}</code>（元値:{' '}
            <code>{span.rawValue}</code>
            {def.unitFile ? ` ${def.unitFile}` : ''}）
          </p>
        </div>
      )}

      <div className="mt-2">
        {def.kind === 'boolean01' ? (
          <div className="flex items-center gap-3">
            <button
              id={inputId}
              type="button"
              role="switch"
              aria-checked={draft === '1'}
              onClick={() => commitUiValue(draft === '1' ? '0' : '1')}
              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                draft === '1' ? 'bg-indigo-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                  draft === '1' ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
            <span className="text-sm font-medium text-slate-800">
              {draft === '1' ? 'ON (1)' : 'OFF (0)'}
            </span>
          </div>
        ) : def.kind === 'enum' && def.enumOptions ? (
          <select
            id={inputId}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              commitUiValue(e.target.value);
            }}
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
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
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <input
                id={inputId}
                type="text"
                inputMode={def.kind === 'string' ? 'text' : 'decimal'}
                value={draft}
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
                    // Live update for valid numeric input so SVG charts & metrics update immediately (AC-04-1)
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
                    // Keep isFocusedRef=true while input remains focused (Part B Round 2 Must-2)
                    commitUiValue(draft);
                  }
                }}
                className={`w-full rounded-md border px-2.5 py-1.5 text-sm font-mono text-slate-900 focus:outline-none focus:ring-1 ${
                  hasError
                    ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500'
                    : 'border-slate-300 focus:border-indigo-500 focus:ring-indigo-500'
                }`}
              />
              {def.unitUi && (
                <span className="text-xs font-medium text-slate-500 shrink-0">{def.unitUi}</span>
              )}
            </div>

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
                className="h-1.5 w-full cursor-pointer accent-indigo-600"
              />
            )}
          </div>
        )}
      </div>

      {extraHint && <p className="mt-1.5 text-xs text-slate-600">{extraHint}</p>}
      {def.cautionJa && !showHelp && (
        <p className="mt-1.5 text-[11px] text-amber-800">{def.cautionJa}</p>
      )}

      {fieldIssues.length > 0 && (
        <div className="mt-1.5 space-y-0.5">
          {fieldIssues.map((iss) => (
            <p
              key={iss.id}
              className={`text-xs ${
                iss.origin === 'user-edit' && iss.severity === 'error'
                  ? 'font-medium text-rose-700'
                  : hasWarning
                    ? 'text-amber-800'
                    : 'text-slate-600'
              }`}
            >
              {iss.origin === 'base-data' ? '[元データ] ' : ''}
              {iss.messageJa}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
