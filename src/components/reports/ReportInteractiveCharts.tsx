'use client';

import { useEffect, useState } from 'react';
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
import type {
  BacklogAgingBucket,
  ExtendedTechRow,
  PartsCostBreakdown,
} from '@/lib/report-analytics-extended';
import type { ReportTimelineBucket } from '@/lib/report-analytics';

const tooltipStyle = {
  backgroundColor: '#FFFFFF',
  borderColor: '#DDDDDD',
  color: '#222222',
  fontSize: '12px',
  borderRadius: '6px',
};

function useClientMounted(): boolean {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setMounted(true), 0);
    return () => clearTimeout(t);
  }, []);
  return mounted;
}

export function ReportTimelineChart({
  data,
  granularityLabel,
}: {
  data: ReportTimelineBucket[];
  granularityLabel: string;
}) {
  const mounted = useClientMounted();

  return (
    <div className="bg-white rounded-md shadow-card p-4 sm:p-5 border border-border/60 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-charcoal">
            Evolución Temporal: Aperturas vs. Cierres
          </h3>
          <p className="text-xs text-mid-grey">{granularityLabel}</p>
        </div>
        <div className="flex items-center gap-3 text-[11px] font-bold">
          <span className="inline-flex items-center gap-1.5 text-navy">
            <span className="w-2.5 h-2.5 rounded-full bg-navy" /> Abiertos
          </span>
          <span className="inline-flex items-center gap-1.5 text-success">
            <span className="w-2.5 h-2.5 rounded-full bg-success" /> Cerrados
          </span>
        </div>
      </div>

      {data.length === 0 ? (
        <p className="text-xs text-mid-grey py-12 text-center">
          No hay datos suficientes para trazar la evolución temporal.
        </p>
      ) : !mounted ? (
        <div className="h-56 bg-off-white animate-pulse rounded-sm" />
      ) : (
        <div className="h-56 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#666666' }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#666666' }} />
              <Tooltip contentStyle={tooltipStyle} />
              <Area
                type="monotone"
                dataKey="opened"
                name="Abiertos"
                stroke="#002169"
                fill="#002169"
                fillOpacity={0.14}
                strokeWidth={2}
              />
              <Area
                type="monotone"
                dataKey="closed"
                name="Cerrados"
                stroke="#1A7A4A"
                fill="#1A7A4A"
                fillOpacity={0.16}
                strokeWidth={2}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

const AGING_COLORS = ['#1A7A4A', '#004876', '#B46A08', '#D40000'];

export function ReportBacklogAgingChart({
  buckets,
  onSelectBucket,
}: {
  buckets: BacklogAgingBucket[];
  onSelectBucket?: (bucket: BacklogAgingBucket) => void;
}) {
  const mounted = useClientMounted();
  const totalOpen = buckets.reduce((sum, b) => sum + b.count, 0);

  return (
    <div className="bg-white rounded-md shadow-card p-4 sm:p-5 border border-border/60 space-y-3">
      <div>
        <h3 className="text-sm font-extrabold text-charcoal">
          Antigüedad del Backlog Abierto ({totalOpen})
        </h3>
        <p className="text-xs text-mid-grey">
          Pulsa cualquier barra o tarjeta para ver los partes de ese tramo
        </p>
      </div>

      {totalOpen === 0 ? (
        <p className="text-xs text-mid-grey py-12 text-center">
          No hay partes abiertos en el periodo filtrado.
        </p>
      ) : (
        <>
          {!mounted ? (
            <div className="h-44 bg-off-white animate-pulse rounded-sm" />
          ) : (
            <div className="h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={buckets} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#666666' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#666666' }} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Bar
                    dataKey="count"
                    name="Partes abiertos"
                    maxBarSize={48}
                    radius={[4, 4, 0, 0]}
                    onClick={(_, idx) => {
                      const b = buckets[idx];
                      if (b && b.count > 0 && onSelectBucket) onSelectBucket(b);
                    }}
                    className="cursor-pointer"
                  >
                    {buckets.map((b, i) => (
                      <Cell key={b.id} fill={AGING_COLORS[i] || '#002169'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          <div className="grid grid-cols-4 gap-1.5 pt-1">
            {buckets.map((b, i) => (
              <button
                key={b.id}
                type="button"
                disabled={b.count === 0}
                onClick={() => b.count > 0 && onSelectBucket?.(b)}
                className="p-2 rounded-xs bg-off-white hover:bg-navy/5 border border-border/70 text-center disabled:opacity-50 cursor-pointer transition-colors"
              >
                <span
                  className="block text-[10px] font-bold"
                  style={{ color: AGING_COLORS[i] }}
                >
                  {b.label}
                </span>
                <span className="block text-sm font-extrabold text-charcoal tabular-nums">
                  {b.count}
                </span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export function ReportTechPerformanceChart({
  techs,
  onSelectTech,
}: {
  techs: ExtendedTechRow[];
  onSelectTech?: (tech: ExtendedTechRow) => void;
}) {
  const mounted = useClientMounted();
  const visibleTechs = techs.slice(0, 12);

  if (visibleTechs.length === 0) return null;

  const isSingle = visibleTechs.length === 1;
  const gridClass = isSingle
    ? 'grid grid-cols-1'
    : visibleTechs.length === 2
    ? 'grid grid-cols-1 md:grid-cols-2 gap-3'
    : 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3';

  return (
    <div className="bg-white rounded-md shadow-card p-4 sm:p-5 border border-border/60 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-charcoal">
            Carga y Cierres por Técnico
          </h3>
          <p className="text-xs text-mid-grey">
            Proporción de cierre y carga activa · Pulsa cualquier tarjeta para ver sus partes
          </p>
        </div>
        <div className="flex items-center gap-3 text-[11px] font-bold">
          <span className="inline-flex items-center gap-1.5 text-success">
            <span className="w-2.5 h-2.5 rounded-full bg-success" /> Cerrados
          </span>
          <span className="inline-flex items-center gap-1.5 text-magenta">
            <span className="w-2.5 h-2.5 rounded-full bg-magenta" /> Abiertos
          </span>
        </div>
      </div>

      <div className={gridClass}>
        {visibleTechs.map((t) => {
          const hasData = t.completed + t.open > 0;
          const donutData = hasData
            ? [
                { name: 'Cerrados', value: t.completed, color: '#1A7A4A' },
                { name: 'Abiertos', value: t.open, color: '#CF095E' },
              ].filter((d) => d.value > 0)
            : [{ name: 'Sin partes', value: 1, color: '#E5E7EB' }];

          const donutSize = isSingle ? 140 : 112;
          const innerR = isSingle ? 44 : 34;
          const outerR = isSingle ? 62 : 49;

          return (
            <button
              key={t.id}
              type="button"
              onClick={() => onSelectTech?.(t)}
              className={`w-full text-left rounded-sm border border-border/80 bg-off-white/40 hover:bg-off-white hover:border-navy/40 transition-colors p-3.5 sm:p-4 ${
                onSelectTech ? 'cursor-pointer' : ''
              }`}
            >
              <div
                className={`flex items-center gap-4 ${
                  isSingle ? 'flex-col sm:flex-row sm:gap-6' : ''
                }`}
              >
                {/* Donut circular */}
                <div
                  className="relative flex-shrink-0 flex items-center justify-center"
                  style={{ width: donutSize, height: donutSize }}
                >
                  {!mounted ? (
                    <div className="w-full h-full rounded-full bg-off-white animate-pulse border border-border/60" />
                  ) : (
                    <>
                      <PieChart width={donutSize} height={donutSize}>
                        <Pie
                          data={donutData}
                          dataKey="value"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={innerR}
                          outerRadius={outerR}
                          startAngle={90}
                          endAngle={-270}
                          paddingAngle={t.completed > 0 && t.open > 0 ? 3 : 0}
                          stroke="none"
                          isAnimationActive={false}
                        >
                          {donutData.map((entry) => (
                            <Cell key={entry.name} fill={entry.color} />
                          ))}
                        </Pie>
                        {hasData && <Tooltip contentStyle={tooltipStyle} />}
                      </PieChart>
                      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                        <span
                          className={`font-extrabold text-charcoal tabular-nums leading-none ${
                            isSingle ? 'text-xl' : 'text-base'
                          }`}
                        >
                          {t.rate}%
                        </span>
                        <span className="text-[10px] font-bold uppercase tracking-wide text-mid-grey mt-0.5">
                          cierre
                        </span>
                      </div>
                    </>
                  )}
                </div>

                {/* Detalle numérico del técnico */}
                <div className="min-w-0 flex-1 w-full space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold text-charcoal truncate">{t.name}</p>
                      <p className="text-[11px] text-mid-grey truncate">{t.roleLabel}</p>
                    </div>
                    <span className="px-2 py-0.5 text-[11px] font-extrabold rounded-xs bg-navy/10 text-navy flex-shrink-0 tabular-nums">
                      {t.total} {t.total === 1 ? 'parte' : 'partes'}
                    </span>
                  </div>

                  <div
                    className={`grid gap-2 ${
                      isSingle ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2'
                    }`}
                  >
                    <div className="px-2.5 py-1.5 rounded-xs bg-white border border-border/70">
                      <span className="text-[10px] font-bold uppercase text-mid-grey block">
                        Cerrados
                      </span>
                      <span className="text-sm font-extrabold text-success tabular-nums">
                        {t.completed}
                      </span>
                    </div>
                    <div className="px-2.5 py-1.5 rounded-xs bg-white border border-border/70">
                      <span className="text-[10px] font-bold uppercase text-mid-grey block">
                        Abiertos
                      </span>
                      <span className="text-sm font-extrabold text-magenta tabular-nums">
                        {t.open}
                      </span>
                    </div>
                    <div className="px-2.5 py-1.5 rounded-xs bg-white border border-border/70">
                      <span className="text-[10px] font-bold uppercase text-mid-grey block">
                        Ø Resolución
                      </span>
                      <span className="text-xs font-extrabold text-navy tabular-nums">
                        {t.avgHours}
                      </span>
                    </div>
                    <div className="px-2.5 py-1.5 rounded-xs bg-white border border-border/70">
                      <span className="text-[10px] font-bold uppercase text-mid-grey block">
                        SLA %
                      </span>
                      <span className="text-xs font-extrabold text-charcoal tabular-nums">
                        {t.slaCompliancePct !== null ? `${t.slaCompliancePct}%` : '—'}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-mid-grey">
                    <span>
                      {t.uniqueCustomers} {t.uniqueCustomers === 1 ? 'cliente' : 'clientes'} atendidos
                    </span>
                    {t.staleOpenCount > 0 && (
                      <span className="px-1.5 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-800 rounded-xs">
                        {t.staleOpenCount} estancado(s)
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ReportCostByCustomerChart({
  byCustomer,
  onSelectCustomer,
}: {
  byCustomer: PartsCostBreakdown['byCustomer'];
  onSelectCustomer?: (row: PartsCostBreakdown['byCustomer'][number]) => void;
}) {
  const mounted = useClientMounted();
  const top = byCustomer.slice(0, 8).map((c) => ({
    ...c,
    shortName: c.customerName.slice(0, 18),
  }));

  if (top.length === 0) return null;

  return (
    <div className="bg-white rounded-md shadow-card p-4 sm:p-5 border border-border/60 space-y-3">
      <div>
        <h3 className="text-sm font-extrabold text-charcoal">
          Top Clientes por Coste Estimado de Repuestos (€)
        </h3>
        <p className="text-xs text-mid-grey">
          Calculado con la tarifa orientativa configurada en el catálogo
        </p>
      </div>

      {!mounted ? (
        <div className="h-56 bg-off-white animate-pulse rounded-sm" />
      ) : (
        <div className="h-56 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={top} margin={{ top: 8, right: 12, left: -8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
              <XAxis dataKey="shortName" tick={{ fontSize: 10, fill: '#666666' }} />
              <YAxis tick={{ fontSize: 11, fill: '#666666' }} />
              <Tooltip contentStyle={tooltipStyle} />
              <Bar
                dataKey="estimatedCost"
                name="Coste est. (€)"
                fill="#004876"
                maxBarSize={48}
                radius={[4, 4, 0, 0]}
                onClick={(_, idx) => {
                  const row = top[idx];
                  if (row && onSelectCustomer) onSelectCustomer(row);
                }}
                className="cursor-pointer"
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
