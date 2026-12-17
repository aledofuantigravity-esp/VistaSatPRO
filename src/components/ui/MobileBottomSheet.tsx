'use client';

import { useEffect, useId } from 'react';
import { X } from 'lucide-react';

interface MobileBottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  headerAccent?: React.ReactNode;
  footer?: React.ReactNode;
  maxWidthClass?: string;
  children: React.ReactNode;
}

/**
 * Contenedor adaptativo:
 * - En Smartphone (`< sm`): Bottom Sheet deslizable desde abajo con tirador y zona segura inferior.
 * - En Escritorio (`>= sm`): Modal centrado tradicional.
 */
export function MobileBottomSheet({
  open,
  onClose,
  title,
  subtitle,
  headerAccent,
  footer,
  maxWidthClass = 'sm:max-w-lg',
  children,
}: MobileBottomSheetProps) {
  const titleId = useId();

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-charcoal/70 backdrop-blur-[1.5px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div
        className={`w-full ${maxWidthClass} bg-white rounded-t-2xl sm:rounded-lg shadow-elevated overflow-hidden border border-border/70 flex flex-col max-h-[88dvh] mobile-sheet-enter`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden flex justify-center pt-2 pb-1 bg-navy">
          <span className="w-10 h-1 rounded-full bg-white/30" />
        </div>

        <div className="bg-navy text-white px-4 sm:px-5 py-3 sm:py-3.5 border-b-4 border-magenta flex items-start justify-between gap-3 flex-shrink-0">
          <div className="min-w-0 flex-1">
            {headerAccent}
            <h2 id={titleId} className="text-sm sm:text-base font-bold leading-snug truncate">
              {title}
            </h2>
            {subtitle && (
              <p className="text-[11px] text-white/80 mt-0.5 truncate">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 text-white/80 hover:text-white rounded-xs flex-shrink-0 cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 scroll-container">
          {children}
        </div>

        {footer && (
          <div
            className="border-t border-border bg-off-white px-4 sm:px-5 py-3 flex-shrink-0"
            style={{ paddingBottom: 'max(0.75rem, var(--safe-bottom))' }}
          >
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
