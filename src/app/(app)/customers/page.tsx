'use client';

import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Building2,
  Check,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileDown,
  GitMerge,
  LayoutGrid,
  Mail,
  MapPin,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  Printer,
  Search,
  SlidersHorizontal,
  StickyNote,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import { PriorityBadge, StatusBadge, TaskTypeBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { useAuth } from '@/hooks/useAuth';
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
import {
  buildCustomersCsv,
  buildWhatsAppUrl,
  computeCustomerStats,
  findPotentialDuplicateCustomerGroups,
  findPotentialDuplicateCustomers,
  sortCustomers,
  type CustomerSortOption,
} from '@/lib/customer-helpers';
import {
  createCustomer,
  listCustomers,
  listCustomerTaskCounts,
  listEquipments,
  listTasksByCustomer,
  mergeDuplicateCustomers,
  softDeleteCustomer,
  updateCustomer,
} from '@/lib/data-service';
import {
  DEPARTMENT_META,
  filterTasksByDepartmentScope,
  getEffectiveDepartmentScope,
  matchesDepartmentScope,
  resolveDepartment,
} from '@/lib/departments';
import { matchesAllTokens } from '@/lib/search-helpers';
import {
  getTaskTypeShortLabel,
  getVisibleTaskTypesForScope,
} from '@/lib/task-type-labels';
import { useAppCache } from '@/store/app-cache';
import {
  normalizeTaskStatus,
  resolveTaskType,
  type Customer,
  type Equipment,
  type Profile,
  type Task,
  type TaskType,
} from '@/types/database';

export default function CustomersPage() {
  return <CustomersContent />;
}

function CustomersContent() {
  const { profile } = useAuth();
  const cachedCustomers = useAppCache((s) => s.customers);
  const customersLoadedAt = useAppCache((s) => s.customersLoadedAt);
  const cachedCounts = useAppCache((s) => s.customerCounts);
  const cachedTaskSummaries = useAppCache((s) => s.customerTaskSummaries);
  const adminDepartmentScope = useAppCache((s) => s.adminDepartmentScope);
  const effectiveScope = getEffectiveDepartmentScope(profile, adminDepartmentScope);
  const showDepartmentBadge = profile?.role === 'admin' && effectiveScope === 'all';

  const [customers, setCustomers] = useState<Customer[]>(cachedCustomers);
  const [counts, setCounts] = useState<Record<string, { total: number; active: number }>>(
    cachedCounts
  );
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [cityFilter, setCityFilter] = useState('all');
  const [onlyWithActiveTasks, setOnlyWithActiveTasks] = useState(false);
  const [sortBy, setSortBy] = useState<CustomerSortOption>('name_asc');
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [loading, setLoading] = useState(!customersLoadedAt);

  const activeSecondaryFiltersCount =
    (cityFilter !== 'all' ? 1 : 0) +
    (sortBy !== 'name_asc' ? 1 : 0) +
    (onlyWithActiveTasks ? 1 : 0);

  // Detalle / Ficha 360° del cliente
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [selectedCustomerTasks, setSelectedCustomerTasks] = useState<Task[]>([]);
  const [customerEquipments, setCustomerEquipments] = useState<Equipment[]>([]);
  const [loadingCustomerTasks, setLoadingCustomerTasks] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [historyStateFilter, setHistoryStateFilter] = useState<'all' | 'open' | 'closed'>('all');
  const [historyTypeFilter, setHistoryTypeFilter] = useState<TaskType | 'all'>('all');
  const [copiedField, setCopiedField] = useState<'tax' | 'address' | null>(null);
  const [exportingHistoryPdf, setExportingHistoryPdf] = useState(false);
  const [exportingParkPdf, setExportingParkPdf] = useState(false);

  // Modal crear / editar
  const [editing, setEditing] = useState<Customer | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [name, setName] = useState('');
  const [taxId, setTaxId] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Customer | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deletingCustomer, setDeletingCustomer] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Modal Fusionar Clientes Duplicados (Admin / Coordinadores)
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [mergePrimaryId, setMergePrimaryId] = useState('');
  const [mergeDuplicateIds, setMergeDuplicateIds] = useState<string[]>([]);
  const [mergeFilterQuery, setMergeFilterQuery] = useState('');
  const [merging, setMerging] = useState(false);
  const [mergeError, setMergeError] = useState<string | null>(null);

  const isCustomerFormDirty = useMemo(() => {
    if (!showModal) return false;
    if (editing) {
      return (
        name !== editing.name ||
        taxId !== (editing.tax_id || '') ||
        address !== (editing.address || '') ||
        city !== (editing.city || '') ||
        postalCode !== (editing.postal_code || '') ||
        contactName !== (editing.contact_name || '') ||
        contactPhone !== (editing.contact_phone || '') ||
        contactEmail !== (editing.contact_email || '') ||
        notes !== (editing.notes || '')
      );
    }
    return Boolean(
      name.trim() ||
        taxId.trim() ||
        address.trim() ||
        city.trim() ||
        postalCode.trim() ||
        contactName.trim() ||
        contactPhone.trim() ||
        contactEmail.trim() ||
        notes.trim()
    );
  }, [
    showModal,
    editing,
    name,
    taxId,
    address,
    city,
    postalCode,
    contactName,
    contactPhone,
    contactEmail,
    notes,
  ]);

  const { confirmDiscard: confirmCustomerDiscard } = useUnsavedChangesGuard(
    isCustomerFormDirty,
    'Tienes cambios sin guardar en la ficha del cliente. ¿Seguro que quieres salir?'
  );

  const handleCloseCustomerModal = useCallback(() => {
    if (saving) return;
    if (!confirmCustomerDiscard()) return;
    setShowModal(false);
  }, [saving, confirmCustomerDiscard]);

  const profileId = profile?.id;
  const profileRole = profile?.role;
  const profileDepartment = profile?.department ?? null;

  const openCustomerDetail = useCallback((customer: Customer) => {
    setHistorySearch('');
    setHistoryStateFilter('all');
    setHistoryTypeFilter('all');
    setCopiedField(null);
    setSelectedCustomer(customer);
  }, []);

  const closeCustomerDetail = useCallback(() => {
    setSelectedCustomer(null);
    setCopiedField(null);
  }, []);

  const copyToClipboard = async (value: string, field: 'tax' | 'address') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => {
        setCopiedField((prev) => (prev === field ? null : prev));
      }, 2000);
    } catch {
      // Silencioso si el navegador restringe portapapeles
    }
  };

  const load = useCallback(
    async (silent = false) => {
      if (!profileId || !profileRole) return;
      await Promise.resolve();
      const hasCached = useAppCache.getState().customersLoadedAt !== null;
      if (!silent && !hasCached) setLoading(true);
      try {
        const [c, taskCounts] = await Promise.all([
          listCustomers({ force: silent }),
          listCustomerTaskCounts({ force: silent }),
        ]);
        setCustomers(c);
        setCounts(taskCounts);
        setSelectedCustomer((prev) =>
          prev ? c.find((item) => item.id === prev.id) || null : null
        );
      } finally {
        setLoading(false);
      }
    },
    [profileId, profileRole]
  );

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  // Cargar historial de partes bajo demanda solo cuando se abre la ficha del cliente
  useEffect(() => {
    if (!selectedCustomer || !profileId || !profileRole) return;
    let active = true;
    const t = setTimeout(() => {
      setLoadingCustomerTasks(true);
      const viewer = {
        id: profileId,
        role: profileRole,
        department: profileDepartment,
      } as Profile;
      void listTasksByCustomer(selectedCustomer.id, viewer)
        .then((list) => {
          if (active) setSelectedCustomerTasks(list);
        })
        .catch(() => {
          if (active) setSelectedCustomerTasks([]);
        })
        .finally(() => {
          if (active) setLoadingCustomerTasks(false);
        });
      if (effectiveScope !== 'project') {
        void listEquipments()
          .then((res) => {
            if (active) {
              setCustomerEquipments(
                res.equipments.filter((e) => e.customer_id === selectedCustomer.id)
              );
            }
          })
          .catch(() => {
            if (active) setCustomerEquipments([]);
          });
      }
    }, 0);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [selectedCustomer, profileId, profileRole, profileDepartment, effectiveScope]);

  const effectiveCounts = useMemo(() => {
    if (cachedTaskSummaries.length === 0) return counts;
    const next: Record<string, { total: number; active: number }> = {};
    for (const row of cachedTaskSummaries) {
      if (!matchesDepartmentScope(row.department, effectiveScope)) continue;
      const entry = next[row.customer_id] || { total: 0, active: 0 };
      entry.total += 1;
      const st = normalizeTaskStatus(row.status);
      if (st !== 'completed' && st !== 'cancelled') {
        entry.active += 1;
      }
      next[row.customer_id] = entry;
    }
    return next;
  }, [cachedTaskSummaries, counts, effectiveScope]);

  const scopedSelectedCustomerTasks = useMemo(
    () => filterTasksByDepartmentScope(selectedCustomerTasks, effectiveScope),
    [selectedCustomerTasks, effectiveScope]
  );

  const selectedCustomerStats = useMemo(
    () => computeCustomerStats(scopedSelectedCustomerTasks),
    [scopedSelectedCustomerTasks]
  );

  const visibleTaskTypes = useMemo(
    () => getVisibleTaskTypesForScope(effectiveScope),
    [effectiveScope]
  );

  const filteredCustomerTasks = useMemo(() => {
    return scopedSelectedCustomerTasks.filter((t) => {
      const st = normalizeTaskStatus(t.status);
      if (historyStateFilter === 'open' && (st === 'completed' || st === 'cancelled')) {
        return false;
      }
      if (historyStateFilter === 'closed' && st !== 'completed') {
        return false;
      }
      if (historyTypeFilter !== 'all' && resolveTaskType(t) !== historyTypeFilter) {
        return false;
      }
      if (historySearch.trim()) {
        const haystack = [
          t.code,
          t.equipment_ref,
          t.equipment_sn,
          t.problem_desc,
          t.resolution,
          t.assignee?.full_name,
        ]
          .filter(Boolean)
          .join(' ');
        if (!matchesAllTokens(haystack, historySearch)) return false;
      }
      return true;
    });
  }, [
    scopedSelectedCustomerTasks,
    historyStateFilter,
    historyTypeFilter,
    historySearch,
  ]);

  // Abrir detalle automáticamente si viene `?selected=<id>` desde Búsqueda Global
  useEffect(() => {
    if (customers.length === 0) return;
    const selectedId = new URLSearchParams(window.location.search).get('selected');
    if (selectedId) {
      const match = customers.find((c) => c.id === selectedId);
      if (match) {
        const t = setTimeout(() => setSelectedCustomer(match), 0);
        return () => clearTimeout(t);
      }
    }
  }, [customers]);

  const availableCities = useMemo(() => {
    const set = new Set<string>();
    customers.forEach((c) => {
      if (c.city?.trim()) set.add(c.city.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [customers]);

  const customersWithActiveCount = useMemo(
    () =>
      customers.filter(
        (c) => c.is_active && (effectiveCounts[c.id]?.active || 0) > 0
      ).length,
    [customers, effectiveCounts]
  );

  const filtered = useMemo(() => {
    const base = customers.filter((c) => {
      if (cityFilter !== 'all' && (c.city?.trim() || '') !== cityFilter) return false;
      if (onlyWithActiveTasks && (effectiveCounts[c.id]?.active || 0) === 0) {
        return false;
      }
      if (deferredSearch.trim()) {
        const text = [
          c.name,
          c.tax_id,
          c.city,
          c.postal_code,
          c.contact_name,
          c.contact_phone,
          c.contact_email,
          c.address,
          c.notes,
        ]
          .filter(Boolean)
          .join(' ');
        if (!matchesAllTokens(text, deferredSearch)) return false;
      }
      return true;
    });
    return sortCustomers(base, effectiveCounts, sortBy);
  }, [
    customers,
    deferredSearch,
    cityFilter,
    onlyWithActiveTasks,
    effectiveCounts,
    sortBy,
  ]);

  const duplicateMatches = useMemo(() => {
    if (!showModal) return [];
    return findPotentialDuplicateCustomers(
      {
        name,
        taxId,
        excludeCustomerId: editing?.id ?? null,
      },
      customers
    );
  }, [showModal, name, taxId, editing?.id, customers]);

  const duplicateCustomerGroups = useMemo(
    () => findPotentialDuplicateCustomerGroups(customers, { includeInactive: true }),
    [customers]
  );

  const mergePrimaryCustomer = useMemo(
    () => customers.find((c) => c.id === mergePrimaryId) || null,
    [customers, mergePrimaryId]
  );

  const mergeCandidateCustomers = useMemo(() => {
    if (!mergePrimaryCustomer) return [];
    const q = mergeFilterQuery.trim();
    const list = customers.filter((c) => {
      if (c.id === mergePrimaryCustomer.id) return false;
      if (!q) return true;
      const text = [c.name, c.tax_id, c.city, c.contact_name, c.contact_phone]
        .filter(Boolean)
        .join(' ');
      return matchesAllTokens(text, q);
    });
    return list.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [customers, mergePrimaryCustomer, mergeFilterQuery]);

  if (!profile) return null;
  const isCoord = profile.role === 'admin' || profile.role === 'coordinator';

  const showTempMsg = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback((prev) => (prev === msg ? null : prev)), 5000);
  };

  const openMergeCustomersModal = (groupIndex?: number) => {
    if (!isCoord) return;
    setMergeFilterQuery('');
    setMergeError(null);
    if (typeof groupIndex === 'number' && duplicateCustomerGroups[groupIndex]) {
      const group = duplicateCustomerGroups[groupIndex];
      setMergePrimaryId(group.customers[0].id);
      setMergeDuplicateIds(group.customers.slice(1).map((c) => c.id));
    } else if (duplicateCustomerGroups.length > 0 && groupIndex === undefined) {
      const group = duplicateCustomerGroups[0];
      setMergePrimaryId(group.customers[0].id);
      setMergeDuplicateIds(group.customers.slice(1).map((c) => c.id));
    } else {
      setMergePrimaryId(customers[0]?.id || '');
      setMergeDuplicateIds([]);
    }
    setShowMergeModal(true);
  };

  const handleConfirmMergeCustomers = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mergePrimaryCustomer || mergeDuplicateIds.length === 0) {
      setMergeError('Selecciona un cliente principal y al menos un duplicado a absorber.');
      return;
    }
    setMerging(true);
    setMergeError(null);
    try {
      const res = await mergeDuplicateCustomers(mergePrimaryCustomer.id, mergeDuplicateIds);
      setShowMergeModal(false);
      showTempMsg(
        `Fusión completada en «${mergePrimaryCustomer.name}»: ${res.mergedCount} ficha(s) absorbidas, ${res.movedTasks} parte(s), ${res.movedEquipments} equipo(s) y ${res.movedTransfers} traslado(s) unificados.`
      );
      await load(true);
    } catch (err) {
      setMergeError(
        err instanceof Error ? err.message : 'No se pudieron fusionar los clientes.'
      );
    } finally {
      setMerging(false);
    }
  };

  const openNew = () => {
    setEditing(null);
    setName('');
    setTaxId('');
    setAddress('');
    setCity('');
    setPostalCode('');
    setContactName('');
    setContactPhone('');
    setContactEmail('');
    setNotes('');
    setShowModal(true);
  };

  const openEdit = (c: Customer) => {
    setEditing(c);
    setName(c.name);
    setTaxId(c.tax_id || '');
    setAddress(c.address || '');
    setCity(c.city || '');
    setPostalCode(c.postal_code || '');
    setContactName(c.contact_name || '');
    setContactPhone(c.contact_phone || '');
    setContactEmail(c.contact_email || '');
    setNotes(c.notes || '');
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editing) {
        await updateCustomer(editing.id, {
          name: name.trim(),
          tax_id: taxId.trim() || null,
          address: address.trim() || null,
          city: city.trim() || null,
          postal_code: postalCode.trim() || null,
          contact_name: contactName.trim() || null,
          contact_phone: contactPhone.trim() || null,
          contact_email: contactEmail.trim() || null,
          notes: notes.trim() || null,
        });
      } else {
        await createCustomer({
          name: name.trim(),
          tax_id: taxId.trim() || null,
          address: address.trim() || null,
          city: city.trim() || null,
          postal_code: postalCode.trim() || null,
          contact_name: contactName.trim() || null,
          contact_phone: contactPhone.trim() || null,
          contact_email: contactEmail.trim() || null,
          notes: notes.trim() || null,
          created_by: profile.id,
        });
      }
      setShowModal(false);
      await load(true);
    } finally {
      setSaving(false);
    }
  };

  const openDeleteCustomerModal = (c: Customer) => {
    setDeleteReason('');
    setDeleteError(null);
    setDeleteTarget(c);
  };

  const handleConfirmDeleteCustomer = async () => {
    if (!deleteTarget || !profile) return;
    setDeletingCustomer(true);
    setDeleteError(null);
    const targetName = deleteTarget.name;
    try {
      await softDeleteCustomer(
        deleteTarget.id,
        deleteReason,
        profile,
        adminDepartmentScope
      );
      setDeleteTarget(null);
      setSelectedCustomer(null);
      setFeedback(
        `Cliente "${targetName}" enviado a la Papelera (recuperable durante 30 días en Cuenta → Papelera).`
      );
      setTimeout(() => setFeedback(null), 5000);
      await load(true);
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : 'No se pudo enviar el cliente a la papelera.'
      );
    } finally {
      setDeletingCustomer(false);
    }
  };

  const handleExportCsv = () => {
    const csv = buildCustomersCsv(filtered, effectiveCounts);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `VistaSatPRO_clientes_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadHistoryPdf = async () => {
    if (!selectedCustomer) return;
    setExportingHistoryPdf(true);
    try {
      const filtersApplied: string[] = [];
      if (historyStateFilter === 'open') filtersApplied.push('Solo abiertos');
      if (historyStateFilter === 'closed') filtersApplied.push('Solo cerrados');
      if (historyTypeFilter !== 'all') {
        filtersApplied.push(
          `Tipo: ${getTaskTypeShortLabel(
            historyTypeFilter,
            effectiveScope === 'all' ? 'tech' : effectiveScope
          )}`
        );
      }
      if (historySearch.trim()) filtersApplied.push(`Búsqueda: "${historySearch.trim()}"`);

      const { downloadCustomerHistoryPdf } = await import('@/lib/customer-history-pdf');
      downloadCustomerHistoryPdf({
        customer: selectedCustomer,
        tasks: filteredCustomerTasks,
        viewer: profile,
        departmentScope: effectiveScope,
        filterSummary:
          filtersApplied.length > 0 ? filtersApplied.join(' · ') : undefined,
      });
    } finally {
      setExportingHistoryPdf(false);
    }
  };

  const handleExportParkPdf = async () => {
    if (
      !selectedCustomer ||
      !profile ||
      effectiveScope === 'project' ||
      customerEquipments.length === 0
    ) {
      return;
    }
    setExportingParkPdf(true);
    try {
      const { downloadCustomerParkPdf } = await import('@/lib/customer-park-pdf');
      downloadCustomerParkPdf({
        customer: selectedCustomer,
        equipments: customerEquipments,
        tasks: scopedSelectedCustomerTasks,
        viewer: profile,
        departmentScope: effectiveScope,
      });
    } finally {
      setExportingParkPdf(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 space-y-4">
      {feedback && (
        <div className="p-3 bg-navy text-white text-xs font-bold border-l-4 border-magenta shadow-card">
          {feedback}
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-charcoal flex items-center gap-2">
            <Building2 size={22} className="text-navy" /> Directorio de Clientes
          </h1>
          <p className="text-xs text-mid-grey mt-0.5 tabular-nums">
            {filtered.length} de {customers.length} clientes · Pulsa en cualquier ficha para ver su historial 360º
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isCoord && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={customers.length < 2}
              onClick={() => openMergeCustomersModal()}
            >
              <GitMerge size={15} />
              <span>Fusionar duplicados</span>
              {duplicateCustomerGroups.length > 0 && (
                <span className="ml-1 px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-magenta text-white leading-none tabular-nums">
                  {duplicateCustomerGroups.length}
                </span>
              )}
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={filtered.length === 0}
            onClick={handleExportCsv}
          >
            <Download size={15} /> Exportar CSV
          </Button>
          <Button variant="accent" size="sm" onClick={openNew}>
            <Plus size={16} /> Nuevo Cliente
          </Button>
        </div>
      </div>

      {/* Buscador, filtros y selector Tarjetas/Tabla */}
      <div className="bg-white rounded-md shadow-card border border-border/60 p-3 space-y-2.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
          <div className="flex items-center gap-2 sm:col-span-2">
            <div className="relative flex-1 min-w-0">
              <Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-mid-grey" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar cliente por nombre, CIF, ciudad..."
                className="w-full pl-10 pr-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
              />
            </div>
            <button
              type="button"
              onClick={() => setMobileFiltersOpen((prev) => !prev)}
              aria-expanded={mobileFiltersOpen}
              className={`sm:hidden inline-flex items-center gap-1.5 px-3 py-2 border text-xs font-bold rounded-xs flex-shrink-0 transition-colors ${
                mobileFiltersOpen || activeSecondaryFiltersCount > 0
                  ? 'bg-navy text-white border-navy'
                  : 'bg-bg-input text-charcoal border-border'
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
              value={cityFilter}
              onChange={(e) => setCityFilter(e.target.value)}
              className="px-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
              aria-label="Filtrar por ciudad"
            >
              <option value="all">Todas las ciudades</option>
              {availableCities.map((cityName) => (
                <option key={cityName} value={cityName}>
                  {cityName}
                </option>
              ))}
            </select>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as CustomerSortOption)}
              className="px-3 py-2 bg-bg-input border border-border text-sm text-charcoal lg:col-span-2"
              aria-label="Ordenar clientes"
            >
              <option value="name_asc">Orden: Nombre (A–Z)</option>
              <option value="active_desc">Orden: Más partes activos</option>
              <option value="total_desc">Orden: Más historial</option>
            </select>
          </div>
        </div>

        <div
          className={`${
            mobileFiltersOpen ? 'flex' : 'hidden'
          } sm:flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border/60`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setOnlyWithActiveTasks((prev) => !prev)}
              aria-pressed={onlyWithActiveTasks}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold rounded-sm border transition-colors cursor-pointer tabular-nums ${
                onlyWithActiveTasks
                  ? 'bg-magenta text-white border-magenta'
                  : 'bg-off-white text-dark-grey border-border hover:border-navy'
              }`}
            >
              Solo con partes activos ({customersWithActiveCount})
            </button>

            {(cityFilter !== 'all' ||
              onlyWithActiveTasks ||
              search.trim()) && (
              <button
                type="button"
                onClick={() => {
                  setCityFilter('all');
                  setOnlyWithActiveTasks(false);
                  setSearch('');
                }}
                className="text-xs font-bold text-navy hover:underline cursor-pointer"
              >
                Limpiar filtros
              </button>
            )}
          </div>

          <div
            className="hidden sm:inline-flex border border-border rounded-xs overflow-hidden bg-off-white"
            role="group"
            aria-label="Modo de visualización de clientes"
          >
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold cursor-pointer ${
                viewMode === 'cards'
                  ? 'bg-navy text-white'
                  : 'text-mid-grey hover:text-charcoal'
              }`}
            >
              <LayoutGrid size={13} /> Tarjetas
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold cursor-pointer ${
                viewMode === 'table'
                  ? 'bg-navy text-white'
                  : 'text-mid-grey hover:text-charcoal'
              }`}
            >
              <Table2 size={13} /> Tabla
            </button>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="bg-white rounded-md shadow-card border border-border/60 border-l-4 border-l-navy/30 p-4 space-y-3 animate-pulse"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 rounded-full bg-bg-input" />
                  <div className="h-4 w-44 bg-bg-input rounded-xs" />
                </div>
                <div className="h-4 w-20 bg-bg-input rounded-xs" />
              </div>
              <div className="h-3 w-3/4 bg-off-white rounded-xs" />
              <div className="h-3 w-1/2 bg-off-white rounded-xs" />
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Building2 size={22} className="text-navy" />}
          title="No hay clientes que coincidan"
          description="Prueba a limpiar los filtros de ciudad, partes activos o búsqueda, o da de alta uno nuevo."
          action={
            <Button size="sm" variant="accent" onClick={openNew}>
              <Plus size={14} /> Nuevo Cliente
            </Button>
          }
        />
      ) : (
        <>
          {/* Vista Tabla (solo escritorio cuando viewMode === 'table') */}
          {viewMode === 'table' && (
            <div className="hidden sm:block bg-white rounded-md shadow-card border border-border overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-navy text-white uppercase tracking-wider text-[11px]">
                    <th className="px-4 py-3">Cliente / CIF</th>
                    <th className="px-4 py-3">Ubicación</th>
                    <th className="px-4 py-3">Contacto</th>
                    <th className="px-4 py-3 text-center">Partes</th>
                    <th className="px-4 py-3 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {filtered.map((c) => {
                    const cCount = effectiveCounts[c.id] || { total: 0, active: 0 };
                    const waUrl = buildWhatsAppUrl(c.contact_phone);
                    const fullAddr = [c.address, c.city].filter(Boolean).join(', ');
                    return (
                      <tr
                        key={c.id}
                        onClick={() => openCustomerDetail(c)}
                        className={`hover:bg-off-white/70 transition-colors cursor-pointer ${
                          !c.is_active ? 'opacity-65' : ''
                        }`}
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2.5">
                            <UserAvatar name={c.name} size="sm" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-bold text-charcoal">{c.name}</span>
                                {!c.is_active && (
                                  <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 bg-danger/15 text-danger rounded-xs">
                                    Inactivo
                                  </span>
                                )}
                              </div>
                              {c.tax_id && (
                                <span className="text-[11px] text-mid-grey tabular-nums">
                                  {c.tax_id}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-dark-grey">
                          {fullAddr || <span className="text-mid-grey">—</span>}
                        </td>
                        <td
                          className="px-4 py-3"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="space-y-0.5">
                            {c.contact_name && (
                              <p className="font-semibold text-charcoal">{c.contact_name}</p>
                            )}
                            <div className="flex flex-wrap items-center gap-2 text-[11px]">
                              {c.contact_phone && (
                                <a
                                  href={`tel:${c.contact_phone.replace(/\s+/g, '')}`}
                                  className="text-navy font-bold hover:underline tabular-nums"
                                >
                                  {c.contact_phone}
                                </a>
                              )}
                              {waUrl && (
                                <a
                                  href={waUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-success font-bold hover:underline"
                                >
                                  WhatsApp
                                </a>
                              )}
                              {c.contact_email && (
                                <a
                                  href={`mailto:${c.contact_email}`}
                                  className="text-petrol hover:underline truncate max-w-[160px]"
                                >
                                  {c.contact_email}
                                </a>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-center tabular-nums">
                          <span className="font-bold text-charcoal">{cCount.total}</span>
                          {cCount.active > 0 && (
                            <span className="ml-1 px-1.5 py-0.5 rounded-xs bg-magenta/10 text-magenta font-extrabold text-[10px]">
                              {cCount.active} act.
                            </span>
                          )}
                        </td>
                        <td
                          className="px-4 py-3 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-2.5">
                            {(isCoord || c.created_by === profile.id) && (
                              <button
                                type="button"
                                onClick={() => openEdit(c)}
                                className="font-bold text-navy hover:underline inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Pencil size={12} /> Editar
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openCustomerDetail(c)}
                              className="font-bold text-magenta hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                            >
                              Ver ficha <ChevronRight size={13} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Vista Tarjetas (siempre en móvil; en escritorio cuando viewMode === 'cards') */}
          <div
            className={`${
              viewMode === 'table' ? 'sm:hidden' : ''
            } grid grid-cols-1 md:grid-cols-2 gap-4`}
          >
            {filtered.map((c) => {
              const cCount = effectiveCounts[c.id] || { total: 0, active: 0 };
              const fullAddress = [c.address, c.city].filter(Boolean).join(', ');
              const mapsUrl = fullAddress
                ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddress)}`
                : null;
              const waUrl = buildWhatsAppUrl(c.contact_phone);

              return (
                <div
                  key={c.id}
                  className={`bg-white rounded-md shadow-card border border-border/60 hover:border-navy/35 transition-all border-l-4 overflow-hidden flex flex-col justify-between ${
                    c.is_active ? 'border-l-navy' : 'border-l-light-grey opacity-65'
                  }`}
                >
                  <div className="p-4 space-y-2.5">
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => openCustomerDetail(c)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openCustomerDetail(c);
                        }
                      }}
                      className="cursor-pointer text-left"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <UserAvatar name={c.name} size="sm" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h3 className="text-base font-bold text-charcoal truncate">
                                {c.name}
                              </h3>
                              {!c.is_active && (
                                <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 bg-danger/15 text-danger rounded-xs">
                                  Inactivo
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        {c.tax_id && (
                          <span className="text-[11px] font-bold px-2 py-0.5 bg-off-white border border-border flex-shrink-0 tabular-nums">
                            {c.tax_id}
                          </span>
                        )}
                      </div>
                      {fullAddress && (
                        <p className="text-xs text-mid-grey flex items-center gap-1 mt-2">
                          <MapPin size={13} className="text-magenta flex-shrink-0" />
                          <span className="truncate">{fullAddress}</span>
                        </p>
                      )}
                      {c.contact_phone && (
                        <p className="text-xs text-dark-grey flex items-center gap-1 mt-1 tabular-nums">
                          <Phone size={13} className="text-petrol flex-shrink-0" />
                          {c.contact_name ? `${c.contact_name} · ` : ''}
                          {c.contact_phone}
                        </p>
                      )}
                      {c.notes && (
                        <p className="text-xs text-mid-grey flex items-start gap-1 mt-1.5 line-clamp-1 italic">
                          <StickyNote size={12} className="mt-0.5 flex-shrink-0 text-amber-600" />
                          {c.notes}
                        </p>
                      )}
                    </div>

                    <div className="pt-2 border-t border-border/70 flex items-center justify-between text-xs">
                      <span className="font-semibold text-mid-grey tabular-nums">
                        Partes: <strong className="text-charcoal">{cCount.total}</strong>
                        {cCount.active > 0 && (
                          <span className="text-magenta font-bold">
                            {' '}
                            ({cCount.active} activos)
                          </span>
                        )}
                      </span>
                      <div className="flex items-center gap-3">
                        {(isCoord || c.created_by === profile.id) && (
                          <button
                            type="button"
                            onClick={() => openEdit(c)}
                            className="font-bold text-navy hover:underline inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Pencil size={12} /> Editar
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openCustomerDetail(c)}
                          className="font-bold text-magenta hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                        >
                          Ver ficha <ChevronRight size={14} />
                        </button>
                      </div>
                    </div>
                  </div>

                  {(mapsUrl || c.contact_phone || waUrl) && (
                    <div className="grid grid-cols-3 border-t border-border/70 bg-off-white/70 divide-x divide-border/70 text-xs font-bold">
                      {mapsUrl ? (
                        <a
                          href={mapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-center gap-1 py-2 px-2 text-navy hover:bg-navy/5"
                        >
                          <MapPin size={13} className="text-magenta" /> Maps
                        </a>
                      ) : (
                        <span />
                      )}
                      {c.contact_phone ? (
                        <a
                          href={`tel:${c.contact_phone.replace(/\s+/g, '')}`}
                          className="flex items-center justify-center gap-1 py-2 px-2 text-navy hover:bg-navy/5"
                        >
                          <Phone size={13} className="text-petrol" /> Llamar
                        </a>
                      ) : (
                        <span />
                      )}
                      {waUrl ? (
                        <a
                          href={waUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-center gap-1 py-2 px-2 text-success hover:bg-success/5"
                        >
                          <MessageCircle size={13} /> WhatsApp
                        </a>
                      ) : (
                        <span />
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Modal / Drawer de Detalle 360° del Cliente */}
      {selectedCustomer && (
        <div
          className="fixed inset-0 z-50 bg-charcoal/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={closeCustomerDetail}
        >
          <div
            className="bg-white w-full sm:max-w-3xl rounded-t-lg sm:rounded-lg shadow-elevated overflow-hidden max-h-[92dvh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-navy text-white px-5 py-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <UserAvatar
                  name={selectedCustomer.name}
                  size="md"
                  className="ring-2 ring-white/25"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-base font-bold truncate">{selectedCustomer.name}</h2>
                    {!selectedCustomer.is_active && (
                      <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 bg-danger text-white rounded-xs">
                        Inactivo
                      </span>
                    )}
                  </div>
                  {selectedCustomer.tax_id && (
                    <div className="flex items-center gap-2 mt-0.5">
                      <p className="text-xs text-white/80 tabular-nums">
                        CIF / NIF: {selectedCustomer.tax_id}
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          void copyToClipboard(selectedCustomer.tax_id || '', 'tax')
                        }
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold bg-white/15 hover:bg-white/25 text-white rounded-xs cursor-pointer"
                      >
                        {copiedField === 'tax' ? (
                          <>
                            <Check size={10} /> Copiado
                          </>
                        ) : (
                          <>
                            <Copy size={10} /> Copiar CIF
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={closeCustomerDetail}
                className="p-1 text-white/80 hover:text-white cursor-pointer"
                aria-label="Cerrar ficha de cliente"
              >
                <X size={20} />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {/* Mini-KPIs de ficha 360° */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-2.5 rounded-sm bg-off-white border border-border/70">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-mid-grey">
                    Total partes
                  </p>
                  <p className="text-lg font-extrabold text-navy tabular-nums mt-0.5">
                    {loadingCustomerTasks ? '…' : selectedCustomerStats.total}
                  </p>
                </div>
                <div className="p-2.5 rounded-sm bg-magenta/[0.06] border border-magenta/20">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-magenta">
                    Abiertos ahora
                  </p>
                  <p className="text-lg font-extrabold text-magenta tabular-nums mt-0.5">
                    {loadingCustomerTasks ? '…' : selectedCustomerStats.active}
                  </p>
                </div>
                <div className="p-2.5 rounded-sm bg-success/[0.07] border border-success/20">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-success">
                    Completados
                  </p>
                  <p className="text-lg font-extrabold text-success tabular-nums mt-0.5">
                    {loadingCustomerTasks ? '…' : selectedCustomerStats.completed}
                  </p>
                </div>
                <div className="p-2.5 rounded-sm bg-petrol/[0.06] border border-petrol/20">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-petrol">
                    Última visita
                  </p>
                  <p className="text-sm font-extrabold text-charcoal tabular-nums mt-1">
                    {loadingCustomerTasks
                      ? '…'
                      : selectedCustomerStats.lastActivityAt
                      ? new Date(selectedCustomerStats.lastActivityAt).toLocaleDateString(
                          'es-ES'
                        )
                      : 'Sin partes'}
                  </p>
                </div>
              </div>

              {/* Dirección y Contacto Principal con acciones en 1 toque */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-off-white p-4 rounded-sm border border-border">
                <div className="space-y-1.5">
                  <p className="font-bold uppercase text-mid-grey">Dirección</p>
                  <p className="text-sm font-semibold text-charcoal">
                    {[
                      selectedCustomer.address,
                      selectedCustomer.postal_code,
                      selectedCustomer.city,
                    ]
                      .filter(Boolean)
                      .join(', ') || 'Sin dirección'}
                  </p>
                  {(selectedCustomer.address || selectedCustomer.city) && (
                    <div className="flex flex-wrap items-center gap-3">
                      <a
                        href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                          [selectedCustomer.address, selectedCustomer.city]
                            .filter(Boolean)
                            .join(', ')
                        )}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-magenta font-bold hover:underline"
                      >
                        Abrir en Google Maps <ExternalLink size={12} />
                      </a>
                      <button
                        type="button"
                        onClick={() =>
                          void copyToClipboard(
                            [
                              selectedCustomer.address,
                              selectedCustomer.postal_code,
                              selectedCustomer.city,
                            ]
                              .filter(Boolean)
                              .join(', '),
                            'address'
                          )
                        }
                        className="inline-flex items-center gap-1 text-navy font-bold hover:underline cursor-pointer"
                      >
                        {copiedField === 'address' ? (
                          <>
                            <Check size={12} className="text-success" /> Copiado
                          </>
                        ) : (
                          <>
                            <Copy size={12} /> Copiar dirección
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <p className="font-bold uppercase text-mid-grey">Contacto Principal</p>
                  <p className="text-sm font-semibold text-charcoal">
                    {selectedCustomer.contact_name || 'Sin contacto asignado'}
                  </p>
                  <div className="flex flex-wrap gap-3">
                    {selectedCustomer.contact_phone && (
                      <a
                        href={`tel:${selectedCustomer.contact_phone.replace(/\s+/g, '')}`}
                        className="inline-flex items-center gap-1 text-navy font-bold hover:underline tabular-nums"
                      >
                        <Phone size={12} /> {selectedCustomer.contact_phone}
                      </a>
                    )}
                    {buildWhatsAppUrl(selectedCustomer.contact_phone) && (
                      <a
                        href={buildWhatsAppUrl(selectedCustomer.contact_phone)!}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-success font-bold hover:underline"
                      >
                        <MessageCircle size={12} /> WhatsApp
                      </a>
                    )}
                    {selectedCustomer.contact_email && (
                      <a
                        href={`mailto:${selectedCustomer.contact_email}`}
                        className="inline-flex items-center gap-1 text-petrol font-bold hover:underline"
                      >
                        <Mail size={12} /> {selectedCustomer.contact_email}
                      </a>
                    )}
                  </div>
                </div>
              </div>

              {selectedCustomer.notes && (
                <div className="p-3 bg-amber-50 border-l-4 border-amber-500 text-xs text-charcoal space-y-1">
                  <p className="font-bold uppercase text-amber-800">
                    Notas Operativas Internas
                  </p>
                  <p>{selectedCustomer.notes}</p>
                </div>
              )}

              <div className="grid grid-cols-2 sm:flex sm:items-stretch gap-2">
                <Link
                  href={`/tasks/new?customerId=${encodeURIComponent(selectedCustomer.id)}`}
                  className="sm:flex-1 block"
                >
                  <Button
                    size="sm"
                    variant="accent"
                    title="Nueva tarea para este cliente"
                    className="w-full whitespace-nowrap !px-2.5 !py-1.5 !min-h-[34px] !text-[11px] !gap-1.5 !tracking-wide"
                  >
                    <Plus size={13} /> Nueva tarea
                  </Button>
                </Link>
                <Button
                  size="sm"
                  variant="primary"
                  isLoading={exportingHistoryPdf}
                  disabled={loadingCustomerTasks}
                  onClick={() => void handleDownloadHistoryPdf()}
                  title="Descargar historial de partes en PDF"
                  className="w-full sm:flex-1 whitespace-nowrap !px-2.5 !py-1.5 !min-h-[34px] !text-[11px] !gap-1.5 !tracking-wide"
                >
                  <FileDown size={13} /> Historial PDF
                </Button>
                {(isCoord || selectedCustomer.created_by === profile.id) && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => openEdit(selectedCustomer)}
                    title="Editar datos de la ficha del cliente"
                    className="w-full sm:flex-1 whitespace-nowrap !px-2.5 !py-1.5 !min-h-[34px] !text-[11px] !gap-1.5 !tracking-wide"
                  >
                    <Pencil size={13} /> Editar ficha
                  </Button>
                )}
                {isCoord && (
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => openDeleteCustomerModal(selectedCustomer)}
                    title="Eliminar cliente y enviarlo a la Papelera"
                    className="w-full sm:flex-1 whitespace-nowrap !px-2.5 !py-1.5 !min-h-[34px] !text-[11px] !gap-1.5 !tracking-wide"
                  >
                    <Trash2 size={13} /> Eliminar
                  </Button>
                )}
              </div>

              {/* Equipos CXC / RMA del cliente */}
              {effectiveScope !== 'project' && customerEquipments.length > 0 && (
                <div className="space-y-2 pt-1 border-t border-border/70">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-navy flex items-center gap-1.5">
                      <Printer size={13} className="text-magenta" /> Parque / Reparaciones ({customerEquipments.length})
                    </h3>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      isLoading={exportingParkPdf}
                      onClick={handleExportParkPdf}
                      title="Descargar Historial PDF del Parque de máquinas de este cliente"
                      className="whitespace-nowrap !px-2.5 !py-1 !min-h-[30px] !text-[11px] !gap-1.5"
                    >
                      <FileDown size={13} /> Historial PDF de Parque
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {customerEquipments.map((eq) => (
                      <Link
                        key={eq.id}
                        href={`/equipment?q=${encodeURIComponent(eq.serial_number)}`}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-off-white hover:bg-navy hover:text-white border border-border rounded-xs text-[11px] font-semibold text-charcoal transition-colors"
                      >
                        <span className="font-bold">{eq.model}</span>
                        <span className="opacity-75">· S/N {eq.serial_number}</span>
                      </Link>
                    ))}
                  </div>
                </div>
              )}

              {/* Historial de partes del cliente con filtros y buscador */}
              <div className="space-y-2.5 pt-1 border-t border-border/70">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-navy tabular-nums">
                    Historial de Partes (
                    {filteredCustomerTasks.length === scopedSelectedCustomerTasks.length
                      ? scopedSelectedCustomerTasks.length
                      : `${filteredCustomerTasks.length} de ${scopedSelectedCustomerTasks.length}`}
                    )
                  </h3>
                  <div className="inline-flex border border-border rounded-xs overflow-hidden bg-off-white text-[11px] font-bold">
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
                        onClick={() => setHistoryStateFilter(opt.id)}
                        className={`px-2.5 py-1 cursor-pointer ${
                          historyStateFilter === opt.id
                            ? 'bg-navy text-white'
                            : 'text-mid-grey hover:text-charcoal'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {scopedSelectedCustomerTasks.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div className="relative sm:col-span-2">
                      <Search
                        size={14}
                        className="absolute left-2.5 top-1/2 -translate-y-1/2 text-mid-grey"
                      />
                      <input
                        type="search"
                        value={historySearch}
                        onChange={(e) => setHistorySearch(e.target.value)}
                        placeholder="Filtrar historial por código, equipo, S/N o técnico..."
                        className="w-full pl-8 pr-2.5 py-1.5 bg-bg-input border border-border text-xs text-charcoal"
                      />
                    </div>
                    <select
                      value={historyTypeFilter}
                      onChange={(e) =>
                        setHistoryTypeFilter(e.target.value as TaskType | 'all')
                      }
                      className="px-2.5 py-1.5 bg-bg-input border border-border text-xs text-charcoal"
                      aria-label="Filtrar historial por tipo"
                    >
                      <option value="all">Todos los tipos</option>
                      {visibleTaskTypes.map((tType) => (
                        <option key={tType} value={tType}>
                          {getTaskTypeShortLabel(
                            tType,
                            effectiveScope === 'all' ? 'tech' : effectiveScope
                          )}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {loadingCustomerTasks ? (
                  <div className="h-20 bg-off-white rounded-sm animate-pulse" />
                ) : filteredCustomerTasks.length === 0 ? (
                  <p className="text-xs text-mid-grey py-3">
                    {scopedSelectedCustomerTasks.length === 0
                      ? 'Este cliente aún no tiene partes de trabajo registrados en el ámbito activo.'
                      : 'Ningún parte coincide con los filtros aplicados al historial.'}
                  </p>
                ) : (
                  <div className="divide-y divide-border border border-border rounded-sm">
                    {filteredCustomerTasks.map((t) => {
                      const tType = resolveTaskType(t);
                      const deptMeta = DEPARTMENT_META[resolveDepartment(t.department)];
                      return (
                        <Link
                          key={t.id}
                          href={`/tasks/${t.id}`}
                          className="flex items-center justify-between gap-3 p-3 hover:bg-off-white transition-colors"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs font-extrabold text-navy tabular-nums">
                                {t.code}
                              </span>
                              {showDepartmentBadge && (
                                <span
                                  className={`px-1.5 py-0.5 text-[10px] font-extrabold uppercase border rounded-xs ${deptMeta.badgeClass}`}
                                >
                                  {deptMeta.label}
                                </span>
                              )}
                              <TaskTypeBadge taskType={tType} department={t.department} />
                              <StatusBadge status={t.status} />
                              <PriorityBadge priority={t.priority} />
                            </div>
                            <p className="text-xs text-charcoal font-medium truncate mt-1">
                              {t.equipment_ref ? `${t.equipment_ref}` : ''}
                              {t.equipment_sn ? ` (S/N ${t.equipment_sn})` : ''}
                              {(t.equipment_ref || t.equipment_sn) && t.problem_desc ? ' — ' : ''}
                              {t.problem_desc}
                            </p>
                            <p className="text-[11px] text-mid-grey mt-1 flex items-center gap-1.5 tabular-nums">
                              <span>
                                {new Date(t.created_at).toLocaleDateString('es-ES')} ·
                              </span>
                              <UserAvatar
                                name={t.assignee?.full_name}
                                unassigned={!t.assignee}
                                size="xs"
                              />
                              <span>{t.assignee?.full_name || 'Sin asignar'}</span>
                            </p>
                          </div>
                          <ChevronRight size={16} className="text-mid-grey flex-shrink-0" />
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Creación / Edición completa de Cliente */}
      {showModal && (
        <div
          className="fixed inset-0 z-[60] bg-charcoal/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={handleCloseCustomerModal}
        >
          <div
            className="bg-white w-full sm:max-w-lg rounded-t-lg sm:rounded-lg shadow-elevated overflow-hidden max-h-[90dvh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-navy text-white px-5 py-4 flex items-center justify-between">
              <h2 className="text-base font-bold">
                {editing ? 'Editar Cliente' : 'Nuevo Cliente'}
              </h2>
              <button
                type="button"
                disabled={saving}
                onClick={handleCloseCustomerModal}
                className="p-1 text-white/80 cursor-pointer"
                aria-label="Cerrar modal"
              >
                <X size={20} />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-5 space-y-3 overflow-y-auto">
              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  Nombre / Razón social *
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 bg-bg-input border border-border text-charcoal"
                />
              </div>

              {duplicateMatches.length > 0 && (
                <div className="p-3 bg-amber-50 border-l-4 border-amber-500 text-xs text-charcoal space-y-1.5">
                  <p className="font-bold text-amber-800 flex items-center gap-1.5">
                    <AlertTriangle size={14} className="flex-shrink-0" />
                    Posible cliente ya existente en el directorio:
                  </p>
                  <div className="space-y-1">
                    {duplicateMatches.map((m) => (
                      <div
                        key={m.customer.id}
                        className="flex items-center justify-between gap-2 bg-white/80 border border-amber-200 px-2.5 py-1.5 rounded-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-bold text-charcoal truncate block">
                            {m.customer.name}
                          </span>
                          <span className="text-[11px] text-mid-grey">
                            {m.label}
                            {m.customer.tax_id ? ` · ${m.customer.tax_id}` : ''}
                            {m.customer.city ? ` · ${m.customer.city}` : ''}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setShowModal(false);
                            openCustomerDetail(m.customer);
                          }}
                          className="text-[11px] font-bold text-navy hover:underline flex-shrink-0 cursor-pointer"
                        >
                          Abrir ficha →
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                    CIF / NIF
                  </label>
                  <input
                    type="text"
                    value={taxId}
                    onChange={(e) => setTaxId(e.target.value)}
                    className="w-full px-3 py-2 bg-bg-input border border-border text-charcoal"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                    Ciudad
                  </label>
                  <input
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full px-3 py-2 bg-bg-input border border-border text-charcoal"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                    Cód. Postal
                  </label>
                  <input
                    type="text"
                    value={postalCode}
                    onChange={(e) => setPostalCode(e.target.value)}
                    className="w-full px-3 py-2 bg-bg-input border border-border text-charcoal"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  Dirección
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3 py-2 bg-bg-input border border-border text-charcoal"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                    Persona contacto
                  </label>
                  <input
                    type="text"
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    className="w-full px-3 py-2 bg-bg-input border border-border text-charcoal"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                    Teléfono
                  </label>
                  <input
                    type="tel"
                    value={contactPhone}
                    onChange={(e) => setContactPhone(e.target.value)}
                    className="w-full px-3 py-2 bg-bg-input border border-border text-charcoal"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  Correo de contacto
                </label>
                <input
                  type="email"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  className="w-full px-3 py-2 bg-bg-input border border-border text-charcoal"
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  Notas operativas internas
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 bg-bg-input border border-border text-charcoal"
                />
              </div>
              <div className="grid grid-cols-2 gap-3 pt-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={saving}
                  onClick={handleCloseCustomerModal}
                >
                  Cancelar
                </Button>
                <Button type="submit" variant="accent" isLoading={saving}>
                  {editing ? 'Guardar Cambios' : 'Crear Cliente'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Fusionar Clientes Duplicados (Admin / Coordinadores) */}
      {showMergeModal && isCoord && (
        <div
          className="fixed inset-0 z-[60] bg-charcoal/75 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => !merging && setShowMergeModal(false)}
        >
          <div
            className="bg-white w-full sm:max-w-2xl rounded-t-lg sm:rounded-lg shadow-elevated overflow-hidden max-h-[92dvh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-navy text-white px-5 py-4 border-b-4 border-magenta flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold flex items-center gap-2">
                  <GitMerge size={18} /> Fusionar Clientes Duplicados
                </h2>
                <p className="text-[11px] text-white/80 mt-0.5">
                  Reasigna todos los partes (Tech y Project), equipos del parque y traslados al cliente principal
                </p>
              </div>
              <button
                type="button"
                disabled={merging}
                onClick={() => setShowMergeModal(false)}
                className="p-1 text-white/80 hover:text-white"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleConfirmMergeCustomers} className="p-5 space-y-4 overflow-y-auto">
              {mergeError && (
                <p className="text-xs font-semibold text-danger bg-danger/10 p-2.5 border-l-4 border-danger">
                  {mergeError}
                </p>
              )}

              {duplicateCustomerGroups.length > 0 && (
                <div className="space-y-2">
                  <span className="block text-[11px] font-bold uppercase text-mid-grey">
                    Posibles duplicados detectados ({duplicateCustomerGroups.length})
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto pr-1">
                    {duplicateCustomerGroups.map((grp, idx) => (
                      <button
                        key={grp.key}
                        type="button"
                        onClick={() => openMergeCustomersModal(idx)}
                        className="text-left p-2.5 bg-amber-50/70 hover:bg-amber-100/70 border border-amber-300 rounded-xs transition-colors"
                      >
                        <div className="text-xs font-bold text-navy truncate">
                          {grp.customers[0].name}
                        </div>
                        <div className="text-[11px] text-amber-900 mt-0.5">
                          {grp.customers.length} fichas · {grp.label}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  Cliente principal que se conservará *
                </label>
                <select
                  value={mergePrimaryId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setMergePrimaryId(nextId);
                    setMergeDuplicateIds((prev) => prev.filter((id) => id !== nextId));
                  }}
                  className="w-full px-3 py-2.5 bg-bg-input border border-border text-sm text-charcoal font-semibold"
                >
                  {[...customers]
                    .sort((a, b) => a.name.localeCompare(b.name, 'es'))
                    .map((c) => {
                      const cnt = counts[c.id]?.total ?? 0;
                      return (
                        <option key={c.id} value={c.id}>
                          {c.name}
                          {c.tax_id ? ` · ${c.tax_id}` : ''}
                          {c.city ? ` (${c.city})` : ''} · {cnt} partes
                          {!c.is_active ? ' [Inactivo]' : ''}
                        </option>
                      );
                    })}
                </select>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold uppercase text-mid-grey">
                    Fichas duplicadas a absorber ({mergeDuplicateIds.length} selec.)
                  </label>
                  <input
                    type="search"
                    value={mergeFilterQuery}
                    onChange={(e) => setMergeFilterQuery(e.target.value)}
                    placeholder="Filtrar clientes..."
                    className="px-2.5 py-1 bg-bg-input border border-border text-xs text-charcoal rounded-xs w-52"
                  />
                </div>

                <div className="border border-border rounded-xs divide-y divide-border/60 max-h-56 overflow-y-auto">
                  {mergeCandidateCustomers.length === 0 ? (
                    <p className="p-3 text-xs text-mid-grey text-center">
                      No hay otros clientes que coincidan con el filtro.
                    </p>
                  ) : (
                    mergeCandidateCustomers.map((cand) => {
                      const checked = mergeDuplicateIds.includes(cand.id);
                      const candTotal = counts[cand.id]?.total ?? 0;
                      return (
                        <label
                          key={cand.id}
                          className={`px-3 py-2 flex items-center justify-between gap-2 text-xs cursor-pointer hover:bg-off-white ${
                            checked ? 'bg-magenta/5' : ''
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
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
                            <span className="min-w-0">
                              <strong className="text-navy block truncate">
                                {cand.name}
                                {!cand.is_active ? ' (Desactivado)' : ''}
                              </strong>
                              <span className="text-[11px] text-dark-grey block truncate">
                                {[cand.tax_id, cand.city, cand.contact_phone]
                                  .filter(Boolean)
                                  .join(' · ') || 'Sin datos adicionales'}
                              </span>
                            </span>
                          </span>
                          <span className="text-[11px] text-mid-grey flex-shrink-0 tabular-nums">
                            {candTotal} parte{candTotal === 1 ? '' : 's'}
                          </span>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>

              {mergePrimaryCustomer && mergeDuplicateIds.length > 0 && (
                <div className="p-3 bg-navy/5 border border-navy/20 rounded-xs text-[11px] text-charcoal space-y-1">
                  <p>
                    Se eliminarán de forma definitiva <strong>{mergeDuplicateIds.length}</strong> ficha
                    {mergeDuplicateIds.length === 1 ? '' : 's'} duplicada
                    {mergeDuplicateIds.length === 1 ? '' : 's'} y toda su actividad (incluidos partes de Tech, Project y papelera, máquinas del parque y traslados) pasará a{' '}
                    <strong>{mergePrimaryCustomer.name}</strong>.
                  </p>
                  <p className="text-mid-grey">
                    Los campos vacíos del cliente principal (CIF, teléfono, email, dirección o notas) se completarán automáticamente con la información disponible en los duplicados.
                  </p>
                </div>
              )}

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
                  disabled={!mergePrimaryCustomer || mergeDuplicateIds.length === 0}
                >
                  <GitMerge size={15} /> Fusionar ({mergeDuplicateIds.length})
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal confirmar envío de cliente a la Papelera */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-charcoal/60 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => {
            if (!deletingCustomer) setDeleteTarget(null);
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
                  Enviar cliente a la Papelera
                </h2>
              </div>
              <button
                type="button"
                disabled={deletingCustomer}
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
                  ¿Enviar a <strong>{deleteTarget.name}</strong> a la Papelera General? Permanecerá
                  recuperable durante <strong>30 días naturales</strong> en{' '}
                  <strong>Cuenta → Papelera</strong>.
                </div>
              </div>

              {(effectiveCounts[deleteTarget.id]?.active || 0) > 0 ? (
                <div className="p-3 bg-amber-50 border-l-4 border-amber-500 text-xs text-amber-950">
                  Este cliente tiene{' '}
                  <strong>{effectiveCounts[deleteTarget.id]?.active} parte(s) abiertos</strong>.
                  Ciérralos o cancélalos antes de poder enviarlo a la papelera.
                </div>
              ) : (
                <>
                  {(effectiveCounts[deleteTarget.id]?.total || 0) > 0 && (
                    <p className="text-xs text-dark-grey">
                      Nota: conserva {effectiveCounts[deleteTarget.id]?.total} parte(s) cerrados.
                      Al vencer los 30 días sin restaurarse se archivará de forma oculta para no
                      perder el historial de sus partes antiguos.
                    </p>
                  )}
                  <div>
                    <label
                      htmlFor="delete-customer-reason"
                      className="block text-[11px] font-bold uppercase text-dark-grey mb-1"
                    >
                      Motivo (opcional)
                    </label>
                    <input
                      id="delete-customer-reason"
                      type="text"
                      value={deleteReason}
                      onChange={(e) => setDeleteReason(e.target.value)}
                      placeholder="Ej. Cliente sin actividad o duplicado"
                      disabled={deletingCustomer}
                      className="w-full px-3 py-2 bg-bg-input border border-border text-xs text-charcoal"
                    />
                  </div>
                </>
              )}

              {deleteError && (
                <div
                  role="alert"
                  className="p-2.5 bg-danger/10 border-l-4 border-danger text-xs text-danger font-semibold"
                >
                  {deleteError}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 bg-off-white border-t border-border flex items-center justify-end gap-2.5">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={deletingCustomer}
                onClick={() => setDeleteTarget(null)}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                isLoading={deletingCustomer}
                disabled={(effectiveCounts[deleteTarget.id]?.active || 0) > 0}
                onClick={() => void handleConfirmDeleteCustomer()}
              >
                <Trash2 size={14} /> Enviar a Papelera
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
