import { useId, useRef, type ReactNode } from 'react';
import { useModalFocusTrap } from './useModalFocusTrap';

export interface ConfirmModalProps {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel?: string;
  secondaryLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onSecondary?: () => void;
  onCancel: () => void;
}

export function ConfirmModal({
  open,
  title,
  children,
  confirmLabel = '実行する',
  secondaryLabel,
  cancelLabel = 'キャンセル',
  danger = false,
  onConfirm,
  onSecondary,
  onCancel,
}: ConfirmModalProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  useModalFocusTrap({
    open,
    dialogRef,
    initialFocusRef: cancelBtnRef,
    onClose: onCancel,
  });

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div
        ref={dialogRef}
        className="flex max-h-[calc(100dvh-2rem)] w-full max-w-lg flex-col overflow-hidden rounded-md border border-[#d6d6d6] bg-[var(--win-surface)] shadow-md"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 px-6 pt-5 pb-2">
          <h2 id={titleId} className="text-base font-bold text-[var(--win-text)]">
            {title}
          </h2>
          <button
            type="button"
            onClick={onCancel}
            className="win-btn-subtle inline-flex h-7 w-7 min-h-0 shrink-0 items-center justify-center p-0 text-base leading-none"
            aria-label="閉じる"
          >
            ×
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain px-6 py-3 text-sm leading-relaxed text-[var(--win-text-secondary)]">
          {children}
        </div>

        <div className="mt-2 flex shrink-0 flex-wrap justify-end gap-2 border-t border-[var(--win-border)] bg-[var(--win-canvas)] px-6 py-3.5">
          <button
            ref={cancelBtnRef}
            type="button"
            onClick={onCancel}
            className="win-btn-secondary px-4 text-sm"
          >
            {cancelLabel}
          </button>
          {secondaryLabel && onSecondary && (
            <button
              type="button"
              onClick={onSecondary}
              className="win-btn-secondary px-4 text-sm text-[var(--win-accent)]"
            >
              {secondaryLabel}
            </button>
          )}
          <button
            type="button"
            onClick={onConfirm}
            className={danger ? 'win-btn-danger px-4 text-sm' : 'win-btn-primary px-4 text-sm'}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
