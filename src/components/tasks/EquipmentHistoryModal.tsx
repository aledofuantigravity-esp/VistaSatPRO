'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ExternalLink,
  Gauge,
  History,
  Package,
  Wrench,
  X,
} from 'lucide-react';
import { PriorityBadge, StatusBadge, TaskTypeBadge } from '@/components/ui/Badge';
import { listTasksBySerialNumber } from '@/lib/data-service';
import {
  buildEquipmentHistory,
  normalizeSerialNumber,
} from '@/lib/equipment-history';
import type { Profile, Task } from '@/types/database';

interface EquipmentHistoryModalProps {
  serial: string;
  currentTaskId?: string;
  viewer: Pick<Profile, 'id' | 'role' | 'department'>;
  initialTasks?: Task[];
  onClose: () => void;
}

function formatDateShort(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
  });
}

function formatNum(value: number | null): string {
  if (value === null) return '—';
  return value.toLocaleString('es-ES');
}

export function EquipmentHistoryModal({
  serial,
  currentTaskId,
  viewer,
  initialTasks,
  onClose,
}: EquipmentHistoryModalProps) {
  const [tasks, setTasks] = useState<Task[]>(() => initialTasks ?? []);
  const [loading, setLoading] = useState(!initialTasks);

  useEffect(() => {
    let active = true;
    const key = normalizeSerialNumber(serial);
    if (key.length < 3 || initialTasks) return;

    void listTasksBySerialNumber(serial, viewer)
      .then((res) => {
        if (active) setTasks(res);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [serial, viewer, initialTasks]);

  const summary = useMemo(
    () => buildEquipmentHistory(serial, tasks),
    [serial, tasks]
  );

  const latestMeter = summary.meterHistory[0] || null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="equipment-history-title"
    >
      <div
        className="w-full max-w-3xl max-h-[90vh] bg-white border border-border rounded-md shadow-elevated flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabecera corporativa azul marino */}
        <div className="bg-navy text-white px-4 py-3.5 sm:px-5 sm:py-4 border-b-4 border-magenta flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-white/80">
                <History size={14} className="text-magenta" /> Ficha e Historial de Equipo
              </span>
              {summary.isRecurrent && (
                <span className="px-2 py-0.5 bg-magenta text-white text-[10px] font-bold uppercase rounded-xs inline-flex items-center gap-1">
                  <AlertTriangle size={11} /> Reincidente ({summary.recentIncidents60d} en 60d)
                </span>
              )}
            </div>
            <h2
              id="equipment-history-title"
              className="text-base sm:text-lg font-extrabold text-white mt-0.5 break-all"
            >
              S/N: {summary.displaySerial || serial}
            </h2>
            <p className="text-xs text-white/80 truncate mt-0.5">
              {[summary.latestModel, summary.latestCustomerName]
                .filter(Boolean)
                .join(' · ') || 'Equipo registrado en partes SAT'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar historial del equipo"
            className="p-1.5 text-white/80 hover:text-white hover:bg-white/10 rounded-xs transition-colors flex-shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {/* Contenido con scroll */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5 bg-bg-app">
          {loading ? (
            <div className="py-10 text-center text-sm text-mid-grey">
              Consultando historial del equipo...
            </div>
          ) : summary.totalTasks === 0 ? (
            <div className="bg-white border border-border rounded-sm p-6 text-center text-sm text-mid-grey">
              No se han encontrado otros partes registrados con el Nº de Serie{' '}
              <strong className="text-charcoal">{serial}</strong>.
            </div>
          ) : (
            <>
              {/* Mini KPIs */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <div className="bg-white border border-border rounded-sm p-3">
                  <span className="text-[10px] font-bold uppercase text-mid-grey block">
                    Intervenciones
                  </span>
                  <span className="text-lg font-extrabold text-navy tabular-nums">
                    {summary.totalTasks}
                  </span>
                </div>
                <div className="bg-white border border-border rounded-sm p-3">
                  <span className="text-[10px] font-bold uppercase text-mid-grey block">
                    Abiertos / Cerrados
                  </span>
                  <span className="text-lg font-extrabold text-charcoal tabular-nums">
                    {summary.openTasks} / {summary.completedTasks}
                  </span>
                </div>
                <div className="bg-white border border-border rounded-sm p-3">
                  <span className="text-[10px] font-bold uppercase text-mid-grey block">
                    Último Total Copias
                  </span>
                  <span className="text-lg font-extrabold text-navy tabular-nums">
                    {latestMeter ? formatNum(latestMeter.total) : '—'}
                  </span>
                </div>
                <div className="bg-white border border-border rounded-sm p-3">
                  <span className="text-[10px] font-bold uppercase text-mid-grey block">
                    Media Mensual Est.
                  </span>
                  <span className="text-lg font-extrabold text-petrol tabular-nums">
                    {summary.estimatedMonthlyCopies != null
                      ? `${formatNum(summary.estimatedMonthlyCopies)}/mes`
                      : '—'}
                  </span>
                  {summary.estimatedMonthlyCopies == null &&
                    summary.meterHistory.length >= 2 && (
                      <span className="text-[10px] text-mid-grey block mt-0.5">
                        {summary.hasNegativeMeterDelta
                          ? 'Reinicio de contador'
                          : 'Requiere ≥ 7 días'}
                      </span>
                    )}
                </div>
                <div className="col-span-2 sm:col-span-1 bg-white border border-border rounded-sm p-3">
                  <span className="text-[10px] font-bold uppercase text-mid-grey block">
                    Piezas Sustituidas
                  </span>
                  <span className="text-lg font-extrabold text-magenta tabular-nums">
                    {summary.materialsHistory.length}
                  </span>
                </div>
              </div>

              {/* Evolución de contadores CXC */}
              {summary.meterHistory.length > 0 && (
                <section className="bg-white border border-border rounded-sm overflow-hidden">
                  <div className="px-3.5 py-2.5 bg-off-white border-b border-border flex items-center gap-2">
                    <Gauge size={15} className="text-magenta" />
                    <h3 className="text-xs font-bold uppercase text-navy">
                      Evolución de Contadores (CXC)
                    </h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-off-white/60 text-[10px] uppercase text-mid-grey border-b border-border">
                        <tr>
                          <th className="py-2 px-3">Fecha</th>
                          <th className="py-2 px-3">Parte</th>
                          <th className="py-2 px-3 text-right">B/N</th>
                          <th className="py-2 px-3 text-right">Color</th>
                          <th className="py-2 px-3 text-right">Total</th>
                          <th className="py-2 px-3 text-right">Variación</th>
                          <th className="py-2 px-3 text-right">Ritmo/mes</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60 tabular-nums">
                        {summary.meterHistory.map((pt) => (
                          <tr key={pt.taskId} className="hover:bg-off-white/50">
                            <td className="py-2 px-3 text-mid-grey">
                              {formatDateShort(pt.dateIso)}
                            </td>
                            <td className="py-2 px-3 font-bold text-navy">
                              <Link
                                href={`/tasks/${pt.taskId}`}
                                onClick={onClose}
                                className="hover:underline"
                              >
                                {pt.code}
                              </Link>
                            </td>
                            <td className="py-2 px-3 text-right font-semibold text-charcoal">
                              {formatNum(pt.meterBw)}
                            </td>
                            <td className="py-2 px-3 text-right font-semibold text-charcoal">
                              {formatNum(pt.meterColor)}
                            </td>
                            <td className="py-2 px-3 text-right font-extrabold text-navy">
                              {formatNum(pt.total)}
                            </td>
                            <td className="py-2 px-3 text-right font-bold">
                              {pt.deltaTotal === null ? (
                                <span className="text-mid-grey">Inicial</span>
                              ) : pt.deltaTotal >= 0 ? (
                                <span className="text-success">
                                  +{pt.deltaTotal.toLocaleString('es-ES')}
                                </span>
                              ) : (
                                <span className="text-danger">
                                  {pt.deltaTotal.toLocaleString('es-ES')}
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-right font-semibold text-petrol">
                              {pt.monthlyRateTotal != null
                                ? `${pt.monthlyRateTotal.toLocaleString('es-ES')}/m`
                                : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {/* Piezas y repuestos ya sustituidos */}
              {summary.materialsHistory.length > 0 && (
                <section className="bg-white border border-border rounded-sm overflow-hidden">
                  <div className="px-3.5 py-2.5 bg-off-white border-b border-border flex items-center gap-2">
                    <Package size={15} className="text-magenta" />
                    <h3 className="text-xs font-bold uppercase text-navy">
                      Materiales y Piezas Utilizadas ({summary.materialsHistory.length})
                    </h3>
                  </div>
                  <ul className="divide-y divide-border/60 text-xs">
                    {summary.materialsHistory.map((m, idx) => (
                      <li
                        key={`${m.taskId}-${idx}`}
                        className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <span className="font-bold text-charcoal">{m.name}</span>
                          {m.ref && (
                            <span className="ml-2 text-mid-grey">Ref. {m.ref}</span>
                          )}
                          <span className="ml-2 font-bold text-navy">×{m.qty}</span>
                        </div>
                        <div className="text-[11px] text-mid-grey flex items-center gap-2">
                          <span>{formatDateShort(m.dateIso)}</span>
                          <Link
                            href={`/tasks/${m.taskId}`}
                            onClick={onClose}
                            className="font-bold text-navy hover:underline"
                          >
                            {m.code}
                          </Link>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* Cronología de partes */}
              <section className="bg-white border border-border rounded-sm overflow-hidden">
                <div className="px-3.5 py-2.5 bg-off-white border-b border-border flex items-center gap-2">
                  <Wrench size={15} className="text-magenta" />
                  <h3 className="text-xs font-bold uppercase text-navy">
                    Partes Asociados a este S/N ({summary.totalTasks})
                  </h3>
                </div>
                <div className="divide-y divide-border/60">
                  {summary.tasks.map((item) => {
                    const isCurrent = item.id === currentTaskId;
                    return (
                      <div
                        key={item.id}
                        className={`p-3.5 space-y-1.5 ${
                          isCurrent ? 'bg-navy/[0.04]' : 'hover:bg-off-white/40'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-extrabold text-navy">
                              {item.code}
                            </span>
                            <TaskTypeBadge
                              taskType={item.task_type}
                              department={item.department}
                            />
                            <StatusBadge status={item.status} />
                            <PriorityBadge priority={item.priority} />
                            {isCurrent && (
                              <span className="px-1.5 py-0.5 bg-navy text-white text-[10px] font-bold uppercase rounded-xs">
                                Parte actual
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 text-[11px] text-mid-grey">
                            <span>{formatDateShort(item.created_at)}</span>
                            {!isCurrent && (
                              <Link
                                href={`/tasks/${item.id}`}
                                onClick={onClose}
                                className="inline-flex items-center gap-1 px-2 py-0.5 border border-navy/30 text-navy font-bold hover:bg-navy hover:text-white rounded-xs transition-colors"
                              >
                                Abrir <ExternalLink size={11} />
                              </Link>
                            )}
                          </div>
                        </div>
                        <p className="text-xs text-charcoal leading-snug">
                          {item.problem_desc || 'Sin descripción registrada'}
                        </p>
                        {item.resolution?.trim() && (
                          <p className="text-[11px] text-success font-medium">
                            Resolución: {item.resolution}
                          </p>
                        )}
                        <p className="text-[11px] text-mid-grey">
                          {[
                            item.customer?.name,
                            item.assignee?.full_name ? `Técnico: ${item.assignee.full_name}` : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
