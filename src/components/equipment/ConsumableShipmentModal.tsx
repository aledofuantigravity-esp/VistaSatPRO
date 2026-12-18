'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Gauge,
  Package,
  PackagePlus,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
import {
  createEquipmentConsumableShipment,
  listPartsCatalog,
  updateEquipmentConsumableShipment,
} from '@/lib/data-service';
import { resolveDepartment } from '@/lib/departments';
import {
  validateShipmentMetersAgainstHistory,
  type EquipmentDirectoryRow,
} from '@/lib/equipment-history';
import { searchPartsCatalog } from '@/lib/parts-catalog-helpers';
import { useAppCache } from '@/store/app-cache';
import type {
  EquipmentConsumableShipment,
  MaterialItem,
  PartCatalogItem,
  Profile,
} from '@/types/database';

interface ConsumableShipmentModalProps {
  row: EquipmentDirectoryRow;
  currentUser: Profile;
  editingShipment?: EquipmentConsumableShipment | null;
  onClose: () => void;
  onSaved: (result: {
    shipment: EquipmentConsumableShipment;
    isEdit: boolean;
    createdCatalogCount: number;
  }) => Promise<void>;
}

function getTodayDateInput(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function toDateInputValue(iso?: string | null): string {
  if (!iso) return getTodayDateInput();
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return getTodayDateInput();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDateEs(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
  });
}

function buildShippedAtIso(dateInput: string, originalIso?: string | null): string {
  const today = getTodayDateInput();
  if (dateInput === today && !originalIso) {
    return new Date().toISOString();
  }
  if (originalIso && toDateInputValue(originalIso) === dateInput) {
    return originalIso;
  }
  const [y, m, d] = dateInput.split('-').map(Number);
  if (!y || !m || !d) return new Date().toISOString();
  return new Date(y, m - 1, d, 12, 0, 0, 0).toISOString();
}

