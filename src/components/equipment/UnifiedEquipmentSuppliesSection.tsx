'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Gauge,
  Package,
  PackagePlus,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import {
  filterUnifiedEquipmentSupplies,
  type EquipmentSupplySource,
  type EquipmentUnifiedSupplyEntry,
} from '@/lib/equipment-history';
import type { EquipmentConsumableShipment } from '@/types/database';

const INITIAL_VISIBLE_COUNT = 5;
const LOAD_MORE_STEP = 10;

interface UnifiedEquipmentSuppliesSectionProps {
  entries: readonly EquipmentUnifiedSupplyEntry[];
  canSendConsumables: boolean;
  shipmentsMigrationPending: boolean;
  isCoord: boolean;
  currentUserId: string;
  onNewShipment: () => void;
  onEditShipment: (shipment: EquipmentConsumableShipment) => void;
  onDeleteShipment: (shipmentId: string) => Promise<void>;
}

const SOURCE_STYLE: Record<
  EquipmentSupplySource,
  { label: string; badgeClass: string; borderClass: string }
> = {
  shipment: {
    label: 'ENVÍO',
    badgeClass: 'bg-petrol/15 text-petrol border-petrol/30',
    borderClass: 'border-l-petrol',
  },
  cxc_incident: {
    label: 'CXC',
    badgeClass: 'bg-magenta/10 text-magenta border-magenta/30',
    borderClass: 'border-l-magenta',
  },
  rma_incident: {
    label: 'RMA',
    badgeClass: 'bg-navy/10 text-navy border-navy/25',
    borderClass: 'border-l-navy',
  },
};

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

