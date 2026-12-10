'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, FileText, PackagePlus, Pencil, Plus, Save, Trash2, X } from 'lucide-react';
import {
  ensurePartsCatalogItems,
  listPartsCatalog,
  updateTaskFields,
} from '@/lib/data-service';
import { resolveDepartment } from '@/lib/departments';
import { describeMaterialsDiff } from '@/lib/task-layout';
import { useAppCache } from '@/store/app-cache';
import type { MaterialItem, PartCatalogItem, Profile, Task, TaskType } from '@/types/database';

interface TaskMaterialsSectionProps {
  task: Task;
  taskType: TaskType;
  currentUser: Profile;
  isDeleted: boolean;
  canEdit?: boolean;
  onChanged: () => Promise<void>;
  onFeedback: (msg: string) => void;
}

export function TaskMaterialsSection({
  task,
  taskType,
  currentUser,
  isDeleted,
  canEdit = true,
  onChanged,
  onFeedback,
}: TaskMaterialsSectionProps) {
  const cachedParts = useAppCache((s) => s.partsCatalog);
  const partsLoadedAt = useAppCache((s) => s.partsLoadedAt);
  const [matName, setMatName] = useState('');
  const [matRef, setMatRef] = useState('');
  const [matQty, setMatQty] = useState('1');
  const [showSuggestions, setShowSuggestions] = useState(false);

  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editReference, setEditReference] = useState('');
  const [editQuantity, setEditQuantity] = useState('1');
  const [savingEdit, setSavingEdit] = useState(false);

  const [deliveryNoteDraft, setDeliveryNoteDraft] = useState<string | null>(null);
  const [savingDeliveryNote, setSavingDeliveryNote] = useState(false);

  const allowModify = canEdit && !isDeleted;
  const deliveryNote = deliveryNoteDraft ?? (task.crm_delivery_note || '');

  useEffect(() => {
    if (!allowModify || partsLoadedAt !== null) return;
    void listPartsCatalog().catch(() => undefined);
  }, [allowModify, partsLoadedAt]);

  const suggestions = useMemo(() => {
    const taskDept = resolveDepartment(task.department);
    const active = cachedParts.filter(
      (p) => p.is_active && resolveDepartment(p.department) === taskDept
    );
    if (!matName.trim()) return active.slice(0, 6);
    const q = matName.trim().toLowerCase();
    return active
      .filter((p) =>
        [p.name, p.ref, p.category]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(q)
      )
      .slice(0, 6);
  }, [cachedParts, matName, task.department]);

  if (taskType === 'task' || taskType === 'installation') {
    return null;
  }

  const selectCatalogPart = (part: PartCatalogItem) => {
    setMatName(part.name);
    setMatRef(part.ref || '');
    setShowSuggestions(false);
  };

  const handleAddMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!allowModify || !matName.trim()) return;
    const item: MaterialItem = {
      id: `mat-${Date.now()}`,
      name: matName.trim(),
      ref: matRef.trim() || undefined,
      qty: Math.max(1, parseInt(matQty, 10) || 1),
    };
    const nextList = [...(task.materials_used || []), item];
    setShowSuggestions(false);
    try {
      const res = await updateTaskFields(task.id, { materials_used: nextList }, currentUser, {
        materialsAuditNote: describeMaterialsDiff(task.materials_used, nextList),
      });
      setMatName('');
      setMatRef('');
      setMatQty('1');
      if (res.offlineQueued) {
        onFeedback('Sin conexión: material guardado en cola offline.');
      } else {
        const createdCatalog = await ensurePartsCatalogItems(
          [{ name: item.name, ref: item.ref }],
          {
            department: resolveDepartment(task.department),
            createdBy: currentUser.id,
          }
        );
        await onChanged();
        if (createdCatalog.length > 0) {
          onFeedback('Material añadido y guardado en Catálogo de Productos / Servicios.');
        }
      }
    } catch (err) {
      onFeedback(err instanceof Error ? err.message : 'No se pudo añadir el material.');
    }
  };

  const handleStartEdit = (index: number, item: MaterialItem) => {
    setEditingIndex(index);
    setEditName(item.name);
    setEditReference(item.ref || '');
    setEditQuantity(String(item.qty || 1));
  };

  const handleCancelEdit = () => {
    setEditingIndex(null);
    setEditName('');
    setEditReference('');
    setEditQuantity('1');
  };

  const handleSaveEdit = async (index: number) => {
    const trimmedName = editName.trim();
    if (!trimmedName || !allowModify) return;
    const currentList = task.materials_used || [];
    const target = currentList[index];
    if (!target) return;

    const updatedItem: MaterialItem = {
      id: target.id,
      name: trimmedName,
      ref: editReference.trim() || undefined,
      qty: Math.max(1, parseInt(editQuantity, 10) || 1),
    };

    const nextList = currentList.map((m, idx) => (idx === index ? updatedItem : m));
    setSavingEdit(true);
    try {
      const res = await updateTaskFields(task.id, { materials_used: nextList }, currentUser, {
        materialsAuditNote: describeMaterialsDiff(currentList, nextList),
      });
      handleCancelEdit();
      if (res.offlineQueued) {
        onFeedback('Sin conexión: actualización de material guardada en cola offline.');
      } else {
        const createdCatalog = await ensurePartsCatalogItems(
          [{ name: updatedItem.name, ref: updatedItem.ref }],
          {
            department: resolveDepartment(task.department),
            createdBy: currentUser.id,
          }
        );
        await onChanged();
        onFeedback(
          createdCatalog.length > 0
            ? 'Material actualizado y guardado en Catálogo de Productos / Servicios.'
            : 'Material actualizado.'
        );
      }
    } catch (err) {
      onFeedback(err instanceof Error ? err.message : 'No se pudo actualizar el material.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleRemoveMaterial = async (matId: string) => {
    if (!allowModify) return;
    const nextList = (task.materials_used || []).filter((m) => m.id !== matId);
    try {
      const res = await updateTaskFields(task.id, { materials_used: nextList }, currentUser, {
        materialsAuditNote: describeMaterialsDiff(task.materials_used, nextList),
      });
      handleCancelEdit();
      if (res.offlineQueued) {
        onFeedback('Sin conexión: cambio de materiales guardado en cola offline.');
      } else {
        await onChanged();
      }
    } catch (err) {
      onFeedback(err instanceof Error ? err.message : 'No se pudo eliminar el material.');
    }
  };

  const handleSaveDeliveryNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!allowModify || taskType !== 'cxc_incident') return;
    const clean = deliveryNote.trim();
    setSavingDeliveryNote(true);
    try {
      const res = await updateTaskFields(
        task.id,
        { crm_delivery_note: clean || null },
        currentUser
      );
      if (res.offlineQueued) {
        onFeedback('Sin conexión: nº de albarán CRM guardado en cola offline.');
      } else {
        await onChanged();
        setDeliveryNoteDraft(null);
        onFeedback(clean ? 'Nº de albarán de CRM guardado.' : 'Nº de albarán de CRM eliminado.');
      }
    } catch (err) {
      onFeedback(
        err instanceof Error ? err.message : 'No se pudo guardar el nº de albarán de CRM.'
      );
    } finally {
      setSavingDeliveryNote(false);
    }
  };

  const materials = task.materials_used || [];
  const deliveryNoteDirty = deliveryNote.trim() !== (task.crm_delivery_note || '').trim();

  return (
    <div className="bg-white rounded-md shadow-card p-5 border border-border/60 space-y-3">
      <h2 className="text-sm font-bold text-navy uppercase tracking-wider flex items-center gap-2">
        <PackagePlus size={16} className="text-magenta" />{' '}
        {taskType === 'cxc_incident'
          ? 'Piezas a Utilizar / Repuestos CXC'
          : 'Materiales / Piezas Empleadas'}
      </h2>

      {materials.length === 0 && !allowModify && (
        <p className="text-xs text-mid-grey italic">
          Sin piezas ni materiales registrados.
        </p>
      )}

      {materials.length > 0 && (
        <div className="divide-y divide-border border border-border rounded-sm">
          {materials.map((m, index) => {
            const isEditing = editingIndex === index && allowModify;
            if (isEditing) {
              return (
                <div
                  key={m.id}
                  data-testid="material-item-row"
                  className="p-3 bg-off-white/70 grid grid-cols-1 sm:grid-cols-6 gap-2 items-center"
                >
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    placeholder="Pieza o material *"
                    aria-label="Editar nombre de material"
                    className="sm:col-span-3 px-2.5 py-1.5 bg-white border border-navy/40 text-sm text-charcoal focus:outline-none focus:ring-2 focus:ring-navy"
                  />
                  <input
                    type="text"
                    value={editReference}
                    onChange={(e) => setEditReference(e.target.value)}
                    placeholder="Ref. (opc.)"
                    aria-label="Editar referencia de material"
                    className="sm:col-span-2 px-2.5 py-1.5 bg-white border border-border text-sm text-charcoal focus:outline-none focus:ring-2 focus:ring-navy"
                  />
                  <div className="flex items-center gap-1.5 sm:col-span-1">
                    <input
                      type="number"
                      min={1}
                      value={editQuantity}
                      onChange={(e) => setEditQuantity(e.target.value)}
                      aria-label="Editar cantidad de material"
                      className="w-16 px-2 py-1.5 bg-white border border-border text-center text-sm text-charcoal focus:outline-none focus:ring-2 focus:ring-navy"
                    />
                    <button
                      type="button"
                      disabled={savingEdit || !editName.trim()}
                      onClick={() => void handleSaveEdit(index)}
                      aria-label="Guardar material"
                      title="Guardar material"
                      className="p-1.5 bg-navy text-white rounded-xs disabled:opacity-40"
                    >
                      <Check size={15} />
                    </button>
                    <button
                      type="button"
                      disabled={savingEdit}
                      onClick={handleCancelEdit}
                      aria-label="Cancelar edición de material"
                      title="Cancelar edición de material"
                      className="p-1.5 border border-border bg-white text-charcoal rounded-xs"
                    >
                      <X size={15} />
                    </button>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={m.id}
                data-testid="material-item-row"
                className="flex items-center justify-between px-3 py-2.5 text-sm"
              >
                <div>
                  <span className="font-bold text-charcoal">{m.name}</span>
                  {m.ref && <span className="text-xs text-mid-grey ml-2">Ref: {m.ref}</span>}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold bg-off-white px-2 py-1 border border-border">
                    x{m.qty}
                  </span>
                  {allowModify && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleStartEdit(index, m)}
                        className="p-1 text-mid-grey hover:text-navy"
                        aria-label="Editar material"
                        title="Editar material"
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRemoveMaterial(m.id)}
                        className="p-1 text-mid-grey hover:text-danger"
                        aria-label="Eliminar material"
                        title="Eliminar material"
                      >
                        <Trash2 size={15} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!isDeleted && !canEdit && (
        <p className="text-[11px] text-mid-grey">
          Solo administradores, el técnico asignado o el creador del parte pueden modificar las
          piezas o materiales.
        </p>
      )}

      {allowModify && (
        <form onSubmit={handleAddMaterial} className="grid grid-cols-1 sm:grid-cols-6 gap-2">
          <div className="relative sm:col-span-3">
            <input
              type="text"
              value={matName}
              onFocus={() => setShowSuggestions(true)}
              onBlur={() => setTimeout(() => setShowSuggestions(false), 180)}
              onChange={(e) => {
                setMatName(e.target.value);
                setShowSuggestions(true);
              }}
              placeholder="Pieza o material *"
              className="w-full px-3 py-2 bg-bg-input border border-border text-charcoal"
              autoComplete="off"
            />
            {showSuggestions && suggestions.length > 0 && (
              <div className="absolute left-0 right-0 top-full z-20 mt-1 bg-white border border-border rounded-sm shadow-elevated max-h-52 overflow-y-auto divide-y divide-border/60">
                <div className="px-2.5 py-1 bg-off-white text-[10px] font-extrabold uppercase tracking-wider text-mid-grey">
                  Catálogo de Productos / Servicios
                </div>
                {suggestions.map((part) => (
                  <button
                    key={part.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      selectCatalogPart(part);
                    }}
                    className="w-full text-left px-3 py-2 hover:bg-navy/5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-charcoal truncate">{part.name}</p>
                      {part.category && (
                        <p className="text-[10px] text-mid-grey truncate">{part.category}</p>
                      )}
                    </div>
                    {part.ref && (
                      <span className="text-[11px] font-semibold px-1.5 py-0.5 bg-off-white border border-border text-navy flex-shrink-0">
                        {part.ref}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
          <input
            type="text"
            value={matRef}
            onChange={(e) => setMatRef(e.target.value)}
            placeholder="Ref. (opc.)"
            className="sm:col-span-2 px-3 py-2 bg-bg-input border border-border text-charcoal"
          />
          <div className="flex gap-2 sm:col-span-1">
            <input
              type="number"
              min={1}
              value={matQty}
              onChange={(e) => setMatQty(e.target.value)}
              className="w-16 px-2 py-2 bg-bg-input border border-border text-center text-charcoal"
            />
            <button
              type="submit"
              disabled={!matName.trim()}
              className="flex-1 bg-navy text-white px-3 py-2 flex items-center justify-center disabled:opacity-40"
              aria-label="Añadir material"
            >
              <Plus size={18} />
            </button>
          </div>
        </form>
      )}

      {taskType === 'cxc_incident' && materials.length > 0 && (
        <div className="pt-3 border-t border-border space-y-2">
          <label
            htmlFor={`task-crm-delivery-note-${task.id}`}
            className="text-xs font-bold uppercase text-navy flex items-center gap-1.5"
          >
            <FileText size={14} className="text-magenta" /> Nº de albarán de CRM
          </label>
          {allowModify ? (
            <form
              onSubmit={handleSaveDeliveryNote}
              className="flex flex-col sm:flex-row gap-2"
            >
              <input
                id={`task-crm-delivery-note-${task.id}`}
                type="text"
                value={deliveryNote}
                onChange={(e) => setDeliveryNoteDraft(e.target.value)}
                placeholder="Ej. ALB-CRM-2026-0045"
                aria-label="Nº de albarán de CRM"
                className="flex-1 px-3 py-2 bg-bg-input border border-border text-sm text-charcoal focus:outline-none focus:ring-2 focus:ring-navy"
              />
              <button
                type="submit"
                disabled={savingDeliveryNote || !deliveryNoteDirty}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-navy text-white text-xs font-bold uppercase tracking-wider disabled:opacity-40 hover:bg-navy-dark"
              >
                <Save size={14} /> Guardar albarán
              </button>
            </form>
          ) : (
            <p className="text-sm font-semibold text-charcoal bg-off-white px-3 py-2 border border-border rounded-xs">
              {task.crm_delivery_note?.trim() || 'Sin nº de albarán de CRM registrado.'}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
