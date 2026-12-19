'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Bell,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  PlusCircle,
  Printer,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import { DashboardNotificationsWidget } from '@/components/dashboard/DashboardNotificationsWidget';
import { DashboardOperationalLists } from '@/components/dashboard/DashboardOperationalLists';
import { KpiDrilldownPanel } from '@/components/dashboard/KpiDrilldownPanel';
import { TaskTypeBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { PullToRefreshIndicator } from '@/components/ui/PullToRefreshIndicator';
import { useAuth } from '@/hooks/useAuth';
import { useNotifications } from '@/hooks/useNotifications';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { listTasks } from '@/lib/data-service';
import {
  filterTasksByDepartmentScope,
  getEffectiveDepartmentScope,
  getScopeDisplayLabel,
} from '@/lib/departments';
import {
  computeDashboardMetrics,
  DEFAULT_STALE_TASK_DAYS,
  filterTasksByKpi,
  getScheduledInstallations,
  getStaleOpenTasks,
  getTaskInactivityDays,
  getUnscheduledInstallations,
  sortOpenTasksByPriorityAndAge,
  type DashboardKpiFilter,
} from '@/lib/dashboard-helpers';
import { findProblematicEquipments } from '@/lib/equipment-history';
import { useAppCache } from '@/store/app-cache';
import type { Profile, Task } from '@/types/database';

const DashboardCharts = dynamic(
  () =>
    import('@/components/dashboard/DashboardCharts').then((m) => m.DashboardCharts),
  {
    ssr: false,
    loading: () => (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {[1, 2].map((i) => (
          <div
            key={i}
            className="bg-white rounded-md shadow-card border border-border/60 p-4 space-y-3 animate-pulse"
          >
            <div className="flex items-center justify-between">
              <div className="h-4 w-40 bg-bg-input rounded-xs" />
              <div className="h-3 w-16 bg-bg-input rounded-xs" />
            </div>
            <div className="h-48 bg-off-white rounded-sm border border-border/40" />
          </div>
        ))}
      </div>
    ),
  }
);

export default function DashboardPage() {
  const { profile } = useAuth();
  const { unreadCount } = useNotifications();
  const cachedTasks = useAppCache((s) => s.tasks);
  const tasksLoadedAt = useAppCache((s) => s.tasksLoadedAt);
  const adminDepartmentScope = useAppCache((s) => s.adminDepartmentScope);
  const effectiveScope = getEffectiveDepartmentScope(profile, adminDepartmentScope);
  const showDepartmentBadge = profile?.role === 'admin' && effectiveScope === 'all';

  const [tasks, setTasks] = useState<Task[]>(cachedTasks);
  const [loading, setLoading] = useState(!tasksLoadedAt);
  const [activeKpi, setActiveKpi] = useState<DashboardKpiFilter | null>(null);
  const [showStaleList, setShowStaleList] = useState(false);
  const [showProblematicEquipments, setShowProblematicEquipments] = useState(false);
  const [mobileDashTab, setMobileDashTab] = useState<'ops' | 'charts'>('ops');

  const profileId = profile?.id;
  const profileRole = profile?.role;
  const profileDepartment = profile?.department ?? null;

  const loadData = useCallback(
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
        const t = await listTasks(viewer, { force: silent });
        setTasks(t);
      } finally {
        setLoading(false);
      }
    },
    [profileId, profileRole, profileDepartment]
  );

  useEffect(() => {
    const t = setTimeout(() => void loadData(), 0);
    const handler = () => void loadData(true);
    window.addEventListener('vistasat:notification-received', handler);
    window.addEventListener('vistasat:offline-synced', handler);
    return () => {
      clearTimeout(t);
      window.removeEventListener('vistasat:notification-received', handler);
      window.removeEventListener('vistasat:offline-synced', handler);
    };
  }, [loadData]);

  const isCoord = profile?.role === 'admin' || profile?.role === 'coordinator';
  const pullRefresh = usePullToRefresh(() => loadData(true));

  const scopedTasks = useMemo(() => {
    if (!profile) return [];
    const byDept = filterTasksByDepartmentScope(tasks, effectiveScope);
    if (isCoord) return byDept;
    return byDept.filter((t) => t.assigned_to === profile.id);
  }, [tasks, isCoord, profile, effectiveScope]);

  const metrics = useMemo(() => computeDashboardMetrics(scopedTasks), [scopedTasks]);

  const openTasks = useMemo(
    () => sortOpenTasksByPriorityAndAge(scopedTasks),
    [scopedTasks]
  );
  const scheduledInstallations = useMemo(
    () => getScheduledInstallations(scopedTasks),
    [scopedTasks]
  );
  const unscheduledInstallations = useMemo(
    () => getUnscheduledInstallations(scopedTasks),
    [scopedTasks]
  );
  const staleTasks = useMemo(
    () => getStaleOpenTasks(scopedTasks),
    [scopedTasks]
  );
  const problematicEquipments = useMemo(
    () =>
      isCoord && effectiveScope !== 'project'
        ? findProblematicEquipments(scopedTasks, { windowDays: 60, minIncidents: 3 })
        : [],
    [isCoord, effectiveScope, scopedTasks]
  );

  const drilldownTasks = useMemo(() => {
    if (!activeKpi) return [];
    return filterTasksByKpi(scopedTasks, activeKpi);
  }, [scopedTasks, activeKpi]);

  const toggleKpi = (kpi: DashboardKpiFilter) => {
    setActiveKpi((prev) => (prev === kpi ? null : kpi));
  };

  if (!profile) return null;

  const todayFormatted = new Date().toLocaleDateString('es-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  const notificationsHeaderButton = (
    <Link href="/notifications">
      <Button
        variant="onDark"
        size="sm"
        className={
          unreadCount > 0
            ? '!border-magenta !bg-magenta/25 hover:!bg-magenta/35 shadow-[0_0_16px_rgba(213,8,86,0.35)]'
            : ''
        }
      >
        <Bell size={15} className={unreadCount > 0 ? 'notif-bell-ring' : ''} />
        <span>Notificaciones</span>
        {unreadCount > 0 && (
          <span className="relative inline-flex items-center justify-center ml-0.5">
            <span
              aria-hidden="true"
              className="absolute inset-0 rounded-full bg-magenta opacity-75 animate-ping pointer-events-none"
            />
            <span className="relative bg-magenta text-white text-[11px] font-extrabold px-1.5 py-0.5 rounded-full min-w-[20px] leading-none text-center notif-badge-glow">
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          </span>
        )}
      </Button>
    </Link>
  );

  return (
    <div className="p-3 sm:p-6 space-y-3 sm:space-y-5 max-w-7xl mx-auto overflow-x-hidden">
      <PullToRefreshIndicator
        pullDistance={pullRefresh.pullDistance}
        refreshing={pullRefresh.refreshing}
        readyToRelease={pullRefresh.readyToRelease}
      />

      {/* Cabecera Ejecutiva / Operativa */}
      <div className="relative overflow-hidden bg-gradient-to-r from-navy to-petrol text-white rounded-xl sm:rounded-md shadow-card p-3 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 sm:gap-4 min-w-0">
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(207,9,94,0.22),transparent_55%)] pointer-events-none"
        />
        <div className="relative z-10 min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-white/80">
            <span className="px-2 py-0.5 bg-magenta text-white rounded-xs">
              {isCoord ? 'Centro de Control SAT' : 'Mi Jornada en Campo'} ·{' '}
              {getScopeDisplayLabel(effectiveScope)}
            </span>
            <span className="capitalize">{todayFormatted}</span>
          </div>
          <h1 className="text-lg sm:text-2xl font-bold text-white leading-tight truncate">
            Hola, {profile.full_name}
          </h1>
          <p className="text-xs text-white/80 tabular-nums">
            {loading
              ? 'Actualizando resumen operativo...'
              : isCoord
              ? `${metrics.activeCount} partes activos · ${metrics.scheduledInstallationsCount} inst. programadas · ${
                  metrics.overdueCount > 0
                    ? `${metrics.overdueCount} SLA vencido(s)`
                    : 'SLA al día'
                }`
              : `${metrics.activeCount} partes tuyos abiertos · ${metrics.scheduledInstallationsCount} inst. citadas · ${metrics.unscheduledInstallationsCount} sin fecha`}
          </p>
        </div>

        <div className="relative z-10 hidden sm:flex flex-wrap items-center gap-2">
          {isCoord ? (
            <>
              <span className="hidden sm:inline-flex">{notificationsHeaderButton}</span>
              <Link href="/reports" className="hidden sm:inline-flex">
                <Button variant="onDark" size="sm">
                  <BarChart3 size={15} /> Informes
                </Button>
              </Link>
              <Link href="/tasks/new">
                <Button variant="accent" size="sm">
                  <PlusCircle size={15} /> Nueva Tarea
                </Button>
              </Link>
            </>
          ) : (
            <>
              <Link href="/tasks">
                <Button variant="onDark" size="sm">
                  Mis tareas <ArrowRight size={14} />
                </Button>
              </Link>
              <Link href="/tasks/new">
                <Button variant="accent" size="sm">
                  <PlusCircle size={15} /> Nueva Tarea
                </Button>
              </Link>
            </>
          )}
        </div>
      </div>

      {/* 4 accesos rápidos de 1 toque en Smartphone */}
      <div className="sm:hidden grid grid-cols-4 gap-1.5">
        <Link
          href="/tasks/new"
          className="bg-magenta text-white rounded-xl py-2 px-1 flex flex-col items-center justify-center gap-1 shadow-card text-[10px] font-bold active:scale-95 transition-transform"
        >
          <PlusCircle size={15} />
          <span className="truncate">+ Parte</span>
        </Link>
        <Link
          href="/tasks"
          className="bg-white text-navy border border-border rounded-xl py-2 px-1 flex flex-col items-center justify-center gap-1 shadow-card text-[10px] font-bold active:scale-95 transition-transform"
        >
          <Wrench size={15} className="text-navy" />
          <span className="truncate">Tareas</span>
        </Link>
        <Link
          href={isCoord ? '/calendar' : '/installations'}
          className="bg-white text-navy border border-border rounded-xl py-2 px-1 flex flex-col items-center justify-center gap-1 shadow-card text-[10px] font-bold active:scale-95 transition-transform"
        >
          <CalendarDays size={15} className="text-petrol" />
          <span className="truncate">{isCoord ? 'Agenda' : 'Instalac.'}</span>
        </Link>
        <Link
          href="/notifications"
          className="relative bg-white text-navy border border-border rounded-xl py-2 px-1 flex flex-col items-center justify-center gap-1 shadow-card text-[10px] font-bold active:scale-95 transition-transform"
        >
          <Bell size={15} className={unreadCount > 0 ? 'text-magenta' : 'text-navy'} />
          <span className="truncate">Avisos</span>
          {unreadCount > 0 && (
            <span className="absolute top-1 right-1.5 px-1 min-w-[16px] h-4 rounded-full bg-magenta text-white text-[9px] font-extrabold flex items-center justify-center leading-none">
              {unreadCount > 9 ? '9+' : unreadCount}
            </span>
          )}
        </Link>
      </div>

      {/* Selector segmentado móvil: Operativa | Gráficas (solo Coordinador/Admin) */}
      {isCoord && (
        <div
          className="sm:hidden grid grid-cols-2 p-1 bg-white rounded-xl border border-border shadow-card text-xs font-bold"
          role="tablist"
          aria-label="Vista móvil del panel general"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mobileDashTab === 'ops'}
            onClick={() => setMobileDashTab('ops')}
            className={`py-2 rounded-lg transition-colors ${
              mobileDashTab === 'ops'
                ? 'bg-navy text-white'
                : 'text-mid-grey hover:text-charcoal'
            }`}
          >
            Operativa
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileDashTab === 'charts'}
            onClick={() => setMobileDashTab('charts')}
            className={`py-2 rounded-lg transition-colors ${
              mobileDashTab === 'charts'
                ? 'bg-navy text-white'
                : 'text-mid-grey hover:text-charcoal'
            }`}
          >
            Gráficas
          </button>
        </div>
      )}

      {/* Bloque Operativa (Notificaciones + KPIs + Listas prioritarias) */}
      <div
        className={`${
          isCoord && mobileDashTab !== 'ops' ? 'hidden sm:block' : 'block'
        } space-y-3.5 sm:space-y-5`}
      >
        {/* Bloque destacado de Notificaciones para todos los perfiles */}
        <DashboardNotificationsWidget isCoord={isCoord} />

        {/* Tarjetas KPI compactas horizontales en Smartphone */}
        <div
          className="sm:hidden flex overflow-x-auto no-scrollbar gap-2 pb-0.5 snap-x"
          aria-label="Indicadores rápidos"
        >
          <MobileCompactKpiCard
            label={isCoord ? 'Pendientes' : 'Pendientes'}
            value={loading ? '…' : String(metrics.pendingCount)}
            icon={<Clock size={14} />}
            colorClass="bg-petrol"
            active={activeKpi === 'pending'}
            onClick={() => toggleKpi('pending')}
          />
          <MobileCompactKpiCard
            label="En Proceso"
            value={loading ? '…' : String(metrics.inProgressCount)}
            icon={<Wrench size={14} />}
            colorClass="bg-navy"
            active={activeKpi === 'in_progress'}
            onClick={() => toggleKpi('in_progress')}
          />
          <MobileCompactKpiCard
            label="Urgentes"
            value={loading ? '…' : String(metrics.urgentHighCount)}
            icon={<AlertTriangle size={14} />}
            colorClass="bg-magenta"
            active={activeKpi === 'urgent_high'}
            onClick={() => toggleKpi('urgent_high')}
          />
          {(isCoord || metrics.slaRiskCount > 0) && (
            <MobileCompactKpiCard
              label="SLA Riesgo"
              value={loading ? '…' : String(metrics.slaRiskCount)}
              icon={<ShieldAlert size={14} />}
              colorClass={
                metrics.overdueCount > 0
                  ? 'bg-danger'
                  : metrics.dueTodayCount > 0
                  ? 'bg-amber-600'
                  : 'bg-success'
              }
              active={activeKpi === 'sla_risk'}
              onClick={() => toggleKpi('sla_risk')}
            />
          )}
          {(isCoord || metrics.slaRiskCount === 0) && (
            <MobileCompactKpiCard
              label="Completadas"
              value={loading ? '…' : String(metrics.completedCount)}
              icon={<CheckCircle2 size={14} />}
              colorClass="bg-success"
              active={activeKpi === 'completed'}
              onClick={() => toggleKpi('completed')}
            />
          )}
        </div>

        {/* Tarjetas KPI interactivas (Escritorio) */}
        <div
          className={`hidden sm:grid gap-2.5 sm:gap-3 ${
            isCoord ? 'grid-cols-2 lg:grid-cols-5' : 'grid-cols-2 lg:grid-cols-4'
          }`}
        >
        <KPICard
          label={isCoord ? 'Pendientes' : 'Mis Pendientes'}
          sublabel="Por iniciar"
          value={loading ? '…' : String(metrics.pendingCount)}
          icon={<Clock size={18} />}
          colorClass="bg-petrol"
          active={activeKpi === 'pending'}
          onClick={() => toggleKpi('pending')}
        />

        <KPICard
          label="En Proceso"
          sublabel="Actualmente en curso"
          value={loading ? '…' : String(metrics.inProgressCount)}
          icon={<Wrench size={18} />}
          colorClass="bg-navy"
          active={activeKpi === 'in_progress'}
          onClick={() => toggleKpi('in_progress')}
        />

        <KPICard
          label="Urgentes / Alta"
          sublabel="Prioridad crítica y alta"
          value={loading ? '…' : String(metrics.urgentHighCount)}
          icon={<AlertTriangle size={18} />}
          colorClass="bg-magenta"
          active={activeKpi === 'urgent_high'}
          onClick={() => toggleKpi('urgent_high')}
        />

        {isCoord ? (
          <>
            <KPICard
              label="SLA en Riesgo"
              sublabel={
                loading
                  ? 'Calculando SLA…'
                  : metrics.overdueCount > 0
                  ? `${metrics.overdueCount} venc. · ${metrics.dueTodayCount} hoy`
                  : metrics.dueTodayCount > 0
                  ? `${metrics.dueTodayCount} vence(n) hoy`
                  : metrics.slaOnTrackPct !== null
                  ? `${metrics.slaOnTrackPct}% en plazo`
                  : 'Sin plazos activos'
              }
              value={loading ? '…' : String(metrics.slaRiskCount)}
              icon={<ShieldAlert size={18} />}
              colorClass={
                metrics.overdueCount > 0
                  ? 'bg-danger'
                  : metrics.dueTodayCount > 0
                  ? 'bg-amber-600'
                  : 'bg-success'
              }
              active={activeKpi === 'sla_risk'}
              onClick={() => toggleKpi('sla_risk')}
              progressPct={loading ? null : metrics.slaOnTrackPct}
              progressColorClass={
                metrics.overdueCount > 0 ? 'bg-danger' : 'bg-success'
              }
            />

            <KPICard
              label="Completadas"
              sublabel={
                loading
                  ? '…'
                  : `Cierre ${metrics.closeRate}% · Ø ${metrics.avgHoursFormatted}`
              }
              value={loading ? '…' : String(metrics.completedCount)}
              icon={<CheckCircle2 size={18} />}
              colorClass="bg-success"
              active={activeKpi === 'completed'}
              onClick={() => toggleKpi('completed')}
              progressPct={loading ? null : metrics.closeRate}
              progressColorClass="bg-success"
              className="col-span-2 lg:col-span-1"
            />
          </>
        ) : metrics.slaRiskCount > 0 ? (
          <KPICard
            label="SLA en Riesgo"
            sublabel={
              metrics.overdueCount > 0
                ? `${metrics.overdueCount} vencido(s) · ${metrics.dueTodayCount} hoy`
                : `${metrics.dueTodayCount} vence(n) hoy`
            }
            value={loading ? '…' : String(metrics.slaRiskCount)}
            icon={<ShieldAlert size={18} />}
            colorClass={metrics.overdueCount > 0 ? 'bg-danger' : 'bg-amber-600'}
            active={activeKpi === 'sla_risk'}
            onClick={() => toggleKpi('sla_risk')}
          />
        ) : (
          <KPICard
            label="Completadas"
            sublabel={
              loading
                ? '…'
                : `Cierre ${metrics.closeRate}% · Ø ${metrics.avgHoursFormatted}`
            }
            value={loading ? '…' : String(metrics.completedCount)}
            icon={<CheckCircle2 size={18} />}
            colorClass="bg-success"
            active={activeKpi === 'completed'}
            onClick={() => toggleKpi('completed')}
            progressPct={loading ? null : metrics.closeRate}
            progressColorClass="bg-success"
          />
        )}
      </div>

      {activeKpi && (
        <KpiDrilldownPanel
          activeKpi={activeKpi}
          tasks={drilldownTasks}
          isCoord={isCoord}
          onClose={() => setActiveKpi(null)}
        />
      )}

      {!loading && staleTasks.length > 0 && (
        <section className="bg-amber-50/90 border border-amber-300 border-l-4 border-l-amber-500 rounded-md shadow-card overflow-hidden">
          <div className="px-3.5 py-2.5 sm:px-4 sm:py-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs sm:text-sm text-charcoal min-w-0">
              <AlertTriangle size={17} className="text-amber-600 flex-shrink-0" />
              <span>
                <strong className="text-amber-900">
                  {staleTasks.length} parte{staleTasks.length === 1 ? '' : 's'} estancado
                  {staleTasks.length === 1 ? '' : 's'}
                </strong>{' '}
                sin actividad desde hace ≥ {DEFAULT_STALE_TASK_DAYS} días laborables (L–V)
              </span>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                type="button"
                onClick={() => setShowStaleList((prev) => !prev)}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-amber-300 text-amber-900 text-xs font-bold rounded-xs hover:bg-amber-100 transition-colors"
              >
                {showStaleList ? 'Ocultar' : 'Ver detalle'}
                {showStaleList ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
              <Link
                href="/tasks?stale=1"
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-navy text-white text-xs font-bold rounded-xs hover:bg-navy-dark transition-colors"
              >
                Ver todos <ArrowRight size={13} />
              </Link>
            </div>
          </div>

          {showStaleList && (
            <ul className="border-t border-amber-200 bg-white divide-y divide-border/60">
              {staleTasks.slice(0, 5).map((st) => {
                const days = getTaskInactivityDays(st);
                return (
                  <li key={st.id}>
                    <Link
                      href={`/tasks/${st.id}`}
                      className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 hover:bg-amber-50/40 transition-colors text-xs"
                    >
                      <div className="min-w-0 flex flex-wrap items-center gap-2">
                        <span className="font-extrabold text-navy">{st.code}</span>
                        <TaskTypeBadge taskType={st.task_type} department={st.department} />
                        <span className="font-semibold text-charcoal truncate">
                          {st.customer?.name || 'Cliente'}
                        </span>
                        <span className="text-mid-grey">
                          · {st.assignee?.full_name || 'Sin asignar'}
                        </span>
                      </div>
                      <span
                        title={`Sin actividad registrada desde hace ${days} días laborables (L–V)`}
                        className="px-2 py-0.5 bg-amber-100 text-amber-900 font-bold rounded-xs tabular-nums flex-shrink-0"
                      >
                        Sin mov. · {days}d
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {!loading && problematicEquipments.length > 0 && (
        <section className="bg-magenta/[0.05] border border-magenta/30 border-l-4 border-l-magenta rounded-md shadow-card overflow-hidden">
          <div className="px-3.5 py-2.5 sm:px-4 sm:py-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs sm:text-sm text-charcoal min-w-0">
              <Printer size={17} className="text-magenta flex-shrink-0" />
              <span>
                <strong className="text-navy-dark">
                  {problematicEquipments.length} máquina
                  {problematicEquipments.length === 1 ? '' : 's'} reincidente
                  {problematicEquipments.length === 1 ? '' : 's'}
                </strong>{' '}
                con ≥ 3 incidencias CXC/RMA en los últimos 60 días
              </span>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                type="button"
                onClick={() => setShowProblematicEquipments((prev) => !prev)}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-magenta/35 text-magenta text-xs font-bold rounded-xs hover:bg-magenta/10 transition-colors"
              >
                {showProblematicEquipments ? 'Ocultar' : 'Ver detalle'}
                {showProblematicEquipments ? (
                  <ChevronUp size={14} />
                ) : (
                  <ChevronDown size={14} />
                )}
              </button>
              <Link
                href="/equipment"
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-navy text-white text-xs font-bold rounded-xs hover:bg-navy-dark transition-colors"
              >
                Ver parque <ArrowRight size={13} />
              </Link>
            </div>
          </div>

          {showProblematicEquipments && (
            <ul className="border-t border-magenta/20 bg-white divide-y divide-border/60">
              {problematicEquipments.slice(0, 5).map((eq) => (
                <li key={eq.normalizedSerial}>
                  <Link
                    href={`/equipment?q=${encodeURIComponent(eq.serialNumber)}`}
                    className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 hover:bg-magenta/[0.04] transition-colors text-xs"
                  >
                    <div className="min-w-0 flex flex-wrap items-center gap-2">
                      <span className="font-extrabold text-navy">{eq.model}</span>
                      <span className="font-bold text-charcoal">
                        · S/N {eq.serialNumber}
                      </span>
                      <span className="text-mid-grey truncate">
                        · {eq.customerName}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      {eq.totalPartsReplaced60d > 0 && (
                        <span className="px-2 py-0.5 bg-off-white border border-border text-dark-grey font-semibold rounded-xs tabular-nums">
                          {eq.totalPartsReplaced60d} pieza{eq.totalPartsReplaced60d === 1 ? '' : 's'}
                        </span>
                      )}
                      <span className="px-2 py-0.5 bg-magenta/10 text-magenta font-bold rounded-xs tabular-nums">
                        {eq.incidents60d} averías (60d)
                      </span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="bg-white rounded-md shadow-card border border-border/60 border-l-[5px] border-l-navy/30 p-4 space-y-3 animate-pulse"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <div className="h-3.5 w-24 bg-bg-input rounded-xs" />
                  <div className="h-4 w-16 bg-bg-input rounded-sm" />
                </div>
                <div className="h-5 w-16 bg-bg-input rounded-sm" />
              </div>
              <div className="h-4 w-3/5 bg-bg-input rounded-xs" />
              <div className="h-3 w-full bg-off-white rounded-xs" />
              <div className="pt-2 border-t border-border/60 flex items-center justify-between">
                <div className="h-5 w-20 bg-bg-input rounded-sm" />
                <div className="flex items-center gap-1.5">
                  <div className="w-5 h-5 rounded-full bg-bg-input" />
                  <div className="h-3 w-20 bg-bg-input rounded-xs" />
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <DashboardOperationalLists
          openTasks={openTasks}
          scheduledInstallations={scheduledInstallations}
          unscheduledInstallations={unscheduledInstallations}
          isCoord={isCoord}
          showDepartment={showDepartmentBadge}
          departmentScope={effectiveScope}
        />
      )}
      </div>

      {/* Bloque Gráficas (siempre visible en escritorio, pestaña dedicada en móvil) */}
      {isCoord && !loading && (
        <div className={mobileDashTab !== 'charts' ? 'hidden sm:block' : 'block'}>
          <DashboardCharts tasks={scopedTasks} departmentScope={effectiveScope} />
        </div>
      )}
    </div>
  );
}

function KPICard({
  label,
  sublabel,
  value,
  icon,
  colorClass,
  active,
  onClick,
  progressPct,
  progressColorClass = 'bg-navy',
  className = '',
}: {
  label: string;
  sublabel: string;
  value: string;
  icon: React.ReactNode;
  colorClass: string;
  active: boolean;
  onClick: () => void;
  progressPct?: number | null;
  progressColorClass?: string;
  className?: string;
}) {
  const clampedPct =
    typeof progressPct === 'number' && !Number.isNaN(progressPct)
      ? Math.max(0, Math.min(100, progressPct))
      : null;

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`text-left bg-white rounded-xl sm:rounded-md shadow-card p-3 sm:p-4 border-2 transition-all hover:-translate-y-0.5 cursor-pointer min-w-0 flex flex-col justify-between gap-2 ${
        active
          ? 'border-navy ring-2 ring-navy/20'
          : 'border-border/50 hover:border-navy/40'
      } ${className}`}
    >
      <div className="flex items-start justify-between gap-2 w-full">
        <div className={`inline-flex p-2 rounded-sm ${colorClass} text-white flex-shrink-0`}>
          {icon}
        </div>
        <span
          className={`inline-flex items-center gap-0.5 text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-xs ${
            active ? 'bg-navy text-white' : 'text-mid-grey bg-off-white'
          }`}
        >
          {active ? (
            <>
              Activo <ChevronUp size={11} />
            </>
          ) : (
            <>
              Ver <ChevronDown size={11} />
            </>
          )}
        </span>
      </div>

      <div className="min-w-0 w-full">
        <div className="text-2xl font-extrabold text-charcoal leading-none tabular-nums">
          {value}
        </div>
        <div className="text-xs font-bold text-charcoal mt-1.5 leading-snug truncate">
          {label}
        </div>
        <div className="hidden sm:block text-[11px] text-mid-grey mt-0.5 truncate tabular-nums">
          {sublabel}
        </div>
        {clampedPct !== null && (
          <div className="h-1.5 w-full bg-off-white rounded-full overflow-hidden mt-2 border border-border/40">
            <div
              className={`h-full rounded-full transition-all duration-500 ${progressColorClass}`}
              style={{ width: `${clampedPct}%` }}
            />
          </div>
        )}
      </div>
    </button>
  );
}

function MobileCompactKpiCard({
  label,
  value,
  icon,
  colorClass,
  active,
  onClick,
}: {
  label: string;
  value: string;
  icon: React.ReactNode;
  colorClass: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`snap-start min-w-[108px] flex-shrink-0 text-left bg-white rounded-xl shadow-card px-2.5 py-2 border transition-all flex flex-col gap-1.5 ${
        active
          ? 'border-navy ring-2 ring-navy/25 bg-navy/[0.03]'
          : 'border-border/70'
      }`}
    >
      <div className="flex items-center justify-between gap-2 w-full">
        <span className={`inline-flex p-1.5 rounded-sm ${colorClass} text-white`}>
          {icon}
        </span>
        <span className="text-lg font-extrabold text-charcoal leading-none tabular-nums">
          {value}
        </span>
      </div>
      <span className="text-[11px] font-bold text-charcoal leading-tight truncate">
        {label}
      </span>
    </button>
  );
}
