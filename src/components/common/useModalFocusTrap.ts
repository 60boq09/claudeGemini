import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function getVisibleFocusables(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.classList.contains('hidden') && !el.closest('[hidden], .hidden')
  );
}

/**
 * Shared accessible modal focus trap:
 * - Moves focus into the dialog when opened (preferring initialFocusRef if provided)
 * - Traps Tab / Shift+Tab inside dialogRef while active
 * - Closes on Escape (when active is true, so nested modals can pause parent traps)
 * - Restores focus to the previously focused element on close
 */
export function useModalFocusTrap(params: {
  open: boolean;
  /** Set false while a child ConfirmModal is open on top of this dialog */
  active?: boolean;
  dialogRef: RefObject<HTMLElement | null>;
  initialFocusRef?: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const { open, active = true, dialogRef, initialFocusRef, onClose } = params;
  const onCloseRef = useRef(onClose);

  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement as HTMLElement | null;

    const target =
      initialFocusRef?.current ??
      (dialogRef.current ? getVisibleFocusables(dialogRef.current)[0] ?? null : null);
    target?.focus();

    return () => {
      if (prevFocus && prevFocus.isConnected) {
        prevFocus.focus();
      }
    };
  }, [open, dialogRef, initialFocusRef]);

  useEffect(() => {
    if (!open || !active) return;

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !ev.isComposing && ev.keyCode !== 229) {
        ev.preventDefault();
        onCloseRef.current();
        return;
      }
      if (ev.key === 'Tab' && dialogRef.current) {
        const focusables = getVisibleFocusables(dialogRef.current);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const current = document.activeElement as HTMLElement | null;
        if (ev.shiftKey) {
          if (!current || current === first || !dialogRef.current.contains(current)) {
            ev.preventDefault();
            last.focus();
          }
        } else if (!current || current === last || !dialogRef.current.contains(current)) {
          ev.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, active, dialogRef]);
}
