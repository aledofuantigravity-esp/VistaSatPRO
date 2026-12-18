'use client';

import {
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowUpDown,
  Building2,
  Calendar,
  Download,
  ExternalLink,
  FileDown,
  GitMerge,
  Package,
  Pencil,
  Plus,
  Power,
  Printer,
  Search,
  SlidersHorizontal,
  StickyNote,
  Trash2,
  User,
  Wrench,
  X,
} from 'lucide-react';
import { StatusBadge, TaskTypeBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { useAuth } from '@/hooks/useAuth';
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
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
  listPartsUsageStats,
  listPartUsageHistory,
  mergeCatalogParts,
  updatePartCatalogItem,
} from '@/lib/data-service';
import { downloadPartHistoryPdf } from '@/lib/part-history-pdf';
import {
  buildPartsCatalogCsv,
  buildPartUsageCsv,
  searchPartsCatalog,
  sortPartsCatalog,
  type PartCatalogSortOption,
  type PartUsageHistorySummary,
  type PartUsageStat,
} from '@/lib/parts-catalog-helpers';
import { normalizeSearchText } from '@/lib/search-helpers';
import { useAppCache } from '@/store/app-cache';
import type { Department, PartCatalogItem } from '@/types/database';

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

export default function PartsCatalogPage() {
  return (
    <Suspense fallback={null}>
      <PartsCatalogContent />
    </Suspense>
  );
}

