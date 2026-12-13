'use client';

import { useCallback, useMemo, useState, useEffect } from 'react';
import dynamic from 'next/dynamic';
import { BarChart3, DatabaseBackup, Download, FileDown, Package, RotateCcw, Shield, Timer } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { CustomerCombobox } from '@/components/ui/CustomerCombobox';
import { useAuth } from '@/hooks/useAuth';
import { downloadCsv } from '@/lib/csv';
import { computeResolutionStatsByType } from '@/lib/dashboard-helpers';
import { listCustomers, listPartsCatalog, listProfiles, listTasks } from '@/lib/data-service';
import {
  DEPARTMENT_META,
  filterPartsByDepartmentScope,
  filterProfilesByDepartmentScope,
  filterTasksByDepartmentScope,
  getEffectiveDepartmentScope,
  getScopeDisplayLabel,
  resolveDepartment,
} from '@/lib/departments';
import type { ReportPdfVariant } from '@/lib/report-analytics';
import { calculateBusinessHours } from '@/lib/task-dates';
import {
  getTaskTypeLabel,
  getVisibleTaskTypesForScope,
} from '@/lib/task-type-labels';
import { useAppCache } from '@/store/app-cache';
import {
  getTaskStatusLabel,
  normalizeTaskStatus,
  resolveTaskType,
  TASK_PRIORITY_META,
  TASK_STATUS_META,
  type Customer,
  type PartCatalogItem,
  type Profile,
  type Task,
  type TaskStatus,
  type TaskType,
} from '@/types/database';

