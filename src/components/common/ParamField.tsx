import { useEffect, useId, useRef, useState } from 'react';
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
import { HelpTooltip } from './HelpTooltip';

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
    try {
      return formatFileNumberForUi(def, num, span.rawValue);
    } catch {
      return effectiveRaw;
    }
  })();

  const [draft, setDraft] = useState(canonicalDisplay);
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
        className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 bg-[var(--win-surface-subtle)] px-4 py-3 text-sm"
        data-param-id={def.id}
        data-param-disabled="true"
      >
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="text-[var(--win-text-secondary)]">{labelJa}</span>
          {isDetail && (
            <code className="font-mono text-xs text-[var(--win-text-secondary)]">{keyName}</code>
          )}
        </div>
        <p className="text-xs text-[var(--win-text-secondary)]">{disabledReason}</p>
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
      className={`px-4 py-3 transition-colors ${
        hasError
          ? 'bg-[var(--win-danger-bg)]'
          : isEdited
            ? 'bg-[var(--win-accent-tint)]'
            : 'bg-[var(--win-surface)]'
      }`}
      data-param-id={def.id}
      data-param-edited={isEdited ? 'true' : 'false'}
      data-field-target={section ? `${def.file}::${section}::${keyName}` : undefined}
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        {/* Left: Label, understated help toggle, optional detail INI key */}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <label htmlFor={inputId} className="text-sm text-[var(--win-text)]">
              {labelJa}
            </label>
            <HelpTooltip
              ariaLabel={`${labelJa} の解説を表示`}
              tooltipText={def.tooltipJa}
              cautionText={def.cautionJa}
              metaCode={`${def.file} [${section}] ${keyName}`}
              metaNote={`（元の値: ${span.rawValue}${def.unitFile ? ` ${def.unitFile}` : ''}）`}
            />
            {isDetail && (
              <code className="font-mono text-xs text-[var(--win-text-secondary)]">{keyName}</code>
            )}
            {isEdited && (
              <span className="text-xs font-bold text-[var(--win-accent)]">変更済</span>
            )}
          </div>
          {extraHint && (
            <p className="mt-0.5 text-xs tabular-nums text-[var(--win-text-secondary)]">
              {extraHint}
            </p>
          )}
        </div>

        {/* Right: Native Windows-style controls + unit + reset */}
        <div className="flex flex-wrap items-center gap-2.5 sm:flex-nowrap sm:justify-end">
          {def.kind === 'boolean01' ? (
            <div className="flex items-center gap-2 sm:w-[272px] sm:justify-end">
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-[var(--win-text)]">
                <input
                  id={inputId}
                  type="checkbox"
                  checked={draft === '1'}
                  onChange={(e) => commitUiValue(e.target.checked ? '1' : '0')}
                  className="h-4 w-4 cursor-pointer accent-[var(--win-accent)]"
                />
                <span>{draft === '1' ? '有効 (1)' : '無効 (0)'}</span>
              </label>
              <span className="w-[46px] shrink-0" />
            </div>
          ) : def.kind === 'enum' && def.enumOptions ? (
            <div className="flex w-full items-center gap-2 sm:w-auto">
              <select
                id={inputId}
                value={draft}
                aria-invalid={hasError ? 'true' : undefined}
                aria-describedby={hasIssues ? issuesId : undefined}
                onChange={(e) => {
                  setDraft(e.target.value);
                  commitUiValue(e.target.value);
                }}
                className="win-input w-full px-2.5 text-base sm:w-[216px] sm:text-sm"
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
              <span className="w-[46px] shrink-0" />
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2.5 sm:w-[216px] sm:justify-end">
                {showSlider && (() => {
                  const isOutOfSliderRange =
                    sliderNum !== null &&
                    (sliderNum < def.sliderMin! || sliderNum > def.sliderMax!);
                  const sliderState = isOutOfSliderRange
                    ? hasError
                      ? 'error'
                      : 'warn'
                    : undefined;
                  return (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="range"
                        aria-label={`${labelJa} スライダー`}
                        title={
                          isOutOfSliderRange
                            ? `スライダー範囲外（${def.sliderMin}〜${def.sliderMax}${def.unitUi ? ` ${def.unitUi}` : ''}）`
                            : undefined
                        }
                        data-slider-out-of-range={isOutOfSliderRange ? 'true' : undefined}
                        data-slider-state={sliderState}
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
                        className="win-slider w-24 sm:w-[108px]"
                      />
                      {isOutOfSliderRange && (
                        <span
                          className={`whitespace-nowrap text-[11px] font-bold ${
                            hasError ? 'text-[var(--win-danger)]' : 'text-[var(--win-warn)]'
                          }`}
                        >
                          範囲外
                        </span>
                      )}
                    </div>
                  );
                })()}
                <input
                  id={inputId}
                  type="text"
                  inputMode={def.kind === 'string' ? 'text' : 'decimal'}
                  maxLength={def.kind === 'string' ? 500 : 128}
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
                  className={`win-input px-2.5 py-1 text-base tabular-nums sm:text-sm ${
                    def.kind === 'string'
                      ? 'w-48 text-left sm:w-[216px]'
                      : 'w-24 text-right'
                  }`}
                />
              </div>
              <span className="w-[46px] shrink-0 text-xs text-[var(--win-text-secondary)]">
                {def.unitUi ?? ''}
              </span>
            </>
          )}

          {/* Quiet text reset slot */}
          <div className="flex min-w-[68px] shrink-0 justify-end">
            {isEdited && section && (
              <button
                type="button"
                onClick={() => {
                  isFocusedRef.current = false;
                  dispatch({ type: 'RESET_INI_KEY', file: def.file, section, key: keyName });
                }}
                title="元ファイルの値に戻す"
                aria-label={`${labelJa} を元に戻す`}
                className="win-btn-subtle whitespace-nowrap px-2 text-xs text-[var(--win-accent)]"
              >
                元に戻す
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Field-level Validation Issues */}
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
