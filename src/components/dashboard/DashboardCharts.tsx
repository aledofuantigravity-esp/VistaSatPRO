'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Clock, Layers, Timer, TrendingUp, Users } from 'lucide-react';
import {
  computeResolutionStatsByType,
  isOpenTask,
} from '@/lib/dashboard-helpers';
import { getUserRoleDisplayLabel } from '@/lib/departments';
import {
  getInstallationVocabulary,
  getTaskTypeLabel,
  getTaskTypeShortLabel,
  getVisibleTaskTypesForScope,
} from '@/lib/task-type-labels';
import {
  normalizeTaskStatus,
  resolveTaskType,
  TASK_STATUS_META,
  type AdminDepartmentScope,
  type Task,
  type TaskStatus,
  type TaskType,
} from '@/types/database';

interface DashboardChartsProps {
  tasks: Task[];
  departmentScope?: AdminDepartmentScope;
}

type MobileChartTab = 'timeline' | 'types' | 'status' | 'creators';

const CREATOR_CHART_COLORS = [
  '#002169',
  '#CF095E',
  '#004876',
  '#5E3654',
  '#1A7A4A',
  '#EA7267',
];

const TYPE_CHART_COLORS: Record<TaskType, string> = {
  installation: '#004876',
  rma_incident: '#002169',
  cxc_incident: '#CF095E',
  project_incident: '#D97706',
  task: '#5E3654',
};