const ReportPdfModal = dynamic(
  () => import('@/components/reports/ReportPdfModal').then((m) => m.ReportPdfModal),
  { ssr: false }
);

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
  const adminDepartmentScope = useAppCache((s) => s.adminDepartmentScope);
  const effectiveScope = getEffectiveDepartmentScope(profile, adminDepartmentScope);

  const [tasks, setTasks] = useState<Task[]>(cachedTasks);
  const [profiles, setProfiles] = useState<Profile[]>(cachedProfiles);
  const [customers, setCustomers] = useState<Customer[]>(cachedCustomers);
  const [partsCatalog, setPartsCatalog] = useState<PartCatalogItem[]>(cachedParts);
  const [loading, setLoading] = useState(!tasksLoadedAt);
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [generatingPdfVariant, setGeneratingPdfVariant] =
    useState<ReportPdfVariant | null>(null);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [backupFeedback, setBackupFeedback] = useState<string | null>(null);

  // Filtros avanzados (incluye filtro por Tipo de parte)
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [typeFilter, setTypeFilter] = useState<TaskType | 'all'>('all');
  const [techFilter, setTechFilter] = useState('all');
  const [customerFilter, setCustomerFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<TaskStatus | 'all'>('all');

  const profileId = profile?.id;
  const profileRole = profile?.role;
  const profileDepartment = profile?.department ?? null;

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
        const [t, p, c, partsRes] = await Promise.all([
          listTasks(viewer, { force: silent }),
          listProfiles({ force: silent }),
          listCustomers({ force: silent }),
          listPartsCatalog({ force: silent }),
        ]);
        setTasks(t);
        setProfiles(p);
        setCustomers(c);
        setPartsCatalog(partsRes.parts);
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
    () => filterTasksByDepartmentScope(tasks, effectiveScope),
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

  const filteredTasks = useMemo(() => {
    return scopedTasks.filter((t) => {
      if (t.deleted_at) return false;
      if (dateFrom && t.created_at.slice(0, 10) < dateFrom) return false;
      if (dateTo && t.created_at.slice(0, 10) > dateTo) return false;
      if (typeFilter !== 'all' && resolveTaskType(t) !== typeFilter) return false;
      if (techFilter !== 'all') {
        if (techFilter === 'unassigned' && t.assigned_to !== null) return false;
        if (techFilter !== 'unassigned' && t.assigned_to !== techFilter) return false;
      }
      if (customerFilter !== 'all' && t.customer_id !== customerFilter) return false;
      if (statusFilter !== 'all' && normalizeTaskStatus(t.status) !== statusFilter) return false;
      return true;
    });
  }, [scopedTasks, dateFrom, dateTo, typeFilter, techFilter, customerFilter, statusFilter]);

  const kpis = useMemo(() => {
    const completed = filteredTasks.filter((t) => t.status === 'completed');
    const open = filteredTasks.filter(
      (t) => t.status !== 'completed' && t.status !== 'cancelled'
    );
    const closeRate =
      filteredTasks.length > 0
        ? Math.round((completed.length / filteredTasks.length) * 100)
        : 0;
    const completedWithTs = completed.filter((t) => t.completed_at);
    const avgHours =
      completedWithTs.length > 0
        ? (
            completedWithTs.reduce((acc, t) => {
              return acc + calculateBusinessHours(t.created_at, t.completed_at!, 0.1);
            }, 0) / completedWithTs.length
          ).toFixed(1)
        : '—';

    return {
      total: filteredTasks.length,
      completed: completed.length,
      open: open.length,
      closeRate,
      avgHours,
    };
  }, [filteredTasks]);

  const visibleTypes = useMemo(
    () => getVisibleTaskTypesForScope(effectiveScope),
    [effectiveScope]
  );

  const resolutionByType = useMemo(
    () => computeResolutionStatsByType(filteredTasks),
    [filteredTasks]
  );
  const visibleResolutionByType = useMemo(
    () =>
      resolutionByType.byType.filter((b) => visibleTypes.includes(b.taskType)),
    [resolutionByType.byType, visibleTypes]
  );

  const topConsumedParts = useMemo(() => {
    const agg = new Map<
      string,
      { name: string; ref?: string; qty: number; taskIds: Set<string> }
    >();
    for (const t of filteredTasks) {
      for (const m of t.materials_used || []) {
        const cleanName = m.name.trim();
        if (!cleanName) continue;
        const key = `${cleanName.toLowerCase()}::${(m.ref || '').trim().toLowerCase()}`;
        const existing = agg.get(key) || {
          name: cleanName,
          ref: m.ref?.trim() || undefined,
          qty: 0,
          taskIds: new Set<string>(),
        };
        existing.qty += Math.max(1, Number(m.qty) || 1);
        existing.taskIds.add(t.id);
        agg.set(key, existing);
      }
    }
    return Array.from(agg.values())
      .map((item) => ({
        name: item.name,
        ref: item.ref,
        qty: item.qty,
        taskCount: item.taskIds.size,
      }))
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 12);
  }, [filteredTasks]);

  const techStats = useMemo(() => {
    return scopedProfiles
      .filter((p) => p.role === 'technician')
      .filter((p) => techFilter === 'all' || p.id === techFilter)
      .map((tech) => {
        const assigned = filteredTasks.filter((t) => t.assigned_to === tech.id);
        const completed = assigned.filter((t) => t.status === 'completed');
        const avgHours =
          completed.length > 0
            ? (
                completed.reduce((acc, t) => {
                  return acc + calculateBusinessHours(t.created_at, t.completed_at, 0.1);
                }, 0) / completed.length
              ).toFixed(1)
            : '—';
        const rate =
          assigned.length > 0 ? Math.round((completed.length / assigned.length) * 100) : 0;
        return {
          tech,
          total: assigned.length,
          completed: completed.length,
          avgHours,
          rate,
        };
      });
  }, [scopedProfiles, filteredTasks, techFilter]);

  const topCustomers = useMemo(() => {
    return customers
      .filter((c) => customerFilter === 'all' || c.id === customerFilter)
      .map((c) => {
        const cTasks = filteredTasks.filter((t) => t.customer_id === c.id);
        const open = cTasks.filter(
          (t) => t.status !== 'completed' && t.status !== 'cancelled'
        ).length;
        return { customer: c, total: cTasks.length, open };
      })
      .filter((r) => r.total > 0)
      .sort((a, b) => b.total - a.total)
      .slice(0, 10);
  }, [customers, filteredTasks, customerFilter]);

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
  const hasFilters =
    Boolean(dateFrom) ||
    Boolean(dateTo) ||
    typeFilter !== 'all' ||
    techFilter !== 'all' ||
    customerFilter !== 'all' ||
    statusFilter !== 'all';

  const resetFilters = () => {
    setDateFrom('');
    setDateTo('');
    setTypeFilter('all');
    setTechFilter('all');
    setCustomerFilter('all');
    setStatusFilter('all');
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
        DEPARTMENT_META[resolveDepartment(t.department)].label,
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
        t.resolution || '',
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
  };

  const handleExportPDF = async (variant: ReportPdfVariant) => {
    setGeneratingPdfVariant(variant);
    try {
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

      const { downloadReportPDF } = await import('@/lib/report-pdf-generator');
      await downloadReportPDF({
        variant,
        departmentScope: effectiveScope,
        generatedBy: profile.full_name,
        filters: {
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
          typeLabel,
          technicianName: techLabel,
          customerName: custLabel,
          statusLabel,
          isSingleCustomer: customerFilter !== 'all',
        },
        kpis,
        resolutionByType: visibleResolutionByType.map((b) => ({
          label: getTaskTypeLabel(b.taskType, effectiveScope),
          count: b.count,
          formatted: b.formatted,
        })),
        topParts: topConsumedParts,
        partsCatalog: scopedPartsCatalog,
        profiles: scopedProfiles,
        techStats: techStats.map((r) => ({
          name: r.tech.full_name,
          total: r.total,
          completed: r.completed,
          rate: r.rate,
          avgHours: r.avgHours,
        })),
        topCustomers: topCustomers.map((r) => ({
          name: r.customer.name,
          total: r.total,
          open: r.open,
        })),
        tasks: filteredTasks,
      });
      setShowPdfModal(false);
    } finally {
      setGeneratingPdfVariant(null);
    }
  };

  const handleExportAdminBackup = async () => {
    if (profile.role !== 'admin') return;
    setExportingBackup(true);
    setBackupFeedback(null);
    try {
      const { exportAdminGlobalBackupJson } = await import('@/lib/admin-backup');
      const { counts } = await exportAdminGlobalBackupJson(profile);
      setBackupFeedback(
        `Backup global descargado: ${counts.tasks} partes, ${counts.customers} clientes, ${counts.equipments} equipos, ${counts.partsCatalog} productos y ${counts.profiles} usuarios.`
      );
    } catch (err) {
      setBackupFeedback(
        err instanceof Error ? err.message : 'No se pudo generar la copia de seguridad.'
      );
    } finally {
      setExportingBackup(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-charcoal flex items-center gap-2">
            <BarChart3 size={22} className="text-navy" /> Informes Operativos SAT
          </h1>
          <p className="text-xs text-mid-grey mt-0.5">
            {filteredTasks.length} parte{filteredTasks.length === 1 ? '' : 's'} en el período seleccionado · Ámbito:{' '}
            <strong>{getScopeDisplayLabel(effectiveScope)}</strong>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={exportFullPartsCsv}>
            <Download size={15} /> CSV Completo (Partes y Materiales)
          </Button>
          {profile.role === 'admin' && (
            <Button
              variant="secondary"
              size="sm"
              isLoading={exportingBackup}
              onClick={handleExportAdminBackup}
              title="Descargar copia de seguridad global en JSON (solo Admin)"
            >
              <DatabaseBackup size={15} /> Backup Global (.json)
            </Button>
          )}
          <Button
            variant="accent"
            size="sm"
            isLoading={Boolean(generatingPdfVariant)}
            onClick={() => setShowPdfModal(true)}
          >
            <FileDown size={15} /> Exportar PDF
          </Button>
        </div>
      </div>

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

      {showPdfModal && (
        <ReportPdfModal
          taskCount={filteredTasks.length}
          customerFilterLabel={
            customerFilter !== 'all'
              ? customers.find((c) => c.id === customerFilter)?.name
              : undefined
          }
          isSingleCustomer={customerFilter !== 'all'}
          generatingVariant={generatingPdfVariant}
          onClose={() => {
            if (!generatingPdfVariant) setShowPdfModal(false);
          }}
          onSelectVariant={handleExportPDF}
        />
      )}

      {/* Filtros avanzados */}
      <div className="bg-white rounded-md shadow-card p-4 border border-border/60 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div>
            <label className="block text-[11px] font-bold uppercase text-mid-grey mb-1">
              Desde
            </label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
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
              onChange={(e) => setDateTo(e.target.value)}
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
              htmlFor="reports-customer-combobox"
              className="block text-[11px] font-bold uppercase text-mid-grey mb-1"
            >
              Cliente
            </label>
            <CustomerCombobox
              inputId="reports-customer-combobox"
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
        {hasFilters && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 text-xs font-bold text-magenta hover:underline"
            >
              <RotateCcw size={13} /> Limpiar filtros
            </button>
          </div>
        )}
      </div>

      {/* KPIs del período */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-md shadow-card p-4 border-l-4 border-navy">
          <p className="text-xs font-bold text-mid-grey uppercase">Partes Filtrados</p>
          <p className="text-2xl font-bold text-charcoal mt-1">{kpis.total}</p>
        </div>
        <div className="bg-white rounded-md shadow-card p-4 border-l-4 border-success">
          <p className="text-xs font-bold text-mid-grey uppercase">Completados</p>
          <p className="text-2xl font-bold text-success mt-1">{kpis.completed}</p>
        </div>
        <div className="bg-white rounded-md shadow-card p-4 border-l-4 border-magenta">
          <p className="text-xs font-bold text-mid-grey uppercase">Tasa de Cierre</p>
          <p className="text-2xl font-bold text-charcoal mt-1">{kpis.closeRate}%</p>
        </div>
        <div className="bg-white rounded-md shadow-card p-4 border-l-4 border-petrol">
          <p className="text-xs font-bold text-mid-grey uppercase">Tiempo Medio Resol.</p>
          <p className="text-2xl font-bold text-navy mt-1">
            {kpis.avgHours === '—' ? '—' : `${kpis.avgHours}h`}
          </p>
        </div>
      </div>

      {loading ? (
        <div className="h-48 bg-white rounded-md animate-pulse shadow-card" />
      ) : (
        <>
          {/* Tiempo medio de cierre por tipo de parte */}
          <div className="bg-white rounded-md shadow-card p-5 border border-border/60 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-charcoal flex items-center gap-2">
                  <Timer size={18} className="text-magenta" /> Tiempo Medio de Cierre por Tipo de Parte
                </h2>
                <p className="text-xs text-mid-grey mt-0.5">
                  Calculado desde apertura hasta cierre excluyendo fines de semana
                </p>
              </div>
              <span className="text-xs font-bold text-navy bg-off-white border border-border px-2.5 py-1 rounded-xs">
                Media global: {resolutionByType.global.formatted} ({resolutionByType.global.count})
              </span>
            </div>
            <div
              className={`grid grid-cols-2 ${
                visibleResolutionByType.length === 2
                  ? 'lg:grid-cols-2'
                  : 'lg:grid-cols-4'
              } gap-3`}
            >
              {visibleResolutionByType.map((item) => (
                <div
                  key={item.taskType}
                  className="p-3 bg-off-white border border-border/80 rounded-sm space-y-1"
                >
                  <p className="text-xs font-bold text-dark-grey">
                    {getTaskTypeLabel(item.taskType, effectiveScope)}
                  </p>
                  <p className="text-lg font-extrabold text-charcoal">{item.formatted}</p>
                  <p className="text-[11px] text-mid-grey">
                    {item.count} cierre{item.count === 1 ? '' : 's'}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Productos y Servicios más consumidos */}
            <div className="bg-white rounded-md shadow-card p-5 border border-border/60 overflow-x-auto">
              <h2 className="text-base font-bold text-charcoal mb-4 flex items-center gap-2">
                <Package size={18} className="text-magenta" /> Productos / Servicios Más Consumidos
              </h2>
              {topConsumedParts.length === 0 ? (
                <p className="text-sm text-mid-grey">
                  No se han registrado productos ni servicios en los partes filtrados.
                </p>
              ) : (
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-border text-xs uppercase text-mid-grey">
                      <th className="py-2 pr-3">Producto / Servicio</th>
                      <th className="py-2 px-2">Ref.</th>
                      <th className="py-2 px-2 text-center">Partes</th>
                      <th className="py-2 pl-2 text-right">Unidades</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {topConsumedParts.map((row) => (
                      <tr key={`${row.name}-${row.ref || ''}`}>
                        <td className="py-2.5 pr-3 font-semibold text-charcoal">{row.name}</td>
                        <td className="py-2.5 px-2 text-xs text-mid-grey">{row.ref || '—'}</td>
                        <td className="py-2.5 px-2 text-center">{row.taskCount}</td>
                        <td className="py-2.5 pl-2 text-right font-bold text-navy">
                          {row.qty}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* Top Clientes */}
            <div className="bg-white rounded-md shadow-card p-5 border border-border/60 overflow-x-auto">
              <h2 className="text-base font-bold text-charcoal mb-4">
                Partes por Cliente (Top 10)
              </h2>
              {topCustomers.length === 0 ? (
                <p className="text-sm text-mid-grey">
                  No hay partes que coincidan con los filtros seleccionados.
                </p>
              ) : (
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-border text-xs uppercase text-mid-grey">
                      <th className="py-2 pr-3">Cliente</th>
                      <th className="py-2 px-2 text-center">Total Partes</th>
                      <th className="py-2 pl-2 text-right">Abiertos</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {topCustomers.map((row) => (
                      <tr key={row.customer.id}>
                        <td className="py-3 pr-3 font-semibold text-charcoal">
                          {row.customer.name}
                        </td>
                        <td className="py-3 px-2 text-center font-bold">{row.total}</td>
                        <td className="py-3 pl-2 text-right text-magenta font-bold">
                          {row.open}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* Tabla resumen por técnico */}
          <div className="bg-white rounded-md shadow-card p-5 border border-border/60 overflow-x-auto">
            <h2 className="text-base font-bold text-charcoal mb-4">
              Rendimiento por Técnico
            </h2>
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-border text-xs uppercase text-mid-grey">
                  <th className="py-2 pr-3">Técnico</th>
                  <th className="py-2 px-2 text-center">Totales</th>
                  <th className="py-2 px-2 text-center">Cerrados</th>
                  <th className="py-2 px-2 text-center">Tasa</th>
                  <th className="py-2 pl-2 text-right">Ø Resol.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {techStats.map((row) => (
                  <tr key={row.tech.id}>
                    <td className="py-3 pr-3 font-semibold text-charcoal">
                      {row.tech.full_name}
                    </td>
                    <td className="py-3 px-2 text-center">{row.total}</td>
                    <td className="py-3 px-2 text-center font-bold text-success">
                      {row.completed}
                    </td>
                    <td className="py-3 px-2 text-center">{row.rate}%</td>
                    <td className="py-3 pl-2 text-right text-navy font-bold">
                      {row.avgHours === '—' ? '—' : `${row.avgHours}h`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