export function ConsumableShipmentModal({
  row,
  currentUser,
  editingShipment = null,
  onClose,
  onSaved,
}: ConsumableShipmentModalProps) {
  const isEdit = Boolean(editingShipment);
  const cachedParts = useAppCache((s) => s.partsCatalog);
  const partsLoadedAt = useAppCache((s) => s.partsLoadedAt);

  const [items, setItems] = useState<MaterialItem[]>(() =>
    editingShipment?.items ? editingShipment.items.map((it) => ({ ...it })) : []
  );
  const [draftQuery, setDraftQuery] = useState('');
  const [selectedCatalogPart, setSelectedCatalogPart] =
    useState<PartCatalogItem | null>(null);
  const [draftQty, setDraftQty] = useState('1');
  const [showSuggestions, setShowSuggestions] = useState(false);

  const [deliveryNote, setDeliveryNote] = useState(editingShipment?.delivery_note || '');
  const [shippedDate, setShippedDate] = useState(
    editingShipment ? toDateInputValue(editingShipment.shipped_at) : getTodayDateInput()
  );
  const [meterBwInput, setMeterBwInput] = useState(
    editingShipment?.meter_bw !== null && editingShipment?.meter_bw !== undefined
      ? String(editingShipment.meter_bw)
      : ''
  );
  const [meterColorInput, setMeterColorInput] = useState(
    editingShipment?.meter_color !== null && editingShipment?.meter_color !== undefined
      ? String(editingShipment.meter_color)
      : ''
  );
  const [notes, setNotes] = useState(editingShipment?.notes || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (partsLoadedAt !== null) return;
    void listPartsCatalog().catch(() => undefined);
  }, [partsLoadedAt]);

  const techParts = useMemo(
    () =>
      cachedParts.filter(
        (p) => p.is_active && resolveDepartment(p.department) === 'tech'
      ),
    [cachedParts]
  );

  const suggestions = useMemo(
    () => searchPartsCatalog(techParts, draftQuery, { limit: 8 }).items,
    [techParts, draftQuery]
  );

  const exactCatalogMatch = useMemo(() => {
    const clean = draftQuery.trim().toLowerCase();
    if (!clean) return null;
    if (
      selectedCatalogPart &&
      selectedCatalogPart.name.trim().toLowerCase() === clean
    ) {
      return selectedCatalogPart;
    }
    return (
      techParts.find(
        (p) =>
          p.name.trim().toLowerCase() === clean ||
          (p.ref && p.ref.trim().toLowerCase() === clean)
      ) || null
    );
  }, [draftQuery, selectedCatalogPart, techParts]);

  const willCreateNewCatalogItem = useMemo(() => {
    if (!draftQuery.trim()) return false;
    return exactCatalogMatch === null;
  }, [draftQuery, exactCatalogMatch]);

  const meterValidation = useMemo(
    () =>
      validateShipmentMetersAgainstHistory({
        bwInput: meterBwInput,
        colorInput: meterColorInput,
        meterHistoryDesc: row.history.meterHistory,
        excludeShipmentId: editingShipment?.id,
      }),
    [meterBwInput, meterColorInput, row.history.meterHistory, editingShipment?.id]
  );

  const parsedPreviewTotal = useMemo(() => {
    const bwTrim = meterBwInput.trim();
    const colTrim = meterColorInput.trim();
    if (!bwTrim && !colTrim) return null;
    const bw = bwTrim ? Number(bwTrim) : 0;
    const col = colTrim ? Number(colTrim) : 0;
    if (!Number.isFinite(bw) || !Number.isFinite(col) || bw < 0 || col < 0) return null;
    return Math.round(bw) + Math.round(col);
  }, [meterBwInput, meterColorInput]);

  const isDirty = useMemo(() => {
    if (editingShipment) {
      return (
        JSON.stringify(items) !== JSON.stringify(editingShipment.items) ||
        deliveryNote !== (editingShipment.delivery_note || '') ||
        shippedDate !== toDateInputValue(editingShipment.shipped_at) ||
        meterBwInput !==
          (editingShipment.meter_bw !== null && editingShipment.meter_bw !== undefined
            ? String(editingShipment.meter_bw)
            : '') ||
        meterColorInput !==
          (editingShipment.meter_color !== null && editingShipment.meter_color !== undefined
            ? String(editingShipment.meter_color)
            : '') ||
        notes !== (editingShipment.notes || '') ||
        Boolean(draftQuery.trim())
      );
    }
    return Boolean(
      items.length > 0 ||
        draftQuery.trim() ||
        deliveryNote.trim() ||
        meterBwInput.trim() ||
        meterColorInput.trim() ||
        notes.trim()
    );
  }, [
    editingShipment,
    items,
    deliveryNote,
    shippedDate,
    meterBwInput,
    meterColorInput,
    notes,
    draftQuery,
  ]);

  const { requestDiscard, discardModalProps } = useUnsavedChangesGuard(
    isDirty,
    'Tienes datos sin guardar en el envío de consumibles. ¿Seguro que quieres salir?'
  );

  const handleClose = useCallback(() => {
    if (saving) return;
    requestDiscard(onClose);
  }, [saving, requestDiscard, onClose]);

  const selectCatalogPart = (part: PartCatalogItem) => {
    setSelectedCatalogPart(part);
    setDraftQuery(part.name);
    setShowSuggestions(false);
  };

  const buildDraftMaterialItem = (): MaterialItem | null => {
    const rawText = draftQuery.trim();
    if (!rawText) return null;
    const matched = exactCatalogMatch;
    return {
      id: `cons-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: matched ? matched.name : rawText,
      ref: matched?.ref?.trim() || undefined,
      qty: Math.max(1, parseInt(draftQty, 10) || 1),
    };
  };

  const handleAddDraftItem = () => {
    const nextItem = buildDraftMaterialItem();
    if (!nextItem) return;
    setItems((prev) => [...prev, nextItem]);
    setDraftQuery('');
    setSelectedCatalogPart(null);
    setDraftQty('1');
    setShowSuggestions(false);
    setError(null);
  };

  const handleUpdateQty = (idx: number, nextQty: number) => {
    const safe = Math.max(1, Math.floor(nextQty) || 1);
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, qty: safe } : it)));
  };

  const handleRemoveItem = (idx: number) => {
    setItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const finalItems = [...items];
    const pendingItem = buildDraftMaterialItem();
    if (pendingItem) {
      finalItems.push(pendingItem);
    }

    if (finalItems.length === 0) {
      setError('Añade al menos un consumible o pieza para registrar el envío.');
      return;
    }

    const parseMeter = (raw: string): number | null => {
      const clean = raw.trim();
      if (!clean) return null;
      const n = Number(clean);
      if (!Number.isFinite(n) || n < 0) return Number.NaN;
      return Math.round(n);
    };

    const bwVal = parseMeter(meterBwInput);
    const colorVal = parseMeter(meterColorInput);
    if (Number.isNaN(bwVal) || Number.isNaN(colorVal)) {
      setError('Las copias B/N y Color deben ser números positivos válidos.');
      return;
    }

    setSaving(true);
    try {
      const shippedAtIso = buildShippedAtIso(shippedDate, editingShipment?.shipped_at);
      if (editingShipment) {
        const res = await updateEquipmentConsumableShipment(editingShipment.id, {
          items: finalItems,
          deliveryNote: deliveryNote.trim() || null,
          meterBw: bwVal,
          meterColor: colorVal,
          notes: notes.trim() || null,
          shippedAt: shippedAtIso,
          actorId: currentUser.id,
        });
        await onSaved({
          shipment: res.shipment,
          isEdit: true,
          createdCatalogCount: res.createdCatalogCount,
        });
      } else {
        const res = await createEquipmentConsumableShipment({
          equipmentId: row.equipment.id,
          customerId: row.equipment.customer_id,
          customerName: row.customerName,
          items: finalItems,
          deliveryNote: deliveryNote.trim() || null,
          meterBw: bwVal,
          meterColor: colorVal,
          notes: notes.trim() || null,
          shippedAt: shippedAtIso,
          createdBy: currentUser.id,
          createdByName: currentUser.full_name,
        });
        await onSaved({
          shipment: res.shipment,
          isEdit: false,
          createdCatalogCount: res.createdCatalogCount,
        });
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'No se pudo guardar el envío de consumibles.'
      );
    } finally {
      setSaving(false);
    }
  };

  const { latestReference } = meterValidation;
  const hasLatestMeter =
    latestReference.total !== null ||
    latestReference.bw !== null ||
    latestReference.color !== null;

  return (
    <div
      className="fixed inset-0 z-[70] bg-charcoal/75 flex items-end sm:items-center justify-center p-0 sm:p-4 modal-backdrop-enter"
      onClick={handleClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="consumable-shipment-modal-title"
    >
      <div
        className="bg-white w-full sm:max-w-xl rounded-t-2xl sm:rounded-lg shadow-elevated overflow-hidden max-h-[92dvh] flex flex-col mobile-sheet-enter"
        style={{ paddingBottom: 'var(--safe-bottom)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-navy text-white px-5 py-4 border-b-4 border-magenta flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="consumable-shipment-modal-title"
              className="text-base font-bold flex items-center gap-2"
            >
              <PackagePlus size={18} className="text-magenta flex-shrink-0" />
              {isEdit ? 'Editar Envío de Consumibles' : 'Enviar Consumible / Pieza (CXC)'}
            </h2>
            <p className="text-[11px] text-white/80 mt-0.5 truncate">
              {row.equipment.model} · S/N {row.equipment.serial_number} · {row.customerName}
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={handleClose}
            aria-label="Cerrar modal de envío de consumibles"
            className="p-1 text-white/80 hover:text-white"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-4 overflow-y-auto">
          {error && (
            <div className="text-xs font-semibold text-danger bg-danger/10 p-2.5 border-l-4 border-danger">
              {error}
            </div>
          )}

          {/* Bloque 1: Buscador y lista multi-artículo */}
          <div className="space-y-2.5">
            <label className="block text-xs font-bold uppercase text-navy">
              Consumibles o piezas a enviar *
            </label>

            <div className="relative bg-off-white border border-border rounded-sm p-3 space-y-2">
              <div className="grid grid-cols-12 gap-2 items-center">
                <div className="relative col-span-12 sm:col-span-8">
                  <Search
                    size={15}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-mid-grey pointer-events-none"
                  />
                  <input
                    type="text"
                    value={draftQuery}
                    onFocus={() => setShowSuggestions(true)}
                    onChange={(e) => {
                      setDraftQuery(e.target.value);
                      setSelectedCatalogPart(null);
                      setShowSuggestions(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && draftQuery.trim()) {
                        e.preventDefault();
                        handleAddDraftItem();
                      }
                    }}
                    placeholder="Buscar consumible o referencia, o escribir uno nuevo..."
                    className="w-full pl-9 pr-3 py-2 bg-white border border-border text-sm text-charcoal focus:outline-none focus:border-navy"
                  />

                  {showSuggestions && draftQuery.trim() && suggestions.length > 0 && (
                    <div className="absolute left-0 right-0 top-full z-20 mt-1 bg-white border border-border shadow-card max-h-48 overflow-y-auto divide-y divide-border/50">
                      {suggestions.map((part) => (
                        <button
                          key={part.id}
                          type="button"
                          onClick={() => selectCatalogPart(part)}
                          className="w-full px-3 py-2 text-left text-xs hover:bg-soft-navy flex items-center justify-between gap-2"
                        >
                          <span className="font-bold text-charcoal truncate">{part.name}</span>
                          {part.ref && (
                            <span className="text-[11px] font-semibold text-petrol flex-shrink-0">
                              Ref. {part.ref}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  value={draftQty}
                  onChange={(e) => setDraftQty(e.target.value)}
                  aria-label="Cantidad"
                  className="col-span-5 sm:col-span-2 px-2.5 py-2 bg-white border border-border text-sm text-center font-bold text-charcoal tabular-nums"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!draftQuery.trim()}
                  onClick={handleAddDraftItem}
                  className="col-span-7 sm:col-span-2 !min-h-[38px] !px-2 !text-xs whitespace-nowrap"
                >
                  <Plus size={14} /> Añadir
                </Button>
              </div>

              {willCreateNewCatalogItem && (
                <p className="text-[11px] font-semibold text-petrol flex items-center gap-1.5">
                  <Sparkles size={13} className="flex-shrink-0" />
                  Artículo nuevo: se añadirá automáticamente al Catálogo de Productos Tech al guardar.
                </p>
              )}
            </div>

            {items.length > 0 && (
              <ul className="border border-border rounded-sm divide-y divide-border/60 bg-white">
                {items.map((item, idx) => (
                  <li
                    key={item.id}
                    className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="font-bold text-charcoal block truncate">
                        <Package size={12} className="inline mr-1.5 text-magenta" />
                        {item.name}
                      </span>
                      {item.ref && (
                        <span className="text-[11px] text-mid-grey">Ref. {item.ref}</span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      <input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        value={item.qty}
                        onChange={(e) => handleUpdateQty(idx, Number(e.target.value))}
                        aria-label={`Cantidad de ${item.name}`}
                        className="w-14 px-2 py-1 bg-bg-input border border-border text-xs text-center font-bold tabular-nums"
                      />
                      <button
                        type="button"
                        onClick={() => handleRemoveItem(idx)}
                        aria-label={`Quitar ${item.name}`}
                        className="p-1.5 text-mid-grey hover:text-danger"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Bloque 2: Albarán y Fecha */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                Nº de Albarán (opc.)
              </label>
              <input
                type="text"
                value={deliveryNote}
                onChange={(e) => setDeliveryNote(e.target.value)}
                placeholder="Ej. ALB-2026-0451"
                className="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                Fecha del envío
              </label>
              <input
                type="date"
                value={shippedDate}
                onChange={(e) => setShippedDate(e.target.value)}
                className="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
              />
            </div>
          </div>

          {/* Bloque 3: Último registro + Contadores B/N y Color */}
          <div className="bg-off-white border border-border rounded-sm p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase text-navy flex items-center gap-1.5">
                <Gauge size={14} className="text-magenta" /> Lectura de copias (opc.)
              </span>
              {parsedPreviewTotal !== null && (
                <span className="text-xs font-extrabold text-petrol tabular-nums">
                  Total: {parsedPreviewTotal.toLocaleString('es-ES')} copias
                </span>
              )}
            </div>

            {hasLatestMeter ? (
              <div className="p-2.5 bg-white border border-border border-l-4 border-l-navy text-[11px] space-y-1">
                <div className="font-bold text-navy">
                  Último registro de copias
                  {latestReference.total
                    ? ` (${formatDateEs(latestReference.total.dateIso)} · ${latestReference.total.code})`
                    : ''}
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-dark-grey tabular-nums">
                  {latestReference.bw !== null && (
                    <span>
                      B/N: <strong>{latestReference.bw.value.toLocaleString('es-ES')}</strong>{' '}
                      <span className="text-mid-grey">
                        ({formatDateEs(latestReference.bw.dateIso)})
                      </span>
                    </span>
                  )}
                  {latestReference.color !== null && (
                    <span>
                      Color: <strong>{latestReference.color.value.toLocaleString('es-ES')}</strong>{' '}
                      <span className="text-mid-grey">
                        ({formatDateEs(latestReference.color.dateIso)})
                      </span>
                    </span>
                  )}
                  {latestReference.total !== null && (
                    <span>
                      Total: <strong>{latestReference.total.value.toLocaleString('es-ES')}</strong>
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-mid-grey">
                Esta máquina aún no tiene lecturas de copias registradas.
              </p>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase text-mid-grey mb-1">
                  Copias B/N
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={meterBwInput}
                  onChange={(e) => setMeterBwInput(e.target.value)}
                  placeholder="Ej. 142500"
                  className="w-full px-3 py-2 bg-white border border-border text-sm text-charcoal tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-mid-grey mb-1">
                  Copias Color
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={meterColorInput}
                  onChange={(e) => setMeterColorInput(e.target.value)}
                  placeholder="Ej. 38400"
                  className="w-full px-3 py-2 bg-white border border-border text-sm text-charcoal tabular-nums"
                />
              </div>
            </div>

            {meterValidation.warnings.length > 0 && (
              <div className="space-y-1">
                {meterValidation.warnings.map((w) => (
                  <p
                    key={w.field}
                    className="text-[11px] font-semibold text-amber-900 bg-amber-50 border-l-4 border-amber-500 p-2 flex items-start gap-1.5"
                  >
                    <AlertTriangle size={13} className="text-amber-600 flex-shrink-0 mt-0.5" />
                    <span>{w.message}</span>
                  </p>
                ))}
              </div>
            )}
          </div>

          {/* Bloque 4: Observaciones */}
          <div>
            <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
              Observaciones (opc.)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ej. Enviado por mensajería urgente / entregado en recepción..."
              className="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
            />
          </div>

          <div className="grid grid-cols-2 gap-3 pt-1">
            <Button type="button" variant="secondary" disabled={saving} onClick={handleClose}>
              Cancelar
            </Button>
            <Button type="submit" variant="accent" isLoading={saving}>
              {isEdit ? 'Guardar cambios' : 'Registrar envío'}
            </Button>
          </div>
        </form>
      </div>
      <ConfirmModal {...discardModalProps} />
    </div>
  );
}
