'use client';

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUpDown,
  BookmarkPlus,
  Calendar,
  CheckCircle2,
  CheckSquare,
  Clock,
  Download,
  FileDown,
  Filter,
  LayoutGrid,
  MoreVertical,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Table as TableIcon,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { PriorityBadge, StatusBadge, TaskTypeBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { TaskCard } from '@/components/ui/TaskCard';
import { useAuth } from '@/hooks/useAuth';
import { downloadCsv } from '@/lib/csv';
import {
  DEFAULT_STALE_TASK_DAYS,
  formatRelativeAge,
  isOpenTask,
  isTaskStale,
  type DashboardKpiFilter,
} from '@/lib/dashboard-helpers';
import { bulkUpdateTasks, listProfiles, listTasks, restoreTask } from '@/lib/data-service';
import {
  DEPARTMENT_META,
  filterProfilesByDepartmentScope,
  filterTasksByDepartmentScope,
  getEffectiveDepartmentScope,
  getScopeDisplayLabel,
  resolveDepartment,
} from '@/lib/departments';
import {
  formatInstallationProductsSummary,
  getEffectiveInstallationProducts,
} from '@/lib/installation-products';
import {
  getTaskTypeLabel,
  getTaskTypeShortLabel,
  getVisibleTaskTypesForScope,
} from '@/lib/task-type-labels';
import { getSlaStatus } from '@/lib/sla';
import {
  getTrashExpirationInfo,
  isTaskExpiredInTrash,
  TRASH_RETENTION_DAYS,
} from '@/lib/trash-purge';
import {
  computeDateRangeFromPreset,
  DEFAULT_TAB_SORT_LABEL,
  filterAndSortTasks,
  getTaskTabReferenceDate,
  mapLegacyTab,
  partitionTasksByTab,
  resolveInitialStateFromSearchParams,
  TAB_DATE_LABEL,
  type TaskDateRangePreset,
  type TaskListTab,
  type TaskSlaFilter,
  type TaskSortOption,
} from '@/lib/task-list-helpers';
import { useAppCache } from '@/store/app-cache';
import {
  normalizeTaskStatus,
  resolveTaskType,
  TASK_PRIORITY_META,
  TASK_STATUS_META,
  type Profile,
  type Task,
  type TaskPriority,
  type TaskType,
} from '@/types/database';

interface SavedFilterPreset {
  id: string;
  name: string;
  tab: string;
  typeFilter?: TaskType | 'all';
  statusFilter?: string;
  priorityFilter: TaskPriority | 'all';
  slaFilter?: TaskSlaFilter;
  customerFilter?: string;
  techFilter: string;
  dateFrom: string;
  dateTo: string;
  search: string;
  sortOption?: TaskSortOption;
}

const SAVED_PRESETS_KEY = 'vistasat_tasks_saved_filters_v1';
const MOBILE_DENSITY_KEY = 'vistasat_mobile_task_density_v1';
const PAGE_SIZE = 30;

const KPI_PRESET_LABELS: Record<DashboardKpiFilter, string> = {
  pending: 'Pendientes',
  in_progress: 'En Proceso',
  urgent_high: 'Urgentes y Prioridad Alta',
  sla_risk: 'SLA en Riesgo (Vencidos / Hoy)',
  completed: 'Completadas',
};

const SLA_FILTER_LABELS: Record<Exclude<TaskSlaFilter, 'all'>, string> = {
  overdue: 'SLA Vencido',
  due_today: 'Vence Hoy',
  on_track: 'En plazo',
  none: 'Sin fecha SLA',
};

const SORT_OPTION_LABELS: Record<Exclude<TaskSortOption, 'default'>, string> = {
  priority_oldest: 'Prioridad → Más antigua',
  oldest_created: 'Apertura: más antigua primero',
  newest_created: 'Apertura: más reciente primero',
  newest_closed: 'Cierre más reciente primero',
  newest_updated: 'Actualización más reciente primero',
  newest_deleted: 'Eliminación más reciente primero',
};

export default function TasksPage() {
  return <TasksContent />;
}

function TasksContent() {
  const { profile } = useAuth();
  const cachedTasks = useAppCache((s) => s.tasks);
  const tasksLoadedAt = useAppCache((s) => s.tasksLoadedAt);
  const cachedProfiles = useAppCache((s) => s.profiles);
  const adminDepartmentScope = useAppCache((s) => s.adminDepartmentScope);
  const effectiveScope = getEffectiveDepartmentScope(profile, adminDepartmentScope);
  const showDepartmentBadge = profile?.role === 'admin' && effectiveScope === 'all';

  const [tasks, setTasks] = useState<Task[]>(cachedTasks);
  const [profiles, setProfiles] = useState<Profile[]>(cachedProfiles);
  const [loading, setLoading] = useState(!tasksLoadedAt);

  const isCoord = profile?.role === 'admin' || profile?.role === 'coordinator';

  const [tab, setTab] = useState<TaskListTab>('open');
  const [typeFilter, setTypeFilter] = useState<TaskType | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'in_progress'>('all');
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority | 'all'>('all');
  const [slaFilter, setSlaFilter] = useState<TaskSlaFilter>('all');
  const [customerFilter, setCustomerFilter] = useState<string>('all');
  const [techFilter, setTechFilter] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [search, setSearch] = useState('');
  const [sortOption, setSortOption] = useState<TaskSortOption>('default');
  const [kpiPreset, setKpiPreset] = useState<DashboardKpiFilter | null>(null);
  const [staleOnly, setStaleOnly] = useState(false);

  const [showFilters, setShowFilters] = useState(false);
  const [mobileFilterSheetOpen, setMobileFilterSheetOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileDensity, setMobileDensity] = useState<'compact' | 'detailed'>('compact');
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [exportingPdf, setExportingPdf] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [purgingExpired, setPurgingExpired] = useState(false);
  const [confirmPurgeModalOpen, setConfirmPurgeModalOpen] = useState(false);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);

  // Paginación incremental
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  // Selección y acciones en lote (solo Admin/Coordinador en pestañas activas)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkTech, setBulkTech] = useState<string>('');
  const [bulkPriority, setBulkPriority] = useState<TaskPriority | ''>('');
  const [applyingBulk, setApplyingBulk] = useState(false);

  // Vistas guardadas y carga en segundo plano de Papelera para contador fiable
  const [presets, setPresets] = useState<SavedFilterPreset[]>([]);
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [trashLoaded, setTrashLoaded] = useState(false);
  const trashPrefetchedRef = useRef(false);
  const deferredSearch = useDeferredValue(search);

  useEffect(() => {
    const hydrate = () => {
      try {
        const rawPresets = localStorage.getItem(SAVED_PRESETS_KEY);
        if (rawPresets) {
          setPresets(JSON.parse(rawPresets) as SavedFilterPreset[]);
        }
        const savedDensity = localStorage.getItem(MOBILE_DENSITY_KEY);
        if (savedDensity === 'compact' || savedDensity === 'detailed') {
          setMobileDensity(savedDensity);
        }
      } catch {
        // Silencioso
      }

      const params = new URLSearchParams(window.location.search);
      const resolved = resolveInitialStateFromSearchParams(params);
      setTab(resolved.tab);
      setStatusFilter(resolved.statusFilter);
      setSlaFilter(resolved.slaFilter);
      setKpiPreset(resolved.kpiPreset);
      setStaleOnly(Boolean(resolved.staleOnly));
      setTypeFilter('all');
      setPriorityFilter('all');
      setCustomerFilter('all');
      setTechFilter('all');
      setDateFrom('');
      setDateTo('');
      setSearch('');
      setSortOption('default');
    };
    const t = setTimeout(hydrate, 0);
    return () => clearTimeout(t);
  }, []);

  const profileId = profile?.id;
  const profileRole = profile?.role;
  const profileDepartment = profile?.department ?? null;
  const needDeleted = tab === 'trash' || trashLoaded;

  const load = useCallback(
    async (silent = false) => {
      if (!profileId || !profileRole) return;
      await Promise.resolve();
      const hasCached = useAppCache.getState().tasksLoadedAt !== null;
      if (!silent && !hasCached) setLoading(true);
      try {
        const viewer = {
          id: profileId,
          role: profileRole,
          department: profileDepartment,
        } as Profile;
        const shouldLoadProfs =
          isCoord && useAppCache.getState().profiles.length === 0;
        const [t, p] = await Promise.all([
          listTasks(viewer, { includeDeleted: needDeleted, force: silent }),
          shouldLoadProfs
            ? listProfiles({ force: silent })
            : Promise.resolve(useAppCache.getState().profiles),
        ]);
        setTasks(t);
        setProfiles(p);
        if (needDeleted) setTrashLoaded(true);
      } finally {
        setLoading(false);
      }
    },
    [profileId, profileRole, profileDepartment, isCoord, needDeleted]
  );

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    const handler = () => void load(true);
    window.addEventListener('vistasat:offline-synced', handler);
    return () => {
      clearTimeout(t);
      window.removeEventListener('vistasat:offline-synced', handler);
    };
  }, [load]);

  // Precarga en segundo plano de la papelera para mostrar su contador sin retrasar el primer pintado
  useEffect(() => {
    if (!profileId || !profileRole || loading || trashLoaded || trashPrefetchedRef.current) {
      return;
    }
    trashPrefetchedRef.current = true;
    const timer = setTimeout(() => {
      const viewer = {
        id: profileId,
        role: profileRole,
        department: profileDepartment,
      } as Profile;
      void listTasks(viewer, { includeDeleted: true, force: false })
        .then((allTasks) => {
          setTasks(allTasks);
          setTrashLoaded(true);
        })
        .catch(() => {
          trashPrefetchedRef.current = false;
        });
    }, 350);
    return () => clearTimeout(timer);
  }, [profileId, profileRole, profileDepartment, loading, trashLoaded]);

  const scopedTasks = useMemo(
    () => filterTasksByDepartmentScope(tasks, effectiveScope),
    [tasks, effectiveScope]
  );

  const partitioned = useMemo(
    () => partitionTasksByTab(scopedTasks, profile),
    [scopedTasks, profile]
  );

  // Contadores rápidos dentro de la pestaña Abiertas
  const openQuickCounts = useMemo(() => {
    let pending = 0;
    let inProgress = 0;
    let urgentHigh = 0;
    let overdue = 0;
    let stale = 0;
    for (const t of partitioned.open) {
      const st = normalizeTaskStatus(t.status);
      if (st === 'pending') pending += 1;
      else if (st === 'in_progress') inProgress += 1;
      if (t.priority === 'urgent' || t.priority === 'high') urgentHigh += 1;
      if (getSlaStatus(t)?.state === 'overdue') overdue += 1;
      if (isTaskStale(t)) stale += 1;
    }
    return { pending, inProgress, urgentHigh, overdue, stale };
  }, [partitioned.open]);

  // Clientes presentes en la pestaña actual (ordenados alfabéticamente)
  const tabCustomerOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of partitioned[tab]) {
      if (t.customer_id && t.customer?.name) {
        map.set(t.customer_id, t.customer.name);
      }
    }
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [partitioned, tab]);

  const hasLegacyUnassignedInTab = useMemo(
    () => isCoord && partitioned[tab].some((t) => !t.assigned_to),
    [isCoord, partitioned, tab]
  );

  const isAdmin = profile?.role === 'admin';
  const expiredTrashCount = useMemo(
    () => partitioned.trash.filter((t) => isTaskExpiredInTrash(t.deleted_at)).length,
    [partitioned.trash]
  );

  const visibleTaskTypes = useMemo(
    () => getVisibleTaskTypesForScope(effectiveScope),
    [effectiveScope]
  );
  const effectiveTypeFilter: TaskType | 'all' =
    typeFilter !== 'all' && !visibleTaskTypes.includes(typeFilter)
      ? 'all'
      : typeFilter;

  const filteredTasks = useMemo(
    () =>
      filterAndSortTasks(
        partitioned,
        {
          tab,
          typeFilter: effectiveTypeFilter,
          statusFilter,
          priorityFilter,
          slaFilter,
          customerFilter,
          techFilter,
          dateFrom,
          dateTo,
          search: deferredSearch,
          sortOption,
          kpiPreset,
          staleOnly,
        },
        isCoord
      ),
    [
      partitioned,
      tab,
      effectiveTypeFilter,
      statusFilter,
      priorityFilter,
      slaFilter,
      customerFilter,
      techFilter,
      dateFrom,
      dateTo,
      deferredSearch,
      sortOption,
      kpiPreset,
      staleOnly,
      isCoord,
    ]
  );

  const paginatedTasks = useMemo(
    () => filteredTasks.slice(0, visibleCount),
    [filteredTasks, visibleCount]
  );

  const exportTasksCsv = (sourceList: Task[], suffix = '') => {
    const headers = [
      'Código',
      'Departamento',
      'Tipo',
      'Cliente',
      'Equipo',
      'Estado',
      'Prioridad',
      'Técnico',
      'Ciudad',
      'Fecha límite / Objetivo',
      'Fecha Apertura',
      'Fecha Cierre',
    ];
    const rows = sourceList.map((t) => [
      t.code,
      DEPARTMENT_META[resolveDepartment(t.department)].label,
      getTaskTypeLabel(resolveTaskType(t), resolveDepartment(t.department)),
      t.customer?.name || '',
      resolveTaskType(t) === 'installation'
        ? formatInstallationProductsSummary(getEffectiveInstallationProducts(t))
        : t.equipment_ref || '',
      TASK_STATUS_META[t.status].label,
      TASK_PRIORITY_META[t.priority].label,
      t.assignee?.full_name || 'Sin asignar',
      t.site_city || t.customer?.city || '',
      resolveTaskType(t) !== 'installation' && (t.due_date || t.scheduled_date)
        ? new Date(t.due_date || t.scheduled_date || '').toLocaleDateString('es-ES', {
            timeZone: 'Europe/Madrid',
          })
        : '',
      new Date(t.created_at).toLocaleString('es-ES'),
      t.completed_at ? new Date(t.completed_at).toLocaleString('es-ES') : '',
    ]);

    downloadCsv(
      `VistaSatPRO_partes${suffix}_${new Date().toISOString().slice(0, 10)}.csv`,
      headers,
      rows
    );
  };

  if (!profile) return null;

  const technicians = filterProfilesByDepartmentScope(profiles, effectiveScope).filter(
    (p) => p.role === 'technician' && p.is_active
  );
  const selectedTaskDepartments = new Set(
    scopedTasks
      .filter((t) => selectedIds.has(t.id))
      .map((t) => resolveDepartment(t.department))
  );
  const bulkSingleDepartment =
    selectedTaskDepartments.size === 1
      ? Array.from(selectedTaskDepartments)[0]
      : null;
  const bulkTechnicians =
    bulkSingleDepartment !== null
      ? technicians.filter((tech) => resolveDepartment(tech.department) === bulkSingleDepartment)
      : [];

  const advancedFilterCount =
    (priorityFilter !== 'all' ? 1 : 0) +
    (customerFilter !== 'all' ? 1 : 0) +
    (tab === 'open' && slaFilter !== 'all' ? 1 : 0) +
    (tab === 'open' && staleOnly ? 1 : 0) +
    (isCoord && techFilter !== 'all' ? 1 : 0) +
    (dateFrom || dateTo ? 1 : 0) +
    (sortOption !== 'default' ? 1 : 0);

  const hasActiveFilterCriteria =
    Boolean(kpiPreset) ||
    (tab === 'open' && staleOnly) ||
    typeFilter !== 'all' ||
    (tab === 'open' && statusFilter !== 'all') ||
    advancedFilterCount > 0 ||
    Boolean(search.trim());

  const resetPaginationAndSelection = () => {
    setVisibleCount(PAGE_SIZE);
    setSelectedIds(new Set());
  };

  const handleSwitchTab = (nextTab: TaskListTab) => {
    setTab(nextTab);
    setKpiPreset(null);
    setStaleOnly(false);
    setStatusFilter('all');
    setSlaFilter('all');
    setCustomerFilter('all');
    setSortOption('default');
    resetPaginationAndSelection();
  };

  const clearFilters = () => {
    setKpiPreset(null);
    setStaleOnly(false);
    setTypeFilter('all');
    setStatusFilter('all');
    setPriorityFilter('all');
    setSlaFilter('all');
    setCustomerFilter('all');
    setTechFilter('all');
    setDateFrom('');
    setDateTo('');
    setSearch('');
    setSortOption('default');
    resetPaginationAndSelection();
  };

  const applyDatePreset = (preset: TaskDateRangePreset) => {
    const range = computeDateRangeFromPreset(preset);
    setDateFrom(range.dateFrom);
    setDateTo(range.dateTo);
    resetPaginationAndSelection();
  };

  const handleSavePreset = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = presetName.trim();
    if (!clean) return;
    const newPreset: SavedFilterPreset = {
      id: `preset-${Date.now()}`,
      name: clean,
      tab,
      typeFilter,
      statusFilter,
      priorityFilter,
      slaFilter,
      customerFilter,
      techFilter,
      dateFrom,
      dateTo,
      search,
      sortOption,
    };
    const next = [...presets, newPreset];
    setPresets(next);
    try {
      localStorage.setItem(SAVED_PRESETS_KEY, JSON.stringify(next));
    } catch {
      // Silencioso
    }
    setPresetName('');
    setSavingPreset(false);
  };

  const applyPreset = (p: SavedFilterPreset) => {
    const nextTab = mapLegacyTab(p.tab);
    setTab(nextTab);
    setKpiPreset(null);
    setTypeFilter(p.typeFilter || 'all');
    setStatusFilter(
      nextTab === 'open' && (p.statusFilter === 'pending' || p.statusFilter === 'in_progress')
        ? p.statusFilter
        : 'all'
    );
    setPriorityFilter(p.priorityFilter || 'all');
    setSlaFilter(nextTab === 'open' && p.slaFilter ? p.slaFilter : 'all');
    setCustomerFilter(p.customerFilter || 'all');
    setTechFilter(isCoord && p.techFilter ? p.techFilter : 'all');
    setDateFrom(p.dateFrom || '');
    setDateTo(p.dateTo || '');
    setSearch(p.search || '');
    setSortOption(p.sortOption || 'default');
    resetPaginationAndSelection();
  };

  const removePreset = (id: string) => {
    const next = presets.filter((p) => p.id !== id);
    setPresets(next);
    try {
      localStorage.setItem(SAVED_PRESETS_KEY, JSON.stringify(next));
    } catch {
      // Silencioso
    }
  };

  const handleRestore = async (taskId: string, code: string) => {
    setRestoringId(taskId);
    try {
      await restoreTask(taskId, profile);
      setFeedbackBanner(`Parte ${code} restaurado y devuelto a la lista activa.`);
      setTimeout(() => setFeedbackBanner(null), 4000);
      await load(true);
    } catch (err) {
      setFeedbackBanner(err instanceof Error ? err.message : 'No se pudo restaurar el parte.');
      setTimeout(() => setFeedbackBanner(null), 4000);
    } finally {
      setRestoringId(null);
    }
  };

  const handlePurgeExpiredTrash = async () => {
    setPurgingExpired(true);
    try {
      const res = await fetch('/api/admin/trash/purge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          department:
            effectiveScope === 'tech' || effectiveScope === 'project' ? effectiveScope : 'all',
        }),
      });
      const data = (await res.json()) as {
        purgedCount?: number;
        freedFormatted?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo completar la purga de la papelera.');
      }
      setConfirmPurgeModalOpen(false);
      const count = data.purgedCount ?? 0;
      setFeedbackBanner(
        count > 0
          ? `Purgados definitivamente ${count} parte(s) con más de ${TRASH_RETENTION_DAYS} días en la papelera (${data.freedFormatted || '0 B'} liberados en adjuntos).`
          : `No había partes con más de ${TRASH_RETENTION_DAYS} días pendientes de purga.`
      );
      setTimeout(() => setFeedbackBanner(null), 5000);
      await load(true);
    } catch (err) {
      setConfirmPurgeModalOpen(false);
      setFeedbackBanner(
        err instanceof Error ? err.message : 'Error al purgar partes vencidos de la papelera.'
      );
      setTimeout(() => setFeedbackBanner(null), 5000);
    } finally {
      setPurgingExpired(false);
    }
  };

  const toggleSelect = (taskId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };

  const toggleSelectVisible = () => {
    const allVisibleSelected =
      paginatedTasks.length > 0 && paginatedTasks.every((t) => selectedIds.has(t.id));
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(paginatedTasks.map((t) => t.id)));
    }
  };

  const handleApplyBulk = async () => {
    if (selectedIds.size === 0) return;
    const patch: { assigned_to?: string; priority?: TaskPriority } = {};
    if (bulkTech !== '') {
      patch.assigned_to = bulkTech;
    }
    if (bulkPriority !== '') {
      patch.priority = bulkPriority;
    }
    if (Object.keys(patch).length === 0) return;

    setApplyingBulk(true);
    try {
      const ids = Array.from(selectedIds);
      const count = await bulkUpdateTasks(ids, patch, profile);
      setSelectedIds(new Set());
      setBulkTech('');
      setBulkPriority('');
      setFeedbackBanner(
        `Actualización en lote aplicada a ${count} parte${count === 1 ? '' : 's'}.`
      );
      setTimeout(() => setFeedbackBanner(null), 4000);
      await load(true);
    } catch (err) {
      setFeedbackBanner(
        err instanceof Error ? err.message : 'Error aplicando la actualización en lote.'
      );
      setTimeout(() => setFeedbackBanner(null), 4000);
    } finally {
      setApplyingBulk(false);
    }
  };

  const canBulkAct = isCoord && tab !== 'trash';
  const remainingCount = Math.max(0, filteredTasks.length - paginatedTasks.length);
  const currentSortLabel =
    sortOption === 'default'
      ? DEFAULT_TAB_SORT_LABEL[tab]
      : SORT_OPTION_LABELS[sortOption];

  const selectedCustomerName =
    customerFilter !== 'all'
      ? tabCustomerOptions.find((c) => c.id === customerFilter)?.name || 'Cliente'
      : '';
  const selectedTechName =
    techFilter === 'unassigned'
      ? 'Sin asignar'
      : techFilter !== 'all'
      ? technicians.find((t) => t.id === techFilter)?.full_name || 'Técnico'
      : '';

  // Chips de filtros activos removibles individualmente
  const activeFilterChips: Array<{ id: string; label: string; onRemove: () => void }> = [];
  if (kpiPreset) {
    activeFilterChips.push({
      id: 'kpi',
      label: KPI_PRESET_LABELS[kpiPreset],
      onRemove: () => {
        setKpiPreset(null);
        resetPaginationAndSelection();
      },
    });
  }
  if (effectiveTypeFilter !== 'all') {
    activeFilterChips.push({
      id: 'type',
      label: `Tipo: ${getTaskTypeLabel(effectiveTypeFilter, effectiveScope)}`,
      onRemove: () => {
        setTypeFilter('all');
        resetPaginationAndSelection();
      },
    });
  }
  if (tab === 'open' && statusFilter !== 'all') {
    activeFilterChips.push({
      id: 'status',
      label: `Estado: ${TASK_STATUS_META[statusFilter].label}`,
      onRemove: () => {
        setStatusFilter('all');
        resetPaginationAndSelection();
      },
    });
  }
  if (tab === 'open' && staleOnly) {
    activeFilterChips.push({
      id: 'stale',
      label: `Sin movimiento (≥ ${DEFAULT_STALE_TASK_DAYS} días L–V)`,
      onRemove: () => {
        setStaleOnly(false);
        resetPaginationAndSelection();
      },
    });
  }
  if (tab === 'open' && slaFilter !== 'all') {
    activeFilterChips.push({
      id: 'sla',
      label: SLA_FILTER_LABELS[slaFilter],
      onRemove: () => {
        setSlaFilter('all');
        resetPaginationAndSelection();
      },
    });
  }
  if (priorityFilter !== 'all') {
    activeFilterChips.push({
      id: 'priority',
      label: `Prioridad: ${TASK_PRIORITY_META[priorityFilter].label}`,
      onRemove: () => {
        setPriorityFilter('all');
        resetPaginationAndSelection();
      },
    });
  }
  if (customerFilter !== 'all') {
    activeFilterChips.push({
      id: 'customer',
      label: `Cliente: ${selectedCustomerName}`,
      onRemove: () => {
        setCustomerFilter('all');
        resetPaginationAndSelection();
      },
    });
  }
  if (isCoord && techFilter !== 'all') {
    activeFilterChips.push({
      id: 'tech',
      label: `Técnico: ${selectedTechName}`,
      onRemove: () => {
        setTechFilter('all');
        resetPaginationAndSelection();
      },
    });
  }
  if (dateFrom || dateTo) {
    activeFilterChips.push({
      id: 'dates',
      label: `${TAB_DATE_LABEL[tab]}: ${dateFrom || '...'} → ${dateTo || '...'}`,
      onRemove: () => {
        setDateFrom('');
        setDateTo('');
        resetPaginationAndSelection();
      },
    });
  }
  if (sortOption !== 'default') {
    activeFilterChips.push({
      id: 'sort',
      label: `Orden: ${SORT_OPTION_LABELS[sortOption]}`,
      onRemove: () => {
        setSortOption('default');
        resetPaginationAndSelection();
      },
    });
  }
  if (search.trim()) {
    activeFilterChips.push({
      id: 'search',
      label: `Búsqueda: "${search.trim()}"`,
      onRemove: () => {
        setSearch('');
        resetPaginationAndSelection();
      },
    });
  }

  const handleDownloadTasksPdf = async () => {
    setExportingPdf(true);
    try {
      const { downloadTasksPDF } = await import('@/lib/tasks-pdf-generator');
      await downloadTasksPDF({
        tasks: scopedTasks,
        viewer: profile,
        departmentScope: effectiveScope,
      });
    } catch (err) {
      setFeedbackBanner(
        err instanceof Error ? err.message : 'No se pudo generar el PDF de partes abiertos.'
      );
      setTimeout(() => setFeedbackBanner(null), 4000);
    } finally {
      setExportingPdf(false);
    }
  };

  const toggleMobileDensity = () => {
    const next = mobileDensity === 'compact' ? 'detailed' : 'compact';
    setMobileDensity(next);
    setMobileMenuOpen(false);
    try {
      localStorage.setItem(MOBILE_DENSITY_KEY, next);
    } catch {
      // Silencioso
    }
  };

  const mobileFilterCount =
    advancedFilterCount +
    (typeFilter !== 'all' ? 1 : 0) +
    (tab === 'open' && statusFilter !== 'all' ? 1 : 0) +
    (kpiPreset ? 1 : 0);

  return (
    <div className="p-3 sm:p-6 space-y-3 sm:space-y-4">
      {feedbackBanner && (
        <div className="p-3 bg-navy text-white text-xs font-bold border-l-4 border-magenta shadow-card">
          {feedbackBanner}
        </div>
      )}

      {/* Cabecera */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-bold text-charcoal truncate">
            {isCoord ? 'Todas las Tareas' : 'Mis Tareas'}
          </h1>
          <p className="text-[11px] sm:text-xs text-mid-grey mt-0.5 truncate">
            {filteredTasks.length} parte{filteredTasks.length === 1 ? '' : 's'} mostrado
            {filteredTasks.length === 1 ? '' : 's'} ·{' '}
            {isCoord
              ? `Ámbito: ${getScopeDisplayLabel(effectiveScope)}`
              : `Solo mis partes asignados (${getScopeDisplayLabel(effectiveScope)})`}
          </p>
        </div>

        {/* Acciones compactas móvil (⋮ + Nueva) */}
        <div className="flex sm:hidden items-center gap-1.5 relative flex-shrink-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label="Más acciones de tareas"
            aria-expanded={mobileMenuOpen}
            className="relative z-50 w-9 h-9 rounded-lg bg-white border border-border text-charcoal flex items-center justify-center hover:bg-off-white"
          >
            <MoreVertical size={17} />
          </button>
          <Link href="/tasks/new">
            <Button variant="accent" size="sm" className="rounded-lg">
              <Plus size={15} /> Nueva
            </Button>
          </Link>

          {mobileMenuOpen && (
            <div
              className="fixed inset-0 z-40"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
          )}
          {mobileMenuOpen && (
            <div className="absolute right-0 top-11 z-50 w-56 bg-white border border-border rounded-xl shadow-elevated py-1.5 text-xs">
              <button
                type="button"
                disabled={exportingPdf}
                onClick={() => {
                  setMobileMenuOpen(false);
                  void handleDownloadTasksPdf();
                }}
                className="w-full text-left px-3.5 py-2.5 hover:bg-off-white font-bold text-navy flex items-center gap-2 disabled:opacity-50"
              >
                <FileDown size={14} className="text-magenta" />
                {isCoord ? 'Todas las Tareas PDF' : 'Mis Tareas PDF'}
              </button>
              {isCoord && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    exportTasksCsv(filteredTasks);
                  }}
                  className="w-full text-left px-3.5 py-2.5 hover:bg-off-white font-semibold text-charcoal flex items-center gap-2"
                >
                  <Download size={14} className="text-navy" /> Exportar CSV
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setSavingPreset((prev) => !prev);
                }}
                className="w-full text-left px-3.5 py-2.5 hover:bg-off-white font-semibold text-charcoal flex items-center gap-2"
              >
                <BookmarkPlus size={14} className="text-navy" /> Guardar vista actual
              </button>
              {canBulkAct && paginatedTasks.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    toggleSelectVisible();
                  }}
                  className="w-full text-left px-3.5 py-2.5 hover:bg-off-white font-semibold text-charcoal flex items-center gap-2"
                >
                  <CheckSquare size={14} className="text-magenta" />
                  {paginatedTasks.every((t) => selectedIds.has(t.id))
                    ? 'Deseleccionar lote'
                    : 'Seleccionar lote'}
                </button>
              )}
              <div className="my-1 border-t border-border/60" />
              <button
                type="button"
                onClick={toggleMobileDensity}
                className="w-full text-left px-3.5 py-2.5 hover:bg-off-white font-semibold text-petrol flex items-center gap-2"
              >
                <SlidersHorizontal size={14} />
                {mobileDensity === 'compact'
                  ? 'Cambiar a vista detallada'
                  : 'Cambiar a vista compacta'}
              </button>
            </div>
          )}
        </div>

        {/* Acciones completas escritorio */}
        <div className="hidden sm:flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            isLoading={exportingPdf}
            onClick={handleDownloadTasksPdf}
          >
            <FileDown size={15} /> {isCoord ? 'Todas las Tareas PDF' : 'Mis Tareas PDF'}
          </Button>
          {isCoord && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => exportTasksCsv(filteredTasks)}
            >
              <Download size={15} /> CSV
            </Button>
          )}
          <Link href="/tasks/new">
            <Button variant="accent" size="sm">
              <Plus size={16} /> Nueva Tarea
            </Button>
          </Link>
        </div>
      </div>

      {/* Etiquetas principales: Abiertas, Cerradas, Canceladas y Papelera */}
      <div className="flex items-center justify-between gap-2 border-b border-border pb-2 overflow-x-auto no-scrollbar">
        <div className="flex gap-2" role="tablist" aria-label="Categorías de partes">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'open'}
            onClick={() => handleSwitchTab('open')}
            className={`px-3 py-2 text-xs font-bold uppercase tracking-wider transition-colors whitespace-nowrap rounded-xs ${
              tab === 'open'
                ? 'bg-navy text-white'
                : 'bg-white text-mid-grey border border-border hover:text-navy'
            }`}
          >
            Abiertas ({partitioned.open.length})
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === 'closed'}
            onClick={() => handleSwitchTab('closed')}
            className={`px-3 py-2 text-xs font-bold uppercase tracking-wider transition-colors whitespace-nowrap inline-flex items-center gap-1.5 rounded-xs ${
              tab === 'closed'
                ? 'bg-success text-white'
                : 'bg-white text-mid-grey border border-border hover:text-success'
            }`}
          >
            <CheckCircle2 size={13} /> Tareas Cerradas ({partitioned.closed.length})
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === 'cancelled'}
            onClick={() => handleSwitchTab('cancelled')}
            className={`px-3 py-2 text-xs font-bold uppercase tracking-wider transition-colors whitespace-nowrap inline-flex items-center gap-1.5 rounded-xs ${
              tab === 'cancelled'
                ? 'bg-dark-grey text-white'
                : 'bg-white text-mid-grey border border-border hover:text-charcoal'
            }`}
          >
            <XCircle size={13} /> Canceladas ({partitioned.cancelled.length})
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === 'trash'}
            onClick={() => handleSwitchTab('trash')}
            className={`px-3 py-2 text-xs font-bold uppercase tracking-wider transition-colors whitespace-nowrap inline-flex items-center gap-1.5 rounded-xs ${
              tab === 'trash'
                ? 'bg-danger text-white'
                : 'bg-white text-mid-grey border border-border hover:text-danger'
            }`}
          >
            <Trash2 size={13} /> Papelera ({partitioned.trash.length})
          </button>
        </div>

        <div className="hidden md:flex items-center gap-1 bg-white border border-border p-1">
          <button
            type="button"
            onClick={() => setViewMode('cards')}
            className={`p-1.5 ${viewMode === 'cards' ? 'bg-navy text-white' : 'text-mid-grey'}`}
            aria-label="Vista tarjetas"
          >
            <LayoutGrid size={16} />
          </button>
          <button
            type="button"
            onClick={() => setViewMode('table')}
            className={`p-1.5 ${viewMode === 'table' ? 'bg-navy text-white' : 'text-mid-grey'}`}
            aria-label="Vista tabla"
          >
            <TableIcon size={16} />
          </button>
        </div>
      </div>

      {/* Buscador + Botón Filtros + Guardar vista + Selección lote */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search
            size={17}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-mid-grey"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setVisibleCount(PAGE_SIZE);
            }}
            placeholder="Buscar código, cliente, equipo, S/N, ciudad..."
            className="w-full pl-10 pr-9 py-2.5 bg-white border border-border rounded-lg sm:rounded-none text-sm text-charcoal focus:outline-none focus:ring-2 focus:ring-navy"
          />
          {search && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setVisibleCount(PAGE_SIZE);
              }}
              aria-label="Limpiar búsqueda"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-mid-grey hover:text-charcoal"
            >
              <X size={15} />
            </button>
          )}
        </div>

        {/* Botón Filtros móvil -> Bottom Sheet */}
        <button
          type="button"
          onClick={() => setMobileFilterSheetOpen(true)}
          className={`sm:hidden px-3.5 py-2.5 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 min-h-[44px] flex-shrink-0 ${
            mobileFilterCount > 0
              ? 'bg-navy text-white border-navy'
              : 'bg-white text-navy border-border'
          }`}
        >
          <Filter size={15} />
          <span>Filtros</span>
          {mobileFilterCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-magenta text-white text-[10px] leading-none">
              {mobileFilterCount}
            </span>
          )}
        </button>

        {/* Botones escritorio */}
        <button
          type="button"
          onClick={() => setShowFilters(!showFilters)}
          className={`hidden sm:inline-flex px-4 py-2.5 border text-xs font-bold uppercase tracking-wider items-center gap-1.5 min-h-[44px] ${
            showFilters || advancedFilterCount > 0
              ? 'bg-navy text-white border-navy'
              : 'bg-white text-charcoal border-border'
          }`}
        >
          <Filter size={15} /> Filtros{advancedFilterCount > 0 ? ` (${advancedFilterCount})` : ''}
        </button>

        <button
          type="button"
          onClick={() => setSavingPreset(!savingPreset)}
          className="hidden sm:inline-flex px-3 py-2.5 border border-border bg-white text-xs font-bold text-navy items-center gap-1.5 min-h-[44px] hover:bg-off-white"
          title="Guardar filtro actual como favorito"
        >
          <BookmarkPlus size={15} /> Guardar vista
        </button>

        {canBulkAct && paginatedTasks.length > 0 && (
          <button
            type="button"
            onClick={toggleSelectVisible}
            className="hidden sm:inline-flex px-3 py-2.5 border border-border bg-white text-xs font-bold text-charcoal items-center gap-1.5 min-h-[44px] hover:bg-off-white"
          >
            <CheckSquare size={15} className="text-magenta" />
            {paginatedTasks.every((t) => selectedIds.has(t.id))
              ? 'Deseleccionar'
              : 'Seleccionar lote'}
          </button>
        )}
      </div>

      {/* Chips rápidos en 1 clic: visibles solo en escritorio (en móvil van en el Bottom Sheet) */}
      <div className="hidden sm:flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            setTypeFilter('all');
            resetPaginationAndSelection();
          }}
          className={`px-2.5 py-1.5 text-xs font-bold rounded-full border transition-colors ${
            typeFilter === 'all'
              ? 'bg-navy text-white border-navy'
              : 'bg-white text-dark-grey border-border hover:border-navy'
          }`}
        >
          Todos
        </button>
        {visibleTaskTypes.map((key) => {
          const active = effectiveTypeFilter === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => {
                setTypeFilter(active ? 'all' : key);
                resetPaginationAndSelection();
              }}
              className={`px-2.5 py-1.5 text-xs font-bold rounded-full border transition-colors ${
                active
                  ? 'bg-navy text-white border-navy'
                  : 'bg-white text-dark-grey border-border hover:border-navy'
              }`}
            >
              {getTaskTypeShortLabel(key, effectiveScope)}
            </button>
          );
        })}

        {tab === 'open' && (
          <>
            <span className="hidden sm:inline-block h-4 w-px bg-border mx-1" aria-hidden="true" />
            <button
              type="button"
              onClick={() => {
                setKpiPreset(null);
                setStatusFilter(statusFilter === 'pending' ? 'all' : 'pending');
                resetPaginationAndSelection();
              }}
              className={`px-2.5 py-1.5 text-xs font-bold rounded-full border transition-colors ${
                statusFilter === 'pending'
                  ? 'bg-charcoal text-white border-charcoal'
                  : 'bg-white text-dark-grey border-border hover:border-charcoal'
              }`}
            >
              Pendiente ({openQuickCounts.pending})
            </button>
            <button
              type="button"
              onClick={() => {
                setKpiPreset(null);
                setStatusFilter(statusFilter === 'in_progress' ? 'all' : 'in_progress');
                resetPaginationAndSelection();
              }}
              className={`px-2.5 py-1.5 text-xs font-bold rounded-full border transition-colors ${
                statusFilter === 'in_progress'
                  ? 'bg-petrol text-white border-petrol'
                  : 'bg-white text-petrol border-border hover:border-petrol'
              }`}
            >
              En Proceso ({openQuickCounts.inProgress})
            </button>
            <button
              type="button"
              onClick={() => {
                setKpiPreset((prev) => (prev === 'urgent_high' ? null : 'urgent_high'));
                resetPaginationAndSelection();
              }}
              className={`px-2.5 py-1.5 text-xs font-bold rounded-full border transition-colors ${
                kpiPreset === 'urgent_high'
                  ? 'bg-magenta text-white border-magenta'
                  : 'bg-white text-magenta border-border hover:border-magenta'
              }`}
            >
              Urgente / Alta ({openQuickCounts.urgentHigh})
            </button>
            <button
              type="button"
              onClick={() => {
                setKpiPreset(null);
                setSlaFilter(slaFilter === 'overdue' ? 'all' : 'overdue');
                resetPaginationAndSelection();
              }}
              className={`px-2.5 py-1.5 text-xs font-bold rounded-full border transition-colors ${
                slaFilter === 'overdue'
                  ? 'bg-danger text-white border-danger'
                  : 'bg-white text-danger border-border hover:border-danger'
              }`}
            >
              SLA Vencido ({openQuickCounts.overdue})
            </button>
            {openQuickCounts.stale > 0 && (
              <button
                type="button"
                onClick={() => {
                  setStaleOnly((prev) => !prev);
                  resetPaginationAndSelection();
                }}
                title={`Partes con ≥ ${DEFAULT_STALE_TASK_DAYS} días laborables (lunes a viernes) sin actividad`}
                className={`px-2.5 py-1.5 text-xs font-bold rounded-full border transition-colors ${
                  staleOnly
                    ? 'bg-amber-600 text-white border-amber-600'
                    : 'bg-white text-amber-800 border-amber-300 hover:border-amber-500'
                }`}
              >
                Estancados ≥{DEFAULT_STALE_TASK_DAYS}d ({openQuickCounts.stale})
              </button>
            )}
          </>
        )}
      </div>

      {/* Barra de acciones en lote */}
      {canBulkAct && selectedIds.size > 0 && (
        <div className="bg-navy text-white rounded-md p-3.5 shadow-card flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-bold">
            <CheckSquare size={16} className="text-magenta" />
            <span>
              {selectedIds.size} parte{selectedIds.size === 1 ? '' : 's'} seleccionado
              {selectedIds.size === 1 ? '' : 's'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={bulkTech}
              disabled={selectedTaskDepartments.size > 1}
              onChange={(e) => setBulkTech(e.target.value)}
              className="px-2.5 py-1.5 bg-white text-charcoal text-xs font-semibold rounded-xs disabled:opacity-60"
              aria-label="Reasignar técnico en lote"
            >
              <option value="">
                {selectedTaskDepartments.size > 1
                  ? 'Selecciona solo un departamento para reasignar'
                  : 'Reasignar técnico...'}
              </option>
              {bulkTechnicians.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.full_name}
                </option>
              ))}
            </select>

            <select
              value={bulkPriority}
              onChange={(e) => setBulkPriority(e.target.value as TaskPriority | '')}
              className="px-2.5 py-1.5 bg-white text-charcoal text-xs font-semibold rounded-xs"
              aria-label="Cambiar prioridad en lote"
            >
              <option value="">Cambiar prioridad...</option>
              {Object.entries(TASK_PRIORITY_META).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>

            <Button
              type="button"
              size="sm"
              variant="accent"
              isLoading={applyingBulk}
              disabled={bulkTech === '' && bulkPriority === ''}
              onClick={handleApplyBulk}
            >
              Aplicar lote
            </Button>

            <button
              type="button"
              onClick={() =>
                exportTasksCsv(
                  filteredTasks.filter((t) => selectedIds.has(t.id)),
                  '_seleccion'
                )
              }
              className="px-2.5 py-1.5 bg-white/15 hover:bg-white/25 text-xs font-bold rounded-xs inline-flex items-center gap-1"
            >
              <Download size={13} /> CSV selección
            </button>

            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="p-1.5 text-white/80 hover:text-white"
              aria-label="Limpiar selección"
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      {/* Formulario rápido guardar filtro favorito */}
      {savingPreset && (
        <form
          onSubmit={handleSavePreset}
          className="bg-white border border-border rounded-sm p-3 flex flex-wrap items-center gap-2"
        >
          <input
            type="text"
            required
            value={presetName}
            onChange={(e) => setPresetName(e.target.value)}
            placeholder="Nombre del filtro favorito (ej. Urgentes Madrid)..."
            className="flex-1 min-w-[200px] px-3 py-2 bg-bg-input border border-border text-xs text-charcoal"
          />
          <Button type="submit" size="sm" variant="primary">
            Guardar favorito
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setSavingPreset(false)}>
            Cancelar
          </Button>
        </form>
      )}

      {/* Panel de filtros avanzados desplegable */}
      {showFilters && (
        <div className="bg-white rounded-md shadow-card p-4 border border-border space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label
                htmlFor="filter-priority"
                className="block text-[11px] font-bold uppercase text-mid-grey mb-1"
              >
                Prioridad
              </label>
              <select
                id="filter-priority"
                value={priorityFilter}
                onChange={(e) => {
                  setPriorityFilter(e.target.value as TaskPriority | 'all');
                  resetPaginationAndSelection();
                }}
                className="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
              >
                <option value="all">Todas las prioridades</option>
                {Object.entries(TASK_PRIORITY_META).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="filter-customer"
                className="block text-[11px] font-bold uppercase text-mid-grey mb-1"
              >
                Cliente
              </label>
              <select
                id="filter-customer"
                value={customerFilter}
                onChange={(e) => {
                  setCustomerFilter(e.target.value);
                  resetPaginationAndSelection();
                }}
                className="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
              >
                <option value="all">Todos los clientes ({tabCustomerOptions.length})</option>
                {tabCustomerOptions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            {tab === 'open' && (
              <div>
                <label
                  htmlFor="filter-sla"
                  className="block text-[11px] font-bold uppercase text-mid-grey mb-1"
                >
                  Estado SLA
                </label>
                <select
                  id="filter-sla"
                  value={slaFilter}
                  onChange={(e) => {
                    setSlaFilter(e.target.value as TaskSlaFilter);
                    resetPaginationAndSelection();
                  }}
                  className="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
                >
                  <option value="all">Todos los SLA</option>
                  <option value="overdue">Vencidos</option>
                  <option value="due_today">Vencen hoy</option>
                  <option value="on_track">En plazo</option>
                  <option value="none">Sin fecha SLA</option>
                </select>
              </div>
            )}

            {isCoord && (
              <div>
                <label
                  htmlFor="filter-technician"
                  className="block text-[11px] font-bold uppercase text-mid-grey mb-1"
                >
                  Técnico asignado
                </label>
                <select
                  id="filter-technician"
                  value={techFilter}
                  onChange={(e) => {
                    setTechFilter(e.target.value);
                    resetPaginationAndSelection();
                  }}
                  className="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
                >
                  <option value="all">Todos los técnicos</option>
                  {technicians.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.full_name}
                    </option>
                  ))}
                  {hasLegacyUnassignedInTab && (
                    <option value="unassigned">Sin asignar (legado)</option>
                  )}
                </select>
              </div>
            )}

            <div>
              <label
                htmlFor="filter-sort"
                className="block text-[11px] font-bold uppercase text-mid-grey mb-1"
              >
                Ordenación
              </label>
              <select
                id="filter-sort"
                value={sortOption}
                onChange={(e) => {
                  setSortOption(e.target.value as TaskSortOption);
                  resetPaginationAndSelection();
                }}
                className="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
              >
                <option value="default">
                  Predeterminado ({DEFAULT_TAB_SORT_LABEL[tab]})
                </option>
                {tab === 'open' && (
                  <>
                    <option value="priority_oldest">Prioridad → Más antigua</option>
                    <option value="oldest_created">Apertura: más antigua primero</option>
                    <option value="newest_created">Apertura: más reciente primero</option>
                  </>
                )}
                {tab === 'closed' && (
                  <>
                    <option value="newest_closed">Cierre más reciente primero</option>
                    <option value="newest_created">Apertura: más reciente primero</option>
                    <option value="oldest_created">Apertura: más antigua primero</option>
                  </>
                )}
                {tab === 'cancelled' && (
                  <>
                    <option value="newest_updated">Cancelación más reciente primero</option>
                    <option value="newest_created">Apertura: más reciente primero</option>
                    <option value="oldest_created">Apertura: más antigua primero</option>
                  </>
                )}
                {tab === 'trash' && (
                  <>
                    <option value="newest_deleted">Eliminación más reciente primero</option>
                    <option value="newest_created">Apertura: más reciente primero</option>
                    <option value="oldest_created">Apertura: más antigua primero</option>
                  </>
                )}
              </select>
            </div>
          </div>

          {/* Rango de fechas contextual + atajos */}
          <div className="pt-3 border-t border-border/70 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div className="space-y-1.5">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase text-mid-grey">
                <Calendar size={12} /> {TAB_DATE_LABEL[tab]} — Atajos rápidos
              </span>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: 'today', label: 'Hoy' },
                    { id: '7d', label: 'Últimos 7 días' },
                    { id: '30d', label: 'Últimos 30 días' },
                    { id: 'month', label: 'Este mes' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyDatePreset(p.id)}
                    className="px-2.5 py-1 text-xs font-semibold bg-off-white border border-border text-charcoal hover:border-navy rounded-xs"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:w-80">
              <div>
                <label className="block text-[11px] font-bold uppercase text-mid-grey mb-1">
                  Desde
                </label>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => {
                    setDateFrom(e.target.value);
                    resetPaginationAndSelection();
                  }}
                  className="w-full px-2 py-2 bg-bg-input border border-border text-xs text-charcoal"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-mid-grey mb-1">
                  Hasta
                </label>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => {
                    setDateTo(e.target.value);
                    resetPaginationAndSelection();
                  }}
                  className="w-full px-2 py-2 bg-bg-input border border-border text-xs text-charcoal"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Barra informativa de orden activo + chips removibles + favoritos */}
      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
        <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 bg-navy/5 border border-navy/20 text-navy text-xs font-bold rounded-full">
          <ArrowUpDown size={12} /> Orden: {currentSortLabel}
        </span>

        {activeFilterChips.map((chip) => (
          <span
            key={chip.id}
            className="inline-flex items-center gap-1 px-2.5 py-1 bg-magenta/10 border border-magenta/30 text-magenta text-xs font-bold rounded-full"
          >
            {chip.label}
            <button
              type="button"
              onClick={chip.onRemove}
              className="hover:text-charcoal"
              aria-label={`Quitar filtro ${chip.label}`}
            >
              <X size={12} />
            </button>
          </span>
        ))}

        {presets.map((p) => (
          <span
            key={p.id}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-border rounded-full text-xs font-semibold text-charcoal"
          >
            <button
              type="button"
              onClick={() => applyPreset(p)}
              className="hover:text-magenta font-bold"
            >
              ★ {p.name}
            </button>
            <button
              type="button"
              onClick={() => removePreset(p.id)}
              className="text-mid-grey hover:text-danger"
              aria-label={`Eliminar favorito ${p.name}`}
            >
              <X size={12} />
            </button>
          </span>
        ))}

        {hasActiveFilterCriteria && (
          <button
            type="button"
            onClick={clearFilters}
            className="text-xs font-bold text-magenta hover:underline px-2 py-1"
          >
            Limpiar filtros
          </button>
        )}
      </div>

      {tab === 'trash' && (
        <div className="p-3 bg-danger/10 border-l-4 border-danger text-xs text-charcoal flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-2">
            <AlertTriangle size={16} className="text-danger flex-shrink-0 mt-0.5" />
            <div>
              <strong>Papelera de partes eliminados:</strong> Los partes permanecen en la papelera
              durante <strong>{TRASH_RETENTION_DAYS} días naturales</strong> conservando su
              historial completo para poder restaurarlos. Pasados {TRASH_RETENTION_DAYS} días sin
              restaurarse, se eliminan automáticamente de forma definitiva junto con sus adjuntos y
              firmas.
            </div>
          </div>
          {isAdmin && expiredTrashCount > 0 && (
            <Button
              type="button"
              size="sm"
              variant="danger"
              onClick={() => setConfirmPurgeModalOpen(true)}
              className="flex-shrink-0 w-full sm:w-auto"
            >
              <Trash2 size={14} /> Purgar vencidos ({expiredTrashCount})
            </Button>
          )}
        </div>
      )}

      {/* Resultados */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-44 bg-white rounded-md animate-pulse shadow-card" />
          ))}
        </div>
      ) : filteredTasks.length === 0 ? (
        <div className="bg-white rounded-md p-8 text-center shadow-card">
          <p className="font-bold text-charcoal">
            {tab === 'trash'
              ? 'La papelera está vacía'
              : tab === 'closed'
              ? 'No hay tareas cerradas con estos filtros'
              : tab === 'cancelled'
              ? 'No hay tareas canceladas con estos filtros'
              : 'No se encontraron partes abiertos'}
          </p>
          <p className="text-sm text-mid-grey mt-1">
            {tab === 'trash'
              ? 'No hay ningún parte eliminado en este momento.'
              : 'Prueba a limpiar los filtros o cambiar de pestaña.'}
          </p>
        </div>
      ) : viewMode === 'table' ? (
        <div className="bg-white rounded-md shadow-card overflow-x-auto border border-border/60">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-navy text-white text-xs uppercase tracking-wider">
                {canBulkAct && (
                  <th className="p-3 w-10">
                    <input
                      type="checkbox"
                      checked={
                        paginatedTasks.length > 0 &&
                        paginatedTasks.every((t) => selectedIds.has(t.id))
                      }
                      onChange={toggleSelectVisible}
                      aria-label="Seleccionar todos los partes visibles"
                      className="accent-magenta"
                    />
                  </th>
                )}
                <th className="p-3">Código / Tipo</th>
                <th className="p-3">Cliente</th>
                <th className="p-3">Equipo</th>
                <th className="p-3">Estado</th>
                <th className="p-3">Prioridad / SLA</th>
                <th className="p-3">{tab === 'trash' ? 'Eliminado por' : 'Técnico'}</th>
                <th className="p-3">
                  {tab === 'trash'
                    ? 'Acción'
                    : tab === 'closed'
                    ? 'Cierre'
                    : tab === 'cancelled'
                    ? 'Cancelación'
                    : 'Apertura'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-sm">
              {paginatedTasks.map((t) => {
                const sla = getSlaStatus(t);
                const isSelected = selectedIds.has(t.id);
                const refDate = getTaskTabReferenceDate(t, tab);
                const formattedRefDate = new Date(refDate).toLocaleDateString('es-ES');
                const openStatus = isOpenTask(t);
                const trashExp = tab === 'trash' ? getTrashExpirationInfo(t.deleted_at) : null;
                return (
                  <tr
                    key={t.id}
                    className={`hover:bg-off-white transition-colors ${
                      isSelected ? 'bg-navy/5' : ''
                    }`}
                  >
                    {canBulkAct && (
                      <td className="p-3">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelect(t.id)}
                          aria-label={`Seleccionar parte ${t.code}`}
                          className="accent-magenta"
                        />
                      </td>
                    )}
                    <td className="p-3 font-bold text-navy">
                      <div className="flex flex-col gap-1 items-start">
                        <Link href={`/tasks/${t.id}`} className="hover:underline">
                          {t.code}
                        </Link>
                        <TaskTypeBadge
                          taskType={resolveTaskType(t)}
                          department={t.department}
                        />
                      </div>
                    </td>
                    <td className="p-3 font-semibold text-charcoal">{t.customer?.name}</td>
                    <td className="p-3 text-dark-grey">
                      {resolveTaskType(t) === 'installation'
                        ? formatInstallationProductsSummary(
                            getEffectiveInstallationProducts(t)
                          ) || '—'
                        : t.equipment_ref || '—'}
                    </td>
                    <td className="p-3">
                      <StatusBadge status={t.status} />
                    </td>
                    <td className="p-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <PriorityBadge priority={t.priority} />
                        {openStatus && sla && (
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded-xs ${sla.badgeClass}`}
                          >
                            {sla.shortLabel}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-3 text-dark-grey text-xs">
                      {tab === 'trash' ? (
                        <div>
                          <span className="font-bold text-danger block">
                            {t.deleter?.full_name || 'Usuario'}
                          </span>
                          <span className="text-mid-grey block">
                            {t.deleted_at ? new Date(t.deleted_at).toLocaleString('es-ES') : ''}
                          </span>
                          {trashExp && (
                            <span
                              className={`inline-flex items-center gap-1 mt-1 px-1.5 py-0.5 rounded-xs text-[10px] font-bold border ${
                                trashExp.isExpired
                                  ? 'bg-danger/10 text-danger border-danger/30'
                                  : trashExp.isUrgent
                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                    : 'bg-off-white text-dark-grey border-border'
                              }`}
                            >
                              <Clock size={10} />
                              {trashExp.label}
                            </span>
                          )}
                          {t.deletion_reason && (
                            <span className="block text-[11px] italic text-dark-grey mt-0.5">
                              &ldquo;{t.deletion_reason}&rdquo;
                            </span>
                          )}
                        </div>
                      ) : (
                        t.assignee?.full_name || 'Sin asignar'
                      )}
                    </td>
                    <td className="p-3 text-xs text-mid-grey">
                      {tab === 'trash' ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          isLoading={restoringId === t.id}
                          onClick={() => handleRestore(t.id, t.code)}
                        >
                          <RotateCcw size={14} /> Restaurar
                        </Button>
                      ) : tab === 'open' ? (
                        <div>
                          <span className="font-semibold text-charcoal block">
                            {formatRelativeAge(t.created_at)}
                          </span>
                          <span>{formattedRefDate}</span>
                        </div>
                      ) : (
                        formattedRefDate
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
          {paginatedTasks.map((t) => {
            const trashExp = tab === 'trash' ? getTrashExpirationInfo(t.deleted_at) : null;
            return tab === 'trash' ? (
              <TaskCard
                key={t.id}
                task={t}
                dateContext="trash"
                compactMobile={mobileDensity === 'compact'}
                showDepartment={showDepartmentBadge}
                footer={
                  <div className="bg-danger/[0.06] border-t border-danger/20 px-4 py-2.5 flex flex-col items-center text-center gap-2 text-xs">
                    <div className="min-w-0 max-w-full">
                      <p className="text-[11px] font-bold text-danger tabular-nums">
                        Eliminado por {t.deleter?.full_name || 'Usuario'}
                        {t.deleted_at
                          ? ` · ${new Date(t.deleted_at).toLocaleString('es-ES')}`
                          : ''}
                      </p>
                      {trashExp && (
                        <div className="mt-1 flex justify-center">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-xs text-[10px] font-bold border ${
                              trashExp.isExpired
                                ? 'bg-danger/10 text-danger border-danger/30'
                                : trashExp.isUrgent
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-white/90 text-dark-grey border-border'
                            }`}
                          >
                            <Clock size={10} />
                            {trashExp.label}
                          </span>
                        </div>
                      )}
                      {t.deletion_reason && (
                        <p className="text-[11px] text-dark-grey italic truncate mt-0.5">
                          Motivo: {t.deletion_reason}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={restoringId === t.id}
                      onClick={() => handleRestore(t.id, t.code)}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-navy bg-white/90 hover:bg-navy hover:text-white border border-navy/35 transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <RotateCcw
                        size={12}
                        className={restoringId === t.id ? 'animate-spin' : ''}
                      />
                      {restoringId === t.id ? 'Restaurando...' : 'Restaurar'}
                    </button>
                  </div>
                }
              />
            ) : (
              <TaskCard
                key={t.id}
                task={t}
                dateContext={tab}
                compactMobile={mobileDensity === 'compact'}
                showDepartment={showDepartmentBadge}
                selectable={canBulkAct}
                selected={selectedIds.has(t.id)}
                onToggleSelect={() => toggleSelect(t.id)}
              />
            );
          })}
        </div>
      )}

      {/* Botón de paginación incremental */}
      {remainingCount > 0 && (
        <div className="pt-2 flex justify-center">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
          >
            Cargar más partes ({remainingCount} restante{remainingCount === 1 ? '' : 's'})
          </Button>
        </div>
      )}

      {/* Bottom Sheet de filtros en móvil */}
      {mobileFilterSheetOpen && (
        <div
          className="sm:hidden fixed inset-0 z-50 bg-charcoal/70 flex items-end"
          onClick={() => setMobileFilterSheetOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Filtros de partes"
        >
          <div
            className="w-full bg-white rounded-t-2xl shadow-elevated max-h-[85dvh] flex flex-col"
            style={{ paddingBottom: 'max(var(--safe-bottom), 16px)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 pt-3 pb-2.5 border-b border-border flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Filter size={16} className="text-magenta" />
                <h2 className="text-sm font-extrabold text-navy uppercase tracking-wide">
                  Filtrar y ordenar
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setMobileFilterSheetOpen(false)}
                className="p-1.5 text-mid-grey hover:text-charcoal"
                aria-label="Cerrar filtros"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-4 text-xs">
              <div>
                <p className="text-[11px] font-bold uppercase text-mid-grey mb-1.5">Tipo de parte</p>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setTypeFilter('all');
                      resetPaginationAndSelection();
                    }}
                    className={`px-3 py-1.5 rounded-full font-bold border ${
                      typeFilter === 'all'
                        ? 'bg-navy text-white border-navy'
                        : 'bg-off-white text-dark-grey border-border'
                    }`}
                  >
                    Todos
                  </button>
                  {visibleTaskTypes.map((key) => {
                    const active = effectiveTypeFilter === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          setTypeFilter(active ? 'all' : key);
                          resetPaginationAndSelection();
                        }}
                        className={`px-3 py-1.5 rounded-full font-bold border ${
                          active
                            ? 'bg-navy text-white border-navy'
                            : 'bg-off-white text-dark-grey border-border'
                        }`}
                      >
                        {getTaskTypeShortLabel(key, effectiveScope)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {tab === 'open' && (
                <div>
                  <p className="text-[11px] font-bold uppercase text-mid-grey mb-1.5">Estado rápido</p>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setKpiPreset(null);
                        setStatusFilter(statusFilter === 'pending' ? 'all' : 'pending');
                        resetPaginationAndSelection();
                      }}
                      className={`px-3 py-1.5 rounded-full font-bold border ${
                        statusFilter === 'pending'
                          ? 'bg-charcoal text-white border-charcoal'
                          : 'bg-off-white text-dark-grey border-border'
                      }`}
                    >
                      Pendiente ({openQuickCounts.pending})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setKpiPreset(null);
                        setStatusFilter(statusFilter === 'in_progress' ? 'all' : 'in_progress');
                        resetPaginationAndSelection();
                      }}
                      className={`px-3 py-1.5 rounded-full font-bold border ${
                        statusFilter === 'in_progress'
                          ? 'bg-petrol text-white border-petrol'
                          : 'bg-off-white text-petrol border-border'
                      }`}
                    >
                      En Proceso ({openQuickCounts.inProgress})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setKpiPreset((prev) => (prev === 'urgent_high' ? null : 'urgent_high'));
                        resetPaginationAndSelection();
                      }}
                      className={`px-3 py-1.5 rounded-full font-bold border ${
                        kpiPreset === 'urgent_high'
                          ? 'bg-magenta text-white border-magenta'
                          : 'bg-off-white text-magenta border-border'
                      }`}
                    >
                      Urgente / Alta ({openQuickCounts.urgentHigh})
                    </button>
                    {openQuickCounts.stale > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setStaleOnly((prev) => !prev);
                          resetPaginationAndSelection();
                        }}
                        title={`Partes con ≥ ${DEFAULT_STALE_TASK_DAYS} días laborables (lunes a viernes) sin actividad`}
                        className={`px-3 py-1.5 rounded-full font-bold border ${
                          staleOnly
                            ? 'bg-amber-600 text-white border-amber-600'
                            : 'bg-amber-50 text-amber-800 border-amber-300'
                        }`}
                      >
                        Estancados ≥{DEFAULT_STALE_TASK_DAYS}d ({openQuickCounts.stale})
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-mid-grey mb-1">
                    Prioridad
                  </label>
                  <select
                    value={priorityFilter}
                    onChange={(e) => {
                      setPriorityFilter(e.target.value as TaskPriority | 'all');
                      resetPaginationAndSelection();
                    }}
                    className="w-full px-2.5 py-2 bg-bg-input border border-border text-sm text-charcoal"
                  >
                    <option value="all">Todas</option>
                    {Object.entries(TASK_PRIORITY_META).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>

                {tab === 'open' && (
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-mid-grey mb-1">
                      Estado SLA
                    </label>
                    <select
                      value={slaFilter}
                      onChange={(e) => {
                        setSlaFilter(e.target.value as TaskSlaFilter);
                        resetPaginationAndSelection();
                      }}
                      className="w-full px-2.5 py-2 bg-bg-input border border-border text-sm text-charcoal"
                    >
                      <option value="all">Todos</option>
                      <option value="overdue">Vencidos</option>
                      <option value="due_today">Vencen hoy</option>
                      <option value="on_track">En plazo</option>
                      <option value="none">Sin fecha SLA</option>
                    </select>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-mid-grey mb-1">
                  Cliente
                </label>
                <select
                  value={customerFilter}
                  onChange={(e) => {
                    setCustomerFilter(e.target.value);
                    resetPaginationAndSelection();
                  }}
                  className="w-full px-2.5 py-2 bg-bg-input border border-border text-sm text-charcoal"
                >
                  <option value="all">Todos ({tabCustomerOptions.length})</option>
                  {tabCustomerOptions.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              {isCoord && (
                <div>
                  <label className="block text-[11px] font-bold uppercase text-mid-grey mb-1">
                    Técnico asignado
                  </label>
                  <select
                    value={techFilter}
                    onChange={(e) => {
                      setTechFilter(e.target.value);
                      resetPaginationAndSelection();
                    }}
                    className="w-full px-2.5 py-2 bg-bg-input border border-border text-sm text-charcoal"
                  >
                    <option value="all">Todos los técnicos</option>
                    {technicians.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.full_name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold uppercase text-mid-grey mb-1">
                  Ordenación
                </label>
                <select
                  value={sortOption}
                  onChange={(e) => {
                    setSortOption(e.target.value as TaskSortOption);
                    resetPaginationAndSelection();
                  }}
                  className="w-full px-2.5 py-2 bg-bg-input border border-border text-sm text-charcoal"
                >
                  <option value="default">
                    Predeterminado ({DEFAULT_TAB_SORT_LABEL[tab]})
                  </option>
                  {tab === 'open' && (
                    <>
                      <option value="priority_oldest">Prioridad → Más antigua</option>
                      <option value="oldest_created">Apertura: más antigua</option>
                      <option value="newest_created">Apertura: más reciente</option>
                    </>
                  )}
                  {tab === 'closed' && (
                    <>
                      <option value="newest_closed">Cierre más reciente</option>
                      <option value="newest_created">Apertura: más reciente</option>
                    </>
                  )}
                  {tab === 'cancelled' && (
                    <option value="newest_updated">Cancelación más reciente</option>
                  )}
                  {tab === 'trash' && (
                    <option value="newest_deleted">Eliminación más reciente</option>
                  )}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-mid-grey mb-1">
                    Desde
                  </label>
                  <input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => {
                      setDateFrom(e.target.value);
                      resetPaginationAndSelection();
                    }}
                    className="w-full px-2 py-2 bg-bg-input border border-border text-xs text-charcoal"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-mid-grey mb-1">
                    Hasta
                  </label>
                  <input
                    type="date"
                    value={dateTo}
                    onChange={(e) => {
                      setDateTo(e.target.value);
                      resetPaginationAndSelection();
                    }}
                    className="w-full px-2 py-2 bg-bg-input border border-border text-xs text-charcoal"
                  />
                </div>
              </div>
            </div>

            <div className="px-4 pt-3 border-t border-border flex items-center gap-2">
              {hasActiveFilterCriteria && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    clearFilters();
                    setMobileFilterSheetOpen(false);
                  }}
                >
                  Limpiar
                </Button>
              )}
              <Button
                type="button"
                variant="primary"
                size="sm"
                className="flex-1"
                onClick={() => setMobileFilterSheetOpen(false)}
              >
                Ver {filteredTasks.length} resultado{filteredTasks.length === 1 ? '' : 's'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {confirmPurgeModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-charcoal/50 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="purge-trash-modal-title"
          onClick={() => {
            if (!purgingExpired) setConfirmPurgeModalOpen(false);
          }}
        >
          <div
            className="w-full max-w-md bg-white border border-border shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-navy text-white px-5 py-3.5 flex items-center justify-between border-b-2 border-magenta">
              <div className="flex items-center gap-2">
                <Trash2 size={18} className="text-magenta" />
                <h2 id="purge-trash-modal-title" className="text-sm font-bold tracking-wide uppercase">
                  Purgar partes vencidos (&gt;{TRASH_RETENTION_DAYS} días)
                </h2>
              </div>
              <button
                type="button"
                disabled={purgingExpired}
                onClick={() => setConfirmPurgeModalOpen(false)}
                className="text-white/80 hover:text-white p-1 disabled:opacity-50 cursor-pointer"
                aria-label="Cerrar"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-3 text-sm text-charcoal">
              <div className="p-3 bg-danger/5 border border-danger/25 border-l-4 border-l-danger text-xs text-charcoal flex items-start gap-2.5">
                <AlertTriangle size={16} className="text-danger flex-shrink-0 mt-0.5" />
                <div>
                  Se van a eliminar de forma <strong>definitiva e irreversible</strong>{' '}
                  <strong>{expiredTrashCount} parte(s)</strong> que llevan más de{' '}
                  {TRASH_RETENTION_DAYS} días naturales en la papelera sin restaurarse.
                </div>
              </div>
              <p className="text-xs text-dark-grey leading-relaxed">
                También se borrarán permanentemente sus archivos adjuntos y firmas digitales del
                almacenamiento (Storage). Esta acción no se puede deshacer.
              </p>
            </div>

            <div className="px-5 py-3.5 bg-off-white border-t border-border flex items-center justify-end gap-2.5">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={purgingExpired}
                onClick={() => setConfirmPurgeModalOpen(false)}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                isLoading={purgingExpired}
                onClick={() => void handlePurgeExpiredTrash()}
              >
                <Trash2 size={14} /> Purgar definitivamente
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
