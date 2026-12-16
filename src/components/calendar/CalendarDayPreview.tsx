'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowDown,
  CalendarDays,
  ChevronRight,
  Clock,
  MapPin,
  UserCheck,
  X,
} from 'lucide-react';
import { StatusBadge } from '@/components/ui/Badge';
import {
  computePopoverPosition,
  formatPreviewDayHeading,
  type AnchorRect,
  type CalendarPreviewItem,
} from '@/lib/calendar-preview';
import { DEPARTMENT_META } from '@/lib/departments';

interface HoverPreviewState {
  resetKey: string;
  dateKey: string;
  items: CalendarPreviewItem[];
  anchorRect: AnchorRect;
}

interface MobilePreviewState {
  resetKey: string;
  dateKey: string;
  items: CalendarPreviewItem[];
}

export interface CalendarPreviewData {
  dateKey: string;
  items: CalendarPreviewItem[];
}

function isTouchOrCompactViewport(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(
    '(max-width: 639px), (hover: none), (pointer: coarse)'
  ).matches;
}

/**
 * Hook que coordina la vista previa flotante al pasar el ratón en escritorio
 * y la hoja emergente al pulsar un día en smartphone o pantalla táctil.
 */
export function useCalendarDayPreview(resetDepsKey = '') {
  const [hoverState, setHoverState] = useState<HoverPreviewState | null>(null);
  const [mobileState, setMobileState] = useState<MobilePreviewState | null>(null);

  const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const hoverStateRef = useRef<HoverPreviewState | null>(null);

  useEffect(() => {
    hoverStateRef.current = hoverState;
  }, [hoverState]);

  const clearTimers = useCallback(() => {
    if (openTimerRef.current) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  const closeAll = useCallback(() => {
    clearTimers();
    setHoverState(null);
    setMobileState(null);
  }, [clearTimers]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeAll();
      }
    };
    const onScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (target && popoverRef.current && popoverRef.current.contains(target)) {
        return;
      }
      if (hoverStateRef.current) {
        clearTimers();
        setHoverState(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [clearTimers, closeAll]);

  const onDayMouseEnter = useCallback(
    (
      dateKey: string,
      items: CalendarPreviewItem[],
      anchorEl: HTMLElement | null
    ) => {
      if (items.length === 0 || !anchorEl || isTouchOrCompactViewport()) {
        clearTimers();
        setHoverState(null);
        return;
      }
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      if (openTimerRef.current) {
        clearTimeout(openTimerRef.current);
        openTimerRef.current = null;
      }

      const rect = anchorEl.getBoundingClientRect();
      const anchorRect: AnchorRect = {
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        width: rect.width,
        height: rect.height,
      };

      const isAlreadyActive =
        hoverStateRef.current && hoverStateRef.current.resetKey === resetDepsKey;

      if (isAlreadyActive) {
        setHoverState({ resetKey: resetDepsKey, dateKey, items, anchorRect });
        return;
      }

      openTimerRef.current = setTimeout(() => {
        openTimerRef.current = null;
        setHoverState({ resetKey: resetDepsKey, dateKey, items, anchorRect });
      }, 140);
    },
    [clearTimers, resetDepsKey]
  );

  const onDayMouseLeave = useCallback(() => {
    if (openTimerRef.current) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      setHoverState(null);
    }, 170);
  }, []);

  const onPopoverMouseEnter = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const onPopoverMouseLeave = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      setHoverState(null);
    }, 150);
  }, []);

  const onDayClick = useCallback(
    (
      dateKey: string,
      items: CalendarPreviewItem[],
      selectDay: (key: string) => void
    ) => {
      selectDay(dateKey);
      if (items.length > 0 && isTouchOrCompactViewport()) {
        clearTimers();
        setHoverState(null);
        setMobileState({ resetKey: resetDepsKey, dateKey, items });
      }
    },
    [clearTimers, resetDepsKey]
  );

  const activeHover =
    hoverState && hoverState.resetKey === resetDepsKey ? hoverState : null;
  const activeMobile =
    mobileState && mobileState.resetKey === resetDepsKey ? mobileState : null;

  return {
    hoverPreview: activeHover,
    mobilePreview: activeMobile,
    popoverRef,
    onDayMouseEnter,
    onDayMouseLeave,
    onPopoverMouseEnter,
    onPopoverMouseLeave,
    onDayClick,
    closeAll,
  };
}

