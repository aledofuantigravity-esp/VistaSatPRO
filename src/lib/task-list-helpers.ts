import {
  isOpenTask,
  isTaskStale,
  PRIORITY_SORT_ORDER,
  type DashboardKpiFilter,
} from '@/lib/dashboard-helpers';
import { buildTaskSearchHaystack, matchesAllTokens } from '@/lib/search-helpers';
import { getSlaStatus } from '@/lib/sla';
import {
  normalizeTaskStatus,
  resolveTaskType,
  type Profile,
  type Task,
  type TaskPriority,
  type TaskType,
} from '@/types/database';

export type TaskListTab = 'open' | 'closed' | 'cancelled' | 'trash';

export type TaskSortOption =
  | 'default'
  | 'priority_oldest'
  | 'newest_created'
  | 'oldest_created'
  | 'newest_closed'
  | 'newest_updated'
  | 'newest_deleted';

export type TaskSlaFilter = 'all' | 'overdue' | 'due_today' | 'on_track' | 'none';

export type TaskDateRangePreset = 'today' | '7d' | '30d' | 'month';

export interface TaskListFilters {
  tab: TaskListTab;
  typeFilter: TaskType | 'all';
  statusFilter: 'all' | 'pending' | 'in_progress';
  priorityFilter: TaskPriority | 'all';
  slaFilter: TaskSlaFilter;
  customerFilter: string;
  techFilter: string;
  dateFrom: string;
  dateTo: string;
  search: string;
  sortOption: TaskSortOption;
  kpiPreset: DashboardKpiFilter | null;
  staleOnly?: boolean;
}

export const DEFAULT_TAB_SORT_LABEL: Record<TaskListTab, string> = {
  open: 'Prioridad → Más antigua',
  closed: 'Cierre más reciente → Más antigua',
  cancelled: 'Cancelación más reciente → Más antigua',
  trash: 'Eliminación más reciente → Última',
};

export const TAB_DATE_LABEL: Record<TaskListTab, string> = {
  open: 'Fecha de apertura',
  closed: 'Fecha de cierre',
  cancelled: 'Fecha de cancelación',
  trash: 'Fecha de eliminación',
};

export interface PartitionedTasks {
  open: Task[];
  closed: Task[];
  cancelled: Task[];
  trash: Task[];
}

export interface ScopedTasksResult {
  active: Task[];
  trash: Task[];
}

/**
 * Devuelve la fecha ISO relevante según la pestaña en la que se encuentra el parte.
 */
export function getTaskTabReferenceDate(task: Task, tab: TaskListTab): string {
  switch (tab) {
    case 'closed':
      return task.completed_at || task.updated_at || task.created_at;
    case 'cancelled':
      return task.updated_at || task.created_at;
    case 'trash':
      return task.deleted_at || task.updated_at || task.created_at;
    case 'open':
    default:
      return task.created_at;
  }
}

function toTimestamp(iso?: string | null): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Filtra los partes visibles según el rol del usuario:
 * - Admin / Coordinador: todos los partes de todos los usuarios sin discriminar.
 * - Técnico: solo sus partes asignados en listas activas (nunca sin asignar) y los eliminados propios/asignados/creados en papelera.
 */
export function getScopedTasksForRole(
  tasks: Task[],
  profile: Pick<Profile, 'id' | 'role'> | null
): ScopedTasksResult {
  if (!profile) return { active: [], trash: [] };
  const isCoord = profile.role === 'admin' || profile.role === 'coordinator';

  const active: Task[] = [];
  const trash: Task[] = [];

  for (const t of tasks) {
    if (t.deleted_at) {
      if (
        isCoord ||
        t.assigned_to === profile.id ||
        t.created_by === profile.id ||
        t.deleted_by === profile.id
      ) {
        trash.push(t);
      }
      continue;
    }

    if (isCoord || t.assigned_to === profile.id) {
      active.push(t);
    }
  }

  return { active, trash };
}

/**
 * Separa los partes visibles en las 4 pestañas operativas: Abiertas, Cerradas, Canceladas y Papelera.
 */
