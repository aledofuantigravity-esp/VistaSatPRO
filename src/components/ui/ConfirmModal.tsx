'use client';

import { useEffect, useId } from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';

export interface ConfirmModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  description: string;
  details?: string[];
  warningNote?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'accent' | 'primary';
  isLoading?: boolean;
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
}

/**
 * Diálogo de confirmación con la identidad visual corporativa de VistaSatPRO
 * para sustituir a los `window.confirm` nativos del navegador en acciones sensibles.
 */
export function ConfirmModal({
  open,
  title,
  subtitle,
  description,
  details,
  warningNote,
  confirmLabel = 'Confirmar',
  cancelLabel = 'Cancelar',
  tone = 'danger',
  isLoading = false,
  onCancel,
  onConfirm,
}: ConfirmModalProps) {
  const titleId = useId();

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isLoading) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, isLoading, onCancel]);

  if (!open) return null;

  const HeaderIcon = tone === 'danger' ? Trash2 : AlertTriangle;

  return (
    <div
      className="fixed inset-0 z-[90] bg-charcoal/75 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4 modal-backdrop-enter"
      onClick={() => !isLoading && onCancel()}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div
        className="bg-white w-full sm:max-w-md rounded-t-lg sm:rounded-lg shadow-elevated overflow-hidden border border-border/60 mobile-sheet-enter"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-navy text-white px-5 py-4 border-b-4 border-magenta flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="p-1.5 bg-white/10 rounded-xs flex-shrink-0 mt-0.5">
              <HeaderIcon size={17} className="text-magenta" />
            </div>
            <div className="min-w-0">
              <h2 id={titleId} className="text-base font-bold leading-snug">
                {title}
              </h2>
              {subtitle && (
                <p className="text-[11px] text-white/80 mt-0.5 truncate">{subtitle}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            disabled={isLoading}
            onClick={onCancel}
            aria-label="Cerrar confirmación"
            className="p-1 text-white/80 hover:text-white disabled:opacity-50"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-5 space-y-3.5">
          <p className="text-sm text-charcoal leading-relaxed">{description}</p>

          {details && details.length > 0 && (
            <ul className="bg-off-white border border-border rounded-xs p-3 space-y-1 max-h-36 overflow-y-auto text-xs text-dark-grey">
              {details.map((item, idx) => (
                <li key={`${item}-${idx}`} className="truncate font-medium">
                  · {item}
                </li>
              ))}
            </ul>
          )}

          {warningNote && (
            <div
              className={`p-3 border-l-4 text-xs font-medium leading-snug ${
                tone === 'danger'
                  ? 'bg-danger/10 border-danger text-danger'
                  : 'bg-navy/5 border-petrol text-charcoal'
              }`}
            >
              {warningNote}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 pt-1">
            <Button
              type="button"
              variant="secondary"
              disabled={isLoading}
              onClick={onCancel}
            >
              {cancelLabel}
            </Button>
            <Button
              type="button"
              variant={tone}
              isLoading={isLoading}
              onClick={() => void onConfirm()}
            >
              {confirmLabel}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
