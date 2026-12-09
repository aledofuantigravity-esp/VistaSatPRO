'use client';

import { useState } from 'react';
import { CalendarClock, CalendarCheck2, CalendarDays, ChevronDown, ChevronUp, Clock, Hourglass } from 'lucide-react';
import {
  calculateElapsedDaysAndHours,
  formatDateOnlyEs,
  formatFullDayDateTime,
  getEffectiveClosedAt,
} from '@/lib/task-dates';
import { resolveTaskType, type Task } from '@/types/database';

export function TaskDatesSummarySection({ task }: { task: Task }) {
  const [mobileExpanded, setMobileExpanded] = useState(false);

  const closedAt = getEffectiveClosedAt(task);
  const elapsed = calculateElapsedDaysAndHours(task.created_at, closedAt);
  const unifiedTargetIso =
    resolveTaskType(task) !== 'installation' ? task.due_date || task.scheduled_date : null;
  const isTargetDateVisible = Boolean(unifiedTargetIso);

  const shortOpening = new Date(task.created_at).toLocaleDateString('es-ES', {
    day: '2-digit',
    month: '2-digit',
  });
  const shortClosed = closedAt
    ? new Date(closedAt).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit' })
    : null;

  return (
    <section
      aria-labelledby="task-dates-heading"
      className="bg-white rounded-xl sm:rounded-md shadow-card p-3 sm:p-5 border border-border/60 space-y-2.5 sm:space-y-3"
    >
      {/* Resumen compacto en 1 línea para móvil */}
      <button
        type="button"
        onClick={() => setMobileExpanded((prev) => !prev)}
        aria-expanded={mobileExpanded}
        className="sm:hidden w-full flex items-center justify-between gap-2 text-left text-xs"
      >
        <div className="flex items-center gap-2 min-w-0">
          <CalendarClock size={15} className="text-magenta flex-shrink-0" />
          <span className="truncate text-mid-grey">
            {shortClosed ? `Cerrado ${shortClosed}` : `Apertura ${shortOpening}`} ·{' '}
            <strong className="text-navy">{elapsed.formatted}</strong>
          </span>
        </div>
        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-navy flex-shrink-0">
          {mobileExpanded ? (
            <>
              Ocultar <ChevronUp size={14} />
            </>
          ) : (
            <>
              Ver fechas <ChevronDown size={14} />
            </>
          )}
        </span>
      </button>

      {/* Cabecera escritorio */}
      <h2
        id="task-dates-heading"
        className="hidden sm:flex text-sm font-bold text-navy uppercase tracking-wider items-center gap-2"
      >
        <CalendarClock size={16} className="text-magenta" /> Fechas y Tiempo del Parte
      </h2>

      {/* Tarjetas completas (siempre visibles en escritorio, desplegables en móvil) */}
      <div className={`${mobileExpanded ? 'grid' : 'hidden sm:grid'} grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3`}>
        {/* Apertura */}
        <div className="p-3 bg-off-white border border-border border-l-4 border-l-navy rounded-sm space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-mid-grey flex items-center gap-1.5">
            <Clock size={12} className="text-navy" /> Día y fecha de apertura
          </span>
          <p className="text-xs sm:text-sm font-bold text-charcoal">
            {formatFullDayDateTime(task.created_at)}
          </p>
        </div>

        {/* Cierre */}
        <div
          className={`p-3 border border-border border-l-4 rounded-sm space-y-1 ${
            closedAt
              ? 'bg-emerald-50/50 border-l-success'
              : task.status === 'cancelled'
              ? 'bg-off-white border-l-mid-grey'
              : 'bg-amber-50/40 border-l-amber-500'
          }`}
        >
          <span className="text-[11px] font-bold uppercase tracking-wider text-mid-grey flex items-center gap-1.5">
            <CalendarCheck2
              size={12}
              className={closedAt ? 'text-success' : 'text-amber-600'}
            />{' '}
            Fecha y hora de cierre
          </span>
          <p className="text-xs sm:text-sm font-bold text-charcoal">
            {closedAt
              ? formatFullDayDateTime(closedAt)
              : task.status === 'cancelled'
              ? 'Parte cancelado'
              : 'Pendiente de cierre'}
          </p>
        </div>

        {/* Duración en días y horas */}
        <div className="p-3 bg-navy/[0.03] border border-border border-l-4 border-l-petrol rounded-sm space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-mid-grey flex items-center gap-1.5">
            <Hourglass size={12} className="text-petrol" />{' '}
            {closedAt ? 'Duración (apertura → cierre)' : 'Tiempo desde apertura'}
          </span>
          <p
            data-testid="task-elapsed-duration"
            className="text-xs sm:text-sm font-extrabold text-navy"
          >
            {elapsed.formatted}
          </p>
          <p className="text-[11px] text-mid-grey">
            {closedAt
              ? 'Desde apertura hasta cierre (sin fines de semana)'
              : 'En curso hasta ahora (sin fines de semana)'}
          </p>
        </div>
      </div>

      {isTargetDateVisible && unifiedTargetIso && (
        <div
          className={`${
            mobileExpanded ? 'flex' : 'hidden sm:flex'
          } items-center gap-2 px-3 py-2 bg-navy/5 border border-dashed border-navy/35 rounded-sm text-xs text-navy`}
        >
          <CalendarDays size={15} className="text-magenta flex-shrink-0" />
          <span>
            <strong>Fecha límite / Objetivo:</strong>{' '}
            {formatDateOnlyEs(unifiedTargetIso, 'full')}
          </span>
        </div>
      )}
    </section>
  );
}