function getKindBadgeClasses(item: CalendarPreviewItem): string {
  if (item.isCompleted) {
    const dashed =
      item.kind === 'installation_suggested' || item.kind === 'task_suggested'
        ? 'border-dashed '
        : '';
    return `bg-emerald-50 text-emerald-800 border ${dashed}border-emerald-300`;
  }
  if (item.hasConflict) {
    return 'bg-danger text-white';
  }
  if (item.kind === 'installation_closed') {
    return 'bg-petrol text-white';
  }
  if (item.kind === 'installation_suggested') {
    return 'border border-dashed border-petrol text-petrol bg-petrol/10';
  }
  if (item.kind === 'sla_due') {
    return 'bg-magenta text-white';
  }
  return 'border border-dashed border-navy text-navy bg-navy/5';
}

function PreviewItemsList({
  items,
  showDepartment,
  onSelectItem,
}: {
  items: CalendarPreviewItem[];
  showDepartment: boolean;
  onSelectItem: () => void;
}) {
  return (
    <div className="divide-y divide-border/70">
      {items.map((item) => {
        const deptMeta = DEPARTMENT_META[item.department];
        const isUrgent = item.priority === 'urgent' || item.priority === 'high';
        return (
          <Link
            key={item.id}
            href={`/tasks/${item.taskId}`}
            onClick={onSelectItem}
            className={`block px-3.5 py-2.5 transition-colors group ${
              item.isCompleted
                ? 'bg-emerald-50/35 hover:bg-emerald-50/70'
                : 'hover:bg-off-white'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-extrabold text-navy">
                    {item.isCompleted ? `✓ ${item.code}` : item.code}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 text-[10px] font-extrabold uppercase rounded-xs ${getKindBadgeClasses(
                      item
                    )}`}
                  >
                    {item.kindBadgeLabel}
                  </span>
                  {item.timeLabel && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-bold bg-navy/10 text-navy rounded-xs">
                      <Clock size={10} /> {item.timeLabel}
                    </span>
                  )}
                  <StatusBadge status={item.status} />
                  {showDepartment && (
                    <span
                      className={`px-1.5 py-0.5 text-[9px] font-extrabold uppercase rounded-xs ${deptMeta.badgeClass}`}
                    >
                      {deptMeta.shortLabel}
                    </span>
                  )}
                  {!item.isCompleted && (item.isOverdue || isUrgent) && !item.hasConflict && (
                    <span className="px-1.5 py-0.5 text-[9px] font-extrabold uppercase bg-danger/15 text-danger rounded-xs">
                      {item.isOverdue
                        ? 'Atrasada'
                        : item.priority === 'urgent'
                          ? 'Urgente'
                          : 'Alta'}
                    </span>
                  )}
                </div>

                <p className="text-xs font-bold text-charcoal truncate">
                  {item.customerName}
                </p>

                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-dark-grey">
                  <span className="inline-flex items-center gap-1 truncate max-w-full">
                    <UserCheck size={11} className="text-petrol flex-shrink-0" />
                    <span className="truncate">{item.technicianName}</span>
                  </span>
                  {item.city && (
                    <span className="inline-flex items-center gap-0.5 text-mid-grey truncate max-w-[140px]">
                      <MapPin size={10} className="flex-shrink-0" />
                      <span className="truncate">{item.city}</span>
                    </span>
                  )}
                </div>

                {item.summaryLine && (
                  <p className="text-[11px] text-mid-grey truncate">
                    {item.summaryLine}
                  </p>
                )}
              </div>

              <ChevronRight
                size={15}
                className="text-mid-grey group-hover:text-magenta flex-shrink-0 mt-1"
              />
            </div>
          </Link>
        );
      })}
    </div>
  );
}

interface CalendarDayPreviewProps {
  hoverPreview: HoverPreviewState | null;
  mobilePreview: MobilePreviewState | null;
  popoverRef: React.RefObject<HTMLDivElement | null>;
  showDepartment?: boolean;
  onPopoverMouseEnter: () => void;
  onPopoverMouseLeave: () => void;
  onCloseAll: () => void;
  onScrollToAgenda?: () => void;
}

/**
 * Renderiza el resumen breve del día seleccionado/enfocado:
 * - En escritorio: popover flotante interactivo junto a la celda al pasar el ratón.
 * - En smartphone/táctil: hoja emergente inferior al pulsar sobre un día con eventos.
 */
