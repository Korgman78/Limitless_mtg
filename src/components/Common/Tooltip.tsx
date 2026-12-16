import React, { useState, useRef, useEffect, useCallback, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';

interface TooltipProps {
  children: ReactNode;
  content: ReactNode;
  position?: 'top' | 'left' | 'bottom'; // Position relative to trigger
  enabled?: boolean; // If false, renders children without tooltip
  /** When true, clicking/tapping toggles the tooltip open (ideal for `?` help icons on touch devices). */
  tapToOpen?: boolean;
}

const LONG_PRESS_DELAY = 350; // ms before showing tooltip on mobile
const ACTIVE_TOOLTIP_EVENT = 'limitless:tooltip-open';

export const Tooltip: React.FC<TooltipProps> = ({
  children,
  content,
  position: positionProp = 'top',
  enabled = true,
  tapToOpen = false,
}) => {
  const [isVisible, setIsVisible] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [coords, setCoords] = useState({ x: 0, y: 0 });
  const [placement, setPlacement] = useState<'top' | 'bottom' | 'left'>('top');
  const triggerRef = useRef<HTMLDivElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const instanceIdRef = useRef<symbol>(Symbol('tooltip'));

  // Guarantee at most one tooltip is visible at a time across the app
  useEffect(() => {
    if (!isVisible) return;
    window.dispatchEvent(new CustomEvent(ACTIVE_TOOLTIP_EVENT, { detail: instanceIdRef.current }));
    const onOtherOpen = (e: Event) => {
      if ((e as CustomEvent).detail !== instanceIdRef.current) {
        setPinned(false);
        setIsVisible(false);
      }
    };
    window.addEventListener(ACTIVE_TOOLTIP_EVENT, onOtherOpen);
    return () => window.removeEventListener(ACTIVE_TOOLTIP_EVENT, onOtherOpen);
  }, [isVisible]);

  // Long press detection
  const longPressTimerRef = useRef<number | null>(null);
  const isLongPressRef = useRef(false);

  // Dismiss pinned tap-to-open tooltip on outside click/touch or Escape
  useEffect(() => {
    if (!pinned) return;
    const onOutside = (e: MouseEvent | TouchEvent) => {
      if (triggerRef.current && triggerRef.current.contains(e.target as Node)) return;
      setPinned(false);
      setIsVisible(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinned(false);
        setIsVisible(false);
      }
    };
    const onScroll = () => {
      setPinned(false);
      setIsVisible(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('touchstart', onOutside);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('touchstart', onOutside);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [pinned]);

  useEffect(() => {
    if (!enabled) {
      setIsVisible(false);
      setPinned(false);
      return;
    }
    if (isVisible && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const tooltipWidth = 140;
      const tooltipHeight = 80;
      const padding = 10;

      if (positionProp === 'left') {
        setPlacement('left');
        setCoords({
          x: rect.left - padding - 70,
          y: rect.top + rect.height / 2
        });
      } else {
        const spaceAbove = rect.top;
        const newPlacement = positionProp === 'bottom' || spaceAbove < tooltipHeight + padding ? 'bottom' : 'top';
        setPlacement(newPlacement);

        const centerX = rect.left + rect.width / 2;
        const minX = tooltipWidth / 2 + 10;
        const maxX = window.innerWidth - tooltipWidth / 2 - 10;
        const clampedX = Math.max(minX, Math.min(maxX, centerX));

        setCoords({
          x: clampedX,
          y: newPlacement === 'top' ? rect.top - padding : rect.bottom + padding
        });
      }
    }
  }, [enabled, isVisible, positionProp]);

  // Recadrage après mesure : corrige débordements gauche/droite ET bascule
  // automatiquement top -> bottom si la bulle déborde en haut de l'écran.
  useEffect(() => {
    if (!isVisible || placement === 'left' || !bubbleRef.current) return;
    const rect = bubbleRef.current.getBoundingClientRect();
    const margin = 8;
    if (placement === 'top' && rect.top < margin && triggerRef.current) {
      const tRect = triggerRef.current.getBoundingClientRect();
      setPlacement('bottom');
      setCoords((c) => ({ ...c, y: tRect.bottom + 10 }));
      return;
    }
    const overflowRight = rect.right - (window.innerWidth - margin);
    const overflowLeft = margin - rect.left;
    // Seuil > 0.5px : évite une boucle de recadrage sur des arrondis subpixel.
    if (overflowRight > 0.5) setCoords((c) => ({ ...c, x: c.x - overflowRight }));
    else if (overflowLeft > 0.5) setCoords((c) => ({ ...c, x: c.x + overflowLeft }));
  }, [isVisible, placement, coords.x, coords.y]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  const getTooltipStyle = (): React.CSSProperties => {
    let transform = '';

    if (placement === 'left') {
      transform = 'translateX(-100%) translateY(-50%)';
    } else if (placement === 'top') {
      transform = 'translateX(-50%) translateY(-100%)';
    } else {
      transform = 'translateX(-50%)';
    }

    return {
      position: 'fixed',
      left: coords.x,
      top: coords.y,
      transform,
      width: 'max-content',
      maxWidth: 'calc(100vw - 16px)',
      zIndex: 9999,
      pointerEvents: 'none',
    };
  };

  // Touch handlers for long press detection
  const handleTouchStart = useCallback(() => {
    isLongPressRef.current = false;

    longPressTimerRef.current = window.setTimeout(() => {
      isLongPressRef.current = true;
      setIsVisible(true);
    }, LONG_PRESS_DELAY);
  }, []);

  const handleTouchEnd = useCallback(() => {
    // Clear the timer if touch ends before long press
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }

    // If it was a long press, hide tooltip after delay
    if (isLongPressRef.current) {
      setTimeout(() => setIsVisible(false), 1500);
    }
  }, []);

  const handleTouchMove = useCallback(() => {
    // Cancel long press if user moves finger
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  // Click handler - supports tapToOpen for `?` help icons and blocks propagation on long press
  const handleClick = useCallback((e: React.MouseEvent) => {
    if (tapToOpen) {
      e.stopPropagation();
      setPinned((prev) => {
        const next = !prev;
        setIsVisible(next);
        return next;
      });
      return;
    }
    if (isLongPressRef.current) {
      e.stopPropagation();
      e.preventDefault();
    }
    // Reset for next interaction
    isLongPressRef.current = false;
  }, [tapToOpen]);

  if (!enabled) {
    return <>{children}</>;
  }

  return (
    <>
      <div
        ref={triggerRef}
        className="inline-flex"
        onClick={handleClick}
        onMouseEnter={() => setIsVisible(true)}
        onMouseLeave={() => { if (!pinned) setIsVisible(false); }}
        onFocus={() => setIsVisible(true)}
        onBlur={() => { if (!pinned) setIsVisible(false); }}
        onTouchStart={tapToOpen ? undefined : handleTouchStart}
        onTouchEnd={tapToOpen ? undefined : handleTouchEnd}
        onTouchMove={tapToOpen ? undefined : handleTouchMove}
      >
        {children}
      </div>

      {createPortal(
        <AnimatePresence>
          {isVisible && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.1 }}
              style={getTooltipStyle()}
            >
              <div ref={bubbleRef} role="tooltip" className="max-w-[min(20rem,calc(100vw-1rem))] bg-slate-950 border border-slate-600/80 rounded-lg px-3 py-2 shadow-2xl shadow-black/80 text-slate-200">
                {content}
              </div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </>
  );
};