export function partitionTasksByTab(
  tasks: Task[],
  profile: Pick<Profile, 'id' | 'role'> | null
): PartitionedTasks {
  const { active, trash } = getScopedTasksForRole(tasks, profile);

  const open: Task[] = [];
  const closed: Task[] = [];
  const cancelled: Task[] = [];

  for (const t of active) {
    if (isOpenTask(t)) {
      open.push(t);
    } else if (normalizeTaskStatus(t.status) === 'completed') {
      closed.push(t);
    } else {
      cancelled.push(t);
    }
  }

  return { open, closed, cancelled, trash };
}

/**
 * Ordena los partes de una pestaña según su criterio predeterminado o un criterio explícito elegido por el usuario.
 */
export function sortTasksForTab(
  tasks: Task[],
  tab: TaskListTab,
  sortOption: TaskSortOption = 'default'
): Task[] {
  const effectiveSort: TaskSortOption =
    sortOption === 'default'
      ? tab === 'open'
        ? 'priority_oldest'
        : tab === 'closed'
        ? 'newest_closed'
        : tab === 'cancelled'
        ? 'newest_updated'
        : 'newest_deleted'
      : sortOption;

  return [...tasks].sort((a, b) => {
    switch (effectiveSort) {
      case 'priority_oldest': {
        const pDiff = PRIORITY_SORT_ORDER[a.priority] - PRIORITY_SORT_ORDER[b.priority];
        if (pDiff !== 0) return pDiff;
        return toTimestamp(a.created_at) - toTimestamp(b.created_at);
      }
      case 'oldest_created':
        return toTimestamp(a.created_at) - toTimestamp(b.created_at);
      case 'newest_created':
        return toTimestamp(b.created_at) - toTimestamp(a.created_at);
      case 'newest_closed': {
        const diff =
          toTimestamp(b.completed_at || b.updated_at || b.created_at) -
          toTimestamp(a.completed_at || a.updated_at || a.created_at);
        return diff !== 0 ? diff : toTimestamp(b.created_at) - toTimestamp(a.created_at);
      }
      case 'newest_updated': {
        const diff =
          toTimestamp(b.updated_at || b.created_at) -
          toTimestamp(a.updated_at || a.created_at);
        return diff !== 0 ? diff : toTimestamp(b.created_at) - toTimestamp(a.created_at);
      }
      case 'newest_deleted': {
        const diff =
          toTimestamp(b.deleted_at || b.updated_at || b.created_at) -
          toTimestamp(a.deleted_at || a.updated_at || a.created_at);
        return diff !== 0 ? diff : toTimestamp(b.created_at) - toTimestamp(a.created_at);
      }
      default:
        return toTimestamp(b.created_at) - toTimestamp(a.created_at);
    }
  });
}

/**
 * Aplica todos los filtros activos sobre la pestaña seleccionada y devuelve los partes ordenados.
 */
export function filterAndSortTasks(
  partitioned: PartitionedTasks,
  filters: TaskListFilters,
  isCoord: boolean
): Task[] {
  const source = partitioned[filters.tab];
  const hasSearch = Boolean(filters.search.trim());

  const filtered = source.filter((t) => {
    const normalizedStatus = normalizeTaskStatus(t.status);

    if (filters.tab === 'open') {
      if (filters.kpiPreset === 'pending' && normalizedStatus !== 'pending') return false;
      if (filters.kpiPreset === 'in_progress' && normalizedStatus !== 'in_progress') return false;
      if (
        filters.kpiPreset === 'urgent_high' &&
        t.priority !== 'urgent' &&
        t.priority !== 'high'
      ) {
        return false;
      }
      if (filters.kpiPreset === 'sla_risk') {
        const slaState = getSlaStatus(t)?.state;
        if (slaState !== 'overdue' && slaState !== 'due_today') return false;
      }

      if (filters.statusFilter !== 'all' && normalizedStatus !== filters.statusFilter) {
        return false;
      }

      if (filters.slaFilter !== 'all') {
        const slaState = getSlaStatus(t)?.state ?? 'none';
        if (slaState !== filters.slaFilter) return false;
      }

      if (filters.staleOnly && !isTaskStale(t)) {
        return false;
      }
    }

    if (filters.typeFilter !== 'all' && resolveTaskType(t) !== filters.typeFilter) {
      return false;
    }

    if (filters.priorityFilter !== 'all' && t.priority !== filters.priorityFilter) {
      return false;
    }

    if (filters.customerFilter !== 'all' && t.customer_id !== filters.customerFilter) {
      return false;
    }

    if (isCoord && filters.techFilter !== 'all') {
      if (filters.techFilter === 'unassigned') {
        if (t.assigned_to !== null) return false;
      } else if (t.assigned_to !== filters.techFilter) {
        return false;
      }
    }

    if (filters.dateFrom || filters.dateTo) {
      const refDate = getTaskTabReferenceDate(t, filters.tab).slice(0, 10);
      if (filters.dateFrom && refDate < filters.dateFrom) return false;
      if (filters.dateTo && refDate > filters.dateTo) return false;
    }

    if (hasSearch) {
      if (!matchesAllTokens(buildTaskSearchHaystack(t), filters.search)) {
        return false;
      }
    }

    return true;
  });

  return sortTasksForTab(filtered, filters.tab, filters.sortOption);
}

