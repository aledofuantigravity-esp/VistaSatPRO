'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Calendar,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  ShieldAlert,
} from 'lucide-react';
import {
  CalendarDayPreview,
  useCalendarDayPreview,
} from '@/components/calendar/CalendarDayPreview';
import { StatusBadge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/ui/EmptyState';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { buildPreviewItemFromTask } from '@/lib/calendar-preview';
import { downloadInstallationIcs } from '@/lib/ics';
import {
  formatInstallationDatesSummary,
  getEffectiveInstallationScheduledDates,
  getEffectiveInstallationSuggestedDates,
  getMultiDayChipContinuity,
} from '@/lib/installation-dates';
import { resolveDepartment, type AdminDepartmentScope } from '@/lib/departments';
import { getSlaStatus } from '@/lib/sla';
import { normalizeOptionalTime } from '@/lib/task-dates';
import { getInstallationVocabulary } from '@/lib/task-type-labels';
import { resolveTaskType, type Task } from '@/types/database';

interface InstallationsCalendarViewProps {
  scheduledInstallations: Task[];
  suggestedInstallations?: Task[];
  completedInstallations?: Task[];
  allOpenTasks: Task[];
  conflicts: Map<string, Task[]>;
  departmentScope?: AdminDepartmentScope;
  onChangeSchedule: (task: Task) => void;
}

interface CalendarDayEvent {
  id: string;
  kind: 'installation' | 'installation_suggested' | 'sla';
  dateKey: string;
  timeLabel: string;
  task: Task;
  hasConflict: boolean;
  isCompleted: boolean;
  dayIndex?: number;
  totalDays?: number;
}

const WEEKDAY_NAMES = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

function toLocalDateKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function getMondayOfWeek(ref: Date): Date {
  const d = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

export function InstallationsCalendarView({
  scheduledInstallations,
  suggestedInstallations = [],
  completedInstallations = [],
  allOpenTasks,
  conflicts,
  departmentScope = 'all',
  onChangeSchedule,
}: InstallationsCalendarViewProps) {
  const instVocab = getInstallationVocabulary(departmentScope);
  const [viewMode, setViewMode] = useState<'month' | 'week'>('month');
  const [showCompleted, setShowCompleted] = useState(true);
  const [showSla, setShowSla] = useState(true);
  const [cursorDate, setCursorDate] = useState(() => new Date());
  const [selectedDayKey, setSelectedDayKey] = useState(() => toLocalDateKey(new Date()));
  const agendaRef = useRef<HTMLDivElement | null>(null);
  const preview = useCalendarDayPreview(`${viewMode}-${toLocalDateKey(cursorDate)}`);

  const todayKey = toLocalDateKey(new Date());

  const eventsByDay = useMemo(() => {
    const map = new Map<string, CalendarDayEvent[]>();

    for (const t of scheduledInstallations) {
      const dateKeys = getEffectiveInstallationScheduledDates(t);
      if (dateKeys.length === 0) continue;
      const optTime = normalizeOptionalTime(t.scheduled_time);

      dateKeys.forEach((dateKey, idx) => {
        const list = map.get(dateKey) || [];
        list.push({
          id: `inst-${t.id}-${dateKey}`,
          kind: 'installation',
          dateKey,
          timeLabel: optTime || (dateKeys.length > 1 ? `Día ${idx + 1}/${dateKeys.length}` : 'Todo el día'),
          task: t,
          hasConflict: conflicts.has(t.id),
          isCompleted: false,
          dayIndex: idx + 1,
          totalDays: dateKeys.length,
        });
        map.set(dateKey, list);
      });
    }

    for (const t of suggestedInstallations) {
      if (getEffectiveInstallationScheduledDates(t).length > 0) continue;
      const suggKeys = getEffectiveInstallationSuggestedDates(t);
      const optTime = normalizeOptionalTime(t.scheduled_time);
      suggKeys.forEach((dateKey, idx) => {
        const list = map.get(dateKey) || [];
        list.push({
          id: `inst-sug-${t.id}-${dateKey}`,
          kind: 'installation_suggested',
          dateKey,
          timeLabel:
            optTime ||
            (suggKeys.length > 1 ? `Sug. ${idx + 1}/${suggKeys.length}` : 'Sugerida'),
          task: t,
          hasConflict: false,
          isCompleted: false,
          dayIndex: idx + 1,
          totalDays: suggKeys.length,
        });
        map.set(dateKey, list);
      });
    }

    if (showCompleted) {
      for (const t of completedInstallations) {
        const schedKeys = getEffectiveInstallationScheduledDates(t);
        const suggKeys = schedKeys.length === 0 ? getEffectiveInstallationSuggestedDates(t) : [];
        const optTime = normalizeOptionalTime(t.scheduled_time);

        if (schedKeys.length > 0) {
          schedKeys.forEach((dateKey, idx) => {
            const list = map.get(dateKey) || [];
            list.push({
              id: `inst-done-${t.id}-${dateKey}`,
              kind: 'installation',
              dateKey,
              timeLabel:
                optTime ||
                (schedKeys.length > 1 ? `Día ${idx + 1}/${schedKeys.length}` : 'Finalizada'),
              task: t,
              hasConflict: false,
              isCompleted: true,
              dayIndex: idx + 1,
              totalDays: schedKeys.length,
            });
            map.set(dateKey, list);
          });
        } else if (suggKeys.length > 0) {
          suggKeys.forEach((dateKey, idx) => {
            const list = map.get(dateKey) || [];
            list.push({
              id: `inst-sug-done-${t.id}-${dateKey}`,
              kind: 'installation_suggested',
              dateKey,
              timeLabel:
                optTime ||
                (suggKeys.length > 1 ? `Sug. ${idx + 1}/${suggKeys.length}` : 'Finalizada'),
              task: t,
              hasConflict: false,
              isCompleted: true,
              dayIndex: idx + 1,
              totalDays: suggKeys.length,
            });
            map.set(dateKey, list);
          });
        }
      }
    }

    if (showSla) {
      for (const t of allOpenTasks) {
        if (resolveTaskType(t) === 'installation') continue;
        if (!t.due_date) continue;
        if (t.status === 'completed' || t.status === 'cancelled') continue;
        const d = new Date(t.due_date);
        if (Number.isNaN(d.getTime())) continue;
        const dateKey = toLocalDateKey(d);
        const list = map.get(dateKey) || [];
        list.push({
          id: `sla-${t.id}`,
          kind: 'sla',
          dateKey,
          timeLabel: '',
          task: t,
          hasConflict: false,
          isCompleted: false,
        });
        map.set(dateKey, list);
      }
    }

    for (const [k, items] of map.entries()) {
      items.sort((a, b) => {
        const doneDiff = Number(a.isCompleted) - Number(b.isCompleted);
        if (doneDiff !== 0) return doneDiff;
        return a.timeLabel.localeCompare(b.timeLabel);
      });
      map.set(k, items);
    }

    return map;
  }, [
    scheduledInstallations,
    suggestedInstallations,
    completedInstallations,
    allOpenTasks,
    conflicts,
    showCompleted,
    showSla,
  ]);

  const calendarDays = useMemo(() => {
    if (viewMode === 'week') {
      const monday = getMondayOfWeek(cursorDate);
      return Array.from({ length: 7 }, (_, i) => {
        const d = new Date(monday);
        d.setDate(monday.getDate() + i);
        return { date: d, dateKey: toLocalDateKey(d), inCurrentMonth: true };
      });
    }

    const firstOfMonth = new Date(cursorDate.getFullYear(), cursorDate.getMonth(), 1);
    const startMonday = getMondayOfWeek(firstOfMonth);
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(startMonday);
      d.setDate(startMonday.getDate() + i);
      return {
        date: d,
        dateKey: toLocalDateKey(d),
        inCurrentMonth: d.getMonth() === cursorDate.getMonth(),
      };
    });
  }, [cursorDate, viewMode]);

  const headerTitle = useMemo(() => {
    if (viewMode === 'month') {
      return cursorDate.toLocaleDateString('es-ES', {
        month: 'long',
        year: 'numeric',
      });
    }
    const monday = getMondayOfWeek(cursorDate);
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    return `${monday.toLocaleDateString('es-ES', {
      day: '2-digit',
      month: 'short',
    })} – ${sunday.toLocaleDateString('es-ES', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })}`;
  }, [cursorDate, viewMode]);

  const moveCursor = (direction: -1 | 1) => {
    setCursorDate((prev) => {
      const next = new Date(prev);
      if (viewMode === 'month') {
        next.setMonth(prev.getMonth() + direction);
      } else {
        next.setDate(prev.getDate() + direction * 7);
      }
      return next;
    });
  };

  const goToday = () => {
    const now = new Date();
    setCursorDate(now);
    setSelectedDayKey(toLocalDateKey(now));
  };

  const selectedDayEvents = eventsByDay.get(selectedDayKey) || [];

  return (
    <div className="space-y-4">
      {/* Barra superior del calendario */}
      <div className="bg-white rounded-md shadow-card p-3 sm:p-4 border border-border/60 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => moveCursor(-1)}
            className="p-2 border border-border bg-off-white hover:bg-navy/5 text-charcoal rounded-xs"
            aria-label="Periodo anterior"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            onClick={goToday}
            className="px-3 py-1.5 border border-border bg-off-white hover:bg-navy/5 text-xs font-bold text-navy rounded-xs"
          >
            Hoy
          </button>
          <button
            type="button"
            onClick={() => moveCursor(1)}
            className="p-2 border border-border bg-off-white hover:bg-navy/5 text-charcoal rounded-xs"
            aria-label="Periodo siguiente"
          >
            <ChevronRight size={16} />
          </button>
          <h2 className="text-sm sm:text-base font-extrabold text-charcoal capitalize ml-1">
            {headerTitle}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-dark-grey cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showCompleted}
              onChange={(e) => setShowCompleted(e.target.checked)}
              className="accent-navy"
            />
            Completadas
          </label>
          <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-dark-grey cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showSla}
              onChange={(e) => setShowSla(e.target.checked)}
              className="accent-magenta"
            />
            Mostrar vencimientos SLA
          </label>

          <div className="inline-flex border border-border rounded-xs overflow-hidden bg-off-white">
            <button
              type="button"
              onClick={() => setViewMode('month')}
              className={`px-3 py-1.5 text-xs font-bold ${
                viewMode === 'month' ? 'bg-navy text-white' : 'text-mid-grey hover:text-charcoal'
              }`}
            >
              Mes
            </button>
            <button
              type="button"
              onClick={() => setViewMode('week')}
              className={`px-3 py-1.5 text-xs font-bold ${
                viewMode === 'week' ? 'bg-navy text-white' : 'text-mid-grey hover:text-charcoal'
              }`}
            >
              Semana
            </button>
          </div>
        </div>
      </div>

      {/* Leyenda */}
      <div className="flex flex-wrap items-center gap-4 text-[11px] font-semibold text-mid-grey px-1">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-petrol" /> {instVocab.singular} programado/a
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs border border-dashed border-petrol bg-petrol/10" />{' '}
          {instVocab.singular} sugerido/a
        </span>
        {showCompleted && (
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-emerald-50 border border-emerald-300" />{' '}
            Finalizada / Completada
          </span>
        )}
        {showSla && (
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-magenta" /> Vencimiento SLA
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-danger" /> Solapamiento de técnico
        </span>
      </div>

      {/* Cuadrícula responsive sin scroll horizontal */}
      <div className="bg-white rounded-md shadow-card border border-border overflow-hidden">
        <div className="grid grid-cols-7 bg-off-white text-navy border-t-2 border-t-navy border-b border-border text-[11px] font-extrabold uppercase tracking-wider text-center py-2.5">
          {WEEKDAY_NAMES.map((d) => (
            <div key={d}>{d}</div>
          ))}
        </div>

        <div className="grid grid-cols-7 divide-x divide-y divide-border/70">
          {calendarDays.map((cell, cellIdx) => {
            const items = eventsByDay.get(cell.dateKey) || [];
            const instItems = items.filter((e) => e.kind === 'installation' && !e.isCompleted);
            const sugItems = items.filter((e) => e.kind === 'installation_suggested' && !e.isCompleted);
            const slaItems = items.filter((e) => e.kind === 'sla' && !e.isCompleted);
            const completedItems = items.filter((e) => e.isCompleted);
            const hasConflict = instItems.some((e) => e.hasConflict);
            const isSelected = cell.dateKey === selectedDayKey;
            const isToday = cell.dateKey === todayKey;
            const previewItems = items.map((ev) =>
              buildPreviewItemFromTask({
                id: ev.id,
                task: ev.task,
                kind:
                  ev.kind === 'installation'
                    ? 'installation_closed'
                    : ev.kind === 'installation_suggested'
                      ? 'installation_suggested'
                      : 'sla_due',
                dayIndex: ev.dayIndex,
                totalDays: ev.totalDays,
                timeLabel: ev.timeLabel,
                hasConflict: ev.hasConflict,
              })
            );

            return (
              <button
                key={cell.dateKey}
                type="button"
                onMouseEnter={(e) =>
                  preview.onDayMouseEnter(cell.dateKey, previewItems, e.currentTarget)
                }
                onMouseLeave={preview.onDayMouseLeave}
                onClick={() =>
                  preview.onDayClick(cell.dateKey, previewItems, setSelectedDayKey)
                }
                className={`text-left p-1.5 sm:p-2 min-h-[64px] sm:min-h-[96px] flex flex-col justify-between transition-colors min-w-0 ${
                  !cell.inCurrentMonth ? 'bg-off-white/60 text-light-grey' : 'bg-white text-charcoal'
                } ${isSelected ? 'ring-2 ring-inset ring-magenta bg-magenta/5' : 'hover:bg-off-white'}`}
              >
                <div className="flex items-center justify-between gap-1 w-full">
                  <span
                    className={`text-xs font-bold inline-flex items-center justify-center w-6 h-6 rounded-full tabular-nums ${
                      isToday ? 'bg-navy text-white' : ''
                    }`}
                  >
                    {cell.date.getDate()}
                  </span>
                  {hasConflict && (
                    <AlertTriangle size={12} className="text-danger flex-shrink-0" />
                  )}
                </div>

                {/* En escritorio mostramos chips compactos; en móvil puntos y contador */}
                <div className="space-y-1 mt-1 hidden sm:block w-full">
                  {items.slice(0, 2).map((ev) => {
                    const dayTag =
                      ev.totalDays && ev.totalDays > 1 && ev.dayIndex
                        ? ` [${ev.dayIndex}/${ev.totalDays}]`
                        : '';
                    const optTime =
                      ev.kind === 'installation' || ev.kind === 'installation_suggested'
                        ? normalizeOptionalTime(ev.task.scheduled_time)
                        : null;
                    const continuity =
                      (ev.kind === 'installation' ||
                        ev.kind === 'installation_suggested') &&
                      ev.totalDays &&
                      ev.totalDays > 1
                        ? getMultiDayChipContinuity(
                            cell.dateKey,
                            ev.kind === 'installation'
                              ? getEffectiveInstallationScheduledDates(ev.task)
                              : getEffectiveInstallationSuggestedDates(ev.task),
                            cellIdx % 7
                          )
                        : { connectsPrev: false, connectsNext: false };
                    const radiusAndBleedClass = [
                      continuity.connectsPrev
                        ? 'rounded-l-none border-l-0 sm:-ml-2 sm:pl-2'
                        : 'rounded-l-xs',
                      continuity.connectsNext
                        ? 'rounded-r-none border-r-0 sm:-mr-2 sm:pr-2'
                        : 'rounded-r-xs',
                    ].join(' ');
                    return (
                      <div
                        key={ev.id}
                        className={`relative z-[1] text-[10px] font-bold px-1.5 py-0.5 truncate tabular-nums ${radiusAndBleedClass} ${
                          ev.isCompleted
                            ? ev.kind === 'installation'
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-300'
                              : 'bg-emerald-50/80 text-emerald-800 border border-dashed border-emerald-400'
                            : ev.hasConflict
                            ? 'bg-danger/15 text-danger border border-danger/30'
                            : ev.kind === 'installation'
                            ? 'bg-petrol/15 text-petrol'
                            : ev.kind === 'installation_suggested'
                            ? 'border border-dashed border-petrol text-petrol bg-petrol/5'
                            : 'bg-magenta/15 text-magenta'
                        }`}
                      >
                        {ev.isCompleted ? '✓ ' : ''}
                        {ev.kind === 'installation' ||
                        ev.kind === 'installation_suggested'
                          ? `${optTime ? `${optTime} · ` : ''}${ev.task.code}${dayTag} · ${
                              ev.task.customer?.name ||
                              getInstallationVocabulary(resolveDepartment(ev.task.department)).singular
                            }`
                          : `Límite · ${ev.task.code}`}
                      </div>
                    );
                  })}
                  {items.length > 2 && (
                    <p className="text-[10px] font-bold text-mid-grey pl-1">
                      +{items.length - 2} más
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1 sm:hidden mt-1">
                  {instItems.length > 0 && (
                    <span className="inline-flex items-center justify-center px-1 min-w-[16px] h-4 rounded-full bg-petrol text-white text-[9px] font-bold">
                      {instItems.length}
                    </span>
                  )}
                  {sugItems.length > 0 && (
                    <span className="inline-flex items-center justify-center px-1 min-w-[16px] h-4 rounded-full border border-dashed border-petrol bg-petrol/10 text-petrol text-[9px] font-bold">
                      {sugItems.length}
                    </span>
                  )}
                  {slaItems.length > 0 && (
                    <span className="inline-flex items-center justify-center px-1 min-w-[16px] h-4 rounded-full bg-magenta text-white text-[9px] font-bold">
                      {slaItems.length}
                    </span>
                  )}
                  {completedItems.length > 0 && (
                    <span className="inline-flex items-center justify-center px-1 min-w-[18px] h-4 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 text-[9px] font-bold">
                      ✓{completedItems.length}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Agenda del día seleccionado */}
      <div
        ref={agendaRef}
        className="bg-white rounded-md shadow-card p-4 border border-border/60 space-y-3"
      >
        <div className="flex items-center justify-between border-b border-border pb-2">
          <h3 className="text-sm font-extrabold uppercase tracking-wider text-navy flex items-center gap-2">
            <Calendar size={15} className="text-magenta" /> Agenda del{' '}
            {new Date(`${selectedDayKey}T12:00:00`).toLocaleDateString('es-ES', {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
            })}
          </h3>
          <span className="text-xs font-bold text-mid-grey">
            {selectedDayEvents.length} evento{selectedDayEvents.length === 1 ? '' : 's'}
          </span>
        </div>

        {selectedDayEvents.length === 0 ? (
          <EmptyState
            compact
            icon={<Calendar size={20} className="text-navy" />}
            title="Día sin actividad registrada"
            description={`No hay ${instVocab.lowerPlural} citados ni vencimientos SLA en este día.`}
          />
        ) : (
          <div className="space-y-2.5">
            {selectedDayEvents.map((ev) => {
              const t = ev.task;
              const sla = getSlaStatus(t);
              const conflicting = conflicts.get(t.id) || [];
              const taskDept = resolveDepartment(t.department);
              const taskVocab = getInstallationVocabulary(taskDept);
              const isProjectTask = taskDept === 'project';
              return (
                <div
                  key={ev.id}
                  className={`p-3 rounded-sm border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 ${
                    ev.isCompleted
                      ? 'bg-emerald-50/45 border-emerald-300/80 border-l-4 border-l-success'
                      : ev.hasConflict
                      ? 'bg-danger/5 border-danger/40'
                      : ev.kind === 'installation'
                      ? 'bg-off-white border-border'
                      : 'bg-magenta/5 border-magenta/30'
                  }`}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-extrabold text-navy">
                        {ev.isCompleted ? `✓ ${t.code}` : t.code}
                      </span>
                      <span
                        className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded-xs ${
                          ev.isCompleted
                            ? ev.kind === 'installation'
                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                              : 'border border-dashed border-emerald-400 bg-emerald-50 text-emerald-800'
                            : ev.kind === 'installation'
                            ? 'bg-petrol text-white'
                            : ev.kind === 'installation_suggested'
                            ? 'border border-dashed border-petrol bg-petrol/10 text-petrol'
                            : 'bg-magenta text-white'
                        }`}
                      >
                        {ev.kind === 'installation'
                          ? ev.totalDays && ev.totalDays > 1 && ev.dayIndex
                            ? `${taskVocab.singular} · Día ${ev.dayIndex}/${ev.totalDays}`
                            : `${taskVocab.singular} ${isProjectTask ? 'programado' : 'programada'}`
                          : ev.kind === 'installation_suggested'
                          ? ev.totalDays && ev.totalDays > 1 && ev.dayIndex
                            ? `${taskVocab.short} ${isProjectTask ? 'sugerido' : 'sugerida'} · Día ${ev.dayIndex}/${ev.totalDays}`
                            : `${taskVocab.singular} ${isProjectTask ? 'sugerido' : 'sugerida'}`
                          : 'Fecha límite'}
                      </span>
                      {normalizeOptionalTime(t.scheduled_time) &&
                        (ev.kind === 'installation' || ev.kind === 'installation_suggested') && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 bg-navy/10 text-navy rounded-xs">
                            <Clock size={10} /> {normalizeOptionalTime(t.scheduled_time)}
                          </span>
                        )}
                      <StatusBadge status={t.status} />
                      {sla && ev.kind === 'sla' && (
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 ${sla.badgeClass}`}>
                          <Clock size={10} className="inline mr-0.5" />
                          {sla.shortLabel}
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-bold text-charcoal truncate">
                      {t.customer?.name || 'Cliente'}
                      {t.equipment_ref ? ` · ${t.equipment_ref}` : ''}
                    </p>
                    <p className="text-[11px] text-mid-grey mt-1 flex flex-wrap items-center gap-1.5">
                      <span>Técnico:</span>
                      <span className="inline-flex items-center gap-1 font-bold text-charcoal">
                        <UserAvatar
                          name={t.assignee?.full_name}
                          unassigned={!t.assignee}
                          size="xs"
                        />
                        {t.assignee?.full_name || 'Sin asignar'}
                      </span>
                      {t.site_city || t.customer?.city
                        ? ` · ${t.site_city || t.customer?.city}`
                        : ''}
                      {ev.kind === 'installation' && ev.totalDays && ev.totalDays > 1
                        ? ` · ${formatInstallationDatesSummary(
                            getEffectiveInstallationScheduledDates(t),
                            'short',
                            t.scheduled_time
                          )}`
                        : ''}
                      {ev.isCompleted && t.completed_at
                        ? ` · Finalizada el ${new Date(t.completed_at).toLocaleDateString('es-ES')}`
                        : ''}
                    </p>
                    {!ev.isCompleted && ev.hasConflict && conflicting.length > 0 && (
                      <p className="text-[11px] font-bold text-danger flex items-center gap-1">
                        <ShieldAlert size={13} /> Solapamiento de técnico con:{' '}
                        {conflicting.map((c) => c.code).join(', ')}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
                    {!ev.isCompleted &&
                      (ev.kind === 'installation' ||
                        ev.kind === 'installation_suggested') && (
                      <>
                        {ev.kind === 'installation' && (
                          <button
                            type="button"
                            onClick={() => downloadInstallationIcs(t)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-border text-xs font-bold text-navy hover:bg-navy/5 rounded-xs"
                          >
                            <CalendarPlus size={13} className="text-magenta" /> .ics
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onChangeSchedule(t)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-border text-xs font-bold text-charcoal hover:bg-off-white rounded-xs"
                        >
                          {ev.kind === 'installation_suggested'
                            ? 'Confirmar / Editar'
                            : 'Cambiar fechas'}
                        </button>
                      </>
                    )}
                    <Link
                      href={`/tasks/${t.id}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-navy text-white text-xs font-bold hover:bg-navy-dark rounded-xs"
                    >
                      {resolveTaskType(t) === 'installation' ? 'Abrir' : 'Ver'} <ExternalLink size={12} />
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <CalendarDayPreview
        hoverPreview={preview.hoverPreview}
        mobilePreview={preview.mobilePreview}
        popoverRef={preview.popoverRef}
        showDepartment={departmentScope === 'all'}
        onPopoverMouseEnter={preview.onPopoverMouseEnter}
        onPopoverMouseLeave={preview.onPopoverMouseLeave}
        onCloseAll={preview.closeAll}
        onScrollToAgenda={() =>
          agendaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        }
      />
    </div>
  );
}