function PartsCatalogContent() {
  const { profile } = useAuth();
  const searchParams = useSearchParams();
  const selectedParam = searchParams.get('selected');
  const queryParam = searchParams.get('q');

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
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [usageStats, setUsageStats] = useState<Record<string, PartUsageStat>>({});
  const [feedback, setFeedback] = useState<string | null>(null);

  const usageCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const [id, st] of Object.entries(usageStats)) {
      map[id] = st.taskCount;
    }
    return map;
  }, [usageStats]);

  const activeSecondaryFiltersCount =
    (categoryFilter !== 'all' ? 1 : 0) +
    (statusFilter !== 'active' ? 1 : 0) +
    (sortBy !== 'name_asc' ? 1 : 0);

  // Ficha 360° de Producto / Servicio
  const [selectedPartId, setSelectedPartId] = useState<string | null>(null);
  const [detailSummary, setDetailSummary] = useState<PartUsageHistorySummary | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailStateFilter, setDetailStateFilter] = useState<'all' | 'open' | 'closed'>('all');
  const [detailSourceFilter, setDetailSourceFilter] = useState<
    'all' | 'material' | 'installation_product'
  >('all');
  const [detailSearch, setDetailSearch] = useState('');
  const [exportingPdf, setExportingPdf] = useState(false);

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
  const [deleteTarget, setDeleteTarget] = useState<PartCatalogItem | null>(null);
  const [deletingPart, setDeletingPart] = useState(false);

  const load = useCallback(async (silent = false) => {
    await Promise.resolve();
    const hasCached = useAppCache.getState().partsLoadedAt !== null;
    if (!silent && !hasCached) setLoading(true);
    try {
      const res = await listPartsCatalog({ force: silent });
      setParts(res.parts);
      setMigrationPending(Boolean(res.migrationPending));
      if (res.parts.length > 0 && !res.migrationPending) {
        const stats = await listPartsUsageStats(res.parts);
        setUsageStats(stats);
      } else {
        setUsageStats({});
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
    if (!queryParam) return;
    const t = setTimeout(() => setSearch(queryParam), 0);
    return () => clearTimeout(t);
  }, [queryParam]);

  useEffect(() => {
    if (!selectedParam) return;
    const t = setTimeout(() => {
      setDetailStateFilter('all');
      setDetailSourceFilter('all');
      setDetailSearch('');
      setSelectedPartId(selectedParam);
    }, 0);
    return () => clearTimeout(t);
  }, [selectedParam]);

  const selectedPart = useMemo(
    () => (selectedPartId ? parts.find((p) => p.id === selectedPartId) || null : null),
    [parts, selectedPartId]
  );

  const viewerId = profile?.id;
  const viewerRole = profile?.role;
  const viewerDept = profile?.department ?? null;

  useEffect(() => {
    if (!selectedPart) {
      const clearT = setTimeout(() => {
        setDetailSummary(null);
        setLoadingDetail(false);
      }, 0);
      return () => clearTimeout(clearT);
    }

    let cancelled = false;
    const startT = setTimeout(() => {
      setLoadingDetail(true);
      const viewerArg =
        viewerId && viewerRole
          ? { id: viewerId, role: viewerRole, department: viewerDept }
          : undefined;
      void listPartUsageHistory(selectedPart, viewerArg)
        .then((summary) => {
          if (!cancelled) setDetailSummary(summary);
        })
        .catch(() => {
          if (!cancelled) setDetailSummary(null);
        })
        .finally(() => {
          if (!cancelled) setLoadingDetail(false);
        });
    }, 0);

    return () => {
      cancelled = true;
      clearTimeout(startT);
    };
  }, [selectedPart, viewerId, viewerRole, viewerDept]);

  const closePartDetail = useCallback(() => {
    setSelectedPartId(null);
    if (
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).has('selected')
    ) {
      const url = new URL(window.location.href);
      url.searchParams.delete('selected');
      window.history.replaceState(null, '', url.pathname + url.search);
    }
  }, []);

  const filteredDetailEntries = useMemo(() => {
    if (!detailSummary) return [];
    const normQ = normalizeSearchText(detailSearch);
    return detailSummary.entries.filter((entry) => {
      if (
        detailStateFilter === 'open' &&
        (entry.taskStatus === 'completed' || entry.taskStatus === 'cancelled')
      ) {
        return false;
      }
      if (
        detailStateFilter === 'closed' &&
        entry.taskStatus !== 'completed' &&
        entry.taskStatus !== 'cancelled'
      ) {
        return false;
      }
      if (detailSourceFilter !== 'all' && entry.source !== detailSourceFilter) {
        return false;
      }
      if (normQ) {
        const hay = normalizeSearchText(
          [
            entry.taskCode,
            entry.customerName,
            entry.customerCity,
            entry.technicianName,
            entry.equipmentRef,
            entry.equipmentSn,
            entry.crmDeliveryNote,
            entry.problemDesc,
          ]
            .filter(Boolean)
            .join(' ')
        );
        if (!hay.includes(normQ)) return false;
      }
      return true;
    });
  }, [detailSummary, detailStateFilter, detailSourceFilter, detailSearch]);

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

  const isPartFormDirty =
    showModal &&
    !saving &&
    (editing
      ? name !== editing.name ||
        refCode !== (editing.ref || '') ||
        category !== (editing.category || '') ||
        unitCost !== (editing.unit_cost != null ? String(editing.unit_cost) : '') ||
        notes !== (editing.notes || '') ||
        (isAdmin && department !== resolveDepartment(editing.department))
      : Boolean(
          name.trim() ||
            refCode.trim() ||
            category.trim() ||
            unitCost.trim() ||
            notes.trim()
        ));

  const {
    requestDiscard: requestPartDiscard,
    discardModalProps: partDiscardModalProps,
  } = useUnsavedChangesGuard(
    isPartFormDirty,
    'Tienes cambios sin guardar en este producto/servicio. ¿Descartarlos?'
  );

  const handleClosePartModal = () => {
    requestPartDiscard(() => setShowModal(false));
  };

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
    setDeleteTarget(p);
  };

  const handleConfirmDeletePart = async () => {
    if (!deleteTarget) return;
    setDeletingPart(true);
    const targetName = deleteTarget.name;
    try {
      await deletePartCatalogItem(deleteTarget.id, profile);
      setDeleteTarget(null);
      showTempMsg(`"${targetName}" enviado a la Papelera (recuperable durante 30 días).`);
      await load(true);
    } catch (err) {
      setDeleteTarget(null);
      showTempMsg(err instanceof Error ? err.message : 'Error eliminando elemento.');
    } finally {
      setDeletingPart(false);
    }
  };

  const openPartDetail = (p: PartCatalogItem) => {
    setDetailStateFilter('all');
    setDetailSourceFilter('all');
    setDetailSearch('');
    setSelectedPartId(p.id);
  };

  const handleExportPartUsageCsv = (part: PartCatalogItem, summary: PartUsageHistorySummary) => {
    const csv = buildPartUsageCsv(part, summary);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const slug = (part.ref || part.name)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32);
    a.download = `VistaSatPRO_producto_${slug || 'detalle'}_${new Date()
      .toISOString()
      .slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportPartHistoryPdf = (part: PartCatalogItem, summary: PartUsageHistorySummary) => {
    setExportingPdf(true);
    try {
      downloadPartHistoryPdf({
        part,
        summary,
        viewer: profile,
      });
    } finally {
      setExportingPdf(false);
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

      {/* Buscador y filtros (plegables en Smartphone, idénticos en PC) */}
      <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
        <div className="flex items-center gap-2 sm:col-span-2">
          <div className="relative flex-1 min-w-0">
            <Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-mid-grey" />
            <input
              type="search"
              enterKeyHint="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar producto o servicio por nombre, referencia o categoría..."
              className="w-full pl-10 pr-3 py-2.5 bg-white border border-border text-charcoal"
            />
          </div>
          <button
            type="button"
            onClick={() => setMobileFiltersOpen((prev) => !prev)}
            aria-expanded={mobileFiltersOpen}
            className={`sm:hidden inline-flex items-center gap-1.5 px-3 py-2.5 border text-xs font-bold rounded-xs flex-shrink-0 transition-colors ${
              mobileFiltersOpen || activeSecondaryFiltersCount > 0
                ? 'bg-navy text-white border-navy'
                : 'bg-white text-charcoal border-border'
            }`}
          >
            <SlidersHorizontal size={14} />
            <span>Filtros</span>
            {activeSecondaryFiltersCount > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-magenta text-white leading-none tabular-nums">
                {activeSecondaryFiltersCount}
              </span>
            )}
          </button>
        </div>

        <div className={mobileFiltersOpen ? 'contents' : 'hidden sm:contents'}>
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
            const stat = usageStats[p.id];
            const partsCount = stat?.taskCount ?? 0;
            const totalUnits = stat?.totalUnits ?? 0;
            return (
              <div
                key={p.id}
                role="button"
                tabIndex={0}
                onClick={() => openPartDetail(p)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openPartDetail(p);
                  }
                }}
                className={`bg-white rounded-md shadow-card p-4 border border-border/60 border-l-4 flex flex-col justify-between gap-3 cursor-pointer hover:border-navy/50 transition-all ${
                  p.is_active ? 'border-l-navy' : 'border-l-light-grey opacity-65'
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
                        partsCount > 0
                          ? 'bg-navy/10 text-navy'
                          : 'bg-off-white text-mid-grey'
                      }`}
                    >
                      {partsCount > 0
                        ? `Usado en ${partsCount} parte${partsCount === 1 ? '' : 's'} · ${totalUnits} ud${totalUnits === 1 ? '' : 's'}.`
                        : 'Sin usos registrados'}
                    </span>
                  </div>

                  {isCoord && (
                    <div
                      className="flex items-center gap-3"
                      onClick={(e) => e.stopPropagation()}
                    >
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
          className="fixed inset-0 z-[60] bg-charcoal/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={handleClosePartModal}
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
                onClick={handleClosePartModal}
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
                    inputMode="decimal"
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
                <Button type="button" variant="secondary" onClick={handleClosePartModal}>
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

      {/* ── MODAL FICHA 360° PRODUCTO / SERVICIO ──────────────────────────────── */}
      {selectedPart && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-5 modal-backdrop-enter"
          onClick={closePartDetail}
          role="dialog"
          aria-modal="true"
          aria-labelledby="part-360-title"
        >
          <div
            className="w-full max-w-4xl max-h-[92dvh] bg-white border border-border rounded-t-2xl sm:rounded-md shadow-elevated flex flex-col overflow-hidden mobile-sheet-enter"
            style={{ paddingBottom: 'var(--safe-bottom)' }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Cabecera azul corporativa */}
            <div className="bg-navy text-white px-4 py-3.5 sm:px-5 sm:py-4 border-b-4 border-magenta flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="px-2 py-0.5 bg-white/15 text-white text-[10px] font-extrabold uppercase rounded-xs">
                    {DEPARTMENT_META[resolveDepartment(selectedPart.department)].label}
                  </span>
                  {selectedPart.ref && (
                    <span className="px-2 py-0.5 bg-white text-navy text-[10px] font-extrabold rounded-xs">
                      Ref: {selectedPart.ref}
                    </span>
                  )}
                  {selectedPart.category && (
                    <span className="px-2 py-0.5 bg-magenta text-white text-[10px] font-bold uppercase rounded-xs">
                      {selectedPart.category}
                    </span>
                  )}
                  <span
                    className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded-xs ${
                      selectedPart.is_active
                        ? 'bg-success text-white'
                        : 'bg-white/25 text-white'
                    }`}
                  >
                    {selectedPart.is_active ? 'Activo' : 'Inactivo'}
                  </span>
                </div>
                <h2 id="part-360-title" className="text-lg sm:text-xl font-extrabold mt-1">
                  {selectedPart.name}
                </h2>
                <p className="text-xs text-white/80 mt-0.5">
                  {[
                    selectedPart.unit_cost != null
                      ? `Coste orientativo: ${selectedPart.unit_cost.toFixed(2)} € / ud.`
                      : 'Sin coste orientativo definido',
                    detailSummary?.firstUsedAt
                      ? `Primer uso: ${formatDateShort(detailSummary.firstUsedAt)}`
                      : null,
                    detailSummary?.lastUsedAt
                      ? `Último uso: ${formatDateShort(detailSummary.lastUsedAt)}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <button
                type="button"
                onClick={closePartDetail}
                aria-label="Cerrar ficha de producto"
                className="p-1.5 text-white/80 hover:text-white hover:bg-white/10 rounded-xs"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 sm:space-y-5 bg-bg-app">
              {/* Barra de acciones */}
              <div className="grid grid-cols-2 sm:flex sm:flex-nowrap items-center gap-2">
                <Button
                  type="button"
                  variant="accent"
                  size="sm"
                  disabled={loadingDetail || !detailSummary}
                  isLoading={exportingPdf}
                  onClick={() =>
                    detailSummary && handleExportPartHistoryPdf(selectedPart, detailSummary)
                  }
                  className="w-full sm:flex-1 whitespace-nowrap !px-2.5 !py-1.5 !min-h-[34px] !text-[11px]"
                >
                  <FileDown size={13} /> Historial PDF
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={loadingDetail || !detailSummary || detailSummary.entries.length === 0}
                  onClick={() =>
                    detailSummary && handleExportPartUsageCsv(selectedPart, detailSummary)
                  }
                  className="w-full sm:flex-1 whitespace-nowrap !px-2.5 !py-1.5 !min-h-[34px] !text-[11px]"
                >
                  <Download size={13} /> Exportar CSV
                </Button>
                {isCoord && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => openEdit(selectedPart)}
                    className="w-full sm:flex-1 whitespace-nowrap !px-2.5 !py-1.5 !min-h-[34px] !text-[11px]"
                  >
                    <Pencil size={13} /> Editar ficha
                  </Button>
                )}
                {isCoord && (
                  <Button
                    type="button"
                    variant={selectedPart.is_active ? 'danger' : 'primary'}
                    size="sm"
                    onClick={() => void handleToggleActive(selectedPart)}
                    className="w-full sm:flex-1 whitespace-nowrap !px-2.5 !py-1.5 !min-h-[34px] !text-[11px]"
                  >
                    <Power size={13} />
                    {selectedPart.is_active ? 'Desactivar' : 'Reactivar'}
                  </Button>
                )}
              </div>

              {selectedPart.notes?.trim() && (
                <div className="bg-white border border-border border-l-4 border-l-petrol rounded-sm p-3 text-xs text-charcoal flex items-start gap-2">
                  <StickyNote size={15} className="text-petrol flex-shrink-0 mt-0.5" />
                  <div>
                    <strong className="block text-[11px] uppercase text-navy">
                      Notas técnicas / compatibilidad
                    </strong>
                    <p className="mt-0.5 whitespace-pre-wrap">{selectedPart.notes}</p>
                  </div>
                </div>
              )}

              {loadingDetail && !detailSummary ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {[1, 2, 3, 4].map((i) => (
                    <div
                      key={i}
                      className="h-20 bg-white border border-border rounded-sm animate-pulse"
                    />
                  ))}
                </div>
              ) : detailSummary ? (
                <>
                  {/* 4 Mini-KPIs */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className="bg-white border border-border rounded-sm p-3">
                      <span className="text-[10px] font-bold uppercase text-mid-grey block">
                        Unidades usadas
                      </span>
                      <span className="text-lg font-extrabold text-magenta tabular-nums">
                        {detailSummary.totalUnits}
                      </span>
                      <span className="block text-[10px] text-mid-grey mt-0.5 tabular-nums">
                        Repuestos: {detailSummary.materialUnits} · Instal.:{' '}
                        {detailSummary.installationUnits}
                      </span>
                    </div>
                    <div className="bg-white border border-border rounded-sm p-3">
                      <span className="text-[10px] font-bold uppercase text-mid-grey block">
                        Partes (Ab. / Cerr.)
                      </span>
                      <span className="text-lg font-extrabold text-navy tabular-nums">
                        {detailSummary.totalTasks}
                      </span>
                      <span className="block text-[10px] text-mid-grey mt-0.5 tabular-nums">
                        {detailSummary.openTasks} abiertas · {detailSummary.completedTasks} cerradas
                      </span>
                    </div>
                    <div className="bg-white border border-border rounded-sm p-3">
                      <span className="text-[10px] font-bold uppercase text-mid-grey block">
                        Coste acumulado
                      </span>
                      <span className="text-lg font-extrabold text-charcoal tabular-nums">
                        {detailSummary.totalEstimatedCost != null
                          ? `${detailSummary.totalEstimatedCost.toFixed(2)} €`
                          : '—'}
                      </span>
                      <span className="block text-[10px] text-mid-grey mt-0.5">
                        {selectedPart.unit_cost != null
                          ? `${selectedPart.unit_cost.toFixed(2)} € / ud.`
                          : 'Sin tarifa base'}
                      </span>
                    </div>
                    <div className="bg-white border border-border rounded-sm p-3">
                      <span className="text-[10px] font-bold uppercase text-mid-grey block">
                        Último uso
                      </span>
                      <span className="text-lg font-extrabold text-navy tabular-nums">
                        {formatDateShort(detailSummary.lastUsedAt)}
                      </span>
                      <span className="block text-[10px] text-mid-grey mt-0.5 tabular-nums">
                        1º uso: {formatDateShort(detailSummary.firstUsedAt)}
                      </span>
                    </div>
                  </div>

                  {/* Top Clientes y Equipos asociados */}
                  {(detailSummary.topCustomers.length > 0 ||
                    detailSummary.topEquipments.length > 0) && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {detailSummary.topCustomers.length > 0 && (
                        <section className="bg-white border border-border rounded-sm p-3 space-y-2">
                          <h3 className="text-xs font-extrabold uppercase tracking-wider text-navy flex items-center gap-1.5">
                            <Building2 size={13} className="text-magenta" /> Principales clientes
                          </h3>
                          <ul className="divide-y divide-border/60 text-xs">
                            {detailSummary.topCustomers.map((c) => (
                              <li
                                key={`${c.customerId || c.customerName}`}
                                className="py-1.5 flex items-center justify-between gap-2"
                              >
                                {c.customerId ? (
                                  <Link
                                    href={`/customers?selected=${encodeURIComponent(c.customerId)}`}
                                    className="font-semibold text-navy hover:underline truncate"
                                  >
                                    {c.customerName}
                                  </Link>
                                ) : (
                                  <span className="font-semibold text-charcoal truncate">
                                    {c.customerName}
                                  </span>
                                )}
                                <span className="text-[11px] font-bold text-dark-grey flex-shrink-0 tabular-nums">
                                  {c.totalUnits} ud{c.totalUnits === 1 ? '' : 's'}. ({c.taskCount} parte
                                  {c.taskCount === 1 ? '' : 's'})
                                </span>
                              </li>
                            ))}
                          </ul>
                        </section>
                      )}

                      {detailSummary.topEquipments.length > 0 && (
                        <section className="bg-white border border-border rounded-sm p-3 space-y-2">
                          <h3 className="text-xs font-extrabold uppercase tracking-wider text-navy flex items-center gap-1.5">
                            <Printer size={13} className="text-magenta" /> Equipos asociados
                          </h3>
                          <ul className="divide-y divide-border/60 text-xs">
                            {detailSummary.topEquipments.map((eq, idx) => (
                              <li
                                key={`${eq.serialNumber || eq.model}-${idx}`}
                                className="py-1.5 flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <p className="font-semibold text-charcoal truncate">
                                    {eq.model}
                                  </p>
                                  {eq.serialNumber && (
                                    <Link
                                      href={`/equipment?q=${encodeURIComponent(eq.serialNumber)}`}
                                      className="text-[11px] font-bold text-navy hover:underline"
                                    >
                                      S/N {eq.serialNumber}
                                    </Link>
                                  )}
                                </div>
                                <span className="text-[11px] font-bold text-dark-grey flex-shrink-0 tabular-nums">
                                  {eq.totalUnits} ud{eq.totalUnits === 1 ? '' : 's'}.
                                </span>
                              </li>
                            ))}
                          </ul>
                        </section>
                      )}
                    </div>
                  )}

                  {/* Historial cronológico de partes */}
                  <section className="bg-white border border-border rounded-sm overflow-hidden">
                    <div className="px-3.5 py-2.5 bg-off-white border-b border-border flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-navy flex items-center gap-1.5">
                        <Wrench size={14} className="text-magenta" /> Historial de usos en partes (
                        {filteredDetailEntries.length}
                        {filteredDetailEntries.length !== detailSummary.entries.length
                          ? ` de ${detailSummary.entries.length}`
                          : ''}
                        )
                      </h3>

                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                        <div className="inline-flex border border-border rounded-xs overflow-hidden bg-white">
                          {(
                            [
                              { id: 'all', label: 'Todos' },
                              { id: 'open', label: 'Abiertos' },
                              { id: 'closed', label: 'Cerrados' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setDetailStateFilter(opt.id)}
                              className={`px-2 py-1 ${
                                detailStateFilter === opt.id
                                  ? 'bg-navy text-white'
                                  : 'text-dark-grey hover:bg-off-white'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                        <div className="inline-flex border border-border rounded-xs overflow-hidden bg-white">
                          {(
                            [
                              { id: 'all', label: 'Todo origen' },
                              { id: 'material', label: 'Repuestos' },
                              { id: 'installation_product', label: 'Instalación' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setDetailSourceFilter(opt.id)}
                              className={`px-2 py-1 ${
                                detailSourceFilter === opt.id
                                  ? 'bg-magenta text-white'
                                  : 'text-dark-grey hover:bg-off-white'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {detailSummary.entries.length > 0 && (
                      <div className="p-2.5 border-b border-border/60 bg-white">
                        <div className="relative">
                          <Search
                            size={14}
                            className="absolute left-2.5 top-1/2 -translate-y-1/2 text-mid-grey"
                          />
                          <input
                            type="search"
                            value={detailSearch}
                            onChange={(e) => setDetailSearch(e.target.value)}
                            placeholder="Filtrar usos por cliente, código de parte, S/N, técnico o albarán CRM..."
                            className="w-full pl-8 pr-3 py-1.5 bg-bg-input border border-border text-xs text-charcoal rounded-xs"
                          />
                        </div>
                      </div>
                    )}

                    {filteredDetailEntries.length === 0 ? (
                      <p className="p-4 text-xs text-mid-grey">
                        {detailSummary.entries.length === 0
                          ? 'Este producto o servicio todavía no aparece usado en ningún parte activo.'
                          : 'Ningún uso coincide con los filtros seleccionados.'}
                      </p>
                    ) : (
                      <div className="divide-y divide-border/60">
                        {filteredDetailEntries.map((entry) => (
                          <div
                            key={entry.id}
                            className="p-3.5 space-y-1.5 hover:bg-off-white/40 transition-colors"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-extrabold text-navy">
                                  {entry.taskCode}
                                </span>
                                <TaskTypeBadge
                                  taskType={entry.taskType}
                                  department={entry.department}
                                />
                                <StatusBadge status={entry.taskStatus} />
                                <span className="px-1.5 py-0.5 text-[10px] font-bold bg-magenta/10 text-magenta rounded-xs tabular-nums">
                                  ×{entry.qty} ud{entry.qty === 1 ? '' : 's'}.
                                </span>
                                <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-off-white border border-border text-dark-grey rounded-xs">
                                  {entry.source === 'installation_product'
                                    ? 'Producto a instalar/montar'
                                    : 'Repuesto / Material'}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 text-[11px] text-mid-grey">
                                <span className="inline-flex items-center gap-1 tabular-nums">
                                  <Calendar size={11} />
                                  {formatDateShort(entry.usedAt)}
                                </span>
                                <Link
                                  href={`/tasks/${entry.taskId}`}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 border border-navy/30 text-navy font-bold hover:bg-navy hover:text-white rounded-xs transition-colors"
                                >
                                  Abrir <ExternalLink size={11} />
                                </Link>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-dark-grey">
                              <span className="inline-flex items-center gap-1 font-semibold text-charcoal">
                                <Building2 size={12} className="text-navy" />
                                {entry.customerName}
                                {entry.customerCity ? ` (${entry.customerCity})` : ''}
                              </span>
                              <span className="inline-flex items-center gap-1 text-[11px] text-mid-grey">
                                <User size={11} />
                                {entry.technicianName}
                              </span>
                              {(entry.equipmentRef || entry.equipmentSn) && (
                                <span className="text-[11px] text-mid-grey">
                                  Equipo: {[entry.equipmentRef, entry.equipmentSn ? `S/N ${entry.equipmentSn}` : null]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </span>
                              )}
                              {entry.crmDeliveryNote && (
                                <span className="px-1.5 py-0.5 text-[10px] font-bold bg-petrol/10 text-petrol rounded-xs">
                                  Albarán CRM: {entry.crmDeliveryNote}
                                </span>
                              )}
                              {entry.estimatedCost != null && (
                                <span className="text-[11px] font-bold text-navy tabular-nums">
                                  ~{entry.estimatedCost.toFixed(2)} €
                                </span>
                              )}
                            </div>

                            {entry.problemDesc && (
                              <p className="text-[11px] text-mid-grey line-clamp-1">
                                {entry.problemDesc}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* Modal Fusionar Duplicados */}
      {showMergeModal && (
        <div
          className="fixed inset-0 z-[60] bg-charcoal/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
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

      {deleteTarget && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-charcoal/60 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => {
            if (!deletingPart) setDeleteTarget(null);
          }}
        >
          <div
            className="w-full max-w-md bg-white border border-border shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-navy text-white px-5 py-3.5 flex items-center justify-between border-b-2 border-magenta">
              <div className="flex items-center gap-2">
                <Trash2 size={18} className="text-magenta" />
                <h2 className="text-sm font-bold tracking-wide uppercase">
                  Enviar producto a la Papelera
                </h2>
              </div>
              <button
                type="button"
                disabled={deletingPart}
                onClick={() => setDeleteTarget(null)}
                className="text-white/80 hover:text-white p-1 disabled:opacity-50 cursor-pointer"
                aria-label="Cerrar"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-5 space-y-3 text-sm text-charcoal">
              <div className="p-3 bg-danger/5 border border-danger/25 border-l-4 border-l-danger text-xs flex items-start gap-2.5">
                <AlertTriangle size={16} className="text-danger flex-shrink-0 mt-0.5" />
                <div>
                  ¿Enviar <strong>{deleteTarget.name}</strong> a la Papelera General? Podrás
                  restaurarlo durante <strong>30 días naturales</strong> en{' '}
                  <strong>Cuenta → Papelera</strong>.
                </div>
              </div>
            </div>
            <div className="px-5 py-3.5 bg-off-white border-t border-border flex items-center justify-end gap-2.5">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={deletingPart}
                onClick={() => setDeleteTarget(null)}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                isLoading={deletingPart}
                onClick={() => void handleConfirmDeletePart()}
              >
                <Trash2 size={14} /> Enviar a Papelera
              </Button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal {...partDiscardModalProps} />
    </div>
  );
}
