import { isOpenTask, PRIORITY_SORT_ORDER } from '@/lib/dashboard-helpers';
import { buildTaskSearchHaystack, matchesAllTokens } from '@/lib/search-helpers';
import { normalizeTaskStatus, resolveTaskType, type Task, type TaskType } from '@/types/database';

export type CalendarEventKind = 'installation_closed' | 'task_suggested' | 'sla_due';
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
  task_suggested: 1,
  sla_due: 2,
};

/**
 * Construye y ordena los eventos del Calendario Operativo:
 * - Instalaciones con fecha cerrada (`installation_closed`)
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

    if (t.scheduled_date) {
      const dateKey = toLocalDateKey(t.scheduled_date);
      if (dateKey) {
        const kind: CalendarEventKind =
          tt === 'installation' ? 'installation_closed' : 'task_suggested';
        const matchesCat =
          category === 'all' ||
          (category === 'installations' && kind === 'installation_closed') ||
          (category === 'suggested' && kind === 'task_suggested');

        if (matchesCat) {
          events.push({
            id: `${kind === 'installation_closed' ? 'inst' : 'sug'}-${t.id}`,
            kind,
            dateKey,
            task: t,
            taskType: tt,
            isOverdue: open && dateKey < todayKey,
            isCompleted: completed,
            timeLabel: 'Todo el día',
          });
        }
      }
    }

    if (showSla && open && t.due_date) {
      const slaDate = new Date(t.due_date);
      const dateKey = toLocalDateKey(slaDate);
      if (dateKey) {
        events.push({
          id: `sla-${t.id}`,
          kind: 'sla_due',
          dateKey,
          task: t,
          taskType: tt,
          isOverdue: dateKey < todayKey,
          isCompleted: false,
          timeLabel: slaDate.toLocaleTimeString('es-ES', {
            hour: '2-digit',
            minute: '2-digit',
          }),
        });
      }
    }
  }

  events.sort((a, b) => {
    const dayCmp = a.dateKey.localeCompare(b.dateKey);
    if (dayCmp !== 0) return dayCmp;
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
 * Devuelve instalaciones cerradas y tareas con fecha sugerida abiertas cuya fecha ya pasó.
 */
export function getOverduePlannedEvents(
  events: CalendarEvent[],
  todayKey: string
): CalendarEvent[] {
  return events
    .filter(
      (ev) =>
        ev.kind !== 'sla_due' &&
        !ev.isCompleted &&
        isOpenTask(ev.task) &&
        ev.dateKey < todayKey
    )
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey));
}

/**
 * Devuelve partes abiertos sin fecha cerrada/sugerida, separados en Instalaciones y Resto de tareas.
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
    if (t.scheduled_date) continue;
    if (techId !== 'all' && t.assigned_to !== techId) continue;
    if (searchQuery && !matchesAllTokens(buildTaskSearchHaystack(t), searchQuery)) {
      continue;
    }

    if (resolveTaskType(t) === 'installation') {
      installations.push(t);
    } else {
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
 * bloque inicial de Atrasadas (si hay abiertas < hoy) + Hoy + Mañana + próximos días.
 */
export function buildAgendaGroups(
  events: CalendarEvent[],
  todayKey: string = toLocalDateKey(new Date())
): AgendaGroup[] {
  const tomorrowKey = addDaysToDateKey(todayKey, 1);
  const overdueEvents = events.filter((e) => !e.isCompleted && e.dateKey < todayKey);
  const upcomingOrCompleted = events.filter(
    (e) => e.dateKey >= todayKey || e.isCompleted
  );

  const groups: AgendaGroup[] = [];

  if (overdueEvents.length > 0) {
    groups.push({
      key: 'overdue',
      label: `Fechas pasadas sin cerrar (${overdueEvents.length})`,
      isOverdue: true,
      isToday: false,
      isTomorrow: false,
      events: [...overdueEvents].sort((a, b) => a.dateKey.localeCompare(b.dateKey)),
    });
  }

  const byDay = groupEventsByDay(upcomingOrCompleted);
  const sortedKeys = Array.from(byDay.keys()).sort((a, b) => a.localeCompare(b));

  for (const key of sortedKeys) {
    const dayEvents = byDay.get(key) || [];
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

  return groups;
}

/**
 * Calcula los 4 KPIs rápidos del período visible del Calendario.
 */
export function computeCalendarPeriodKpis(
  events: CalendarEvent[],
  unscheduledTotal: number,
  periodStartKey: string,
  periodEndKey: string,
  todayKey: string = toLocalDateKey(new Date())
): CalendarPeriodKpis {
  let installationsInPeriod = 0;
  let installationsToday = 0;
  let suggestedInPeriod = 0;
  let overdueCount = 0;

  for (const ev of events) {
    if (ev.kind === 'sla_due') continue;

    if (!ev.isCompleted && ev.dateKey < todayKey) {
      overdueCount += 1;
    }

    if (ev.kind === 'installation_closed' && ev.dateKey === todayKey) {
      installationsToday += 1;
    }

    if (ev.dateKey >= periodStartKey && ev.dateKey <= periodEndKey) {
      if (ev.kind === 'installation_closed') installationsInPeriod += 1;
      else if (ev.kind === 'task_suggested') suggestedInPeriod += 1;
    }
  }

  return {
    installationsInPeriod,
    installationsToday,
    suggestedInPeriod,
    unscheduledTotal,
    overdueCount,
  };
}
