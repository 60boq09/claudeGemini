import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface HelpTooltipProps {
  ariaLabel: string;
  tooltipText: string;
  cautionText?: string;
  metaCode?: string;
  metaNote?: string;
}

const HOVER_CLOSE_DELAY_MS = 120;

/**
 * Windows-style floating help tip:
 * - Opens immediately on mouse hover over `?` and stays open while moving cursor onto the tip (WCAG 1.4.13 Hoverable)
 * - Opens on keyboard focus and supports click/tap toggle for touch devices (dK §8.5)
 * - Closes on Escape or outside click (WCAG 1.4.13 Dismissible)
 * - Rendered via portal with viewport clamping & auto top/bottom flip so cards never clip it
 */
export function HelpTooltip({
  ariaLabel,
  tooltipText,
  cautionText,
  metaCode,
  metaNote,
}: HelpTooltipProps) {
  const tooltipId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; ready: boolean }>({
    top: 0,
    left: 0,
    ready: false,
  });

  const isOpen = hovered || focused || pinned;

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const handleMouseEnter = () => {
    clearCloseTimer();
    setHovered(true);
  };

  const handleMouseLeave = () => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setHovered(false);
    }, HOVER_CLOSE_DELAY_MS);
  };

  const dismissAll = useCallback(() => {
    clearCloseTimer();
    setHovered(false);
    setFocused(false);
    setPinned(false);
  }, []);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;

    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const margin = 12;
    const gap = 6;

    const tipEl = tipRef.current;
    const tipWidth = tipEl?.offsetWidth || Math.min(340, vw - margin * 2);
    const tipHeight = tipEl?.offsetHeight || 120;

    let left = rect.left - 8;
    if (left + tipWidth > vw - margin) {
      left = vw - margin - tipWidth;
    }
    if (left < margin) {
      left = margin;
    }

    let top = rect.bottom + gap;
    if (top + tipHeight > vh - margin && rect.top - gap - tipHeight >= margin) {
      top = rect.top - gap - tipHeight;
    }
    if (top + tipHeight > vh - margin) {
      top = Math.max(margin, vh - margin - tipHeight);
    }
    if (top < margin) {
      top = margin;
    }

    setCoords({ top, left, ready: true });
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) {
      setCoords((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      return;
    }
    updatePosition();
  }, [isOpen, updatePosition]);

  useEffect(() => {
    if (!isOpen) return;

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !ev.isComposing && ev.keyCode !== 229) {
        dismissAll();
      }
    };
    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (
        target &&
        !triggerRef.current?.contains(target) &&
        !tipRef.current?.contains(target)
      ) {
        dismissAll();
      }
    };
    const onViewportChange = () => {
      updatePosition();
    };

    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('scroll', onViewportChange, true);
    window.addEventListener('resize', onViewportChange);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('scroll', onViewportChange, true);
      window.removeEventListener('resize', onViewportChange);
    };
  }, [isOpen, dismissAll, updatePosition]);

  useEffect(() => {
    return () => clearCloseTimer();
  }, []);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-expanded={isOpen}
        aria-describedby={isOpen ? tooltipId : undefined}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onFocus={() => setFocused(true)}
        onBlur={(ev) => {
          const next = ev.relatedTarget as Node | null;
          if (!next || !tipRef.current?.contains(next)) {
            setFocused(false);
          }
        }}
        onClick={() => {
          if (pinned) {
            dismissAll();
          } else {
            clearCloseTimer();
            setPinned(true);
          }
        }}
        className={`inline-flex h-6 w-6 items-center justify-center rounded border text-xs font-bold transition-colors ${
          isOpen
            ? 'border-[var(--win-accent)] bg-[var(--win-accent-tint)] text-[var(--win-accent)]'
            : 'border-[#d0d0d0] bg-[var(--win-surface)] text-[var(--win-text-secondary)] hover:border-[var(--win-accent)] hover:text-[var(--win-accent)]'
        }`}
      >
        ?
      </button>

      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={tipRef}
            id={tooltipId}
            role="tooltip"
            onMouseEnter={handleMouseEnter}
            onMouseLeave={handleMouseLeave}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              visibility: coords.ready ? 'visible' : 'hidden',
            }}
            className="z-50 max-h-[calc(100vh-24px)] w-[min(340px,calc(100vw-24px))] overflow-y-auto rounded border border-[#d6d6d6] bg-[var(--win-surface)] p-3 text-xs leading-relaxed text-[var(--win-text)] shadow-md"
          >
            <p>{tooltipText}</p>
            {cautionText && (
              <p className="mt-1.5 font-bold text-[var(--win-warn)]">注意：{cautionText}</p>
            )}
            {(metaCode || metaNote) && (
              <p className="mt-2 border-t border-[var(--win-divider)] pt-1.5 text-xs text-[var(--win-text-secondary)]">
                {metaCode && <code className="font-mono">{metaCode}</code>}
                {metaNote && <span>{metaNote}</span>}
              </p>
            )}
          </div>,
          document.body
        )}
    </>
  );
}
