'use client';

import type { ReactNode } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';

interface MobileCollapsibleSectionProps {
  title: string;
  badge?: string | number | null;
  icon?: ReactNode;
  isOpen: boolean;
  onToggle: () => void;
  children: ReactNode;
}

/**
 * En pantallas pequeñas (< 640px) muestra una cabecera acordeón compacta con
 * título + contador y oculta/muestra el contenido bajo demanda.
 * En escritorio (sm:) es completamente transparente y siempre muestra el contenido.
 */
export function MobileCollapsibleSection({
  title,
  badge,
  icon,
  isOpen,
  onToggle,
  children,
}: MobileCollapsibleSectionProps) {
  return (
    <div className="sm:contents bg-white rounded-xl shadow-card border border-border/60 overflow-hidden">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        className={`sm:hidden w-full px-3.5 py-3 flex items-center justify-between gap-2 text-left transition-colors ${
          isOpen ? 'border-b border-border/60 bg-off-white/40' : 'hover:bg-off-white/40'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {icon && <span className="flex-shrink-0">{icon}</span>}
          <span className="text-xs font-extrabold uppercase tracking-wider text-navy truncate">
            {title}
          </span>
          {!isOpen && badge !== undefined && badge !== null && badge !== '' && (
            <span className="px-1.5 py-0.5 rounded-full bg-off-white border border-border text-[10px] font-bold text-charcoal flex-shrink-0">
              {badge}
            </span>
          )}
        </div>
        <span className="text-mid-grey flex-shrink-0">
          {isOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </span>
      </button>

      <div
        className={
          isOpen
            ? 'block max-sm:[&>*]:shadow-none max-sm:[&>*]:border-0 max-sm:[&>*]:rounded-none'
            : 'hidden sm:block'
        }
      >
        {children}
      </div>
    </div>
  );
}