export function CalendarDayPreview({
  hoverPreview,
  mobilePreview,
  popoverRef,
  showDepartment = false,
  onPopoverMouseEnter,
  onPopoverMouseLeave,
  onCloseAll,
  onScrollToAgenda,
}: CalendarDayPreviewProps) {
  if (typeof document === 'undefined') return null;

  const hoverContent = hoverPreview ? (() => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const pos = computePopoverPosition(
      hoverPreview.anchorRect,
      { width: vw, height: vh },
      { width: 344, maxHeight: 360 }
    );
    const hasConflict = hoverPreview.items.some((i) => i.hasConflict);

    const style: React.CSSProperties =
      pos.placement === 'bottom'
        ? {
            top: pos.top,
            left: pos.left,
            width: Math.min(344, vw - 20),
            maxHeight: pos.maxHeight,
          }
        : {
            bottom: vh - hoverPreview.anchorRect.top + 6,
            left: pos.left,
            width: Math.min(344, vw - 20),
            maxHeight: pos.maxHeight,
          };

    return (
      <div
        ref={popoverRef}
        role="dialog"
        aria-label={`Resumen del ${hoverPreview.dateKey}`}
        onMouseEnter={onPopoverMouseEnter}
        onMouseLeave={onPopoverMouseLeave}
        style={style}
        className="fixed z-50 bg-white rounded-md shadow-xl border border-border border-t-2 border-t-navy flex flex-col overflow-hidden"
      >
        <div className="px-3.5 py-2 bg-off-white border-b border-border flex items-center justify-between gap-2 flex-shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <CalendarDays size={13} className="text-magenta flex-shrink-0" />
            <span className="text-xs font-extrabold text-navy truncate">
              {formatPreviewDayHeading(hoverPreview.dateKey)}
            </span>
          </div>
          <div className="flex items-center gap-1.5 flex-shrink-0">
            {hasConflict && (
              <span className="inline-flex items-center gap-0.5 text-[10px] font-extrabold text-danger bg-danger/10 px-1.5 py-0.5 rounded-xs">
                <AlertTriangle size={10} /> Solape
              </span>
            )}
            <span className="text-[11px] font-bold text-mid-grey">
              {hoverPreview.items.length} evento
              {hoverPreview.items.length === 1 ? '' : 's'}
            </span>
          </div>
        </div>

        <div className="overflow-y-auto overscroll-contain">
          <PreviewItemsList
            items={hoverPreview.items}
            showDepartment={showDepartment}
            onSelectItem={onCloseAll}
          />
        </div>

        <div className="px-3.5 py-1.5 bg-off-white/70 border-t border-border/70 text-[10px] font-semibold text-mid-grey flex items-center justify-between flex-shrink-0">
          <span>Pulsa un parte para abrir su ficha</span>
          <span>Clic en día para fijar abajo</span>
        </div>
      </div>
    );
  })() : null;

  const mobileContent = mobilePreview ? (
    <div
      className="fixed inset-0 z-50 bg-charcoal/70 flex items-end justify-center sm:items-center sm:p-4"
      onClick={onCloseAll}
      role="dialog"
      aria-modal="true"
      aria-label={`Resumen del ${mobilePreview.dateKey}`}
    >
      <div
        className="bg-white w-full max-w-md rounded-t-xl sm:rounded-md shadow-2xl border-t-4 border-magenta max-h-[82vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 bg-off-white border-b border-border flex items-center justify-between gap-2 flex-shrink-0">
          <div className="min-w-0">
            <h3 className="text-sm font-extrabold text-navy flex items-center gap-1.5 truncate">
              <CalendarDays size={15} className="text-magenta flex-shrink-0" />
              <span className="truncate">
                {formatPreviewDayHeading(mobilePreview.dateKey)}
              </span>
            </h3>
            <p className="text-[11px] font-semibold text-mid-grey mt-0.5">
              {mobilePreview.items.length} evento
              {mobilePreview.items.length === 1 ? '' : 's'} asignado
              {mobilePreview.items.length === 1 ? '' : 's'} · toca un parte para abrirlo
            </p>
          </div>
          <button
            type="button"
            onClick={onCloseAll}
            className="p-1.5 text-mid-grey hover:text-charcoal rounded-sm"
            aria-label="Cerrar resumen del día"
          >
            <X size={18} />
          </button>
        </div>

        <div className="overflow-y-auto overscroll-contain flex-1">
          <PreviewItemsList
            items={mobilePreview.items}
            showDepartment={showDepartment}
            onSelectItem={onCloseAll}
          />
        </div>

        {onScrollToAgenda && (
          <div className="px-4 py-2.5 bg-off-white border-t border-border flex items-center justify-between gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={() => {
                onCloseAll();
                onScrollToAgenda();
              }}
              className="w-full py-2 px-3 bg-navy hover:bg-navy-dark text-white text-xs font-bold rounded-sm inline-flex items-center justify-center gap-1.5"
            >
              <ArrowDown size={13} /> Ver agenda completa abajo
            </button>
          </div>
        )}
      </div>
    </div>
  ) : null;

  if (!hoverContent && !mobileContent) return null;

  return createPortal(
    <>
      {hoverContent}
      {mobileContent}
    </>,
    document.body
  );
}
