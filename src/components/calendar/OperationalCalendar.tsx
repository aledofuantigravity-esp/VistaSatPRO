'use client';

import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Calendar,
  CalendarClock,
  CalendarDays,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  ExternalLink,
  FileDown,
  Filter,
  Inbox,
  MapPin,
  Phone,
  Plus,
  Search,
  UserCheck,
} from 'lucide-react';
import {
  CalendarDayPreview,
  useCalendarDayPreview,
} from '@/components/calendar/CalendarDayPreview';
import {
  CalendarReassignModal,
  CalendarScheduleModal,
  type CalendarScheduleSaveValue,
} from '@/components/calendar/CalendarQuickModals';
import { UnscheduledDrawer } from '@/components/calendar/UnscheduledDrawer';
import { PriorityBadge, StatusBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { buildPreviewItemFromTask } from '@/lib/calendar-preview';
import {
  addDaysToDateKey,
  buildAgendaGroups,
  buildCalendarEvents,
  buildCalendarGridDays,
  computeCalendarPeriodKpis,
  getMondayOfWeek,
  getOverduePlannedEvents,
  getUnscheduledOpenTasks,
  groupEventsByDay,
  toLocalDateKey,
  type CalendarCategoryFilter,
  type CalendarEvent,
  type CalendarViewMode,
} from '@/lib/calendar-helpers';
import { updateTaskFields } from '@/lib/data-service';
import { downloadInstallationIcs } from '@/lib/ics';
import {
  deriveLegacyMerchandiseSummary,
  getEffectiveMerchandiseChecks,
  getMerchandiseDeliveryNotes,
} from '@/lib/merchandise-checks';
import {
  formatInstallationDatesSummary,
  getEffectiveInstallationScheduledDates,
  getEffectiveInstallationSuggestedDates,
  getMultiDayChipContinuity,
  normalizeDateKeys,
} from '@/lib/installation-dates';
import {
  buildUnifiedTaskDatePatch,
  dateInputToIso,
  formatDateOnlyEs,
  normalizeOptionalTime,
} from '@/lib/task-dates';
import {
  getInstallationVocabulary,
  getTaskTypeShortLabel,
} from '@/lib/task-type-labels';
import {
  DEPARTMENT_META,
  getScopeDisplayLabel,
  resolveDepartment,
} from '@/lib/departments';
import {
  resolveTaskType,
  type AdminDepartmentScope,
  type Profile,
  type Task,
  type TaskType,
} from '@/types/database';

interface OperationalCalendarProps {
  tasks: Task[];
  technicians: Profile[];
  currentUser: Profile;
  departmentScope?: AdminDepartmentScope;
  onRefresh: () => Promise<void>;
}

const WEEKDAY_NAMES = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

function getSuggestedBorderClasses(taskType: TaskType): string {
  if (taskType === 'cxc_incident') return 'border-magenta text-magenta bg-magenta/10';
  if (taskType === 'project_incident') return 'border-amber-600 text-amber-800 bg-amber-500/15';
  if (taskType === 'task') return 'border-plum text-plum bg-plum/10';
  return 'border-navy text-navy bg-navy/5';
}

function CalendarEventCard({
  ev,
  savingTaskId,
  showDepartment = false,
  onOpenSchedule,
  onOpenReassign,
  onConfirmSuggested,
}: {
  ev: CalendarEvent;
  savingTaskId: string | null;
  showDepartment?: boolean;
  onOpenSchedule: (task: Task) => void;
  onOpenReassign: (task: Task) => void;
  onConfirmSuggested?: (task: Task, suggestedDates: string[]) => Promise<void>;
}) {
  const t = ev.task;
  const deptMeta = showDepartment
    ? DEPARTMENT_META[resolveDepartment(t.department)]
    : null;
  const isInstClosed = ev.kind === 'installation_closed';
  const isInstSuggested = ev.kind === 'installation_suggested';
  const isInstAny = isInstClosed || isInstSuggested;
  const isSla = ev.kind === 'sla_due';
  const isCompleted = ev.isCompleted;
  const isUrgentOrHigh = t.priority === 'urgent' || t.priority === 'high';
  const isSaving = savingTaskId === t.id;

  const dayCounterLabel =
    ev.totalDays && ev.totalDays > 1 && ev.dayIndex
      ? `Día ${ev.dayIndex}/${ev.totalDays}`
      : null;
  const taskDept = resolveDepartment(t.department);
  const taskInstVocab = getInstallationVocabulary(taskDept);

  const merchChecks = isInstAny ? getEffectiveMerchandiseChecks(t) : [];
  const merchSummary = isInstAny ? deriveLegacyMerchandiseSummary(merchChecks) : null;
  const albaranes = isInstAny
    ? getMerchandiseDeliveryNotes({ merchandise_checks: merchChecks })
    : [];

  const optTime = isInstAny ? normalizeOptionalTime(t.scheduled_time) : null;

  const phone = t.site_contact_phone || t.customer?.contact_phone;
  const fullAddress = [t.site_address || t.customer?.address, t.site_city || t.customer?.city]
    .filter(Boolean)
    .join(', ');
  const mapsUrl = fullAddress
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddress)}`
    : null;

  return (
    <div
      className={`p-3 rounded-sm border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
        isCompleted
          ? 'bg-emerald-50/45 border-emerald-300/80 border-l-4 border-l-success'
          : ev.isOverdue && !isSla
          ? 'bg-danger/5 border-danger/40'
          : isInstClosed
          ? 'bg-petrol/[0.04] border-petrol/40'
          : isInstSuggested
          ? 'bg-petrol/[0.03] border-dashed border-petrol/60'
          : isSla
          ? 'bg-warning/5 border-warning/40'
          : 'bg-off-white/70 border-dashed border-navy/40'
      }`}
    >
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-extrabold text-navy">
            {isCompleted ? `✓ ${t.code}` : t.code}
          </span>
          {deptMeta && (
            <span
              className={`px-1.5 py-0.5 text-[10px] font-extrabold uppercase border rounded-xs ${deptMeta.badgeClass}`}
            >
              {deptMeta.label}
            </span>
          )}

          {isCompleted ? (
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-extrabold uppercase bg-emerald-100 text-emerald-800 border rounded-xs ${
                isInstClosed ? 'border-emerald-300' : 'border-dashed border-emerald-400'
              }`}
            >
              <Check size={10} />{' '}
              {isInstAny
                ? `${taskInstVocab.singular} · Finalizada${dayCounterLabel ? ` (${dayCounterLabel})` : ''}`
                : `${getTaskTypeShortLabel(ev.taskType, taskDept)} · Finalizada`}
            </span>
          ) : isInstClosed ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-extrabold uppercase bg-petrol text-white rounded-xs">
              <CalendarClock size={10} /> {taskInstVocab.singular} ·{' '}
              {taskDept === 'project' ? 'Cerrado' : 'Cerrada'}
              {dayCounterLabel ? ` (${dayCounterLabel})` : ''}
            </span>
          ) : isInstSuggested ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-extrabold uppercase border border-dashed border-petrol text-petrol bg-petrol/10 rounded-xs">
              <CalendarClock size={10} /> {taskInstVocab.short} ·{' '}
              {taskDept === 'project' ? 'Sugerido' : 'Sugerida'}
              {dayCounterLabel ? ` (${dayCounterLabel})` : ''}
            </span>
          ) : isSla ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-extrabold uppercase bg-warning/20 text-warning border border-warning/40 rounded-xs">
              <Clock size={10} /> Fecha límite
            </span>
          ) : (
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-extrabold uppercase border border-dashed rounded-xs ${getSuggestedBorderClasses(
                ev.taskType
              )}`}
            >
              {getTaskTypeShortLabel(ev.taskType, taskDept)} · Objetivo
            </span>
          )}

          {optTime && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold bg-navy/10 text-navy rounded-xs">
              <Clock size={10} /> {optTime}
            </span>
          )}

          <StatusBadge status={t.status} />
          {!isCompleted && isUrgentOrHigh && <PriorityBadge priority={t.priority} />}

          {!isCompleted && ev.isOverdue && !isSla && (
            <span className="px-1.5 py-0.5 text-[10px] font-extrabold uppercase bg-danger/15 text-danger rounded-xs">
              Fecha pasada
            </span>
          )}

          {merchSummary && (
            <span
              className={`px-1.5 py-0.5 text-[10px] font-bold uppercase rounded-xs ${
                merchSummary.done === true
                  ? 'bg-success/15 text-success'
                  : merchSummary.done === false
                  ? 'bg-danger/15 text-danger'
                  : merchSummary.totalCount === 0
                  ? 'bg-off-white text-mid-grey border border-border'
                  : 'bg-amber-100 text-amber-800'
              }`}
            >
              {merchSummary.shortBadge}
              {albaranes.length > 0 ? ` · ${albaranes.join(', ')}` : ''}
            </span>
          )}
        </div>

        <div className="min-w-0">
          <p className="text-xs font-bold text-charcoal truncate">
            {t.customer?.name || 'Cliente'}
            {t.equipment_ref ? ` · ${t.equipment_ref}` : ''}
          </p>
          {(t.site_city || t.customer?.city || t.site_address) && (
            <p className="text-[11px] text-mid-grey truncate flex items-center gap-1 mt-0.5">
              <MapPin size={11} className="text-magenta flex-shrink-0" />
              {[t.site_address, t.site_city || t.customer?.city]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
          {!isInstAny && t.problem_desc?.trim() && (
            <p className="text-[11px] text-dark-grey line-clamp-1 mt-0.5">
              {t.problem_desc}
            </p>
          )}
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
            {isInstAny && ev.totalDays && ev.totalDays > 1 && (
              <span className="text-petrol font-semibold tabular-nums">
                ·{' '}
                {formatInstallationDatesSummary(
                  isInstClosed
                    ? getEffectiveInstallationScheduledDates(t)
                    : getEffectiveInstallationSuggestedDates(t),
                  'short',
                  t.scheduled_time
                )}
              </span>
            )}
            {isCompleted && t.completed_at && (
              <span className="text-emerald-700 font-semibold tabular-nums">
                · Finalizado el {new Date(t.completed_at).toLocaleDateString('es-ES')}
              </span>
            )}
          </p>
        </div>
      </div>

      {/* Acciones rápidas */}
      <div className="flex flex-wrap items-center gap-1.5 flex-shrink-0">
        {!isCompleted && isInstSuggested && onConfirmSuggested && (
          <button
            type="button"
            disabled={isSaving}
            onClick={() =>
              void onConfirmSuggested(t, getEffectiveInstallationSuggestedDates(t))
            }
            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-petrol hover:bg-navy text-white text-[11px] font-bold rounded-xs disabled:opacity-50"
          >
            <Check size={12} /> Confirmar
          </button>
        )}
        {!isCompleted && (
          <>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => onOpenSchedule(t)}
              className="px-2.5 py-1.5 bg-white border border-border hover:border-navy text-[11px] font-bold text-navy rounded-xs disabled:opacity-50"
            >
              {isInstAny ? 'Cambiar fechas' : 'Cambiar fecha'}
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => onOpenReassign(t)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-border hover:border-navy text-[11px] font-bold text-charcoal rounded-xs disabled:opacity-50"
            >
              <UserCheck size={12} /> Técnico
            </button>
          </>
        )}
        {isInstClosed && getEffectiveInstallationScheduledDates(t).length > 0 && (
          <button
            type="button"
            onClick={() => downloadInstallationIcs(t)}
            className="inline-flex items-center gap-1 px-2 py-1.5 bg-white border border-border hover:border-navy text-[11px] font-bold text-petrol rounded-xs"
            title="Descargar evento .ics"
          >
            <CalendarPlus size={12} /> .ics
          </button>
        )}
        <Link
          href={`/tasks/${t.id}`}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-navy hover:bg-navy-dark text-white text-[11px] font-bold rounded-xs"
        >
          Ver ficha <ExternalLink size={11} />
        </Link>
        {phone && (
          <a
            href={`tel:${phone.replace(/\s+/g, '')}`}
            className="inline-flex items-center gap-1 px-2 py-1.5 bg-white border border-border text-[11px] font-bold text-petrol rounded-xs"
            title="Llamar al contacto"
          >
            <Phone size={11} /> Llamar
          </a>
        )}
        {mapsUrl && (
          <a
            href={mapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2 py-1.5 bg-white border border-border text-[11px] font-bold text-magenta rounded-xs"
            title="Abrir Maps"
          >
            <MapPin size={11} /> Maps
          </a>
        )}
      </div>
    </div>
  );
}

export function OperationalCalendar({
  tasks,
  technicians,
  currentUser,
  departmentScope = 'all',
  onRefresh,
}: OperationalCalendarProps) {
  const todayKey = toLocalDateKey(new Date());
  const scopeVocab = getInstallationVocabulary(departmentScope);
  const isProjectScope = departmentScope === 'project';
  const tomorrowKey = addDaysToDateKey(todayKey, 1);

  const [viewMode, setViewMode] = useState<CalendarViewMode>('month');

  useEffect(() => {
    if (typeof window === 'undefined' || window.innerWidth >= 768) return;
    const t = setTimeout(() => setViewMode('agenda'), 0);
    return () => clearTimeout(t);
  }, []);
  const [category, setCategory] = useState<CalendarCategoryFilter>('all');
  const [techId, setTechId] = useState('all');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [showCompleted, setShowCompleted] = useState(true);
  const [showSla, setShowSla] = useState(false);

  const [cursorDate, setCursorDate] = useState(() => new Date());
  const [selectedDayKey, setSelectedDayKey] = useState(() => toLocalDateKey(new Date()));

  const [unscheduledOpen, setUnscheduledOpen] = useState(false);
  const [overdueExpanded, setOverdueExpanded] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [scheduleModalState, setScheduleModalState] = useState<{
    task: Task;
    initialDateKey?: string;
  } | null>(null);
  const [reassignTask, setReassignTask] = useState<Task | null>(null);

  const [savingTaskId, setSavingTaskId] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const overdueRef = useRef<HTMLDivElement | null>(null);
  const agendaRef = useRef<HTMLDivElement | null>(null);
  const preview = useCalendarDayPreview(`${viewMode}-${toLocalDateKey(cursorDate)}`);

  const activeTechs = useMemo(
    () => technicians.filter((t) => t.role === 'technician' && t.is_active),
    [technicians]
  );

  const events = useMemo(
    () =>
      buildCalendarEvents(tasks, {
        category,
        techId,
        showCompleted,
        showSla,
        searchQuery: deferredSearch,
        todayKey,
      }),
    [tasks, category, techId, showCompleted, showSla, deferredSearch, todayKey]
  );

  const eventsByDay = useMemo(() => groupEventsByDay(events), [events]);

  const overdueEvents = useMemo(
    () => getOverduePlannedEvents(events, todayKey),
    [events, todayKey]
  );

  const unscheduled = useMemo(
    () =>
      getUnscheduledOpenTasks(tasks, {
        techId,
        searchQuery: deferredSearch,
      }),
    [tasks, techId, deferredSearch]
  );

  const unscheduledTotal =
    unscheduled.installations.length + unscheduled.otherTasks.length;

  const gridDays = useMemo(
    () =>
      buildCalendarGridDays(
        cursorDate,
        viewMode === 'week' ? 'week' : 'month'
      ),
    [cursorDate, viewMode]
  );

  const periodRange = useMemo(() => {
    if (viewMode === 'week') {
      const monday = getMondayOfWeek(cursorDate);
      const sunday = new Date(monday);
      sunday.setDate(monday.getDate() + 6);
      return {
        startKey: toLocalDateKey(monday),
        endKey: toLocalDateKey(sunday),
      };
    }
    const firstOfMonth = new Date(
      cursorDate.getFullYear(),
      cursorDate.getMonth(),
      1
    );
    const lastOfMonth = new Date(
      cursorDate.getFullYear(),
      cursorDate.getMonth() + 1,
      0
    );
    return {
      startKey: toLocalDateKey(firstOfMonth),
      endKey: toLocalDateKey(lastOfMonth),
    };
  }, [cursorDate, viewMode]);

  const kpis = useMemo(
    () =>
      computeCalendarPeriodKpis(
        events,
        unscheduledTotal,
        periodRange.startKey,
        periodRange.endKey,
        todayKey
      ),
    [events, unscheduledTotal, periodRange, todayKey]
  );

  const agendaGroups = useMemo(() => {
    const scoped =
      periodRange.endKey < todayKey
        ? events.filter(
            (e) =>
              e.dateKey >= periodRange.startKey &&
              e.dateKey <= periodRange.endKey
          )
        : events;
    return buildAgendaGroups(scoped, todayKey);
  }, [events, periodRange, todayKey]);

  const periodTitle = useMemo(() => {
    if (viewMode === 'month') {
      return cursorDate.toLocaleDateString('es-ES', {
        month: 'long',
        year: 'numeric',
      });
    }
    if (viewMode === 'week') {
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
    }
    return 'Agenda cronológica';
  }, [cursorDate, viewMode]);

  const showToast = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 3800);
  };

  const handleSaveDate = async (
    task: Task,
    nextSchedule: CalendarScheduleSaveValue
  ) => {
    setSavingTaskId(task.id);
    try {
      const isInst = resolveTaskType(task) === 'installation';
      if (isInst) {
        let nextDates: string[] = [];
        let hasExplicitTime = false;
        let nextTime: string | null = null;

        if (
          nextSchedule &&
          !Array.isArray(nextSchedule) &&
          typeof nextSchedule === 'object'
        ) {
          nextDates = normalizeDateKeys(nextSchedule.dates);
          nextTime = normalizeOptionalTime(nextSchedule.time);
          hasExplicitTime = true;
        } else {
          nextDates = Array.isArray(nextSchedule)
            ? normalizeDateKeys(nextSchedule)
            : nextSchedule
            ? normalizeDateKeys([nextSchedule])
            : [];
        }

        const patch: Parameters<typeof updateTaskFields>[1] = {
          scheduled_dates: nextDates,
        };
        if (hasExplicitTime) {
          patch.scheduled_time = nextTime;
        }

        await updateTaskFields(task.id, patch, currentUser);
        setScheduleModalState(null);
        showToast(
          nextDates.length > 0
            ? `Fechas acordadas fijadas para ${task.code}: ${formatInstallationDatesSummary(
                nextDates,
                'short',
                hasExplicitTime ? nextTime : task.scheduled_time
              )}.`
            : `Fechas acordadas eliminadas en ${task.code}.`
        );
      } else {
        const rawSingle =
          nextSchedule && !Array.isArray(nextSchedule) && typeof nextSchedule === 'object'
            ? nextSchedule.dates[0] || null
            : Array.isArray(nextSchedule)
            ? nextSchedule[0] || null
            : nextSchedule;
        const singleKey = rawSingle ? rawSingle.trim() : null;
        const canEditDueDate = currentUser.role !== 'technician';
        const patch = canEditDueDate
          ? buildUnifiedTaskDatePatch(singleKey)
          : { scheduled_date: singleKey ? dateInputToIso(singleKey) : null };

        await updateTaskFields(task.id, patch, currentUser);
        setScheduleModalState(null);
        showToast(
          patch.scheduled_date
            ? `Fecha límite / objetivo fijada para ${task.code} (${formatDateOnlyEs(
                patch.scheduled_date,
                'short'
              )}).`
            : `Fecha eliminada en ${task.code}.`
        );
      }
      await onRefresh();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'No se pudo actualizar la fecha.'
      );
    } finally {
      setSavingTaskId(null);
    }
  };

  const handleReassignTech = async (task: Task, nextTechId: string) => {
    setSavingTaskId(task.id);
    try {
      await updateTaskFields(task.id, { assigned_to: nextTechId }, currentUser);
      setReassignTask(null);
      const techName =
        activeTechs.find((t) => t.id === nextTechId)?.full_name || 'técnico';
      showToast(`${task.code} reasignado a ${techName}.`);
      await onRefresh();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'No se pudo reasignar el técnico.'
      );
    } finally {
      setSavingTaskId(null);
    }
  };

  const handleExportPdf = async () => {
    setExportingPdf(true);
    try {
      const { downloadCalendarPlanPDF } = await import(
        '@/lib/calendar-pdf-generator'
      );
      const categoryLabel =
        category === 'installations'
          ? `Solo ${scopeVocab.lowerPlural} (${isProjectScope ? 'cerrados' : 'cerradas'})`
          : category === 'suggested'
          ? 'Solo tareas (sugeridas)'
          : `Todas (${scopeVocab.lowerPlural} + sugeridas)`;
      const techLabel =
        techId === 'all'
          ? 'Todos los técnicos'
          : activeTechs.find((t) => t.id === techId)?.full_name || 'Técnico';

      const periodEvents =
        viewMode === 'agenda'
          ? events
          : events.filter(
              (ev) =>
                ev.dateKey >= periodRange.startKey &&
                ev.dateKey <= periodRange.endKey
            );

      await downloadCalendarPlanPDF({
        periodTitle,
        periodSlug:
          viewMode === 'agenda' ? `agenda_${todayKey}` : periodRange.startKey,
        categoryLabel,
        techLabel: `${techLabel} · ${getScopeDisplayLabel(departmentScope)}`,
        generatedBy: currentUser.full_name,
        departmentScope,
        events: periodEvents,
        kpis,
        todayKey,
      });
      showToast('Hoja de Planificación PDF descargada.');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'No se pudo generar el PDF.'
      );
    } finally {
      setExportingPdf(false);
    }
  };

  const moveCursor = (dir: -1 | 1) => {
    setCursorDate((prev) => {
      const next = new Date(prev);
      if (viewMode === 'week') next.setDate(prev.getDate() + dir * 7);
      else next.setMonth(prev.getMonth() + dir);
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
    <div className="p-4 sm:p-6 space-y-4 min-w-0">
      {feedback && (
        <div className="p-3 bg-navy text-white text-xs font-bold border-l-4 border-magenta shadow-card">
          {feedback}
        </div>
      )}

      {/* Cabecera */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-charcoal flex items-center gap-2">
            <CalendarDays size={22} className="text-navy flex-shrink-0" />{' '}
            Calendario Operativo
          </h1>
          <p className="text-xs text-mid-grey mt-0.5">
            {scopeVocab.plural} con fecha cerrada y fechas sugeridas de intervención para el resto de partes
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void handleExportPdf()}
            isLoading={exportingPdf}
          >
            <FileDown size={15} /> PDF Agenda
          </Button>

          <button
            type="button"
            onClick={() => setUnscheduledOpen((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 border text-xs font-bold rounded-xs min-h-[36px] transition-colors ${
              unscheduledOpen
                ? 'bg-navy text-white border-navy'
                : 'bg-white text-navy border-border hover:border-navy'
            }`}
          >
            <Inbox size={14} className="text-magenta" />
            Sin planificar ({unscheduledTotal})
          </button>

          <Link href="/tasks/new">
            <Button variant="accent" size="sm">
              <Plus size={15} /> Nueva Tarea
            </Button>
          </Link>
        </div>
      </div>

      {/* 4 KPIs rápidos: tira compacta 4 cols en smartphone + tarjetas detalladas en escritorio */}
      <div className="sm:hidden grid grid-cols-4 gap-1.5">
        <button
          type="button"
          onClick={() =>
            setCategory((prev) =>
              prev === 'installations' ? 'all' : 'installations'
            )
          }
          className={`p-2 rounded-xl text-center border transition-all ${
            category === 'installations'
              ? 'bg-petrol text-white border-petrol'
              : 'bg-white text-charcoal border-border'
          }`}
        >
          <p className="text-base font-extrabold leading-none tabular-nums">
            {kpis.installationsInPeriod}
          </p>
          <p className="text-[10px] font-bold uppercase mt-1 truncate opacity-85">
            Cerradas
          </p>
        </button>

        <button
          type="button"
          onClick={() =>
            setCategory((prev) => (prev === 'suggested' ? 'all' : 'suggested'))
          }
          className={`p-2 rounded-xl text-center border transition-all ${
            category === 'suggested'
              ? 'bg-navy text-white border-navy'
              : 'bg-white text-charcoal border-border'
          }`}
        >
          <p className="text-base font-extrabold leading-none tabular-nums">
            {kpis.suggestedInPeriod}
          </p>
          <p className="text-[10px] font-bold uppercase mt-1 truncate opacity-85">
            Sugeridas
          </p>
        </button>

        <button
          type="button"
          onClick={() => setUnscheduledOpen((prev) => !prev)}
          className={`p-2 rounded-xl text-center border transition-all ${
            unscheduledOpen
              ? 'bg-magenta text-white border-magenta'
              : 'bg-white text-charcoal border-border'
          }`}
        >
          <p className="text-base font-extrabold leading-none tabular-nums">
            {kpis.unscheduledTotal}
          </p>
          <p className="text-[10px] font-bold uppercase mt-1 truncate opacity-85">
            Sin fecha
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setOverdueExpanded(true);
            overdueRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
          className={`p-2 rounded-xl text-center border transition-all ${
            kpis.overdueCount > 0
              ? 'bg-danger/10 text-danger border-danger/40'
              : 'bg-white text-success border-border'
          }`}
        >
          <p className="text-base font-extrabold leading-none tabular-nums">
            {kpis.overdueCount}
          </p>
          <p className="text-[10px] font-bold uppercase mt-1 truncate">
            Atrasadas
          </p>
        </button>
      </div>

      {/* 4 KPIs rápidos clicables (Escritorio) */}
      <div className="hidden sm:grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        <button
          type="button"
          onClick={() =>
            setCategory((prev) =>
              prev === 'installations' ? 'all' : 'installations'
            )
          }
          className={`p-3 rounded-md text-left border transition-all ${
            category === 'installations'
              ? 'bg-petrol text-white border-petrol shadow-card'
              : 'bg-white text-charcoal border-border hover:border-petrol'
          }`}
        >
          <div className="flex items-center justify-between gap-1">
            <p className="text-xl font-extrabold leading-none tabular-nums">
              {kpis.installationsInPeriod}
            </p>
            <span
              className={`text-[10px] font-bold px-1.5 py-0.5 rounded-xs tabular-nums ${
                category === 'installations'
                  ? 'bg-white/20 text-white'
                  : 'bg-petrol/10 text-petrol'
              }`}
            >
              Hoy: {kpis.installationsToday}
            </span>
          </div>
          <p
            className={`text-[11px] font-bold uppercase mt-1.5 ${
              category === 'installations' ? 'text-white/85' : 'text-mid-grey'
            }`}
          >
            {scopeVocab.plural} {isProjectScope ? 'cerrados' : 'cerradas'}
          </p>
        </button>

        <button
          type="button"
          onClick={() =>
            setCategory((prev) => (prev === 'suggested' ? 'all' : 'suggested'))
          }
          className={`p-3 rounded-md text-left border transition-all ${
            category === 'suggested'
              ? 'bg-navy text-white border-navy shadow-card'
              : 'bg-white text-charcoal border-border hover:border-navy'
          }`}
        >
          <p className="text-xl font-extrabold leading-none tabular-nums">
            {kpis.suggestedInPeriod}
          </p>
          <p
            className={`text-[11px] font-bold uppercase mt-1.5 ${
              category === 'suggested' ? 'text-white/85' : 'text-mid-grey'
            }`}
          >
            Fechas sugeridas ({isProjectScope ? 'Tareas' : 'RMA/CXC/Tarea'})
          </p>
        </button>

        <button
          type="button"
          onClick={() => setUnscheduledOpen((prev) => !prev)}
          className={`p-3 rounded-md text-left border transition-all ${
            unscheduledOpen
              ? 'bg-magenta text-white border-magenta shadow-card'
              : 'bg-white text-charcoal border-border hover:border-magenta'
          }`}
        >
          <p className="text-xl font-extrabold leading-none tabular-nums">
            {kpis.unscheduledTotal}
          </p>
          <p
            className={`text-[11px] font-bold uppercase mt-1.5 ${
              unscheduledOpen ? 'text-white/85' : 'text-mid-grey'
            }`}
          >
            Pendientes sin planificar
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setOverdueExpanded(true);
            overdueRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
          className={`p-3 rounded-md text-left border transition-all ${
            kpis.overdueCount > 0
              ? 'bg-danger/5 text-charcoal border-danger/40 hover:border-danger'
              : 'bg-white text-charcoal border-border'
          }`}
        >
          <p
            className={`text-xl font-extrabold leading-none tabular-nums ${
              kpis.overdueCount > 0 ? 'text-danger' : 'text-success'
            }`}
          >
            {kpis.overdueCount}
          </p>
          <p className="text-[11px] font-bold uppercase mt-1.5 text-mid-grey">
            Fechas pasadas sin cerrar
          </p>
        </button>
      </div>

      {/* Sugerencia 5: Sección de fechas atrasadas sin cerrar */}
      {overdueEvents.length > 0 && (
        <div
          ref={overdueRef}
          className="bg-white rounded-md shadow-card border border-danger/40 overflow-hidden"
        >
          <button
            type="button"
            onClick={() => setOverdueExpanded((prev) => !prev)}
            className="w-full px-4 py-2.5 bg-danger/10 flex items-center justify-between gap-2 text-left"
          >
            <span className="text-xs font-extrabold uppercase tracking-wider text-danger flex items-center gap-2">
              <AlertTriangle size={15} />
              Fechas pasadas pendientes de cierre ({overdueEvents.length})
            </span>
            <span className="text-[11px] font-bold text-danger inline-flex items-center gap-1">
              {overdueExpanded ? (
                <>
                  Ocultar <ChevronUp size={14} />
                </>
              ) : (
                <>
                  Revisar y reprogramar <ChevronDown size={14} />
                </>
              )}
            </span>
          </button>

          {overdueExpanded && (
            <div className="divide-y divide-border/70 max-h-60 overflow-y-auto">
              {overdueEvents.map((ev) => {
                const isSaving = savingTaskId === ev.task.id;
                const isInst = ev.kind === 'installation_closed';
                return (
                  <div
                    key={`overdue-${ev.id}`}
                    className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 flex flex-wrap items-center gap-2">
                      <span className="font-extrabold text-navy">{ev.task.code}</span>
                      <span
                        className={`px-1.5 py-0.5 text-[10px] font-bold uppercase rounded-xs ${
                          isInst
                            ? 'bg-petrol text-white'
                            : 'border border-dashed border-navy text-navy bg-navy/5'
                        }`}
                      >
                        {isInst ? 'Cerrada' : 'Sugerida'} · {formatDateOnlyEs(ev.dateKey, 'short')}
                      </span>
                      <span className="font-semibold text-charcoal truncate">
                        {ev.task.customer?.name || 'Cliente'}
                      </span>
                      <span className="text-mid-grey truncate">
                        ({ev.task.assignee?.full_name || 'Sin asignar'})
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 flex-shrink-0">
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => void handleSaveDate(ev.task, todayKey)}
                        className="px-2 py-1 bg-navy text-white text-[11px] font-bold rounded-xs hover:bg-navy-dark disabled:opacity-50"
                      >
                        Mover a Hoy
                      </button>
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => void handleSaveDate(ev.task, tomorrowKey)}
                        className="px-2 py-1 bg-off-white border border-border text-charcoal text-[11px] font-bold rounded-xs hover:border-navy disabled:opacity-50"
                      >
                        Mañana
                      </button>
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => setScheduleModalState({ task: ev.task })}
                        className="px-2 py-1 bg-white border border-border text-navy text-[11px] font-bold rounded-xs hover:border-navy disabled:opacity-50"
                      >
                        Elegir fecha
                      </button>
                      <Link
                        href={`/tasks/${ev.task.id}`}
                        className="p-1 text-navy hover:text-magenta"
                        aria-label={`Ver parte ${ev.task.code}`}
                      >
                        <ExternalLink size={13} />
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Barra de controles y filtros */}
      <div className="bg-white rounded-md shadow-card p-3 sm:p-4 border border-border/60 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Navegación temporal */}
          <div className="flex items-center gap-1.5">
            {viewMode !== 'agenda' && (
              <>
                <button
                  type="button"
                  onClick={() => moveCursor(-1)}
                  className="p-2 min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 flex items-center justify-center border border-border bg-off-white hover:bg-navy/5 text-charcoal rounded-xs"
                  aria-label="Periodo anterior"
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  type="button"
                  onClick={goToday}
                  className="px-3 py-1.5 min-h-[40px] sm:min-h-0 border border-border bg-off-white hover:bg-navy/5 text-xs font-bold text-navy rounded-xs"
                >
                  Hoy
                </button>
                <button
                  type="button"
                  onClick={() => moveCursor(1)}
                  className="p-2 min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 flex items-center justify-center border border-border bg-off-white hover:bg-navy/5 text-charcoal rounded-xs"
                  aria-label="Periodo siguiente"
                >
                  <ChevronRight size={16} />
                </button>
              </>
            )}
            <h2 className="text-sm sm:text-base font-extrabold text-charcoal capitalize ml-1">
              {periodTitle}
            </h2>
          </div>

          {/* Modos de vista: Mes | Semana | Agenda + botón Filtros en móvil */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setMobileFiltersOpen((prev) => !prev)}
              aria-expanded={mobileFiltersOpen}
              className={`sm:hidden inline-flex items-center gap-1 px-2.5 py-1.5 border text-xs font-bold rounded-xs ${
                mobileFiltersOpen || category !== 'all' || techId !== 'all' || search.trim()
                  ? 'bg-navy text-white border-navy'
                  : 'bg-off-white text-charcoal border-border'
              }`}
            >
              <Filter size={13} /> Filtros
            </button>

            <div className="inline-flex border border-border rounded-xs overflow-hidden bg-off-white">
            {(
              [
                { id: 'month', label: 'Mes' },
                { id: 'week', label: 'Semana' },
                { id: 'agenda', label: 'Agenda' },
              ] as const
            ).map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => setViewMode(v.id)}
                className={`px-3 py-1.5 text-xs font-bold transition-colors ${
                  viewMode === v.id
                    ? 'bg-navy text-white'
                    : 'text-mid-grey hover:text-charcoal'
                }`}
              >
                {v.label}
              </button>
            ))}
            </div>
          </div>
        </div>

        <div className={`${mobileFiltersOpen ? 'block' : 'hidden'} sm:block space-y-2.5`}>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {/* Filtro categoría */}
          <div className="inline-flex border border-border rounded-xs overflow-hidden bg-off-white h-[38px]">
            {(
              [
                { id: 'all', label: 'Todo' },
                { id: 'installations', label: scopeVocab.plural },
                { id: 'suggested', label: 'Sugeridas' },
              ] as const
            ).map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCategory(c.id)}
                className={`flex-1 px-2 text-xs font-bold transition-colors ${
                  category === c.id
                    ? 'bg-petrol text-white'
                    : 'text-mid-grey hover:text-charcoal'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>

          {/* Selector técnico */}
          <select
            aria-label="Filtrar calendario por técnico"
            value={techId}
            onChange={(e) => setTechId(e.target.value)}
            className="h-[38px] px-3 bg-bg-input border border-border text-xs font-semibold text-charcoal rounded-xs"
          >
            <option value="all">Todos los técnicos</option>
            {activeTechs.map((t) => (
              <option key={t.id} value={t.id}>
                {t.full_name}
              </option>
            ))}
          </select>

          {/* Buscador */}
          <div className="relative">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-mid-grey"
            />
            <input
              type="search"
              enterKeyHint="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar cliente, código, equipo..."
              className="w-full h-[38px] pl-8 pr-3 bg-bg-input border border-border text-xs text-charcoal rounded-xs"
            />
          </div>

          {/* Toggles opcionales */}
          <div className="flex flex-wrap items-center gap-3 px-1 text-xs font-semibold text-dark-grey">
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showCompleted}
                onChange={(e) => setShowCompleted(e.target.checked)}
                className="accent-navy"
              />
              Completadas
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showSla}
                onChange={(e) => setShowSla(e.target.checked)}
                className="accent-magenta"
              />
              Límites SLA
            </label>
          </div>
        </div>

        {/* Leyenda rápida */}
        <div className="flex flex-wrap items-center gap-4 text-[11px] font-semibold text-mid-grey pt-1 border-t border-border/60">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-2.5 rounded-xs bg-petrol inline-block" />
            {scopeVocab.singular} (fecha cerrada)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-2.5 rounded-xs border border-dashed border-petrol bg-petrol/10 inline-block" />
            {scopeVocab.singular} ({isProjectScope ? 'sugerido' : 'sugerida'})
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-2.5 rounded-xs border border-dashed border-navy bg-navy/10 inline-block" />
            {isProjectScope ? 'Tarea (sugerida)' : 'RMA / CXC / Tarea (sugerida)'}
          </span>
          {showCompleted && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-2.5 rounded-xs bg-emerald-50 border border-emerald-300 inline-block" />
              Finalizada / Completada
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-danger inline-block" />
            Prioridad urgente / atrasada
          </span>
          {showSla && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-warning inline-block" />
              Vencimiento SLA
            </span>
          )}
        </div>
        </div>
      </div>

      {/* Layout principal: Calendario / Agenda + Bandeja lateral Pendientes sin fecha (desktop) */}
      <div
        className={`grid gap-4 items-start ${
          unscheduledOpen ? 'xl:grid-cols-[minmax(0,1fr)_330px]' : 'grid-cols-1'
        }`}
      >
        <div className="space-y-4 min-w-0">
          {viewMode === 'agenda' ? (
            /* ── VISTA AGENDA CRONOLÓGICA (Móvil-first / Revisión rápida) ──────── */
            <div className="space-y-3">
              {agendaGroups.length === 0 ? (
                <EmptyState
                  icon={<CalendarDays size={22} className="text-navy" />}
                  title={`Sin eventos en la agenda`}
                  description={`No hay ${scopeVocab.lowerPlural} con fecha cerrada ni tareas con fecha sugerida para los filtros seleccionados.`}
                />
              ) : (
                agendaGroups.map((group) => (
                  <div
                    key={group.key}
                    className={`bg-white rounded-md shadow-card border overflow-hidden ${
                      group.isOverdue
                        ? 'border-danger/50'
                        : group.isToday
                        ? 'border-magenta/60'
                        : 'border-border/60'
                    }`}
                  >
                    <div
                      className={`px-4 py-2.5 flex items-center justify-between border-b border-border/70 ${
                        group.isOverdue
                          ? 'bg-danger/10 text-danger'
                          : group.isToday
                          ? 'bg-navy text-white'
                          : 'bg-off-white text-navy'
                      }`}
                    >
                      <h3 className="text-xs font-extrabold uppercase tracking-wider capitalize">
                        {group.label}
                      </h3>
                      <span className="text-[11px] font-bold opacity-85">
                        {group.events.length} parte{group.events.length === 1 ? '' : 's'}
                      </span>
                    </div>
                    <div className="p-3 space-y-2">
                      {group.events.map((ev) => (
                        <CalendarEventCard
                          key={ev.id}
                          ev={ev}
                          savingTaskId={savingTaskId}
                          showDepartment={departmentScope === 'all'}
                          onOpenSchedule={(task) => setScheduleModalState({ task })}
                          onOpenReassign={setReassignTask}
                          onConfirmSuggested={(task, dates) =>
                            handleSaveDate(task, dates)
                          }
                        />
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : (
            /* ── CUADRÍCULA MES / SEMANA + DETALLE DEL DÍA SELECCIONADO ───────── */
            <>
              <div className="bg-white rounded-md shadow-card border border-border overflow-hidden">
                <div className="grid grid-cols-7 bg-off-white text-navy border-t-2 border-t-navy border-b border-border text-[11px] font-extrabold uppercase tracking-wider text-center py-2.5">
                  {WEEKDAY_NAMES.map((d) => (
                    <div key={d}>{d}</div>
                  ))}
                </div>

                <div className="grid grid-cols-7 divide-x divide-y divide-border/70">
                  {gridDays.map((cell, cellIdx) => {
                    const items = eventsByDay.get(cell.dateKey) || [];
                    const instItems = items.filter(
                      (e) => e.kind === 'installation_closed'
                    );
                    const sugItems = items.filter(
                      (e) =>
                        e.kind === 'task_suggested' ||
                        e.kind === 'installation_suggested'
                    );
                    const slaItems = items.filter((e) => e.kind === 'sla_due');
                    const openInstItems = instItems.filter((e) => !e.isCompleted);
                    const openSugItems = sugItems.filter((e) => !e.isCompleted);
                    const openSlaItems = slaItems.filter((e) => !e.isCompleted);
                    const completedItems = items.filter((e) => e.isCompleted);
                    const hasUrgentOrOverdue = items.some(
                      (e) =>
                        !e.isCompleted &&
                        (e.isOverdue || e.task.priority === 'urgent')
                    );
                    const isSelected = cell.dateKey === selectedDayKey;
                    const isToday = cell.dateKey === todayKey;
                    const previewItems = items.map((ev) =>
                      buildPreviewItemFromTask({
                        id: ev.id,
                        task: ev.task,
                        kind: ev.kind,
                        dayIndex: ev.dayIndex,
                        totalDays: ev.totalDays,
                        timeLabel: ev.timeLabel,
                        isOverdue: ev.isOverdue,
                      })
                    );

                    return (
                      <button
                        key={cell.dateKey}
                        type="button"
                        onMouseEnter={(e) =>
                          preview.onDayMouseEnter(
                            cell.dateKey,
                            previewItems,
                            e.currentTarget
                          )
                        }
                        onMouseLeave={preview.onDayMouseLeave}
                        onClick={() =>
                          preview.onDayClick(
                            cell.dateKey,
                            previewItems,
                            setSelectedDayKey
                          )
                        }
                        className={`text-left p-1 sm:p-2 min-h-[46px] sm:min-h-[104px] flex flex-col justify-between transition-colors min-w-0 ${
                          !cell.inCurrentMonth
                            ? 'bg-off-white/60 text-light-grey'
                            : 'bg-white text-charcoal'
                        } ${
                          isSelected
                            ? 'ring-2 ring-inset ring-magenta bg-magenta/[0.04]'
                            : 'hover:bg-off-white'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 w-full">
                          <span
                            className={`text-xs font-bold inline-flex items-center justify-center w-6 h-6 rounded-full tabular-nums ${
                              isToday ? 'bg-navy text-white' : ''
                            }`}
                          >
                            {cell.date.getDate()}
                          </span>
                          {hasUrgentOrOverdue && (
                            <span
                              className="w-2 h-2 rounded-full bg-danger flex-shrink-0"
                              title="Incluye parte urgente o atrasado"
                            />
                          )}
                        </div>

                        {/* Escritorio: chips diferenciados sólida vs discontinua */}
                        <div className="space-y-1 mt-1 hidden sm:block w-full">
                          {items.slice(0, 3).map((ev) => {
                            const isInst = ev.kind === 'installation_closed';
                            const isInstSug = ev.kind === 'installation_suggested';
                            const isSla = ev.kind === 'sla_due';
                            const dayTag =
                              ev.totalDays && ev.totalDays > 1 && ev.dayIndex
                                ? ` [${ev.dayIndex}/${ev.totalDays}]`
                                : '';
                            const chipTime =
                              (isInst || isInstSug) && ev.timeLabel
                                ? `${ev.timeLabel} · `
                                : '';
                            const continuity =
                              (isInst || isInstSug) && ev.totalDays && ev.totalDays > 1
                                ? getMultiDayChipContinuity(
                                    cell.dateKey,
                                    isInst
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
                                    ? isInst
                                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-300'
                                      : 'bg-emerald-50/80 text-emerald-800 border border-dashed border-emerald-400'
                                    : isInst
                                    ? 'bg-petrol text-white'
                                    : isInstSug
                                    ? 'border border-dashed border-petrol text-petrol bg-petrol/10'
                                    : isSla
                                    ? 'bg-warning/20 text-warning border border-warning/40'
                                    : `border border-dashed ${getSuggestedBorderClasses(
                                        ev.taskType
                                      )}`
                                }`}
                              >
                                {ev.isCompleted ? '✓ ' : ''}
                                {chipTime}
                                {ev.task.code}
                                {dayTag} · {ev.task.customer?.name || 'Cliente'}
                              </div>
                            );
                          })}
                          {items.length > 3 && (
                            <p className="text-[10px] font-bold text-mid-grey pl-1">
                              +{items.length - 3} más
                            </p>
                          )}
                        </div>

                        {/* Smartphone: puntos de color limpios estilo mini-calendario nativo */}
                        <div className="flex flex-wrap items-center gap-1 sm:hidden mt-1">
                          {openInstItems.length > 0 && (
                            <span
                              className="w-2 h-2 rounded-full bg-petrol"
                              title={`${openInstItems.length} inst. cerradas`}
                            />
                          )}
                          {openSugItems.length > 0 && (
                            <span
                              className="w-2 h-2 rounded-full border border-navy bg-navy/25"
                              title={`${openSugItems.length} sugeridas`}
                            />
                          )}
                          {openSlaItems.length > 0 && (
                            <span
                              className="w-2 h-2 rounded-full bg-warning"
                              title={`${openSlaItems.length} vencimientos SLA`}
                            />
                          )}
                          {completedItems.length > 0 && (
                            <span
                              className="w-2 h-2 rounded-full bg-emerald-600"
                              title={`${completedItems.length} completadas`}
                            />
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
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
                  <h3 className="text-sm font-extrabold uppercase tracking-wider text-navy flex items-center gap-2">
                    <Calendar size={15} className="text-magenta flex-shrink-0" />
                    Agenda del{' '}
                    {new Date(`${selectedDayKey}T12:00:00`).toLocaleDateString('es-ES', {
                      weekday: 'long',
                      day: 'numeric',
                      month: 'long',
                    })}
                  </h3>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-mid-grey">
                      {selectedDayEvents.length} parte
                      {selectedDayEvents.length === 1 ? '' : 's'}
                    </span>
                    {unscheduledTotal > 0 && (
                      <button
                        type="button"
                        onClick={() => setUnscheduledOpen(true)}
                        className="text-xs font-bold text-navy hover:underline inline-flex items-center gap-1"
                      >
                        <Plus size={13} /> Planificar pendiente
                      </button>
                    )}
                  </div>
                </div>

                {selectedDayEvents.length === 0 ? (
                  <EmptyState
                    compact
                    icon={<Calendar size={20} className="text-navy" />}
                    title="Día sin citas programadas"
                    description={`No hay ${scopeVocab.lowerPlural} con fecha cerrada ni tareas con fecha sugerida para este día.`}
                  />
                ) : (
                  <div className="space-y-2.5">
                    {selectedDayEvents.map((ev) => (
                      <CalendarEventCard
                        key={ev.id}
                        ev={ev}
                        savingTaskId={savingTaskId}
                        showDepartment={departmentScope === 'all'}
                        onOpenSchedule={(task) => setScheduleModalState({ task })}
                        onOpenReassign={setReassignTask}
                        onConfirmSuggested={(task, dates) =>
                          handleSaveDate(task, dates)
                        }
                      />
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Panel lateral Pendientes sin fecha (escritorio xl+) */}
        {unscheduledOpen && (
          <div className="hidden xl:block sticky top-18">
            <UnscheduledDrawer
              installations={unscheduled.installations}
              otherTasks={unscheduled.otherTasks}
              selectedDayKey={selectedDayKey}
              departmentScope={departmentScope}
              savingTaskId={savingTaskId}
              onAssignToSelectedDay={(task) => handleSaveDate(task, selectedDayKey)}
              onConfirmSuggested={(task, dates) => handleSaveDate(task, dates)}
              onOpenDatePicker={(task) =>
                setScheduleModalState({ task, initialDateKey: selectedDayKey })
              }
              onClose={() => setUnscheduledOpen(false)}
            />
          </div>
        )}
      </div>

      {/* Cajón inferior Pendientes sin fecha (móvil / tablet < xl) */}
      {unscheduledOpen && (
        <div
          className="xl:hidden fixed inset-0 z-40 bg-charcoal/70 flex items-end"
          onClick={() => setUnscheduledOpen(false)}
        >
          <div
            className="w-full"
            onClick={(e) => e.stopPropagation()}
          >
            <UnscheduledDrawer
              installations={unscheduled.installations}
              otherTasks={unscheduled.otherTasks}
              selectedDayKey={selectedDayKey}
              departmentScope={departmentScope}
              savingTaskId={savingTaskId}
              onAssignToSelectedDay={(task) => handleSaveDate(task, selectedDayKey)}
              onConfirmSuggested={(task, dates) => handleSaveDate(task, dates)}
              onOpenDatePicker={(task) =>
                setScheduleModalState({ task, initialDateKey: selectedDayKey })
              }
              onClose={() => setUnscheduledOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Modales rápidos */}
      {scheduleModalState && (
        <CalendarScheduleModal
          task={scheduleModalState.task}
          initialDateKey={scheduleModalState.initialDateKey}
          saving={savingTaskId === scheduleModalState.task.id}
          onClose={() => setScheduleModalState(null)}
          onSave={handleSaveDate}
        />
      )}

      {reassignTask && (
        <CalendarReassignModal
          task={reassignTask}
          technicians={activeTechs.filter(
            (tech) =>
              resolveDepartment(tech.department) ===
              resolveDepartment(reassignTask.department)
          )}
          saving={savingTaskId === reassignTask.id}
          onClose={() => setReassignTask(null)}
          onSave={handleReassignTech}
        />
      )}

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
