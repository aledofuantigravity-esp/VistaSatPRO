'use client';

import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  Download,
  GitMerge,
  Package,
  Pencil,
  Plus,
  Power,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/hooks/useAuth';
import {
  DEPARTMENT_META,
  DEPARTMENT_ORDER,
  filterPartsByDepartmentScope,
  getEffectiveDepartmentScope,
  getScopeDisplayLabel,
  resolveDepartment,
} from '@/lib/departments';
import {
  createPartCatalogItem,
  deletePartCatalogItem,
  listPartsCatalog,
  listPartsUsageCounts,
  mergeCatalogParts,
  updatePartCatalogItem,
} from '@/lib/data-service';
import {
  buildPartsCatalogCsv,
  searchPartsCatalog,
  sortPartsCatalog,
  type PartCatalogSortOption,
} from '@/lib/parts-catalog-helpers';
import { useAppCache } from '@/store/app-cache';
import type { Department, PartCatalogItem } from '@/types/database';

export default function PartsCatalogPage() {
  return <PartsCatalogContent />;
}

function PartsCatalogContent() {
  const { profile } = useAuth();
  const cachedParts = useAppCache((s) => s.partsCatalog);
  const partsLoadedAt = useAppCache((s) => s.partsLoadedAt);
  const adminDepartmentScope = useAppCache((s) => s.adminDepartmentScope);
  const effectiveScope = getEffectiveDepartmentScope(profile, adminDepartmentScope);
  const isAdmin = profile?.role === 'admin';
  const showDepartmentBadge = isAdmin && effectiveScope === 'all';

  const [parts, setParts] = useState<PartCatalogItem[]>(cachedParts);
  const [loading, setLoading] = useState(!partsLoadedAt);
  const [migrationPending, setMigrationPending] = useState(false);
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'active' | 'inactive' | 'all'>('active');
  const [sortBy, setSortBy] = useState<PartCatalogSortOption>('name_asc');
  const [usageCounts, setUsageCounts] = useState<Record<string, number>>({});
  const [feedback, setFeedback] = useState<string | null>(null);

  // Modal creación / edición
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<PartCatalogItem | null>(null);
  const [name, setName] = useState('');
  const [refCode, setRefCode] = useState('');
  const [category, setCategory] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [notes, setNotes] = useState('');
  const [department, setDepartment] = useState<Department>('tech');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Modal fusión de duplicados
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [mergePrimaryId, setMergePrimaryId] = useState('');
  const [mergeDuplicateIds, setMergeDuplicateIds] = useState<string[]>([]);
  const [mergeFilterQuery, setMergeFilterQuery] = useState('');
  const [mergeUpdateTasks, setMergeUpdateTasks] = useState(true);
  const [merging, setMerging] = useState(false);
  const [mergeError, setMergeError] = useState<string | null>(null);

  const load = useCallback(async (silent = false) => {
    await Promise.resolve();
    const hasCached = useAppCache.getState().partsLoadedAt !== null;
    if (!silent && !hasCached) setLoading(true);
    try {
      const res = await listPartsCatalog({ force: silent });
      setParts(res.parts);
      setMigrationPending(Boolean(res.migrationPending));
      if (res.parts.length > 0 && !res.migrationPending) {
        const counts = await listPartsUsageCounts(res.parts);
        setUsageCounts(counts);
      } else {
        setUsageCounts({});
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  useEffect(() => {
    const initialQ = new URLSearchParams(window.location.search).get('q');
    if (initialQ) {
      const t = setTimeout(() => setSearch(initialQ), 0);
      return () => clearTimeout(t);
    }
  }, []);

  const scopedParts = useMemo(
    () => filterPartsByDepartmentScope(parts, effectiveScope),
    [parts, effectiveScope]
  );

  const categories = useMemo(() => {
    const set = new Set<string>();
    scopedParts.forEach((p) => {
      if (p.category?.trim()) set.add(p.category.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [scopedParts]);

  const filtered = useMemo(() => {
    const base = scopedParts.filter((p) => {
      if (statusFilter === 'active' && !p.is_active) return false;
      if (statusFilter === 'inactive' && p.is_active) return false;
      if (categoryFilter !== 'all' && (p.category?.trim() || '') !== categoryFilter) {
        return false;
      }
      return true;
    });

    if (deferredSearch.trim()) {
      return searchPartsCatalog(base, deferredSearch, {
        limit: base.length || 1,
        usageCounts,
      }).items;
    }

    return sortPartsCatalog(base, usageCounts, sortBy);
  }, [scopedParts, statusFilter, categoryFilter, deferredSearch, usageCounts, sortBy]);

  const canMergeDuplicates = useMemo(() => {
    const countsByDept = { tech: 0, project: 0 };
    for (const p of scopedParts) {
      countsByDept[resolveDepartment(p.department)] += 1;
    }
    return countsByDept.tech >= 2 || countsByDept.project >= 2;
  }, [scopedParts]);

  const mergePrimaryPart = useMemo(
    () => scopedParts.find((p) => p.id === mergePrimaryId) || null,
    [scopedParts, mergePrimaryId]
  );

  const mergeCandidateDuplicates = useMemo(() => {
    if (!mergePrimaryPart) return [];
    const targetDept = resolveDepartment(mergePrimaryPart.department);
    const sameDept = scopedParts.filter(
      (p) => p.id !== mergePrimaryPart.id && resolveDepartment(p.department) === targetDept
    );
    if (!mergeFilterQuery.trim()) return sameDept;
    return searchPartsCatalog(sameDept, mergeFilterQuery, {
      limit: sameDept.length || 1,
      usageCounts,
    }).items;
  }, [scopedParts, mergePrimaryPart, mergeFilterQuery, usageCounts]);

  if (!profile) return null;
  const isCoord = profile.role === 'admin' || profile.role === 'coordinator';

  const showTempMsg = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 3500);
  };

  const openNew = () => {
    setEditing(null);
    setName('');
    setRefCode('');
    setCategory('');
    setUnitCost('');
    setNotes('');
    setDepartment(
      isAdmin
        ? effectiveScope === 'all'
          ? 'tech'
          : effectiveScope
        : resolveDepartment(profile.department)
    );
    setFormError(null);
    setShowModal(true);
  };

  const openEdit = (p: PartCatalogItem) => {
    if (!isCoord) return;
    setEditing(p);
    setName(p.name);
    setRefCode(p.ref || '');
    setCategory(p.category || '');
    setUnitCost(p.unit_cost != null ? String(p.unit_cost) : '');
    setNotes(p.notes || '');
    setDepartment(resolveDepartment(p.department));
    setFormError(null);
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setFormError('El nombre del producto o servicio es obligatorio.');
      return;
    }
    const parsedCost = unitCost.trim() === '' ? null : Number(unitCost.replace(',', '.'));
    if (parsedCost !== null && (!Number.isFinite(parsedCost) || parsedCost < 0)) {
      setFormError('El coste unitario debe ser un número positivo válido.');
      return;
    }

    const effectiveItemDept: Department = isAdmin
      ? department
      : resolveDepartment(profile.department);

    setSaving(true);
    setFormError(null);
    try {
      if (editing) {
        if (!isCoord) {
          throw new Error(
            'Solo Coordinadores y Administradores pueden editar elementos existentes.'
          );
        }
        await updatePartCatalogItem(editing.id, {
          name: name.trim(),
          ref: refCode.trim() || null,
          category: category.trim() || null,
          unit_cost: parsedCost,
          notes: notes.trim() || null,
          ...(isAdmin ? { department: effectiveItemDept } : {}),
        });
        showTempMsg('Producto / servicio actualizado correctamente.');
      } else {
        await createPartCatalogItem({
          name: name.trim(),
          ref: refCode.trim() || null,
          category: category.trim() || null,
          unit_cost: parsedCost,
          notes: notes.trim() || null,
          department: effectiveItemDept,
          created_by: profile.id,
        });
        showTempMsg('Producto / servicio añadido al catálogo.');
      }
      setShowModal(false);
      await load(true);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'No se pudo guardar el producto o servicio.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (p: PartCatalogItem) => {
    try {
      await updatePartCatalogItem(p.id, { is_active: !p.is_active });
      showTempMsg(
        p.is_active
          ? 'Producto / servicio desactivado.'
          : 'Producto / servicio reactivado.'
      );
      await load(true);
    } catch (err) {
      showTempMsg(err instanceof Error ? err.message : 'Error cambiando estado.');
    }
  };

  const handleDelete = async (p: PartCatalogItem) => {
    try {
      await deletePartCatalogItem(p.id);
      showTempMsg(`"${p.name}" eliminado del catálogo.`);
      await load(true);
    } catch (err) {
      showTempMsg(err instanceof Error ? err.message : 'Error eliminando elemento.');
    }
  };

  const handleExportCsv = () => {
    const csv = buildPartsCatalogCsv(filtered, usageCounts);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `VistaSatPRO_catalogo_productos_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const openMergeModal = () => {
    if (!isCoord) return;
    const defaultPrimary = filtered[0] || scopedParts[0] || null;
    setMergePrimaryId(defaultPrimary?.id || '');
    setMergeDuplicateIds([]);
    setMergeFilterQuery('');
    setMergeUpdateTasks(true);
    setMergeError(null);
    setShowMergeModal(true);
  };

  const handleConfirmMerge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mergePrimaryPart) {
      setMergeError('Selecciona el producto principal que se conservará.');
      return;
    }
    const duplicateParts = scopedParts.filter((p) => mergeDuplicateIds.includes(p.id));
    if (duplicateParts.length === 0) {
      setMergeError('Marca al menos un elemento duplicado para fusionar.');
      return;
    }

    setMerging(true);
    setMergeError(null);
    try {
      const res = await mergeCatalogParts(mergePrimaryPart, duplicateParts, {
        updateTasks: mergeUpdateTasks,
      });
      setShowMergeModal(false);
      showTempMsg(
        res.updatedTasksCount > 0
          ? `Fusionado(s) ${res.deletedCount} duplicado(s) y actualizado(s) ${res.updatedTasksCount} parte(s).`
          : `Fusionado(s) ${res.deletedCount} duplicado(s) en "${mergePrimaryPart.name}".`
      );
      await load(true);
    } catch (err) {
      setMergeError(
        err instanceof Error ? err.message : 'No se pudieron fusionar los elementos.'
      );
    } finally {
      setMerging(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 space-y-4">
      {feedback && (
        <div className="p-3 bg-navy text-white text-xs font-bold border-l-4 border-magenta shadow-card">
          {feedback}
        </div>
      )}

      {migrationPending && (
        <div className="p-3.5 bg-amber-50 border-l-4 border-amber-500 text-xs text-charcoal flex items-start gap-2">
          <AlertTriangle size={16} className="text-amber-600 flex-shrink-0 mt-0.5" />
          <div>
            <strong>Migración 0013 pendiente en Supabase:</strong> Ejecuta el script{' '}
            <code>0013_storage_delete_and_parts_catalog.sql</code> en Supabase SQL Editor para
            activar la tabla de repuestos frecuentes en producción.
          </div>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-charcoal flex items-center gap-2">
            <Package size={22} className="text-navy" /> Catálogo de Productos / Servicios
          </h1>
          <p className="text-xs text-mid-grey mt-0.5">
            {filtered.length} de {scopedParts.length} elementos · Ámbito:{' '}
            <strong>{getScopeDisplayLabel(effectiveScope)}</strong> · Autocompletado en partes RMA y CXC
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {filtered.length > 0 && (
            <Button type="button" variant="secondary" size="sm" onClick={handleExportCsv}>
              <Download size={15} /> Exportar CSV
            </Button>
          )}
          {isCoord && canMergeDuplicates && (
            <Button type="button" variant="secondary" size="sm" onClick={openMergeModal}>
              <GitMerge size={15} /> Fusionar duplicados
            </Button>
          )}
          <Button variant="accent" size="sm" onClick={openNew}>
            <Plus size={16} /> Nuevo Producto / Servicio
          </Button>
        </div>
      </div>

      {/* Buscador y filtros */}
      <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
        <div className="relative sm:col-span-2">
          <Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-mid-grey" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar producto o servicio por nombre, referencia o categoría..."
            className="w-full pl-10 pr-3 py-2.5 bg-white border border-border text-charcoal"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="px-3 py-2.5 bg-white border border-border text-sm text-charcoal"
          aria-label="Filtrar por categoría"
        >
          <option value="all">Todas las categorías</option>
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'active' | 'inactive' | 'all')}
          className="px-3 py-2.5 bg-white border border-border text-sm text-charcoal"
          aria-label="Filtrar por estado"
        >
          <option value="active">Solo activos</option>
          <option value="inactive">Inactivos</option>
          <option value="all">Todos</option>
        </select>
        <div className="relative">
          <ArrowUpDown
            size={14}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-mid-grey pointer-events-none"
          />
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as PartCatalogSortOption)}
            className="w-full pl-8 pr-3 py-2.5 bg-white border border-border text-sm text-charcoal"
            aria-label="Ordenar catálogo"
          >
            <option value="name_asc">Orden: Nombre A–Z</option>
            <option value="usage_desc">Orden: Más usados</option>
          </select>
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2].map((i) => (
            <div key={i} className="h-32 bg-white rounded-md animate-pulse shadow-card" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-md p-8 text-center shadow-card">
          <p className="font-bold text-charcoal">No hay productos ni servicios que coincidan</p>
          <p className="text-sm text-mid-grey mt-1">
            Añade un producto o servicio frecuente para autocompletarlo rápido en los partes o prueba con otro término de búsqueda.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((p) => {
            const deptMeta = DEPARTMENT_META[resolveDepartment(p.department)];
            return (
              <div
                key={p.id}
                className={`bg-white rounded-md shadow-card p-4 border-l-4 flex flex-col justify-between gap-3 ${
                  p.is_active ? 'border-navy' : 'border-light-grey opacity-65'
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h3 className="text-base font-bold text-charcoal">{p.name}</h3>
                        {showDepartmentBadge && (
                          <span
                            className={`text-[10px] font-extrabold uppercase px-1.5 py-0.5 border rounded-xs ${deptMeta.badgeClass}`}
                          >
                            {deptMeta.label}
                          </span>
                        )}
                      </div>
                      {p.category && (
                        <span className="inline-block text-[11px] font-bold text-petrol mt-0.5">
                          {p.category}
                        </span>
                      )}
                    </div>
                    {p.ref && (
                      <span className="text-[11px] font-bold px-2 py-0.5 bg-off-white border border-border text-navy flex-shrink-0">
                        Ref: {p.ref}
                      </span>
                    )}
                  </div>

                  {p.notes && <p className="text-xs text-mid-grey">{p.notes}</p>}
                </div>

                <div className="pt-2 border-t border-border flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-dark-grey">
                      {p.unit_cost != null ? `${p.unit_cost.toFixed(2)} €` : 'Sin coste orientativo'}
                    </span>
                    <span
                      className={`px-2 py-0.5 text-[11px] font-bold rounded-xs tabular-nums ${
                        (usageCounts[p.id] ?? 0) > 0
                          ? 'bg-navy/10 text-navy'
                          : 'bg-off-white text-mid-grey'
                      }`}
                    >
                      Usado en {usageCounts[p.id] ?? 0} parte{(usageCounts[p.id] ?? 0) === 1 ? '' : 's'}
                    </span>
                  </div>

                  {isCoord && (
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => openEdit(p)}
                        className="font-bold text-navy hover:underline inline-flex items-center gap-1"
                      >
                        <Pencil size={12} /> Editar
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleActive(p)}
                        className="font-bold text-mid-grey hover:text-charcoal inline-flex items-center gap-1"
                      >
                        <Power size={12} /> {p.is_active ? 'Desactivar' : 'Activar'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(p)}
                        className="font-bold text-danger hover:underline inline-flex items-center gap-1"
                        aria-label={`Eliminar ${p.name}`}
                      >
                        <Trash2 size={12} /> Eliminar
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Crear / Editar Producto / Servicio */}
      {showModal && (
        <div
          className="fixed inset-0 z-50 bg-charcoal/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowModal(false)}
        >
          <div
            className="bg-white w-full sm:max-w-lg rounded-t-lg sm:rounded-lg shadow-elevated overflow-hidden max-h-[90dvh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-navy text-white px-5 py-4 flex items-center justify-between">
              <h2 className="text-base font-bold">
                {editing ? 'Editar Producto / Servicio' : 'Nuevo Producto / Servicio'}
              </h2>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="p-1 text-white/80"
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-3 overflow-y-auto">
              {formError && (
                <div className="p-3 bg-danger/10 border-l-4 border-danger text-xs font-bold text-danger">
                  {formError}
                </div>
              )}

              {isAdmin ? (
                <div>
                  <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                    Departamento *
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {DEPARTMENT_ORDER.map((deptKey) => {
                      const active = department === deptKey;
                      return (
                        <button
                          key={deptKey}
                          type="button"
                          onClick={() => setDepartment(deptKey)}
                          className={`py-2 px-3 text-xs font-bold border rounded-xs transition-colors ${
                            active
                              ? deptKey === 'project'
                                ? 'bg-petrol text-white border-petrol'
                                : 'bg-plum text-white border-plum'
                              : 'bg-bg-input text-charcoal border-border'
                          }`}
                        >
                          {DEPARTMENT_META[deptKey].label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  Nombre del producto o servicio *
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ej. Fusor Ricoh IM C3500 / Instalación de red"
                  className="w-full px-3 py-2 bg-bg-input border border-border text-charcoal"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                    Referencia
                  </label>
                  <input
                    type="text"
                    value={refCode}
                    onChange={(e) => setRefCode(e.target.value)}
                    placeholder="Ej. FUS-400"
                    className="w-full px-3 py-2 bg-bg-input border border-border text-charcoal"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                    Categoría
                  </label>
                  <input
                    type="text"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    placeholder="Ej. Consumibles CXC"
                    className="w-full px-3 py-2 bg-bg-input border border-border text-charcoal"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                    Coste orient. (€)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={unitCost}
                    onChange={(e) => setUnitCost(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 bg-bg-input border border-border text-charcoal"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  Notas técnicas (opc.)
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Modelos compatibles, vida útil..."
                  className="w-full px-3 py-2 bg-bg-input border border-border text-charcoal"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2">
                <Button type="button" variant="secondary" onClick={() => setShowModal(false)}>
                  Cancelar
                </Button>
                <Button type="submit" variant="accent" isLoading={saving}>
                  Guardar
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Modal Fusionar Duplicados */}
      {showMergeModal && (
        <div
          className="fixed inset-0 z-50 bg-charcoal/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => !merging && setShowMergeModal(false)}
        >
          <div
            className="bg-white w-full sm:max-w-xl rounded-t-lg sm:rounded-lg shadow-elevated overflow-hidden max-h-[90dvh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-navy text-white px-5 py-4 flex items-center justify-between border-b-4 border-magenta">
              <h2 className="text-base font-bold flex items-center gap-2">
                <GitMerge size={18} className="text-magenta" /> Fusionar Productos Duplicados
              </h2>
              <button
                type="button"
                disabled={merging}
                onClick={() => setShowMergeModal(false)}
                className="p-1 text-white/80 hover:text-white"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleConfirmMerge} className="p-5 space-y-4 overflow-y-auto">
              {mergeError && (
                <p className="text-xs font-semibold text-danger bg-danger/10 p-2.5 border-l-4 border-danger">
                  {mergeError}
                </p>
              )}

              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  1. Producto principal que se conservará *
                </label>
                <select
                  value={mergePrimaryId}
                  onChange={(e) => {
                    setMergePrimaryId(e.target.value);
                    setMergeDuplicateIds([]);
                  }}
                  className="w-full px-3 py-2.5 bg-bg-input border border-border text-sm text-charcoal"
                >
                  {scopedParts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.ref ? ` · Ref. ${p.ref}` : ''} (
                      {DEPARTMENT_META[resolveDepartment(p.department)].label} ·{' '}
                      {usageCounts[p.id] ?? 0} usos)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  2. Duplicados del mismo departamento a absorber y eliminar *
                </label>
                <input
                  type="search"
                  value={mergeFilterQuery}
                  onChange={(e) => setMergeFilterQuery(e.target.value)}
                  placeholder="Filtrar candidatos por nombre o referencia..."
                  className="w-full px-3 py-2 mb-2 bg-bg-input border border-border text-xs text-charcoal"
                />
                <div className="max-h-48 overflow-y-auto border border-border divide-y divide-border/60 rounded-xs bg-off-white/40">
                  {mergeCandidateDuplicates.length === 0 ? (
                    <p className="p-3 text-xs text-mid-grey">
                      No hay otros elementos en este departamento que coincidan.
                    </p>
                  ) : (
                    mergeCandidateDuplicates.map((cand) => {
                      const checked = mergeDuplicateIds.includes(cand.id);
                      const uses = usageCounts[cand.id] ?? 0;
                      return (
                        <label
                          key={cand.id}
                          className={`flex items-center justify-between gap-2 px-3 py-2 text-xs cursor-pointer transition-colors ${
                            checked ? 'bg-magenta/10' : 'hover:bg-white'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setMergeDuplicateIds((prev) =>
                                  prev.includes(cand.id)
                                    ? prev.filter((id) => id !== cand.id)
                                    : [...prev, cand.id]
                                )
                              }
                              className="accent-magenta w-4 h-4 flex-shrink-0"
                            />
                            <span className="font-semibold text-charcoal truncate">
                              {cand.name}
                            </span>
                          </span>
                          <span className="text-[11px] text-mid-grey flex-shrink-0 tabular-nums">
                            {uses} uso{uses === 1 ? '' : 's'}
                          </span>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>

              <label className="flex items-start gap-2.5 p-3 bg-navy/5 border border-navy/20 rounded-xs text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={mergeUpdateTasks}
                  onChange={(e) => setMergeUpdateTasks(e.target.checked)}
                  className="mt-0.5 accent-navy w-4 h-4"
                />
                <span>
                  <strong className="text-navy block">
                    Actualizar también el nombre en los partes existentes
                  </strong>
                  <span className="text-[11px] text-mid-grey">
                    Recomendado: sustituye el nombre antiguo por el del producto principal en los partes activos que usaban los duplicados.
                  </span>
                </span>
              </label>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={merging}
                  onClick={() => setShowMergeModal(false)}
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  variant="accent"
                  isLoading={merging}
                  disabled={!mergePrimaryPart || mergeDuplicateIds.length === 0}
                >
                  <GitMerge size={15} /> Fusionar ({mergeDuplicateIds.length})
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
