'use client';

import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Bookmark,
  BookmarkPlus,
  Building2,
  CalendarClock,
  CheckCircle2,
  DatabaseBackup,
  Download,
  ExternalLink,
  FileDown,
  FileSpreadsheet,
  Layers,
  Package,
  Printer,
  RotateCcw,
  Search,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Timer,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { PriorityBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { AdminBackupModal } from '@/components/backup/AdminBackupModal';
import { CustomerCombobox } from '@/components/ui/CustomerCombobox';
import { MobileBottomSheet } from '@/components/ui/MobileBottomSheet';
import { recordClientSecurityEvent } from '@/lib/security-audit';
import type { ReportPdfExportSelection } from '@/components/reports/ReportPdfModal';
import {
  ReportBacklogAgingChart,
  ReportCostByCustomerChart,
  ReportTechPerformanceChart,
  ReportTimelineChart,
} from '@/components/reports/ReportInteractiveCharts';
import { useAuth } from '@/hooks/useAuth';
import { downloadCsv } from '@/lib/csv';
import {
  listCustomers,
  listEquipments,
  listPartsCatalog,
  listProfiles,
  listTasks,
} from '@/lib/data-service';
import {
  filterPartsByDepartmentScope,
  filterProfilesByDepartmentScope,
  filterTasksByDepartmentScope,
  getEffectiveDepartmentScope,
  getScopeDisplayLabel,
  resolveDepartment,
} from '@/lib/departments';
import {
  computeExtendedReportAnalytics,
  computePeriodPresetRange,
  computePreviousPeriodRange,
  type ReportMetricDelta,
  type ReportPeriodPreset,
} from '@/lib/report-analytics-extended';
import { matchesAllTokens } from '@/lib/search-helpers';
import { buildTaskSearchHaystack } from '@/lib/search-helpers';
import { calculateBusinessHours } from '@/lib/task-dates';
import {
  getInstallationVocabulary,
  getTaskTypeLabel,
  getVisibleTaskTypesForScope,
} from '@/lib/task-type-labels';
import { useAppCache } from '@/store/app-cache';
import {
  EQUIPMENT_STATUS_META,
  getTaskStatusLabel,
  normalizeTaskStatus,
  resolveTaskType,
  TASK_PRIORITY_META,
  TASK_STATUS_META,
  type Customer,
  type Equipment,
  type PartCatalogItem,
  type Profile,
  type Task,
  type TaskPriority,
  type TaskStatus,
  type TaskType,
} from '@/types/database';

const ReportPdfModal = dynamic(
  () => import('@/components/reports/ReportPdfModal').then((m) => m.ReportPdfModal),
  { ssr: false }
);

const ReportDrilldownModal = dynamic(
  () => import('@/components/reports/ReportDrilldownModal').then((m) => m.ReportDrilldownModal),
  { ssr: false }
);

type ReportViewTab = 'summary' | 'team' | 'clients_fleet' | 'installations' | 'costs';

interface SavedReportPreset {
  id: string;
  name: string;
  periodPreset: ReportPeriodPreset;
  dateFrom: string;
  dateTo: string;
  typeFilter: TaskType | 'all';
  priorityFilter: TaskPriority | 'all';
  techFilter: string;
  customerFilter: string;
  statusFilter: TaskStatus | 'all';
  cityFilter: string;
  creatorFilter: string;
  activeTab: ReportViewTab;
}

const REPORT_PRESETS_KEY = 'vistasat_report_presets_v1';
const LAST_BACKUP_KEY = 'vistasat_last_backup_at_v1';
const BACKUP_REMINDER_DAYS = 30;

function DeltaPill({ delta }: { delta: ReportMetricDelta }) {
  if (delta.deltaPct === null || delta.trend === 'none') return null;
  const sign = delta.deltaPct > 0 ? '+' : '';
  const colorClass =
    delta.isPositive === true
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : delta.isPositive === false
      ? 'bg-danger/10 text-danger border-danger/25'
      : 'bg-off-white text-mid-grey border-border';

  return (
    <span
      className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-bold rounded-xs border tabular-nums ${colorClass}`}
      title={`Periodo anterior: ${delta.previous}`}
    >
      {delta.trend === 'up' && <ArrowUpRight size={10} />}
      {delta.trend === 'down' && <ArrowDownRight size={10} />}
      {sign}
      {delta.deltaPct}% vs ant.
    </span>
  );
}

export default function ReportsPage() {
  return <ReportsContent />;
}

function ReportsContent() {
  const { profile } = useAuth();
  const cachedTasks = useAppCache((s) => s.tasks);
  const tasksLoadedAt = useAppCache((s) => s.tasksLoadedAt);
  const cachedProfiles = useAppCache((s) => s.profiles);
  const cachedCustomers = useAppCache((s) => s.customers);
  const cachedParts = useAppCache((s) => s.partsCatalog);
  const cachedEquipments = useAppCache((s) => s.equipments);
  const adminDepartmentScope = useAppCache((s) => s.adminDepartmentScope);
  const effectiveScope = getEffectiveDepartmentScope(profile, adminDepartmentScope);
  const instVocab = getInstallationVocabulary(effectiveScope);

  const [tasks, setTasks] = useState<Task[]>(cachedTasks);
  const [profiles, setProfiles] = useState<Profile[]>(cachedProfiles);
  const [customers, setCustomers] = useState<Customer[]>(cachedCustomers);
  const [partsCatalog, setPartsCatalog] = useState<PartCatalogItem[]>(cachedParts);
  const [equipments, setEquipments] = useState<Equipment[]>(cachedEquipments);
  const [loading, setLoading] = useState(!tasksLoadedAt);

  // Navegación por pestañas
  const [activeTab, setActiveTab] = useState<ReportViewTab>('summary');

  // Filtros avanzados
  const [periodPreset, setPeriodPreset] = useState<ReportPeriodPreset>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [typeFilter, setTypeFilter] = useState<TaskType | 'all'>('all');
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority | 'all'>('all');
  const [techFilter, setTechFilter] = useState('all');
  const [customerFilter, setCustomerFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<TaskStatus | 'all'>('all');
  const [cityFilter, setCityFilter] = useState('all');
  const [creatorFilter, setCreatorFilter] = useState('all');
  const [searchText, setSearchText] = useState('');
  const deferredSearch = useDeferredValue(searchText);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [mobileFilterSheetOpen, setMobileFilterSheetOpen] = useState(false);

  // Informes favoritos guardados
  const [presets, setPresets] = useState<SavedReportPreset[]>([]);
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetName, setPresetName] = useState('');

  // Exportaciones y modales
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [showBackupModal, setShowBackupModal] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [exportingXlsx, setExportingXlsx] = useState(false);
  const [backupFeedback, setBackupFeedback] = useState<string | null>(null);
  const [backupNeedsReminder, setBackupNeedsReminder] = useState(false);
  const [drilldownState, setDrilldownState] = useState<{
    title: string;
    subtitle?: string;
    taskIds: string[];
  } | null>(null);

  const profileId = profile?.id;
  const profileRole = profile?.role;
  const profileDepartment = profile?.department ?? null;

  useEffect(() => {
    const t = setTimeout(() => {
      try {
        const raw = localStorage.getItem(REPORT_PRESETS_KEY);
        if (raw) setPresets(JSON.parse(raw) as SavedReportPreset[]);

        if (profileRole === 'admin') {
          const lastBackup = localStorage.getItem(LAST_BACKUP_KEY);
          if (!lastBackup) {
            setBackupNeedsReminder(true);
          } else {
            const ms = Date.parse(lastBackup);
            if (!Number.isFinite(ms) || (Date.now() - ms) / 86_400_000 > BACKUP_REMINDER_DAYS) {
              setBackupNeedsReminder(true);
            }
          }
        }
      } catch {
        // Silencioso
      }
    }, 0);
    return () => clearTimeout(t);
  }, [profileRole]);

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
        const [t, p, c, partsRes, eqRes] = await Promise.all([
          listTasks(viewer, { force: silent }),
          listProfiles({ force: silent }),
          listCustomers({ force: silent }),
          listPartsCatalog({ force: silent }),
          listEquipments({ force: silent }),
        ]);
        setTasks(t);
        setProfiles(p);
        setCustomers(c);
        setPartsCatalog(partsRes.parts);
        setEquipments(eqRes.equipments);
      } finally {
        setLoading(false);
      }
    },
    [profileId, profileRole, profileDepartment]
  );

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const scopedTasks = useMemo(
    () => filterTasksByDepartmentScope(tasks, effectiveScope).filter((t) => !t.deleted_at),
    [tasks, effectiveScope]
  );

  const scopedProfiles = useMemo(
    () => filterProfilesByDepartmentScope(profiles, effectiveScope),
    [profiles, effectiveScope]
  );

  const scopedPartsCatalog = useMemo(
    () => filterPartsByDepartmentScope(partsCatalog, effectiveScope),
    [partsCatalog, effectiveScope]
  );

  const scopedEquipments = useMemo(
    () => (effectiveScope === 'project' ? [] : equipments.filter((e) => !e.deleted_at)),
    [equipments, effectiveScope]
  );

  const availableCities = useMemo(() => {
    const set = new Set<string>();
    for (const t of scopedTasks) {
      const city = t.site_city?.trim() || t.customer?.city?.trim();
      if (city) set.add(city);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [scopedTasks]);

  const matchesNonDateFilters = useCallback(
    (t: Task): boolean => {
      if (typeFilter !== 'all' && resolveTaskType(t) !== typeFilter) return false;
      if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false;
      if (techFilter !== 'all') {
        if (techFilter === 'unassigned' && t.assigned_to !== null) return false;
        if (techFilter !== 'unassigned' && t.assigned_to !== techFilter) return false;
      }
      if (customerFilter !== 'all' && t.customer_id !== customerFilter) return false;
      if (statusFilter !== 'all' && normalizeTaskStatus(t.status) !== statusFilter) return false;
      if (cityFilter !== 'all') {
        const cName = t.site_city?.trim() || t.customer?.city?.trim() || '';
        if (cName !== cityFilter) return false;
      }
      if (creatorFilter !== 'all' && t.created_by !== creatorFilter) return false;
      if (deferredSearch.trim()) {
        if (!matchesAllTokens(buildTaskSearchHaystack(t), deferredSearch)) return false;
      }
      return true;
    },
    [
      typeFilter,
      priorityFilter,
      techFilter,
      customerFilter,
      statusFilter,
      cityFilter,
      creatorFilter,
      deferredSearch,
    ]
  );

  const filteredTasks = useMemo(() => {
    return scopedTasks.filter((t) => {
      if (!matchesNonDateFilters(t)) return false;
      const day = t.created_at.slice(0, 10);
      if (dateFrom && day < dateFrom) return false;
      if (dateTo && day > dateTo) return false;
      return true;
    });
  }, [scopedTasks, matchesNonDateFilters, dateFrom, dateTo]);

  const previousPeriodTasks = useMemo(() => {
    const prevRange = computePreviousPeriodRange(dateFrom || undefined, dateTo || undefined);
    if (!prevRange) return undefined;
    return scopedTasks.filter((t) => {
      if (!matchesNonDateFilters(t)) return false;
      const day = t.created_at.slice(0, 10);
      return day >= prevRange.prevFrom && day <= prevRange.prevTo;
    });
  }, [scopedTasks, matchesNonDateFilters, dateFrom, dateTo]);

  const filtersSummary = useMemo(() => {
    const techLabel =
      techFilter === 'all'
        ? 'Todos'
        : techFilter === 'unassigned'
        ? 'Sin asignar'
        : scopedProfiles.find((p) => p.id === techFilter)?.full_name || 'Todos';
    const custLabel =
      customerFilter === 'all'
        ? 'Todos'
        : customers.find((c) => c.id === customerFilter)?.name || 'Todos';
    const statusLabel =
      statusFilter === 'all' ? 'Todos' : TASK_STATUS_META[statusFilter].label;
    const typeLabel =
      typeFilter === 'all' ? 'Todos' : getTaskTypeLabel(typeFilter, effectiveScope);
    return {
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      typeLabel,
      technicianName: techLabel,
      customerName: custLabel,
      statusLabel,
      isSingleCustomer: customerFilter !== 'all',
    };
  }, [
    techFilter,
    customerFilter,
    statusFilter,
    typeFilter,
    dateFrom,
    dateTo,
    scopedProfiles,
    customers,
    effectiveScope,
  ]);

  const analytics = useMemo(
    () =>
      computeExtendedReportAnalytics({
        tasks: filteredTasks,
        previousPeriodTasks,
        partsCatalog: scopedPartsCatalog,
        profiles: scopedProfiles,
        customers,
        equipments: scopedEquipments,
        filters: filtersSummary,
        departmentScope: effectiveScope,
        variant: 'internal',
      }),
    [
      filteredTasks,
      previousPeriodTasks,
      scopedPartsCatalog,
      scopedProfiles,
      customers,
      scopedEquipments,
      filtersSummary,
      effectiveScope,
    ]
  );

  const visibleTypes = getVisibleTaskTypesForScope(effectiveScope);
  const taskByIdMap = useMemo(() => {
    const m = new Map<string, Task>();
    for (const t of filteredTasks) m.set(t.id, t);
    return m;
  }, [filteredTasks]);

  const openDrilldown = (title: string, taskIds: string[], subtitle?: string) => {
    setDrilldownState({ title, subtitle, taskIds });
  };

  if (!profile) return null;
  if (profile.role === 'technician') {
    return (
      <div className="p-6 text-center">
        <Shield size={40} className="text-danger mx-auto mb-2" />
        <h1 className="text-lg font-bold text-charcoal">Acceso restringido</h1>
      </div>
    );
  }

  const technicians = scopedProfiles.filter((p) => p.role === 'technician');
  const creators = scopedProfiles.filter(
    (p) => p.role === 'admin' || p.role === 'coordinator' || p.role === 'technician'
  );

  const hasFilters =
    Boolean(dateFrom) ||
    Boolean(dateTo) ||
    typeFilter !== 'all' ||
    priorityFilter !== 'all' ||
    techFilter !== 'all' ||
    customerFilter !== 'all' ||
    statusFilter !== 'all' ||
    cityFilter !== 'all' ||
    creatorFilter !== 'all' ||
    Boolean(searchText.trim());

  const activeMobileFiltersCount = [
    periodPreset === 'custom',
    typeFilter !== 'all',
    techFilter !== 'all',
    customerFilter !== 'all',
    statusFilter !== 'all',
    priorityFilter !== 'all',
    cityFilter !== 'all',
    creatorFilter !== 'all',
    Boolean(searchText.trim()),
  ].filter(Boolean).length;

  const renderPrimaryFilters = (comboboxId: string, gridClassName: string) => (
    <div className={gridClassName}>
      <div>
        <label className="block text-[11px] font-bold uppercase text-mid-grey mb-1">
          Desde
        </label>
        <input
          type="date"
          value={dateFrom}
          onChange={(e) => {
            setPeriodPreset('custom');
            setDateFrom(e.target.value);
          }}
          className="w-full px-2.5 py-2 bg-bg-input border border-border text-xs text-charcoal"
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
            setPeriodPreset('custom');
            setDateTo(e.target.value);
          }}
          className="w-full px-2.5 py-2 bg-bg-input border border-border text-xs text-charcoal"
        />
      </div>
      <div>
        <label className="block text-[11px] font-bold uppercase text-mid-grey mb-1">
          Tipo de parte
        </label>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as TaskType | 'all')}
          className="w-full px-2.5 py-2 bg-bg-input border border-border text-xs text-charcoal"
        >
          <option value="all">Todos los tipos</option>
          {visibleTypes.map((tt) => (
            <option key={tt} value={tt}>
              {getTaskTypeLabel(tt, effectiveScope)}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="block text-[11px] font-bold uppercase text-mid-grey mb-1">
          Técnico
        </label>
        <select
          value={techFilter}
          onChange={(e) => setTechFilter(e.target.value)}
          className="w-full px-2.5 py-2 bg-bg-input border border-border text-xs text-charcoal"
        >
          <option value="all">Todos</option>
          <option value="unassigned">Sin asignar</option>
          {technicians.map((t) => (
            <option key={t.id} value={t.id}>
              {t.full_name}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label
          htmlFor={comboboxId}
          className="block text-[11px] font-bold uppercase text-mid-grey mb-1"
        >
          Cliente
        </label>
        <CustomerCombobox
          inputId={comboboxId}
          mode="filter"
          compact
          customers={customers}
          selectedCustomerId={customerFilter}
          onSelectCustomer={setCustomerFilter}
          allLabel="Todos"
        />
      </div>
      <div>
        <label className="block text-[11px] font-bold uppercase text-mid-grey mb-1">
          Estado
        </label>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as TaskStatus | 'all')}
          className="w-full px-2.5 py-2 bg-bg-input border border-border text-xs text-charcoal"
        >
          <option value="all">Todos</option>
          {Object.entries(TASK_STATUS_META).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );

  const renderSecondaryFilters = (gridClassName: string) => (
    <div className={gridClassName}>
      <div>
        <label className="block text-[11px] font-bold uppercase text-mid-grey mb-1">
          Prioridad
        </label>
        <select
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value as TaskPriority | 'all')}
          className="w-full px-2.5 py-2 bg-bg-input border border-border text-xs text-charcoal"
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
        <label className="block text-[11px] font-bold uppercase text-mid-grey mb-1">
          Ciudad / Zona
        </label>
        <select
          value={cityFilter}
          onChange={(e) => setCityFilter(e.target.value)}
          className="w-full px-2.5 py-2 bg-bg-input border border-border text-xs text-charcoal"
        >
          <option value="all">Todas las ciudades</option>
          {availableCities.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="block text-[11px] font-bold uppercase text-mid-grey mb-1">
          Creado por
        </label>
        <select
          value={creatorFilter}
          onChange={(e) => setCreatorFilter(e.target.value)}
          className="w-full px-2.5 py-2 bg-bg-input border border-border text-xs text-charcoal"
        >
          <option value="all">Cualquier usuario</option>
          {creators.map((c) => (
            <option key={c.id} value={c.id}>
              {c.full_name}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="block text-[11px] font-bold uppercase text-mid-grey mb-1">
          Buscar S/N, equipo, código, albarán
        </label>
        <div className="relative">
          <Search
            size={13}
            className="absolute left-2.5 top-1/2 -translate-y-1/2 text-mid-grey"
          />
          <input
            type="search"
            enterKeyHint="search"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Ej. VS-2026, S/N, Ricoh..."
            className="w-full pl-8 pr-2.5 py-2 bg-bg-input border border-border text-xs text-charcoal"
          />
        </div>
      </div>
    </div>
  );

  const applyPeriodPreset = (preset: Exclude<ReportPeriodPreset, 'custom'>) => {
    const range = computePeriodPresetRange(preset);
    setPeriodPreset(preset);
    setDateFrom(range.dateFrom);
    setDateTo(range.dateTo);
  };

  const resetFilters = () => {
    setPeriodPreset('all');
    setDateFrom('');
    setDateTo('');
    setTypeFilter('all');
    setPriorityFilter('all');
    setTechFilter('all');
    setCustomerFilter('all');
    setStatusFilter('all');
    setCityFilter('all');
    setCreatorFilter('all');
    setSearchText('');
  };

  const handleSavePreset = () => {
    const clean = presetName.trim();
    if (!clean) return;
    const newPreset: SavedReportPreset = {
      id: `${Date.now()}`,
      name: clean,
      periodPreset,
      dateFrom,
      dateTo,
      typeFilter,
      priorityFilter,
      techFilter,
      customerFilter,
      statusFilter,
      cityFilter,
      creatorFilter,
      activeTab,
    };
    const next = [newPreset, ...presets].slice(0, 10);
    setPresets(next);
    setPresetName('');
    setSavingPreset(false);
    try {
      localStorage.setItem(REPORT_PRESETS_KEY, JSON.stringify(next));
    } catch {
      // Silencioso
    }
  };

  const handleApplyPreset = (p: SavedReportPreset) => {
    if (p.periodPreset !== 'custom') {
      const range = computePeriodPresetRange(p.periodPreset);
      setPeriodPreset(p.periodPreset);
      setDateFrom(range.dateFrom);
      setDateTo(range.dateTo);
    } else {
      setPeriodPreset('custom');
      setDateFrom(p.dateFrom);
      setDateTo(p.dateTo);
    }
    setTypeFilter(p.typeFilter);
    setPriorityFilter(p.priorityFilter);
    setTechFilter(p.techFilter);
    setCustomerFilter(p.customerFilter);
    setStatusFilter(p.statusFilter);
    setCityFilter(p.cityFilter);
    setCreatorFilter(p.creatorFilter);
    setActiveTab(p.activeTab);
  };

  const handleDeletePreset = (id: string) => {
    const next = presets.filter((p) => p.id !== id);
    setPresets(next);
    try {
      localStorage.setItem(REPORT_PRESETS_KEY, JSON.stringify(next));
    } catch {
      // Silencioso
    }
  };

  const exportFullPartsCsv = () => {
    const headers = [
      'Código',
      'Departamento',
      'Tipo',
      'Cliente',
      'Equipo',
      'Nº Serie',
      'Estado',
      'Prioridad',
      'Técnico',
      'Apertura',
      'Cierre',
      'Tiempo Resol. (h)',
      'Resolución',
      'Copias B/N',
      'Copias Color',
      'Productos / Materiales',
    ];
    const rows = filteredTasks.map((t) => {
      const hours =
        t.status === 'completed' && t.completed_at
          ? calculateBusinessHours(t.created_at, t.completed_at, 0.1).toFixed(1)
          : '';
      const materialsText = (t.materials_used || [])
        .map((m) => `${m.name}${m.ref ? ` [${m.ref}]` : ''} x${m.qty}`)
        .join(' | ');
      return [
        t.code,
        resolveDepartment(t.department) === 'project' ? 'Project' : 'Tech',
        getTaskTypeLabel(resolveTaskType(t), resolveDepartment(t.department)),
        t.customer?.name || '',
        t.equipment_ref || '',
        t.equipment_sn || '',
        getTaskStatusLabel(t.status),
        TASK_PRIORITY_META[t.priority].label,
        t.assignee?.full_name || 'Sin asignar',
        new Date(t.created_at).toLocaleString('es-ES'),
        t.completed_at ? new Date(t.completed_at).toLocaleString('es-ES') : '',
        hours,
        t.resolution || t.resolution_notes || '',
        t.meter_bw ?? '',
        t.meter_color ?? '',
        materialsText,
      ];
    });
    downloadCsv(
      `VistaSatPRO_partes_materiales_${new Date().toISOString().slice(0, 10)}.csv`,
      headers,
      rows
    );
    recordClientSecurityEvent({
      eventType: 'report_exported',
      targetType: 'report',
      summary: `Exportación CSV de informes (${filteredTasks.length} parte(s))`,
      metadata: { format: 'csv', count: filteredTasks.length },
    });
  };

  const handleExportXlsx = async () => {
    setExportingXlsx(true);
    try {
      const { downloadReportXlsx } = await import('@/lib/report-xlsx-generator');
      downloadReportXlsx({
        analytics,
        tasks: filteredTasks,
        filters: filtersSummary,
        departmentScope: effectiveScope,
        generatedBy: profile.full_name,
      });
      recordClientSecurityEvent({
        eventType: 'report_exported',
        targetType: 'report',
        summary: `Exportación Excel multi-hoja (.xlsx) de informes (${filteredTasks.length} parte(s))`,
        metadata: { format: 'xlsx', count: filteredTasks.length },
      });
    } finally {
      setExportingXlsx(false);
    }
  };

  const handleExportExtendedPDF = async (selection: ReportPdfExportSelection) => {
    setGeneratingPdf(true);
    try {
      const { REPORT_PDF_TEMPLATES, downloadExtendedReportPDF } = await import(
        '@/lib/report-pdf-extended'
      );
      const isClient = REPORT_PDF_TEMPLATES[selection.templateId].isClientSafe;
      const exportAnalytics = isClient
        ? computeExtendedReportAnalytics({
            tasks: filteredTasks,
            previousPeriodTasks,
            partsCatalog: scopedPartsCatalog,
            profiles: scopedProfiles,
            customers,
            equipments: scopedEquipments,
            filters: filtersSummary,
            departmentScope: effectiveScope,
            variant: 'client',
          })
        : analytics;

      await downloadExtendedReportPDF({
        templateId: selection.templateId,
        sections: selection.sections,
        analytics: exportAnalytics,
        tasks: filteredTasks,
        filters: filtersSummary,
        departmentScope: effectiveScope,
        generatedBy: profile.full_name,
        directorNotes: selection.directorNotes,
      });
      recordClientSecurityEvent({
        eventType: 'report_exported',
        targetType: 'report',
        summary: `Estudio PDF (${selection.templateId}) generado sobre ${filteredTasks.length} parte(s)`,
        metadata: { format: 'pdf', templateId: selection.templateId, count: filteredTasks.length },
      });
      setShowPdfModal(false);
    } finally {
      setGeneratingPdf(false);
    }
  };

  const handleExportAdminBackup = () => {
    if (profile.role !== 'admin') return;
    setShowBackupModal(true);
  };

  const { base, comparison } = analytics;
  const showDeptBadge = profile.role === 'admin' && effectiveScope === 'all';
  const drilldownTasks = drilldownState
    ? drilldownState.taskIds
        .map((id) => taskByIdMap.get(id))
        .filter((t): t is Task => Boolean(t))
    : [];

  return (
    <div className="p-4 sm:p-6 space-y-5">
      {/* Cabecera y botones de exportación */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-charcoal flex items-center gap-2">
            <BarChart3 size={22} className="text-navy" /> Centro de Informes y Analítica SAT
          </h1>
          <p className="text-xs text-mid-grey mt-0.5 tabular-nums">
            {filteredTasks.length} parte{filteredTasks.length === 1 ? '' : 's'} en el período ·
            Ámbito: <strong>{getScopeDisplayLabel(effectiveScope)}</strong>
            {comparison.previousRangeLabel && (
              <span> · Comparado vs. {comparison.previousRangeLabel}</span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            isLoading={exportingXlsx}
            onClick={() => void handleExportXlsx()}
            title="Exportar Libro Excel multi-hoja (.xlsx) con 7 pestañas"
          >
            <FileSpreadsheet size={15} className="text-success" /> Excel Multi-Hoja (.xlsx)
          </Button>
          <Button variant="secondary" size="sm" onClick={exportFullPartsCsv}>
            <Download size={15} /> CSV Rápido
          </Button>
          {profile.role === 'admin' && (
            <Button
              variant="secondary"
              size="sm"
              onClick={handleExportAdminBackup}
              title="Generar copia de seguridad global cifrada AES-256 o JSON (solo Admin)"
            >
              <DatabaseBackup size={15} /> Backup (.enc / .json)
            </Button>
          )}
          <Button
            variant="accent"
            size="sm"
            isLoading={generatingPdf}
            onClick={() => setShowPdfModal(true)}
          >
            <FileDown size={15} /> Estudio PDF
          </Button>
        </div>
      </div>

      {/* Recordatorio mensual de Backup para Admin */}
      {profile.role === 'admin' && backupNeedsReminder && !backupFeedback && (
        <div className="p-3 bg-amber-50 border-l-4 border-amber-500 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2 rounded-xs">
          <span>
            <strong>Recordatorio de seguridad:</strong> hace más de {BACKUP_REMINDER_DAYS} días
            que no descargas una copia de seguridad completa desde este equipo.
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={handleExportAdminBackup}
            >
              <DatabaseBackup size={13} /> Descargar Backup ahora
            </Button>
            <button
              type="button"
              onClick={() => setBackupNeedsReminder(false)}
              className="text-amber-900/70 hover:text-amber-950 p-1"
              aria-label="Descartar aviso"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      {backupFeedback && (
        <div className="p-3 bg-navy/5 border-l-4 border-navy text-xs text-charcoal flex items-center justify-between gap-2 rounded-xs">
          <span>{backupFeedback}</span>
          <button
            type="button"
            onClick={() => setBackupFeedback(null)}
            className="text-navy font-bold hover:underline flex-shrink-0"
          >
            Ocultar
          </button>
        </div>
      )}

      {/* Barra de Atajos de Periodo + Favoritos Guardados */}
      <div className="bg-white rounded-md shadow-card p-3 sm:p-4 border border-border/60 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 sm:flex-wrap sm:overflow-visible w-full sm:w-auto">
            {(
              [
                { id: '7d', label: 'Últimos 7 días' },
                { id: 'this_month', label: 'Este mes' },
                { id: 'prev_month', label: 'Mes pasado' },
                { id: 'this_quarter', label: 'Trimestre' },
                { id: 'this_year', label: 'Este año' },
                { id: 'all', label: 'Todo el histórico' },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPeriodPreset(p.id)}
                className={`px-2.5 py-1.5 sm:py-1 text-xs font-bold rounded-xs border transition-colors cursor-pointer whitespace-nowrap flex-shrink-0 ${
                  periodPreset === p.id
                    ? 'bg-navy text-white border-navy'
                    : 'bg-off-white text-dark-grey border-border hover:border-navy'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-between sm:justify-end">
            <button
              type="button"
              onClick={() => setMobileFilterSheetOpen(true)}
              className={`sm:hidden inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-xs border cursor-pointer ${
                activeMobileFiltersCount > 0
                  ? 'border-navy bg-navy text-white'
                  : 'border-border bg-off-white text-charcoal'
              }`}
            >
              <SlidersHorizontal size={13} />
              Filtros
              {activeMobileFiltersCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-white text-navy text-[10px] font-extrabold">
                  {activeMobileFiltersCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setShowAdvancedFilters((prev) => !prev)}
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold rounded-xs border border-border bg-off-white text-charcoal hover:border-navy cursor-pointer"
            >
              <SlidersHorizontal size={13} />
              {showAdvancedFilters ? 'Ocultar filtros extra' : 'Más filtros'}
            </button>
            <button
              type="button"
              onClick={() => setSavingPreset((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 sm:py-1 text-xs font-bold rounded-xs border border-magenta/40 bg-magenta/5 text-magenta hover:bg-magenta/10 cursor-pointer"
            >
              <BookmarkPlus size={13} /> Guardar informe
            </button>
          </div>
        </div>

        {/* Guardar favorito */}
        {savingPreset && (
          <div className="p-2.5 bg-off-white border border-border rounded-xs flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder="Nombre del informe favorito (ej. Cierre mensual Dirección)"
              className="flex-1 min-w-[200px] px-2.5 py-1.5 bg-white border border-border text-xs text-charcoal"
            />
            <Button type="button" size="sm" variant="primary" onClick={handleSavePreset}>
              Guardar
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setSavingPreset(false)}
            >
              Cancelar
            </Button>
          </div>
        )}

        {/* Favoritos guardados */}
        {presets.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-border/50">
            <span className="text-[11px] font-bold text-mid-grey inline-flex items-center gap-1 mr-1">
              <Bookmark size={12} className="text-magenta" /> Favoritos:
            </span>
            {presets.map((p) => (
              <span
                key={p.id}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-xs bg-navy/5 border border-navy/20 text-[11px] font-semibold text-navy"
              >
                <button
                  type="button"
                  onClick={() => handleApplyPreset(p)}
                  className="hover:underline cursor-pointer"
                >
                  {p.name}
                </button>
                <button
                  type="button"
                  onClick={() => handleDeletePreset(p.id)}
                  className="text-mid-grey hover:text-danger ml-0.5 cursor-pointer"
                  aria-label={`Eliminar favorito ${p.name}`}
                >
                  <Trash2 size={10} />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Filtros principales y secundarios (en móvil van en Bottom Sheet) */}
        <div className="hidden sm:block space-y-2.5">
          {renderPrimaryFilters(
            'reports-customer-combobox',
            'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5'
          )}
          {showAdvancedFilters &&
            renderSecondaryFilters(
              'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2 border-t border-border/60'
            )}
        </div>

        {hasFilters && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 text-xs font-bold text-magenta hover:underline cursor-pointer"
            >
              <RotateCcw size={13} /> Limpiar filtros y volver al histórico completo
            </button>
          </div>
        )}
      </div>

      {/* 6 KPIs ejecutivos con comparativa Δ % */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white rounded-md shadow-card p-3.5 border-l-4 border-navy space-y-1">
          <p className="text-[11px] font-bold text-mid-grey uppercase">Partes Filtrados</p>
          <p className="text-2xl font-extrabold text-charcoal tabular-nums">{base.kpis.total}</p>
          <DeltaPill delta={comparison.total} />
        </div>
        <div className="bg-white rounded-md shadow-card p-3.5 border-l-4 border-success space-y-1">
          <p className="text-[11px] font-bold text-mid-grey uppercase">Completados</p>
          <p className="text-2xl font-extrabold text-success tabular-nums">
            {base.kpis.completed}
          </p>
          <DeltaPill delta={comparison.completed} />
        </div>
        <div className="bg-white rounded-md shadow-card p-3.5 border-l-4 border-magenta space-y-1">
          <p className="text-[11px] font-bold text-mid-grey uppercase">Tasa de Cierre</p>
          <p className="text-2xl font-extrabold text-charcoal tabular-nums">
            {base.kpis.closeRate}%
          </p>
          <DeltaPill delta={comparison.closeRate} />
        </div>
        <div className="bg-white rounded-md shadow-card p-3.5 border-l-4 border-petrol space-y-1">
          <p className="text-[11px] font-bold text-mid-grey uppercase">Tiempo Medio L-V</p>
          <p className="text-2xl font-extrabold text-navy tabular-nums">
            {base.kpis.avgHoursFormatted}
          </p>
          <DeltaPill delta={comparison.avgHours} />
        </div>
        <div className="bg-white rounded-md shadow-card p-3.5 border-l-4 border-warning space-y-1">
          <p className="text-[11px] font-bold text-mid-grey uppercase">Cumplimiento SLA</p>
          <p className="text-2xl font-extrabold text-charcoal tabular-nums">
            {base.kpis.slaCompliancePct !== null ? `${base.kpis.slaCompliancePct}%` : '—'}
          </p>
          <DeltaPill delta={comparison.slaCompliancePct} />
        </div>
        <div className="bg-white rounded-md shadow-card p-3.5 border-l-4 border-plum space-y-1">
          <p className="text-[11px] font-bold text-mid-grey uppercase">Coste Repuestos Est.</p>
          <p className="text-xl font-extrabold text-charcoal tabular-nums">
            {analytics.partsCost.totalEstimatedCost.toFixed(2).replace('.', ',')} €
          </p>
          <DeltaPill delta={comparison.estimatedCost} />
        </div>
      </div>

      {/* Síntesis automática */}
      {analytics.executiveNarrative.length > 0 && (
        <div className="bg-white rounded-md shadow-card p-4 border border-border/60 border-l-4 border-l-magenta space-y-2">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-navy flex items-center gap-1.5">
            <Sparkles size={14} className="text-magenta" /> Conclusiones Automáticas del Periodo
          </h2>
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1 text-xs text-dark-grey">
            {analytics.executiveNarrative.map((line, i) => (
              <li key={i} className="flex items-start gap-1.5">
                <span className="text-magenta font-bold">•</span>
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Pestañas de vistas analíticas */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {(
          [
            { id: 'summary', label: 'Resumen Ejecutivo', icon: BarChart3 },
            { id: 'team', label: `Equipo Técnico (${analytics.extendedTechs.length})`, icon: Users },
            {
              id: 'clients_fleet',
              label:
                effectiveScope === 'project'
                  ? `Clientes (${analytics.extendedCustomers.length})`
                  : `Clientes y Parque (${analytics.equipmentRows.length})`,
              icon: Building2,
            },
            {
              id: 'installations',
              label: `${instVocab.plural} (${analytics.installationCompliance.total})`,
              icon: CalendarClock,
            },
            {
              id: 'costs',
              label: `Repuestos y Costes (${base.consumedParts.length})`,
              icon: Package,
            },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-sm text-xs font-bold border whitespace-nowrap transition-colors cursor-pointer ${
                active
                  ? 'bg-navy text-white border-navy'
                  : 'bg-white text-dark-grey border-border hover:border-navy'
              }`}
            >
              <Icon size={14} className={active ? 'text-magenta' : 'text-navy'} />
              {tab.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="h-56 bg-white rounded-md animate-pulse shadow-card" />
      ) : activeTab === 'summary' ? (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <ReportTimelineChart
              data={base.timeline}
              granularityLabel={base.timelineGranularityLabel}
            />
            <ReportBacklogAgingChart
              buckets={analytics.backlogAging}
              onSelectBucket={(b) =>
                openDrilldown(
                  `Backlog abierto: ${b.label}`,
                  b.taskIds,
                  `${b.count} parte(s) abiertos con esta antigüedad`
                )
              }
            />
          </div>

          {/* Tiempo medio de cierre por tipo */}
          <div className="bg-white rounded-md shadow-card p-5 border border-border/60 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-charcoal flex items-center gap-2">
                  <Timer size={18} className="text-magenta" /> Tiempo Medio de Cierre por Tipo de
                  Parte
                </h2>
                <p className="text-xs text-mid-grey mt-0.5">
                  Calculado desde apertura hasta cierre excluyendo fines de semana
                </p>
              </div>
              <span className="text-xs font-bold text-navy bg-off-white border border-border px-2.5 py-1 rounded-xs">
                Media global: {base.kpis.avgHoursFormatted} ({base.kpis.closedWithDurationCount})
              </span>
            </div>
            <div
              className={`grid grid-cols-2 ${
                base.byType.length <= 2 ? 'lg:grid-cols-2' : 'lg:grid-cols-4'
              } gap-3`}
            >
              {base.byType.map((item) => (
                <div
                  key={item.taskType}
                  className="p-3 bg-off-white border border-border/80 rounded-sm space-y-1"
                >
                  <p className="text-xs font-bold text-dark-grey">{item.label}</p>
                  <p className="text-lg font-extrabold text-charcoal">{item.avgFormatted}</p>
                  <p className="text-[11px] text-mid-grey">
                    {item.completed} cierre{item.completed === 1 ? '' : 's'} · {item.open} abierto
                    {item.open === 1 ? '' : 's'} ({item.pct}%)
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Comparativa Tech vs Project (Admin Global) */}
          {showDeptBadge && analytics.departmentComparison.length === 2 && (
            <div className="bg-white rounded-md shadow-card p-4 sm:p-5 border border-border/60 space-y-3">
              <h2 className="text-base font-bold text-charcoal flex items-center gap-2">
                <Layers size={18} className="text-petrol" /> Comparativa Departamental: Tech vs.
                Project
              </h2>

              <div className="sm:hidden space-y-2">
                {analytics.departmentComparison.map((d) => (
                  <button
                    key={d.department}
                    type="button"
                    onClick={() =>
                      openDrilldown(`Partes del departamento ${d.label}`, d.taskIds)
                    }
                    className="w-full text-left p-3 rounded-sm border border-border bg-off-white/50 active:bg-off-white space-y-2 cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-navy text-sm">{d.label}</span>
                      <span className="text-xs font-extrabold text-charcoal">
                        {d.estimatedCost.toFixed(2).replace('.', ',')} €
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-[11px]">
                      <div>
                        <span className="text-mid-grey block">Partes</span>
                        <span className="font-bold text-charcoal">
                          {d.total} ({d.open} ab.)
                        </span>
                      </div>
                      <div>
                        <span className="text-mid-grey block">Cierre / SLA</span>
                        <span className="font-bold text-success">
                          {d.closeRate}% ·{' '}
                          {d.slaCompliancePct !== null ? `${d.slaCompliancePct}%` : '—'}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-mid-grey block">Ø Resol.</span>
                        <span className="font-bold text-navy">{d.avgHoursFormatted}</span>
                      </div>
                    </div>
                  </button>
                ))}
              </div>

              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-border text-xs uppercase text-mid-grey">
                      <th className="py-2 pr-3">Departamento</th>
                      <th className="py-2 px-2 text-center">Partes</th>
                      <th className="py-2 px-2 text-center">Abiertos</th>
                      <th className="py-2 px-2 text-center">Cerrados</th>
                      <th className="py-2 px-2 text-center">Tasa Cierre</th>
                      <th className="py-2 px-2 text-center">Ø Resolución</th>
                      <th className="py-2 px-2 text-center">SLA %</th>
                      <th className="py-2 pl-2 text-right">Coste Rep. Est.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {analytics.departmentComparison.map((d) => (
                      <tr
                        key={d.department}
                        onClick={() =>
                          openDrilldown(`Partes del departamento ${d.label}`, d.taskIds)
                        }
                        className="hover:bg-off-white cursor-pointer"
                      >
                        <td className="py-3 pr-3 font-extrabold text-navy">{d.label}</td>
                        <td className="py-3 px-2 text-center font-bold">{d.total}</td>
                        <td className="py-3 px-2 text-center text-magenta font-bold">{d.open}</td>
                        <td className="py-3 px-2 text-center text-success font-bold">
                          {d.completed}
                        </td>
                        <td className="py-3 px-2 text-center">{d.closeRate}%</td>
                        <td className="py-3 px-2 text-center font-bold text-navy">
                          {d.avgHoursFormatted}
                        </td>
                        <td className="py-3 px-2 text-center">
                          {d.slaCompliancePct !== null ? `${d.slaCompliancePct}%` : '—'}
                        </td>
                        <td className="py-3 pl-2 text-right font-bold">
                          {d.estimatedCost.toFixed(2).replace('.', ',')} €
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Focos críticos abiertos */}
          {base.criticalTasks.length > 0 && (
            <div className="bg-white rounded-md shadow-card p-4 sm:p-5 border border-border/60 space-y-3">
              <h2 className="text-base font-bold text-danger flex items-center gap-2">
                <AlertTriangle size={18} /> Focos Críticos Abiertos ({base.criticalTasks.length})
              </h2>

              <div className="sm:hidden space-y-2">
                {base.criticalTasks.map((c) => {
                  const taskObj = filteredTasks.find((t) => t.code === c.code);
                  return (
                    <div
                      key={c.code}
                      className="p-3 rounded-sm border border-danger/25 bg-danger/[0.03] space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        {taskObj ? (
                          <Link
                            href={`/tasks/${taskObj.id}`}
                            className="font-extrabold text-sm text-navy hover:underline"
                          >
                            {c.code}
                          </Link>
                        ) : (
                          <span className="font-extrabold text-sm text-navy">{c.code}</span>
                        )}
                        <PriorityBadge priority={c.priority} />
                      </div>
                      <p className="text-xs font-bold text-charcoal truncate">{c.customerName}</p>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="text-mid-grey">
                          {c.taskTypeLabel} · {c.technicianName}
                        </span>
                        <span className={`font-bold ${c.isOverdue ? 'text-danger' : 'text-dark-grey'}`}>
                          {c.slaLabel} · {c.ageLabel}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-border text-xs uppercase text-mid-grey">
                      <th className="py-2 pr-3">Código</th>
                      <th className="py-2 px-2">Cliente</th>
                      <th className="py-2 px-2">Tipo</th>
                      <th className="py-2 px-2">Prioridad</th>
                      <th className="py-2 px-2">SLA</th>
                      <th className="py-2 px-2">Técnico</th>
                      <th className="py-2 pl-2 text-right">Antigüedad</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {base.criticalTasks.map((c) => {
                      const taskObj = filteredTasks.find((t) => t.code === c.code);
                      return (
                        <tr key={c.code} className="hover:bg-danger/5">
                          <td className="py-2.5 pr-3 font-bold text-navy">
                            {taskObj ? (
                              <Link href={`/tasks/${taskObj.id}`} className="hover:underline">
                                {c.code}
                              </Link>
                            ) : (
                              c.code
                            )}
                          </td>
                          <td className="py-2.5 px-2 font-semibold text-charcoal">
                            {c.customerName}
                          </td>
                          <td className="py-2.5 px-2 text-xs">{c.taskTypeLabel}</td>
                          <td className="py-2.5 px-2">
                            <PriorityBadge priority={c.priority} />
                          </td>
                          <td
                            className={`py-2.5 px-2 text-xs font-bold ${
                              c.isOverdue ? 'text-danger' : 'text-dark-grey'
                            }`}
                          >
                            {c.slaLabel}
                          </td>
                          <td className="py-2.5 px-2 text-xs">{c.technicianName}</td>
                          <td className="py-2.5 pl-2 text-right text-xs font-bold text-mid-grey">
                            {c.ageLabel}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : activeTab === 'team' ? (
        <div className="space-y-5">
          <ReportTechPerformanceChart
            techs={analytics.extendedTechs}
            onSelectTech={(row) =>
              openDrilldown(
                `Partes de ${row.name}`,
                row.taskIds,
                `${row.total} parte(s) · Tasa cierre ${row.rate}%`
              )
            }
          />

          <div className="bg-white rounded-md shadow-card p-4 sm:p-5 border border-border/60 space-y-3">
            <div>
              <h2 className="text-base font-bold text-charcoal">
                Desempeño Detallado por Técnico
              </h2>
              <p className="text-xs text-mid-grey">
                Pulsa en cualquier fila para inspeccionar los partes de ese técnico
              </p>
            </div>

            <div className="sm:hidden space-y-2">
              {analytics.extendedTechs.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  onClick={() =>
                    openDrilldown(
                      `Partes de ${row.name}`,
                      row.taskIds,
                      `${row.total} parte(s) · Tasa cierre ${row.rate}%`
                    )
                  }
                  className="w-full text-left p-3 rounded-sm border border-border bg-off-white/40 active:bg-off-white space-y-2 cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-charcoal truncate">{row.name}</p>
                      <p className="text-[11px] text-mid-grey">{row.roleLabel}</p>
                    </div>
                    <div className="text-right flex-shrink-0">
                      <span className="text-xs font-extrabold text-navy block">
                        {row.estimatedPartsCost.toFixed(2).replace('.', ',')} €
                      </span>
                      {row.staleOpenCount > 0 && (
                        <span className="inline-block mt-0.5 px-1.5 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-800 rounded-xs">
                          {row.staleOpenCount} estanc.
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 text-[11px] pt-1 border-t border-border/50">
                    <div>
                      <span className="text-mid-grey block">Tot/Ab</span>
                      <span className="font-bold text-charcoal">
                        {row.total}/<span className="text-magenta">{row.open}</span>
                      </span>
                    </div>
                    <div>
                      <span className="text-mid-grey block">Cerr.</span>
                      <span className="font-bold text-success">
                        {row.completed} ({row.rate}%)
                      </span>
                    </div>
                    <div>
                      <span className="text-mid-grey block">Ø Resol.</span>
                      <span className="font-bold text-navy">{row.avgHours}</span>
                    </div>
                    <div className="text-right">
                      <span className="text-mid-grey block">SLA</span>
                      <span className="font-bold text-charcoal">
                        {row.slaCompliancePct !== null ? `${row.slaCompliancePct}%` : '—'}
                      </span>
                    </div>
                  </div>
                </button>
              ))}
            </div>

            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-border text-xs uppercase text-mid-grey">
                    <th className="py-2 pr-3">Técnico</th>
                    <th className="py-2 px-2 text-center">Totales</th>
                    <th className="py-2 px-2 text-center">Abiertos</th>
                    <th className="py-2 px-2 text-center">Cerrados</th>
                    <th className="py-2 px-2 text-center">Tasa</th>
                    <th className="py-2 px-2 text-center">Ø Resol.</th>
                    <th className="py-2 px-2 text-center">SLA %</th>
                    <th className="py-2 px-2 text-center">Estancados</th>
                    <th className="py-2 pl-2 text-right">Coste Rep.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {analytics.extendedTechs.map((row) => (
                    <tr
                      key={row.id}
                      onClick={() =>
                        openDrilldown(
                          `Partes de ${row.name}`,
                          row.taskIds,
                          `${row.total} parte(s) · Tasa cierre ${row.rate}%`
                        )
                      }
                      className="hover:bg-off-white cursor-pointer"
                    >
                      <td className="py-3 pr-3">
                        <span className="font-bold text-charcoal block">{row.name}</span>
                        <span className="text-[11px] text-mid-grey">{row.roleLabel}</span>
                      </td>
                      <td className="py-3 px-2 text-center font-bold">{row.total}</td>
                      <td className="py-3 px-2 text-center text-magenta font-bold">{row.open}</td>
                      <td className="py-3 px-2 text-center font-bold text-success">
                        {row.completed}
                      </td>
                      <td className="py-3 px-2 text-center">{row.rate}%</td>
                      <td className="py-3 px-2 text-center text-navy font-bold">{row.avgHours}</td>
                      <td className="py-3 px-2 text-center">
                        {row.slaCompliancePct !== null ? `${row.slaCompliancePct}%` : '—'}
                      </td>
                      <td className="py-3 px-2 text-center">
                        {row.staleOpenCount > 0 ? (
                          <span className="px-1.5 py-0.5 text-[11px] font-bold bg-amber-100 text-amber-800 rounded-xs">
                            {row.staleOpenCount}
                          </span>
                        ) : (
                          '0'
                        )}
                      </td>
                      <td className="py-3 pl-2 text-right font-bold">
                        {row.estimatedPartsCost.toFixed(2).replace('.', ',')} €
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {base.byCreator.length > 0 && (
            <div className="bg-white rounded-md shadow-card p-4 sm:p-5 border border-border/60 space-y-3">
              <h2 className="text-base font-bold text-charcoal">
                Actividad de Apertura por Usuario / Coordinación
              </h2>

              <div className="sm:hidden space-y-2">
                {base.byCreator.map((c) => (
                  <div
                    key={c.id}
                    className="p-3 rounded-sm border border-border bg-off-white/40 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-charcoal truncate">{c.name}</p>
                      <p className="text-[11px] text-mid-grey">{c.roleLabel || '—'}</p>
                    </div>
                    <div className="text-right text-xs flex-shrink-0">
                      <p className="font-bold text-charcoal">
                        {c.total} creados · <span className="text-success">{c.completed} cerr.</span>
                      </p>
                      <p className="text-[11px] font-bold text-navy">{c.pct}% del total</p>
                    </div>
                  </div>
                ))}
              </div>

              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-border text-xs uppercase text-mid-grey">
                      <th className="py-2 pr-3">Usuario creador</th>
                      <th className="py-2 px-2">Rol</th>
                      <th className="py-2 px-2 text-center">Partes creados</th>
                      <th className="py-2 px-2 text-center">Cerrados</th>
                      <th className="py-2 pl-2 text-right">% del total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {base.byCreator.map((c) => (
                      <tr key={c.id}>
                        <td className="py-2.5 pr-3 font-semibold text-charcoal">{c.name}</td>
                        <td className="py-2.5 px-2 text-xs text-mid-grey">{c.roleLabel || '—'}</td>
                        <td className="py-2.5 px-2 text-center font-bold">{c.total}</td>
                        <td className="py-2.5 px-2 text-center text-success font-bold">
                          {c.completed}
                        </td>
                        <td className="py-2.5 pl-2 text-right font-bold text-navy">{c.pct}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : activeTab === 'clients_fleet' ? (
        <div className="space-y-5">
          {/* Top Clientes */}
          <div className="bg-white rounded-md shadow-card p-4 sm:p-5 border border-border/60 space-y-3">
            <div>
              <h2 className="text-base font-bold text-charcoal">
                Actividad y Coste por Cliente ({analytics.extendedCustomers.length})
              </h2>
              <p className="text-xs text-mid-grey">
                Pulsa en un cliente para ver sus partes exactos del periodo
              </p>
            </div>
            {analytics.extendedCustomers.length === 0 ? (
              <p className="text-sm text-mid-grey">
                No hay clientes con partes en el filtro actual.
              </p>
            ) : (
              <>
                <div className="sm:hidden space-y-2">
                  {analytics.extendedCustomers.slice(0, 25).map((row) => (
                    <button
                      key={row.id}
                      type="button"
                      onClick={() =>
                        openDrilldown(`Partes de ${row.name}`, row.taskIds, row.city || undefined)
                      }
                      className="w-full text-left p-3 rounded-sm border border-border bg-off-white/40 active:bg-off-white space-y-1.5 cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-charcoal truncate">{row.name}</p>
                          <p className="text-[11px] text-mid-grey">{row.city || 'Sin ciudad'}</p>
                        </div>
                        <span className="text-xs font-extrabold text-charcoal flex-shrink-0">
                          {row.estimatedPartsCost.toFixed(2).replace('.', ',')} €
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-[11px] pt-1 border-t border-border/50">
                        <div>
                          <span className="text-mid-grey block">Partes</span>
                          <span className="font-bold text-charcoal">
                            {row.total} ({row.open} ab.)
                          </span>
                        </div>
                        <div>
                          <span className="text-mid-grey block">Cerrados</span>
                          <span className="font-bold text-success">{row.completed}</span>
                        </div>
                        <div className="text-right">
                          <span className="text-mid-grey block">Máq. Parque</span>
                          <span className="font-bold text-navy">{row.parkMachinesCount}</span>
                        </div>
                      </div>
                    </button>
                  ))}
                </div>

                <div className="hidden sm:block overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-border text-xs uppercase text-mid-grey">
                        <th className="py-2 pr-3">Cliente</th>
                        <th className="py-2 px-2">Ciudad</th>
                        <th className="py-2 px-2 text-center">Total</th>
                        <th className="py-2 px-2 text-center">Abiertos</th>
                        <th className="py-2 px-2 text-center">Cerrados</th>
                        <th className="py-2 px-2 text-center">Máq. Parque</th>
                        <th className="py-2 pl-2 text-right">Coste Rep.</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {analytics.extendedCustomers.slice(0, 25).map((row) => (
                        <tr
                          key={row.id}
                          onClick={() =>
                            openDrilldown(`Partes de ${row.name}`, row.taskIds, row.city || undefined)
                          }
                          className="hover:bg-off-white cursor-pointer"
                        >
                          <td className="py-2.5 pr-3 font-bold text-charcoal">{row.name}</td>
                          <td className="py-2.5 px-2 text-xs text-mid-grey">{row.city || '—'}</td>
                          <td className="py-2.5 px-2 text-center font-bold">{row.total}</td>
                          <td className="py-2.5 px-2 text-center text-magenta font-bold">{row.open}</td>
                          <td className="py-2.5 px-2 text-center text-success font-bold">
                            {row.completed}
                          </td>
                          <td className="py-2.5 px-2 text-center text-navy font-bold">
                            {row.parkMachinesCount}
                          </td>
                          <td className="py-2.5 pl-2 text-right font-bold">
                            {row.estimatedPartsCost.toFixed(2).replace('.', ',')} €
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>

          {/* Parque de Equipos y Reincidencias */}
          {effectiveScope !== 'project' && (
            <div className="bg-white rounded-md shadow-card p-4 sm:p-5 border border-border/60 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-charcoal flex items-center gap-2">
                    <Printer size={18} className="text-petrol" /> Auditoría de Parque (CXC / RMA)
                  </h2>
                  <p className="text-xs text-mid-grey">
                    Equipos ordenados por número de incidencias · Pulsa cualquiera para ver sus
                    partes
                  </p>
                </div>
                {analytics.problematicEquipments.length > 0 && (
                  <span className="px-2.5 py-1 text-xs font-extrabold bg-danger/10 text-danger border border-danger/25 rounded-xs">
                    {analytics.problematicEquipments.length} máquina(s) reincidente(s) (≥3 avisos)
                  </span>
                )}
              </div>
              {analytics.equipmentRows.length === 0 ? (
                <p className="text-sm text-mid-grey">
                  No se han registrado incidencias CXC/RMA con Nº de Serie en este filtro.
                </p>
              ) : (
                <>
                  <div className="sm:hidden space-y-2">
                    {analytics.equipmentRows.map((eq) => (
                      <button
                        key={eq.normalizedSerial}
                        type="button"
                        onClick={() =>
                          openDrilldown(
                            `${eq.model} · S/N ${eq.serialNumber}`,
                            eq.taskIds,
                            eq.customerName
                          )
                        }
                        className={`w-full text-left p-3 rounded-sm border space-y-1.5 cursor-pointer ${
                          eq.isProblematic
                            ? 'border-danger/30 bg-danger/[0.04] active:bg-danger/10'
                            : 'border-border bg-off-white/40 active:bg-off-white'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-extrabold text-navy tabular-nums">
                              S/N {eq.serialNumber}
                            </p>
                            <p className="text-sm font-bold text-charcoal truncate">{eq.model}</p>
                            <p className="text-[11px] text-dark-grey truncate">{eq.customerName}</p>
                          </div>
                          <span
                            className={`px-2 py-0.5 text-xs font-extrabold rounded-xs flex-shrink-0 ${
                              eq.isProblematic
                                ? 'bg-danger/15 text-danger'
                                : 'bg-white border border-border text-charcoal'
                            }`}
                          >
                            {eq.incidentsCount} av.
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[11px] pt-1 border-t border-border/50">
                          <span className="text-mid-grey">
                            {eq.status === 'external'
                              ? 'Externa'
                              : EQUIPMENT_STATUS_META[eq.status]?.label || eq.status}{' '}
                            · B/N{' '}
                            {eq.latestMeterBw !== null
                              ? eq.latestMeterBw.toLocaleString('es-ES')
                              : '—'}
                          </span>
                          <span className="font-bold text-charcoal tabular-nums">
                            {eq.estimatedPartsCost.toFixed(2).replace('.', ',')} €
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>

                  <div className="hidden sm:block overflow-x-auto">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-border text-xs uppercase text-mid-grey">
                          <th className="py-2 pr-3">Nº de Serie</th>
                          <th className="py-2 px-2">Modelo</th>
                          <th className="py-2 px-2">Cliente</th>
                          <th className="py-2 px-2">Estado</th>
                          <th className="py-2 px-2 text-center">Incidencias</th>
                          <th className="py-2 px-2 text-right">Últ. Cont. B/N</th>
                          <th className="py-2 pl-2 text-right">Coste Rep.</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {analytics.equipmentRows.map((eq) => (
                          <tr
                            key={eq.normalizedSerial}
                            onClick={() =>
                              openDrilldown(
                                `${eq.model} · S/N ${eq.serialNumber}`,
                                eq.taskIds,
                                eq.customerName
                              )
                            }
                            className={`cursor-pointer ${
                              eq.isProblematic ? 'bg-danger/[0.04] hover:bg-danger/10' : 'hover:bg-off-white'
                            }`}
                          >
                            <td className="py-2.5 pr-3 font-bold text-navy tabular-nums">
                              {eq.serialNumber}
                            </td>
                            <td className="py-2.5 px-2 font-semibold text-charcoal">{eq.model}</td>
                            <td className="py-2.5 px-2 text-xs text-dark-grey">{eq.customerName}</td>
                            <td className="py-2.5 px-2 text-xs">
                              {eq.status === 'external'
                                ? 'Externa'
                                : EQUIPMENT_STATUS_META[eq.status]?.label || eq.status}
                            </td>
                            <td className="py-2.5 px-2 text-center">
                              <span
                                className={`px-2 py-0.5 text-xs font-extrabold rounded-xs ${
                                  eq.isProblematic
                                    ? 'bg-danger/15 text-danger'
                                    : 'bg-off-white text-charcoal'
                                }`}
                              >
                                {eq.incidentsCount}
                              </span>
                            </td>
                            <td className="py-2.5 px-2 text-right tabular-nums text-xs">
                              {eq.latestMeterBw !== null
                                ? eq.latestMeterBw.toLocaleString('es-ES')
                                : '—'}
                            </td>
                            <td className="py-2.5 pl-2 text-right font-bold tabular-nums">
                              {eq.estimatedPartsCost.toFixed(2).replace('.', ',')} €
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      ) : activeTab === 'installations' ? (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-md shadow-card p-4 border-l-4 border-petrol">
              <p className="text-[11px] font-bold text-mid-grey uppercase">
                Cumplimiento de Fecha
              </p>
              <p className="text-2xl font-extrabold text-petrol mt-1">
                {analytics.installationCompliance.onTimePct !== null
                  ? `${analytics.installationCompliance.onTimePct}%`
                  : '—'}
              </p>
              <p className="text-[11px] text-mid-grey mt-0.5">
                {analytics.installationCompliance.onTimeCompleted} en plazo ·{' '}
                {analytics.installationCompliance.lateCompleted} fuera de plazo
              </p>
            </div>
            <div className="bg-white rounded-md shadow-card p-4 border-l-4 border-navy">
              <p className="text-[11px] font-bold text-mid-grey uppercase">Con Fecha Acordada</p>
              <p className="text-2xl font-extrabold text-navy mt-1">
                {analytics.installationCompliance.scheduled} /{' '}
                {analytics.installationCompliance.total}
              </p>
              <p className="text-[11px] text-mid-grey mt-0.5">
                {analytics.installationCompliance.unscheduled} pendientes de fechar
              </p>
            </div>
            <div className="bg-white rounded-md shadow-card p-4 border-l-4 border-success">
              <p className="text-[11px] font-bold text-mid-grey uppercase">Cotejo Mercancía</p>
              <p className="text-2xl font-extrabold text-success mt-1">
                {analytics.installationCompliance.merchandiseCheckedPct}%
              </p>
              <p className="text-[11px] text-mid-grey mt-0.5">
                {base.installationsSummary.merchandiseChecked} revisado(s)
              </p>
            </div>
            <div className="bg-white rounded-md shadow-card p-4 border-l-4 border-magenta">
              <p className="text-[11px] font-bold text-mid-grey uppercase">Parte Físico Adjunto</p>
              <p className="text-2xl font-extrabold text-charcoal mt-1">
                {analytics.installationCompliance.physicalOrderPct}%
              </p>
              <p className="text-[11px] text-mid-grey mt-0.5">
                {base.installationsSummary.physicalOrderAttached} adjunto(s)
              </p>
            </div>
          </div>

          <div className="bg-white rounded-md shadow-card p-4 sm:p-5 border border-border/60 space-y-3">
            <h2 className="text-base font-bold text-charcoal flex items-center gap-2">
              <CheckCircle2 size={18} className="text-petrol" /> Productos / Equipos Montados (
              {analytics.installationCompliance.products.length})
            </h2>
            {analytics.installationCompliance.products.length === 0 ? (
              <p className="text-sm text-mid-grey">
                No hay productos de instalación registrados en los partes filtrados.
              </p>
            ) : (
              <>
                <div className="sm:hidden space-y-2">
                  {analytics.installationCompliance.products.map((prod) => (
                    <button
                      key={prod.name}
                      type="button"
                      onClick={() =>
                        openDrilldown(`Instalaciones con ${prod.name}`, prod.taskIds)
                      }
                      className="w-full text-left p-3 rounded-sm border border-border bg-off-white/40 active:bg-off-white space-y-1 cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-bold text-charcoal">{prod.name}</p>
                        <span className="text-xs font-extrabold text-navy flex-shrink-0">
                          {prod.qty} ud. · {prod.taskCount} p.
                        </span>
                      </div>
                      {prod.serialNumbers.length > 0 && (
                        <p className="text-[11px] text-mid-grey tabular-nums break-words">
                          S/N: {prod.serialNumbers.join(', ')}
                        </p>
                      )}
                    </button>
                  ))}
                </div>

                <div className="hidden sm:block overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-border text-xs uppercase text-mid-grey">
                        <th className="py-2 pr-3">Producto / Equipo</th>
                        <th className="py-2 px-2 text-center">Partes</th>
                        <th className="py-2 px-2 text-center">Unidades</th>
                        <th className="py-2 pl-2">Nº de Serie registrados</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {analytics.installationCompliance.products.map((prod) => (
                        <tr
                          key={prod.name}
                          onClick={() =>
                            openDrilldown(`Instalaciones con ${prod.name}`, prod.taskIds)
                          }
                          className="hover:bg-off-white cursor-pointer"
                        >
                          <td className="py-2.5 pr-3 font-semibold text-charcoal">{prod.name}</td>
                          <td className="py-2.5 px-2 text-center">{prod.taskCount}</td>
                          <td className="py-2.5 px-2 text-center font-bold text-navy">{prod.qty}</td>
                          <td className="py-2.5 pl-2 text-xs text-mid-grey tabular-nums">
                            {prod.serialNumbers.length > 0 ? prod.serialNumbers.join(', ') : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
        /* Repuestos y Costes */
        <div className="space-y-5">
          {analytics.partsCost.byCustomer.length > 0 && (
            <ReportCostByCustomerChart
              byCustomer={analytics.partsCost.byCustomer}
              onSelectCustomer={(c) =>
                openDrilldown(`Repuestos imputados a ${c.customerName}`, c.taskIds)
              }
            />
          )}

          {analytics.partsCost.unpricedParts.length > 0 && (
            <div className="p-3.5 bg-amber-50 border-l-4 border-amber-500 text-xs text-amber-950 rounded-xs">
              <strong>Productos sin tarifa orientativa en catálogo ({analytics.partsCost.unpricedParts.length}):</strong>{' '}
              {analytics.partsCost.unpricedParts
                .slice(0, 6)
                .map((p) => `${p.name} (x${p.qty})`)
                .join(', ')}
              {analytics.partsCost.unpricedParts.length > 6 ? '...' : ''}. Puedes configurar su
              coste orientativo en <Link href="/parts" className="underline font-bold">Productos / Servicios</Link> para que se incluyan en el cálculo económico.
            </div>
          )}

          <div className="bg-white rounded-md shadow-card p-4 sm:p-5 border border-border/60 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-charcoal flex items-center gap-2">
                <Package size={18} className="text-magenta" /> Desglose de Productos y Repuestos
                Consumidos
              </h2>
              <span className="text-xs font-extrabold text-navy bg-off-white border border-border px-2.5 py-1 rounded-xs">
                Total estimado:{' '}
                {analytics.partsCost.totalEstimatedCost.toFixed(2).replace('.', ',')} €
              </span>
            </div>
            {base.consumedParts.length === 0 ? (
              <p className="text-sm text-mid-grey">
                No se han registrado repuestos en los partes filtrados.
              </p>
            ) : (
              <>
                <div className="sm:hidden space-y-2">
                  {base.consumedParts.map((row) => (
                    <div
                      key={`${row.name}-${row.ref || ''}`}
                      className="p-3 rounded-sm border border-border bg-off-white/40 space-y-1"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-charcoal truncate">{row.name}</p>
                          <p className="text-[11px] text-mid-grey">Ref. {row.ref || '—'}</p>
                        </div>
                        <span className="text-xs font-extrabold text-charcoal flex-shrink-0">
                          {row.estimatedCost !== null
                            ? `${row.estimatedCost.toFixed(2).replace('.', ',')} €`
                            : '—'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-mid-grey">
                        <span>
                          {row.qty} ud. en {row.taskCount} parte(s)
                        </span>
                        <span>
                          {row.unitCost !== null
                            ? `${row.unitCost.toFixed(2).replace('.', ',')} € / ud.`
                            : 'Sin tarifa'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="hidden sm:block overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-border text-xs uppercase text-mid-grey">
                        <th className="py-2 pr-3">Producto / Repuesto</th>
                        <th className="py-2 px-2">Ref.</th>
                        <th className="py-2 px-2 text-center">Partes</th>
                        <th className="py-2 px-2 text-center">Unidades</th>
                        <th className="py-2 px-2 text-right">Coste Ud.</th>
                        <th className="py-2 pl-2 text-right">Total Est.</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {base.consumedParts.map((row) => (
                        <tr key={`${row.name}-${row.ref || ''}`}>
                          <td className="py-2.5 pr-3 font-semibold text-charcoal">{row.name}</td>
                          <td className="py-2.5 px-2 text-xs text-mid-grey">{row.ref || '—'}</td>
                          <td className="py-2.5 px-2 text-center">{row.taskCount}</td>
                          <td className="py-2.5 px-2 text-center font-bold text-navy">{row.qty}</td>
                          <td className="py-2.5 px-2 text-right text-xs">
                            {row.unitCost !== null
                              ? `${row.unitCost.toFixed(2).replace('.', ',')} €`
                              : 'Sin tarifa'}
                          </td>
                          <td className="py-2.5 pl-2 text-right font-bold">
                            {row.estimatedCost !== null
                              ? `${row.estimatedCost.toFixed(2).replace('.', ',')} €`
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Resumen compacto de partes cuando hay resultados */}
      {!loading && filteredTasks.length > 0 && (
        <div className="bg-white rounded-md shadow-card p-4 border border-border/60 flex flex-wrap items-center justify-between gap-2 text-xs text-mid-grey">
          <span>
            Mostrando análisis agregado sobre <strong>{filteredTasks.length}</strong> parte(s).
          </span>
          <button
            type="button"
            onClick={() =>
              openDrilldown(
                'Listado completo de partes filtrados',
                filteredTasks.slice(0, 150).map((t) => t.id),
                filteredTasks.length > 150
                  ? 'Mostrando los primeros 150 partes (usa Excel .xlsx para ver todos)'
                  : undefined
              )
            }
            className="inline-flex items-center gap-1 font-bold text-navy hover:underline cursor-pointer"
          >
            Ver partes individuales <ExternalLink size={12} />
          </button>
        </div>
      )}

      {showPdfModal && (
        <ReportPdfModal
          taskCount={filteredTasks.length}
          customerFilterLabel={
            customerFilter !== 'all'
              ? customers.find((c) => c.id === customerFilter)?.name
              : undefined
          }
          isSingleCustomer={customerFilter !== 'all'}
          generating={generatingPdf}
          onClose={() => {
            if (!generatingPdf) setShowPdfModal(false);
          }}
          onExport={handleExportExtendedPDF}
        />
      )}

      {drilldownState && (
        <ReportDrilldownModal
          title={drilldownState.title}
          subtitle={drilldownState.subtitle}
          tasks={drilldownTasks}
          showDepartmentBadge={showDeptBadge}
          onClose={() => setDrilldownState(null)}
        />
      )}

      <MobileBottomSheet
        open={mobileFilterSheetOpen}
        onClose={() => setMobileFilterSheetOpen(false)}
        title="Filtros del informe"
        subtitle={`${filteredTasks.length} parte(s) incluidos`}
        footer={
          <div className="flex items-center justify-between gap-2">
            {hasFilters ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  resetFilters();
                  setMobileFilterSheetOpen(false);
                }}
              >
                <RotateCcw size={13} /> Limpiar
              </Button>
            ) : (
              <span />
            )}
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => setMobileFilterSheetOpen(false)}
            >
              Ver resultados ({filteredTasks.length})
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          {renderPrimaryFilters(
            'reports-customer-combobox-mobile',
            'grid grid-cols-1 gap-3'
          )}
          <div className="pt-2 border-t border-border/60">
            {renderSecondaryFilters('grid grid-cols-1 gap-3')}
          </div>
        </div>
      </MobileBottomSheet>

      {profile.role === 'admin' && (
        <AdminBackupModal
          open={showBackupModal}
          viewer={profile}
          onClose={() => setShowBackupModal(false)}
          onExported={({ encrypted, counts }) => {
            try {
              localStorage.setItem(LAST_BACKUP_KEY, new Date().toISOString());
            } catch {
              // Silencioso
            }
            setBackupNeedsReminder(false);
            setBackupFeedback(
              `${encrypted ? 'Backup global cifrado AES-256' : 'Backup global JSON'} descargado: ${counts.tasks} partes, ${counts.customers} clientes, ${counts.equipments} equipos, ${counts.partsCatalog} productos y ${counts.profiles} usuarios.`
            );
          }}
        />
      )}
    </div>
  );
}