function formatLocalYmd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Calcula fechas `Desde` / `Hasta` en formato YYYY-MM-DD para atajos rápidos.
 */
export function computeDateRangeFromPreset(
  preset: TaskDateRangePreset,
  now = new Date()
): { dateFrom: string; dateTo: string } {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dateTo = formatLocalYmd(today);

  if (preset === 'today') {
    return { dateFrom: dateTo, dateTo };
  }
  if (preset === '7d') {
    const start = new Date(today);
    start.setDate(start.getDate() - 6);
    return { dateFrom: formatLocalYmd(start), dateTo };
  }
  if (preset === '30d') {
    const start = new Date(today);
    start.setDate(start.getDate() - 29);
    return { dateFrom: formatLocalYmd(start), dateTo };
  }
  // 'month'
  const startOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
  return { dateFrom: formatLocalYmd(startOfMonth), dateTo };
}

/**
 * Convierte identificadores antiguos de pestaña (favoritos guardados o enlaces heredados) al nuevo modelo.
 */
export function mapLegacyTab(rawTab?: string | null): TaskListTab {
  if (rawTab === 'trash') return 'trash';
  if (rawTab === 'closed') return 'closed';
  if (rawTab === 'cancelled') return 'cancelled';
  return 'open';
}

export interface InitialSearchParamsResolution {
  tab: TaskListTab;
  statusFilter: 'all' | 'pending' | 'in_progress';
  slaFilter: TaskSlaFilter;
  kpiPreset: DashboardKpiFilter | null;
  staleOnly?: boolean;
}

/**
 * Traduce los parámetros de URL entrantes (por ejemplo desde Panel General) a pestaña y filtros iniciales.
 */
export function resolveInitialStateFromSearchParams(
  params: URLSearchParams
): InitialSearchParamsResolution {
  const staleParam = params.get('stale') === '1';
  if (staleParam) {
    return {
      tab: 'open',
      statusFilter: 'all',
      slaFilter: 'all',
      kpiPreset: null,
      staleOnly: true,
    };
  }

  const urlPreset = params.get('preset');
  if (urlPreset === 'completed') {
    return {
      tab: 'closed',
      statusFilter: 'all',
      slaFilter: 'all',
      kpiPreset: 'completed',
    };
  }
  if (urlPreset === 'pending') {
    return {
      tab: 'open',
      statusFilter: 'pending',
      slaFilter: 'all',
      kpiPreset: 'pending',
    };
  }
  if (urlPreset === 'in_progress') {
    return {
      tab: 'open',
      statusFilter: 'in_progress',
      slaFilter: 'all',
      kpiPreset: 'in_progress',
    };
  }
  if (urlPreset === 'urgent_high') {
    return {
      tab: 'open',
      statusFilter: 'all',
      slaFilter: 'all',
      kpiPreset: 'urgent_high',
    };
  }
  if (urlPreset === 'sla_risk') {
    return {
      tab: 'open',
      statusFilter: 'all',
      slaFilter: 'all',
      kpiPreset: 'sla_risk',
    };
  }

  const urlFilter = params.get('filter');
  if (urlFilter === 'overdue') {
    return {
      tab: 'open',
      statusFilter: 'all',
      slaFilter: 'overdue',
      kpiPreset: null,
    };
  }
  if (urlFilter === 'closed' || urlFilter === 'cancelled' || urlFilter === 'trash') {
    return {
      tab: urlFilter,
      statusFilter: 'all',
      slaFilter: 'all',
      kpiPreset: null,
    };
  }

  return {
    tab: 'open',
    statusFilter: 'all',
    slaFilter: 'all',
    kpiPreset: null,
  };
}
