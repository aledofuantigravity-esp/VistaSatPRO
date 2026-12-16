'use client';

import { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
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
}: {
  techs: ExtendedTechRow[];
}) {
  const mounted = useClientMounted();
  const chartData = techs.slice(0, 10).map((t) => ({
    name: t.name.split(' ')[0] || t.name,
    Cerrados: t.completed,
    Abiertos: t.open,
  }));

  if (chartData.length === 0) return null;

  return (
    <div className="bg-white rounded-md shadow-card p-4 sm:p-5 border border-border/60 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-charcoal">
            Carga y Cierres por Técnico
          </h3>
          <p className="text-xs text-mid-grey">Top técnicos en el periodo filtrado</p>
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

      {!mounted ? (
        <div className="h-56 bg-off-white animate-pulse rounded-sm" />
      ) : (
        <div className="h-56 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
              <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#666666' }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#666666' }} />
              <Tooltip contentStyle={tooltipStyle} />
              <Bar dataKey="Cerrados" stackId="a" fill="#1A7A4A" />
              <Bar dataKey="Abiertos" stackId="a" fill="#CF095E" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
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
