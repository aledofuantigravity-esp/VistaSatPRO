import { isOpenTask, PRIORITY_SORT_ORDER } from '@/lib/dashboard-helpers';
import {
  getEffectiveInstallationScheduledDates,
  getEffectiveInstallationSuggestedDates,
} from '@/lib/installation-dates';
import { buildTaskSearchHaystack, matchesAllTokens } from '@/lib/search-helpers';
import { normalizeOptionalTime } from '@/lib/task-dates';
import { normalizeTaskStatus, resolveTaskType, type Task, type TaskType } from '@/types/database';

export type CalendarEventKind =
  | 'installation_closed'
  | 'installation_suggested'
  | 'task_suggested'
  | 'sla_due';
export type CalendarCategoryFilter = 'all' | 'installations' | 'suggested';
export type CalendarViewMode = 'month' | 'week' | 'agenda';

export interface CalendarEvent {
  id: string;
  kind: CalendarEventKind;
  dateKey: string;
  task: Task;
  taskType: TaskType;
  isOverdue: boolean;
  isCompleted: boolean;
  timeLabel: string;
  dayIndex?: number;
  totalDays?: number;
}

export interface CalendarGridCell {
  date: Date;
  dateKey: string;
  inCurrentMonth: boolean;
}

export interface AgendaGroup {
  key: string;
  label: string;
  isOverdue: boolean;
  isToday: boolean;
  isTomorrow: boolean;
  events: CalendarEvent[];
}

export interface CalendarPeriodKpis {
  installationsInPeriod: number;
  installationsToday: number;
  suggestedInPeriod: number;
  unscheduledTotal: number;
  overdueCount: number;
}

/**
 * Convierte un Date o ISO string a clave local YYYY-MM-DD.
 */
export function toLocalDateKey(dateOrIso: Date | string): string {
  const d = typeof dateOrIso === 'string' ? new Date(dateOrIso) : dateOrIso;
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Suma o resta días a una clave YYYY-MM-DD de forma segura.
 */
export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const d = new Date(`${dateKey}T12:00:00`);
  if (Number.isNaN(d.getTime())) return dateKey;
  d.setDate(d.getDate() + deltaDays);
  return toLocalDateKey(d);
}

/**
 * Devuelve el lunes de la semana correspondiente a la fecha dada.
 */