export function UnifiedEquipmentSuppliesSection({
  entries,
  canSendConsumables,
  shipmentsMigrationPending,
  isCoord,
  currentUserId,
  onNewShipment,
  onEditShipment,
  onDeleteShipment,
}: UnifiedEquipmentSuppliesSectionProps) {
  const [sourceFilter, setSourceFilter] = useState<'all' | EquipmentSupplySource>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_COUNT);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const counts = useMemo(() => {
    let shipment = 0;
    let cxc = 0;
    let rma = 0;
    let totalUnits = 0;
    for (const e of entries) {
      totalUnits += e.totalUnits;
      if (e.source === 'shipment') shipment += 1;
      else if (e.source === 'cxc_incident') cxc += 1;
      else rma += 1;
    }
    return {
      all: entries.length,
      shipment,
      cxc,
      rma,
      totalUnits,
    };
  }, [entries]);

  const filteredEntries = useMemo(
    () =>
      filterUnifiedEquipmentSupplies(entries, {
        source: sourceFilter,
        search: searchQuery,
      }),
    [entries, sourceFilter, searchQuery]
  );

  const visibleEntries = filteredEntries.slice(0, visibleCount);
  const remainingCount = Math.max(0, filteredEntries.length - visibleEntries.length);

  const handleChangeSource = (next: 'all' | EquipmentSupplySource) => {
    setSourceFilter(next);
    setVisibleCount(INITIAL_VISIBLE_COUNT);
  };

  const handleChangeSearch = (val: string) => {
    setSearchQuery(val);
    setVisibleCount(INITIAL_VISIBLE_COUNT);
  };

  const handleConfirmDelete = async (shipmentId: string) => {
    setDeletingId(shipmentId);
    try {
      await onDeleteShipment(shipmentId);
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section className="bg-white border border-border rounded-sm overflow-hidden">
      {/* Cabecera */}
      <div className="px-3.5 py-2.5 bg-off-white border-b border-border flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Package size={15} className="text-magenta flex-shrink-0" />
          <h3 className="text-xs font-bold uppercase text-navy truncate">
            Historial de Consumibles y Repuestos ({counts.all} reg. · {counts.totalUnits} ud.)
          </h3>
        </div>
        {canSendConsumables && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onNewShipment}
            className="!min-h-[28px] !px-2.5 !py-1 !text-[11px]"
          >
            <Plus size={12} /> Enviar consumible
          </Button>
        )}
      </div>

      {shipmentsMigrationPending && (
        <p className="px-3.5 py-2.5 text-xs text-amber-800 bg-amber-50 border-b border-amber-200">
          Ejecuta la migración SQL <code>0044_equipment_consumables.sql</code> en Supabase para
          habilitar el registro de envíos directos de consumibles.
        </p>
      )}

      {/* Filtros rápidos + buscador (si hay registros) */}
      {entries.length > 0 && (
        <div className="px-3.5 py-2.5 bg-white border-b border-border/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1 text-[11px] font-bold">
            {(
              [
                { id: 'all', label: `Todos (${counts.all})` },
                ...(canSendConsumables || counts.shipment > 0
                  ? [{ id: 'shipment' as const, label: `Envíos (${counts.shipment})` }]
                  : []),
                ...(counts.cxc > 0 ? [{ id: 'cxc_incident' as const, label: `CXC (${counts.cxc})` }] : []),
                ...(counts.rma > 0 ? [{ id: 'rma_incident' as const, label: `RMA (${counts.rma})` }] : []),
              ] as Array<{ id: 'all' | EquipmentSupplySource; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleChangeSource(tab.id)}
                className={`px-2 py-1 rounded-xs border transition-colors ${
                  sourceFilter === tab.id
                    ? 'bg-navy text-white border-navy'
                    : 'bg-off-white text-dark-grey border-border hover:border-navy/40'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search
              size={13}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-mid-grey pointer-events-none"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => handleChangeSearch(e.target.value)}
              placeholder="Buscar pieza, ref., parte o albarán..."
              className="w-full pl-8 pr-7 py-1.5 bg-bg-input border border-border text-xs text-charcoal rounded-xs focus:outline-none focus:border-navy"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => handleChangeSearch('')}
                aria-label="Limpiar búsqueda de consumibles"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-mid-grey hover:text-charcoal"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Contenido cronológico */}
      {entries.length === 0 ? (
        <div className="p-4 text-xs text-mid-grey flex flex-wrap items-center justify-between gap-2">
          <span>
            {canSendConsumables
              ? 'Aún no hay consumibles enviados ni piezas sustituidas en partes CXC/RMA para esta máquina.'
              : 'Aún no se han registrado repuestos ni piezas sustituidas en partes RMA para este equipo.'}
          </span>
          {canSendConsumables && (
            <button
              type="button"
              onClick={onNewShipment}
              className="inline-flex items-center gap-1 font-bold text-petrol hover:underline"
            >
              <PackagePlus size={13} /> Registrar primer envío
            </button>
          )}
        </div>
      ) : filteredEntries.length === 0 ? (
        <p className="p-4 text-xs text-mid-grey">
          No hay registros que coincidan con los filtros o búsqueda seleccionados.
        </p>
      ) : (
        <div className="divide-y divide-border/70">
          {visibleEntries.map((entry) => {
            const style = SOURCE_STYLE[entry.source];
            const sh = entry.shipment;
            const canManage =
              Boolean(sh) &&
              (isCoord || (Boolean(sh?.created_by) && sh?.created_by === currentUserId));

            return (
              <div
                key={entry.id}
                className={`px-3.5 py-3 border-l-4 ${style.borderClass} hover:bg-off-white/40 transition-colors space-y-2`}
              >
                {/* Fila superior: Fecha + Origen + Parte/RMA + Albarán + Acciones */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="font-extrabold text-navy tabular-nums">
                      {formatDateShort(entry.dateIso)}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 text-[10px] font-extrabold uppercase border rounded-xs ${style.badgeClass}`}
                    >
                      {style.label}
                    </span>

                    {entry.taskId && entry.taskCode && (
                      <Link
                        href={`/tasks/${entry.taskId}`}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-navy/5 border border-navy/25 text-navy text-[11px] font-bold rounded-xs hover:bg-navy hover:text-white transition-colors"
                      >
                        {entry.taskCode} <ExternalLink size={10} />
                      </Link>
                    )}

                    {entry.deliveryNote && (
                      <span className="px-1.5 py-0.5 bg-petrol/10 text-petrol border border-petrol/25 text-[10px] font-bold rounded-xs">
                        Alb. {entry.deliveryNote}
                      </span>
                    )}

                    {entry.actorName && (
                      <span className="text-[11px] text-mid-grey">· {entry.actorName}</span>
                    )}
                  </div>

                  {canManage && sh && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onEditShipment(sh)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold text-navy border border-border rounded-xs hover:bg-off-white"
                      >
                        <Pencil size={11} /> Editar
                      </button>
                      {confirmDeleteId === sh.id ? (
                        <button
                          type="button"
                          disabled={deletingId === sh.id}
                          onClick={() => void handleConfirmDelete(sh.id)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold bg-danger text-white rounded-xs disabled:opacity-60"
                        >
                          <Trash2 size={11} />{' '}
                          {deletingId === sh.id ? 'Enviando...' : 'Enviar a Papelera'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(sh.id)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold text-danger border border-danger/30 rounded-xs hover:bg-danger/10"
                        >
                          <Trash2 size={11} /> Eliminar
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Piezas / Consumibles */}
                <div className="flex flex-wrap gap-1.5">
                  {entry.items.map((it, idx) => {
                    const hasCopiesDelta =
                      it.copiesSincePrevious !== null && it.copiesSincePrevious !== undefined;
                    const hasDaysDelta =
                      it.daysSincePrevious !== null && it.daysSincePrevious !== undefined;

                    return (
                      <div
                        key={`${entry.id}-${it.id}-${idx}`}
                        className="inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1 bg-off-white border border-border rounded-xs text-xs"
                      >
                        <span className="font-bold text-charcoal">{it.name}</span>
                        {it.ref && (
                          <span className="text-[11px] text-mid-grey">Ref. {it.ref}</span>
                        )}
                        <span className="px-1.5 py-0.2 bg-magenta/10 text-magenta text-[11px] font-extrabold rounded-xs tabular-nums">
                          ×{it.qty}
                        </span>
                        {(hasCopiesDelta || hasDaysDelta) && (
                          <span
                            title="Diferencia respecto al suministro anterior de este artículo"
                            className="text-[10px] font-bold text-petrol bg-petrol/10 px-1.5 py-0.2 rounded-xs tabular-nums"
                          >
                            {hasCopiesDelta
                              ? `+${it.copiesSincePrevious!.toLocaleString('es-ES')} copias${
                                  hasDaysDelta ? ` · ${it.daysSincePrevious}d` : ''
                                }`
                              : `Hace ${it.daysSincePrevious}d del ant.`}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Lecturas de copias y/u observaciones */}
                {(entry.meterTotal !== null || entry.notes) && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-dark-grey tabular-nums">
                    {entry.meterTotal !== null && (
                      <span className="inline-flex items-center gap-1">
                        <Gauge size={12} className="text-magenta flex-shrink-0" />
                        {entry.meterBw !== null ? `B/N ${entry.meterBw.toLocaleString('es-ES')}` : null}
                        {entry.meterBw !== null && entry.meterColor !== null ? ' · ' : null}
                        {entry.meterColor !== null
                          ? `Color ${entry.meterColor.toLocaleString('es-ES')}`
                          : null}{' '}
                        <strong className="text-navy">
                          (Total {entry.meterTotal.toLocaleString('es-ES')})
                        </strong>
                      </span>
                    )}
                    {entry.notes && <span className="text-mid-grey">{entry.notes}</span>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Paginación progresiva «Ver más» / «Mostrar menos» */}
      {filteredEntries.length > INITIAL_VISIBLE_COUNT && (
        <div className="px-3.5 py-2.5 bg-off-white/70 border-t border-border flex flex-wrap items-center justify-center gap-2">
          {remainingCount > 0 && (
            <button
              type="button"
              onClick={() => setVisibleCount((prev) => prev + LOAD_MORE_STEP)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-navy/30 text-navy text-xs font-bold rounded-xs hover:bg-navy hover:text-white transition-colors"
            >
              <ChevronDown size={14} />
              Ver más ({Math.min(LOAD_MORE_STEP, remainingCount)} de {remainingCount} restantes)
            </button>
          )}
          {visibleCount > INITIAL_VISIBLE_COUNT && (
            <button
              type="button"
              onClick={() => setVisibleCount(INITIAL_VISIBLE_COUNT)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-border text-dark-grey text-xs font-semibold rounded-xs hover:border-navy transition-colors"
            >
              <ChevronUp size={14} /> Mostrar menos
            </button>
          )}
        </div>
      )}
    </section>
  );
}