export function DashboardCharts({
  tasks,
  departmentScope = 'all',
}: DashboardChartsProps) {
  const [mounted, setMounted] = useState(false);
  const [isDesktop, setIsDesktop] = useState(true);
  const [mobileTab, setMobileTab] = useState<MobileChartTab>('timeline');
  const [typeScope, setTypeScope] = useState<'active' | 'all'>('active');
  const [creatorScope, setCreatorScope] = useState<'all' | 'active'>('all');

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const sync = () => {
      setIsDesktop(mq.matches);
      setMounted(true);
    };
    const t = setTimeout(sync, 0);
    mq.addEventListener('change', sync);
    return () => {
      clearTimeout(t);
      mq.removeEventListener('change', sync);
    };
  }, []);

  const axisStroke = '#666666';
  const gridStroke = '#E5E7EB';
  const tooltipStyle = {
    backgroundColor: '#FFFFFF',
    borderColor: '#DDDDDD',
    color: '#222222',
    fontSize: '12px',
    borderRadius: '6px',
  };

  const visibleTypes = useMemo(
    () => getVisibleTaskTypesForScope(departmentScope),
    [departmentScope]
  );
  const instVocab = getInstallationVocabulary(departmentScope);

  // 0. Estadística de Tiempo Medio de Cierre diferenciado por Tipo de Parte
  const resolutionStats = useMemo(() => computeResolutionStatsByType(tasks), [tasks]);
  const visibleResolutionByType = useMemo(
    () =>
      resolutionStats.byType.filter((s) => visibleTypes.includes(s.taskType)),
    [resolutionStats.byType, visibleTypes]
  );
  const maxAvgHours = useMemo(() => {
    const values = visibleResolutionByType
      .map((s) => s.avgHours ?? 0)
      .filter((v) => v > 0);
    return values.length > 0 ? Math.max(...values) : 1;
  }, [visibleResolutionByType]);

  // 1. Evolución últimos 14 días (abiertos vs. completados)
  const timelineData = useMemo(() => {
    const days: Array<{ key: string; label: string; creados: number; cerrados: number }> = [];
    const now = new Date();
    for (let i = 13; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit' });
      days.push({ key, label, creados: 0, cerrados: 0 });
    }
    const byKey = new Map(days.map((d) => [d.key, d]));
    for (const t of tasks) {
      const cBucket = byKey.get(t.created_at.slice(0, 10));
      if (cBucket) cBucket.creados += 1;
      if (t.completed_at) {
        const dBucket = byKey.get(t.completed_at.slice(0, 10));
        if (dBucket) dBucket.cerrados += 1;
      }
    }
    return days;
  }, [tasks]);

  const timelineTotals = useMemo(() => {
    const opened = timelineData.reduce((acc, d) => acc + d.creados, 0);
    const closed = timelineData.reduce((acc, d) => acc + d.cerrados, 0);
    return { opened, closed, net: closed - opened };
  }, [timelineData]);

  // 2. Distribución por Tipo de Parte (Donut)
  const typeBreakdown = useMemo(() => {
    const source = typeScope === 'active' ? tasks.filter(isOpenTask) : tasks;
    const total = source.length;

    return {
      total,
      items: visibleTypes.map((tt) => {
        const count = source.filter((t) => resolveTaskType(t) === tt).length;
        const pct = total > 0 ? Math.round((count / total) * 100) : 0;
        return {
          taskType: tt,
          name: getTaskTypeLabel(tt, departmentScope),
          shortName: getTaskTypeShortLabel(tt, departmentScope),
          count,
          pct,
          color: TYPE_CHART_COLORS[tt],
        };
      }),
    };
  }, [tasks, typeScope, visibleTypes, departmentScope]);

  // 3. Partes por Estado (Barras horizontales limpias con los 4 estados únicos)
  const statusData = useMemo(() => {
    const statuses: TaskStatus[] = ['pending', 'in_progress', 'completed', 'cancelled'];
    return statuses.map((st) => ({
      name: TASK_STATUS_META[st].label,
      count: tasks.filter((t) => normalizeTaskStatus(t.status) === st).length,
      color: TASK_STATUS_META[st].color,
    }));
  }, [tasks]);

  // 4. Comparativa de Partes Creados por Usuario
  const creatorBreakdown = useMemo(() => {
    const source = creatorScope === 'active' ? tasks.filter(isOpenTask) : tasks;
    const total = source.length;
    const grouped = new Map<
      string,
      {
        id: string;
        name: string;
        roleLabel?: string;
        total: number;
        open: number;
        completed: number;
      }
    >();

    for (const t of source) {
      const id = t.created_by || 'unknown';
      const name = t.creator?.full_name || 'Usuario del sistema';
      const roleLabel = t.creator?.role
        ? getUserRoleDisplayLabel({
            role: t.creator.role,
            department: t.creator.department ?? null,
          })
        : undefined;
      const existing = grouped.get(id) || {
        id,
        name,
        roleLabel,
        total: 0,
        open: 0,
        completed: 0,
      };
      existing.total += 1;
      if (isOpenTask(t)) existing.open += 1;
      if (normalizeTaskStatus(t.status) === 'completed') existing.completed += 1;
      if (existing.name === 'Usuario del sistema' && t.creator?.full_name) {
        existing.name = t.creator.full_name;
      }
      if (!existing.roleLabel && roleLabel) {
        existing.roleLabel = roleLabel;
      }
      grouped.set(id, existing);
    }

    const sorted = Array.from(grouped.values()).sort((a, b) => {
      if (b.total !== a.total) return b.total - a.total;
      return a.name.localeCompare(b.name, 'es');
    });

    const items = sorted.map((item, idx) => ({
      ...item,
      shortName: item.name.length > 18 ? `${item.name.slice(0, 16)}…` : item.name,
      pct: total > 0 ? Math.round((item.total / total) * 100) : 0,
      color: CREATOR_CHART_COLORS[idx % CREATOR_CHART_COLORS.length],
    }));

    return { total, items };
  }, [tasks, creatorScope]);

  const showCard = (id: MobileChartTab) => isDesktop || mobileTab === id;

  return (
    <div className="space-y-4 min-w-0">
      {/* Estadística destacada: Tiempo Medio de Cierre por Tipo de Parte */}
      <section className="bg-white rounded-md shadow-card p-4 sm:p-5 border border-border/60 space-y-3.5 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 min-w-0">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-charcoal flex items-center gap-2">
              <Timer size={18} className="text-magenta flex-shrink-0" />
              Tiempo Medio de Cierre por Tipo de Parte
            </h2>
            <p className="text-xs text-mid-grey mt-0.5">
              Promedio real desde la apertura hasta el cierre en partes completados (sin fines de semana)
            </p>
          </div>
          <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-off-white border border-border rounded-sm self-start sm:self-auto">
            <Clock size={14} className="text-navy flex-shrink-0" />
            <span className="text-xs font-bold text-charcoal">
              Media global: {resolutionStats.global.formatted}
            </span>
            <span className="text-[11px] text-mid-grey">
              ({resolutionStats.global.count} cierres)
            </span>
          </div>
        </div>

        <div
          className={`grid grid-cols-2 ${
            visibleResolutionByType.length === 2 ? 'lg:grid-cols-2' : 'lg:grid-cols-4'
          } gap-2.5 sm:gap-3`}
        >
          {visibleResolutionByType.map((item) => {
            const barPct =
              item.avgHours !== null && maxAvgHours > 0
                ? Math.max(8, Math.round((item.avgHours / maxAvgHours) * 100))
                : 0;
            const barColor = TYPE_CHART_COLORS[item.taskType];
            const cardLabel =
              item.taskType === 'installation'
                ? instVocab.plural
                : item.taskType === 'rma_incident'
                  ? 'Incidencias RMA'
                  : item.taskType === 'cxc_incident'
                    ? 'Incidencias CXC'
                    : 'Tareas';

            return (
              <div
                key={item.taskType}
                className="p-3 sm:p-3.5 bg-off-white rounded-sm border border-border/80 space-y-2 min-w-0"
              >
                <div className="flex items-center justify-between gap-1.5 min-w-0">
                  <span className="text-xs font-bold text-dark-grey truncate">
                    {cardLabel}
                  </span>
                  <span
                    className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                    style={{ backgroundColor: barColor }}
                  />
                </div>

                <div className="text-lg sm:text-xl font-extrabold text-charcoal leading-none">
                  {item.formatted}
                </div>

                <div className="h-1.5 w-full bg-border/70 rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${barPct}%`,
                      backgroundColor: barColor,
                    }}
                  />
                </div>

                <p className="text-[11px] text-mid-grey font-medium">
                  {item.count === 0
                    ? 'Aún sin cierres'
                    : item.count === 1
                    ? '1 parte cerrado'
                    : `${item.count} partes cerrados`}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Selector de gráfica en smartphone para evitar scroll infinito */}
      {!isDesktop && (
        <div
          className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 bg-white p-2 rounded-md border border-border/60 shadow-card"
          role="tablist"
          aria-label="Selector de gráficas"
        >
          {(
            [
              { id: 'timeline', label: 'Evolución 14d' },
              { id: 'types', label: 'Por Tipo' },
              { id: 'status', label: 'Por Estado' },
              { id: 'creators', label: 'Por Usuario' },
            ] as Array<{ id: MobileChartTab; label: string }>
          ).map((tabItem) => (
            <button
              key={tabItem.id}
              type="button"
              role="tab"
              aria-selected={mobileTab === tabItem.id}
              onClick={() => setMobileTab(tabItem.id)}
              className={`py-2 px-2 text-xs font-bold rounded-sm transition-colors text-center ${
                mobileTab === tabItem.id
                  ? 'bg-navy text-white'
                  : 'bg-off-white text-dark-grey hover:bg-navy/5'
              }`}
            >
              {tabItem.label}
            </button>
          ))}
        </div>
      )}

      {/* Rejilla de 4 Gráficas Profesionales (sin comparativa Top 5 técnicos) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 min-w-0">
        {/* 1. Evolución últimos 14 días */}
        {showCard('timeline') && (
          <div className="bg-white rounded-md shadow-card p-4 sm:p-5 border border-border/60 min-w-0">
            <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
              <div>
                <h2 className="text-base font-bold text-charcoal flex items-center gap-2">
                  <TrendingUp size={17} className="text-navy" />
                  Evolución Últimos 14 Días
                </h2>
                <p className="text-xs text-mid-grey mt-0.5">
                  Partes abiertos ({timelineTotals.opened}) vs. completados ({timelineTotals.closed})
                </p>
              </div>
              <span
                className={`px-2 py-0.5 text-[11px] font-bold rounded-xs ${
                  timelineTotals.net >= 0
                    ? 'bg-success/15 text-success'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                Balance: {timelineTotals.net >= 0 ? `+${timelineTotals.net}` : timelineTotals.net}
              </span>
            </div>

            <div className="h-56 w-full min-w-0">
              {mounted ? (
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <AreaChart
                    data={timelineData}
                    margin={{ top: 8, right: 8, left: -20, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: axisStroke }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: axisStroke }} />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Area
                      type="monotone"
                      dataKey="creados"
                      name="Abiertos"
                      stroke="#002169"
                      fill="#002169"
                      fillOpacity={0.16}
                      strokeWidth={2}
                    />
                    <Area
                      type="monotone"
                      dataKey="cerrados"
                      name="Completados"
                      stroke="#1A7A4A"
                      fill="#1A7A4A"
                      fillOpacity={0.18}
                      strokeWidth={2}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-full bg-off-white rounded-sm animate-pulse" />
              )}
            </div>
          </div>
        )}

        {/* 2. Distribución por Tipo de Parte (Donut + Leyenda) */}
        {showCard('types') && (
          <div className="bg-white rounded-md shadow-card p-4 sm:p-5 border border-border/60 min-w-0">
            <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
              <div>
                <h2 className="text-base font-bold text-charcoal flex items-center gap-2">
                  <Layers size={17} className="text-magenta" />
                  Distribución por Tipo de Parte
                </h2>
                <p className="text-xs text-mid-grey mt-0.5">
                  {departmentScope === 'project'
                    ? 'Reparto operativo entre Montajes y Tareas'
                    : `Reparto operativo entre ${instVocab.singular}, RMA, CXC y Tareas`}
                </p>
              </div>
              <div className="inline-flex border border-border rounded-xs overflow-hidden text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setTypeScope('active')}
                  className={`px-2.5 py-1 ${
                    typeScope === 'active'
                      ? 'bg-navy text-white'
                      : 'bg-off-white text-mid-grey hover:text-charcoal'
                  }`}
                >
                  Activos
                </button>
                <button
                  type="button"
                  onClick={() => setTypeScope('all')}
                  className={`px-2.5 py-1 ${
                    typeScope === 'all'
                      ? 'bg-navy text-white'
                      : 'bg-off-white text-mid-grey hover:text-charcoal'
                  }`}
                >
                  Todos
                </button>
              </div>
            </div>

            {typeBreakdown.total === 0 ? (
              <div className="h-56 flex items-center justify-center text-sm text-mid-grey bg-off-white rounded-sm">
                Sin partes en este filtro.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center min-w-0">
                <div className="h-52 w-full min-w-0">
                  {mounted ? (
                    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                      <PieChart>
                        <Pie
                          data={typeBreakdown.items.filter((i) => i.count > 0)}
                          dataKey="count"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={46}
                          outerRadius={74}
                          paddingAngle={3}
                        >
                          {typeBreakdown.items
                            .filter((i) => i.count > 0)
                            .map((entry) => (
                              <Cell key={entry.taskType} fill={entry.color} />
                            ))}
                        </Pie>
                        <Tooltip contentStyle={tooltipStyle} />
                      </PieChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="h-full bg-off-white rounded-sm animate-pulse" />
                  )}
                </div>

                <div className="space-y-2 min-w-0">
                  {typeBreakdown.items.map((item) => (
                    <div
                      key={item.taskType}
                      className="flex items-center justify-between gap-2 p-2 bg-off-white rounded-xs border border-border/70 text-xs"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                          style={{ backgroundColor: item.color }}
                        />
                        <span className="font-semibold text-charcoal truncate">{item.name}</span>
                      </span>
                      <span className="font-extrabold text-charcoal flex-shrink-0">
                        {item.count}{' '}
                        <span className="text-[11px] font-normal text-mid-grey">
                          ({item.pct}%)
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* 3. Partes por Estado (Barras horizontales limpias, legibles en móvil) */}
        {showCard('status') && (
          <div className="bg-white rounded-md shadow-card p-4 sm:p-5 border border-border/60 min-w-0">
            <h2 className="text-base font-bold text-charcoal mb-0.5">Partes por Estado</h2>
            <p className="text-xs text-mid-grey mb-3">
              Distribución actual de la carga operativa
            </p>
            <div className="h-56 w-full min-w-0">
              {mounted ? (
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <BarChart
                    data={statusData}
                    layout="vertical"
                    margin={{ top: 4, right: 16, left: 6, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} horizontal={false} />
                    <XAxis
                      type="number"
                      allowDecimals={false}
                      tick={{ fontSize: 11, fill: axisStroke }}
                    />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={86}
                      tick={{ fontSize: 11, fill: axisStroke }}
                    />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Bar dataKey="count" name="Partes" radius={[0, 4, 4, 0]}>
                      {statusData.map((entry, idx) => (
                        <Cell key={idx} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-full bg-off-white rounded-sm animate-pulse" />
              )}
            </div>
          </div>
        )}

        {/* 4. Comparativa de Partes Creados por Usuario */}
        {showCard('creators') && (
          <div className="bg-white rounded-md shadow-card p-4 sm:p-5 border border-border/60 space-y-3 min-w-0">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-base font-bold text-charcoal flex items-center gap-2">
                  <Users size={17} className="text-navy" />
                  Partes Creados por Usuario
                </h2>
                <p className="text-xs text-mid-grey mt-0.5">
                  Comparativa sobre {creatorBreakdown.total} parte(s) ·{' '}
                  {creatorBreakdown.items.length} usuario(s)
                </p>
              </div>
              <div className="inline-flex border border-border rounded-xs overflow-hidden text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setCreatorScope('all')}
                  className={`px-2.5 py-1 ${
                    creatorScope === 'all'
                      ? 'bg-navy text-white'
                      : 'bg-off-white text-mid-grey hover:text-charcoal'
                  }`}
                >
                  Todos
                </button>
                <button
                  type="button"
                  onClick={() => setCreatorScope('active')}
                  className={`px-2.5 py-1 ${
                    creatorScope === 'active'
                      ? 'bg-navy text-white'
                      : 'bg-off-white text-mid-grey hover:text-charcoal'
                  }`}
                >
                  Activos
                </button>
              </div>
            </div>

            {creatorBreakdown.total === 0 ? (
              <div className="h-56 flex items-center justify-center text-sm text-mid-grey bg-off-white rounded-sm">
                Sin partes en este filtro.
              </div>
            ) : (
              <div className="space-y-3 min-w-0">
                <div className="h-44 w-full min-w-0">
                  {mounted ? (
                    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                      <BarChart
                        data={creatorBreakdown.items.slice(0, 8)}
                        layout="vertical"
                        margin={{ top: 4, right: 16, left: 4, bottom: 4 }}
                      >
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke={gridStroke}
                          horizontal={false}
                        />
                        <XAxis
                          type="number"
                          allowDecimals={false}
                          tick={{ fontSize: 11, fill: axisStroke }}
                        />
                        <YAxis
                          type="category"
                          dataKey="shortName"
                          width={110}
                          tick={{ fontSize: 11, fill: axisStroke }}
                        />
                        <Tooltip contentStyle={tooltipStyle} />
                        <Bar dataKey="total" name="Partes creados" radius={[0, 4, 4, 0]}>
                          {creatorBreakdown.items.slice(0, 8).map((entry) => (
                            <Cell key={entry.id} fill={entry.color} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="h-full bg-off-white rounded-sm animate-pulse" />
                  )}
                </div>

                <div className="space-y-1.5 pt-2 border-t border-border/70">
                  {creatorBreakdown.items.slice(0, 6).map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 text-xs min-w-0"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                          style={{ backgroundColor: item.color }}
                        />
                        <span className="font-semibold text-charcoal truncate">{item.name}</span>
                        {item.roleLabel && (
                          <span className="hidden sm:inline text-[10px] text-mid-grey flex-shrink-0">
                            ({item.roleLabel})
                          </span>
                        )}
                      </span>
                      <span className="font-bold text-charcoal flex-shrink-0 whitespace-nowrap">
                        {item.total}{' '}
                        <span className="text-[11px] font-normal text-mid-grey">
                          ({item.pct}% · {item.open} ab. / {item.completed} cerr.)
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