export function getMondayOfWeek(ref: Date): Date {
  const d = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

/**
 * Construye la cuadrícula de días para vista mensual (42 celdas) o semanal (7 celdas).
 */
export function buildCalendarGridDays(
  cursorDate: Date,
  viewMode: 'month' | 'week'
): CalendarGridCell[] {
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
}

function compareTasksPriorityAndDate(a: Task, b: Task): number {
  const pa = PRIORITY_SORT_ORDER[a.priority] ?? 9;
  const pb = PRIORITY_SORT_ORDER[b.priority] ?? 9;
  if (pa !== pb) return pa - pb;
  return (a.created_at || '').localeCompare(b.created_at || '');
}

const EVENT_KIND_ORDER: Record<CalendarEventKind, number> = {
  installation_closed: 0,
  installation_suggested: 1,
  task_suggested: 2,
  sla_due: 3,
};

/**
 * Construye y ordena los eventos del Calendario Operativo:
 * - Instalaciones con fechas cerradas (`installation_closed`, expandidas 1 evento por día sin límite)
 * - Instalaciones sin fecha cerrada pero con fechas sugeridas (`installation_suggested`)
 * - Resto de tareas (RMA / CXC / Tarea) con fecha sugerida (`task_suggested`)
 * - Opcionalmente vencimientos SLA (`sla_due`)
 */
export function buildCalendarEvents(
  tasks: Task[],
  options: {
    category?: CalendarCategoryFilter;
    techId?: string;
    showCompleted?: boolean;
    showSla?: boolean;
    searchQuery?: string;
    todayKey?: string;
  } = {}
): CalendarEvent[] {
  const category = options.category ?? 'all';
  const techId = options.techId ?? 'all';
  const showCompleted = options.showCompleted ?? false;
  const showSla = options.showSla ?? false;
  const searchQuery = options.searchQuery?.trim() || '';
  const todayKey = options.todayKey || toLocalDateKey(new Date());

  const events: CalendarEvent[] = [];

  for (const t of tasks) {
    if (t.deleted_at) continue;
    const normStatus = normalizeTaskStatus(t.status);
    if (normStatus === 'cancelled') continue;
    if (!showCompleted && normStatus === 'completed') continue;
    if (techId !== 'all' && t.assigned_to !== techId) continue;
    if (searchQuery && !matchesAllTokens(buildTaskSearchHaystack(t), searchQuery)) {
      continue;
    }

    const tt = resolveTaskType(t);
    const open = isOpenTask(t);
    const completed = normStatus === 'completed';
    let emittedUnifiedKey: string | null = null;

    if (tt === 'installation') {
      const schedDays = getEffectiveInstallationScheduledDates(t);
      const suggDays = getEffectiveInstallationSuggestedDates(t);
      const optTime = normalizeOptionalTime(t.scheduled_time) || '';

      if (schedDays.length > 0) {
        if (category === 'all' || category === 'installations') {
          const isTaskOverdue = open && schedDays[schedDays.length - 1] < todayKey;
          schedDays.forEach((dateKey, idx) => {
            events.push({
              id: `inst-${t.id}-${dateKey}`,
              kind: 'installation_closed',
              dateKey,
              task: t,
              taskType: tt,
              isOverdue: isTaskOverdue,
              isCompleted: completed,
              timeLabel: optTime,
              dayIndex: idx + 1,
              totalDays: schedDays.length,
            });
          });
        }
      } else if (suggDays.length > 0) {
        if (
          category === 'all' ||
          category === 'suggested' ||
          category === 'installations'
        ) {
          const isTaskOverdue = open && suggDays[suggDays.length - 1] < todayKey;
          suggDays.forEach((dateKey, idx) => {
            events.push({
              id: `inst-sug-${t.id}-${dateKey}`,
              kind: 'installation_suggested',
              dateKey,
              task: t,
              taskType: tt,
              isOverdue: isTaskOverdue,
              isCompleted: completed,
              timeLabel: optTime,
              dayIndex: idx + 1,
              totalDays: suggDays.length,
            });
          });
        }
      }
    } else {
      const unifiedIso = t.scheduled_date || t.due_date;
      if (unifiedIso) {
        const dateKey = toLocalDateKey(unifiedIso);
        if (dateKey && (category === 'all' || category === 'suggested')) {
          emittedUnifiedKey = dateKey;
          events.push({
            id: `sug-${t.id}`,
            kind: 'task_suggested',
            dateKey,
            task: t,
            taskType: tt,
            isOverdue: open && dateKey < todayKey,
            isCompleted: completed,
            timeLabel: '',
          });
        }
      }
    }

    if (showSla && open && t.due_date && tt !== 'installation') {
      const slaDate = new Date(t.due_date);
      const dateKey = toLocalDateKey(slaDate);
      if (dateKey && dateKey !== emittedUnifiedKey) {
        events.push({
          id: `sla-${t.id}`,
          kind: 'sla_due',
          dateKey,
          task: t,
          taskType: tt,
          isOverdue: dateKey < todayKey,
          isCompleted: false,
          timeLabel: '',
        });
      }
    }
  }

  events.sort((a, b) => {
    const dayCmp = a.dateKey.localeCompare(b.dateKey);
    if (dayCmp !== 0) return dayCmp;
    const completedDiff = Number(a.isCompleted) - Number(b.isCompleted);
    if (completedDiff !== 0) return completedDiff;
    const kindDiff = EVENT_KIND_ORDER[a.kind] - EVENT_KIND_ORDER[b.kind];
    if (kindDiff !== 0) return kindDiff;
    return compareTasksPriorityAndDate(a.task, b.task);
  });

  return events;
}

/**
 * Agrupa los eventos por clave YYYY-MM-DD conservando su orden.
 */
export function groupEventsByDay(events: CalendarEvent[]): Map<string, CalendarEvent[]> {
  const map = new Map<string, CalendarEvent[]>();
  for (const ev of events) {
    const list = map.get(ev.dateKey);
    if (list) list.push(ev);
    else map.set(ev.dateKey, [ev]);
  }
  return map;
}

/**
 * Devuelve eventos abiertos cuya fecha (o última fecha en instalaciones multi-día) ya pasó,
 * deduplicando por parte para no repetir una misma instalación atrasada varias veces.
 */
export function getOverduePlannedEvents(
  events: CalendarEvent[],
  todayKey: string
): CalendarEvent[] {
  const byTaskId = new Map<string, CalendarEvent>();

  for (const ev of events) {
    if (ev.kind === 'sla_due' || ev.isCompleted || !isOpenTask(ev.task)) continue;
    if (!ev.isOverdue || ev.dateKey >= todayKey) continue;

    const existing = byTaskId.get(ev.task.id);
    if (!existing || ev.dateKey > existing.dateKey) {
      byTaskId.set(ev.task.id, ev);
    }
  }

  return Array.from(byTaskId.values()).sort((a, b) =>
    a.dateKey.localeCompare(b.dateKey)
  );
}

/**
 * Devuelve partes abiertos sin fecha cerrada/sugerida, separados en Instalaciones y Resto de tareas.
 * Las instalaciones con solo `suggested_dates` siguen considerándose pendientes de fecha acordada.
 */
export function getUnscheduledOpenTasks(
  tasks: Task[],
  options: { techId?: string; searchQuery?: string } = {}
): { installations: Task[]; otherTasks: Task[] } {
  const techId = options.techId ?? 'all';
  const searchQuery = options.searchQuery?.trim() || '';

  const installations: Task[] = [];
  const otherTasks: Task[] = [];

  for (const t of tasks) {
    if (!isOpenTask(t)) continue;
    if (techId !== 'all' && t.assigned_to !== techId) continue;
    if (searchQuery && !matchesAllTokens(buildTaskSearchHaystack(t), searchQuery)) {
      continue;
    }

    if (resolveTaskType(t) === 'installation') {
      if (getEffectiveInstallationScheduledDates(t).length === 0) {
        installations.push(t);
      }
    } else if (!t.scheduled_date && !t.due_date) {
      otherTasks.push(t);
    }
  }

  installations.sort(compareTasksPriorityAndDate);
  otherTasks.sort(compareTasksPriorityAndDate);

  return { installations, otherTasks };
}

function formatDayGroupTitle(dateKey: string, todayKey: string, tomorrowKey: string): string {
  if (dateKey === todayKey) {
    return `Hoy · ${new Date(`${dateKey}T12:00:00`).toLocaleDateString('es-ES', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    })}`;
  }
  if (dateKey === tomorrowKey) {
    return `Mañana · ${new Date(`${dateKey}T12:00:00`).toLocaleDateString('es-ES', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    })}`;
  }
  return new Date(`${dateKey}T12:00:00`).toLocaleDateString('es-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

/**
 * Construye grupos cronológicos para la vista Agenda:
 * 1) Atrasadas abiertas (sin cerrar), 2) Hoy / Mañana / Próximos días (ascendente),
 * 3) Histórico de días pasados ya finalizados (descendente, lo más reciente primero).
 */
export function buildAgendaGroups(
  events: CalendarEvent[],
  todayKey: string = toLocalDateKey(new Date())
): AgendaGroup[] {
  const tomorrowKey = addDaysToDateKey(todayKey, 1);
  const overdueEvents = getOverduePlannedEvents(events, todayKey);
  const upcomingOrToday = events.filter((e) => e.dateKey >= todayKey);
  const pastCompleted = events.filter(
    (e) => e.dateKey < todayKey && e.isCompleted
  );

  const groups: AgendaGroup[] = [];

  if (overdueEvents.length > 0) {
    groups.push({
      key: 'overdue',
      label: `Fechas pasadas sin cerrar (${overdueEvents.length})`,
      isOverdue: true,
      isToday: false,
      isTomorrow: false,
      events: overdueEvents,
    });
  }

  const upcomingByDay = groupEventsByDay(upcomingOrToday);
  const sortedUpcomingKeys = Array.from(upcomingByDay.keys()).sort((a, b) =>
    a.localeCompare(b)
  );

  for (const key of sortedUpcomingKeys) {
    const dayEvents = upcomingByDay.get(key) || [];
    if (dayEvents.length === 0) continue;
    groups.push({
      key,
      label: formatDayGroupTitle(key, todayKey, tomorrowKey),
      isOverdue: false,
      isToday: key === todayKey,
      isTomorrow: key === tomorrowKey,
      events: dayEvents,
    });
  }

  const pastByDay = groupEventsByDay(pastCompleted);
  const sortedPastKeys = Array.from(pastByDay.keys()).sort((a, b) =>
    b.localeCompare(a)
  );

  for (const key of sortedPastKeys) {
    const dayEvents = pastByDay.get(key) || [];
    if (dayEvents.length === 0) continue;
    groups.push({
      key,
      label: formatDayGroupTitle(key, todayKey, tomorrowKey),
      isOverdue: false,
      isToday: false,
      isTomorrow: false,
      events: dayEvents,
    });
  }

  return groups;
}

/**
 * Calcula los 4 KPIs rápidos del período visible del Calendario contando partes únicos.
 */
export function computeCalendarPeriodKpis(
  events: CalendarEvent[],
  unscheduledTotal: number,
  periodStartKey: string,
  periodEndKey: string,
  todayKey: string = toLocalDateKey(new Date())
): CalendarPeriodKpis {
  const instInPeriodIds = new Set<string>();
  const instTodayIds = new Set<string>();
  const suggestedInPeriodIds = new Set<string>();
  const overdueTaskIds = new Set<string>();

  for (const ev of events) {
    if (ev.kind === 'sla_due') continue;

    if (!ev.isCompleted && ev.isOverdue && ev.dateKey < todayKey) {
      overdueTaskIds.add(ev.task.id);
    }

    if (ev.kind === 'installation_closed' && ev.dateKey === todayKey) {
      instTodayIds.add(ev.task.id);
    }

    if (ev.dateKey >= periodStartKey && ev.dateKey <= periodEndKey) {
      if (ev.kind === 'installation_closed') {
        instInPeriodIds.add(ev.task.id);
      } else if (
        ev.kind === 'task_suggested' ||
        ev.kind === 'installation_suggested'
      ) {
        suggestedInPeriodIds.add(ev.task.id);
      }
    }
  }

  return {
    installationsInPeriod: instInPeriodIds.size,
    installationsToday: instTodayIds.size,
    suggestedInPeriod: suggestedInPeriodIds.size,
    unscheduledTotal,
    overdueCount: overdueTaskIds.size,
  };
}
