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
  ArrowRightLeft,
  ArrowUpDown,
  Building2,
  ChevronRight,
  Download,
  ExternalLink,
  FileDown,
  Gauge,
  GitMerge,
  MapPin,
  Package,
  PackagePlus,
  Pencil,
  Plus,
  Printer,
  Search,
  SlidersHorizontal,
  StickyNote,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { ConsumableShipmentModal } from '@/components/equipment/ConsumableShipmentModal';
import { UnifiedEquipmentSuppliesSection } from '@/components/equipment/UnifiedEquipmentSuppliesSection';
import { PriorityBadge, StatusBadge, TaskTypeBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { CustomerCombobox } from '@/components/ui/CustomerCombobox';
import { useAuth } from '@/hooks/useAuth';
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
import {
  createEquipment,
  deleteEquipment,
  deleteEquipmentConsumableShipment,
  listAllEquipmentConsumableShipments,
  listCustomers,
  listEquipments,
  listEquipmentTransfers,
  listTasks,
  mergeEquipments,
  transferEquipmentToCustomer,
  updateEquipment,
} from '@/lib/data-service';
import { getEffectiveDepartmentScope, resolveDepartment } from '@/lib/departments';
import {
  areSerialsLikelySameMachine,
  buildEquipmentDirectoryRows,
  buildEquipmentsCsv,
  buildUnifiedEquipmentSuppliesHistory,
  canEquipmentSendConsumables,
  findPotentialDuplicateEquipments,
  resolveEquipmentType,
  searchEquipmentRows,
  sortEquipmentRows,
  type EquipmentDirectoryRow,
  type EquipmentSortOption,
} from '@/lib/equipment-history';
import { downloadEquipmentHistoryPdf } from '@/lib/equipment-pdf';
import { useAppCache } from '@/store/app-cache';
import {
  EQUIPMENT_STATUS_META,
  EQUIPMENT_TYPE_META,
  normalizeTaskStatus,
  resolveTaskType,
  type Customer,
  type Equipment,
  type EquipmentConsumableShipment,
  type EquipmentStatus,
  type EquipmentTransfer,
  type EquipmentType,
  type Profile,
  type Task,
} from '@/types/database';

type QuickEquipmentFilter = 'all' | 'open' | 'recurrent' | 'cxc' | 'rma';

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

export default function EquipmentPage() {
  return (
    <Suspense fallback={null}>
      <EquipmentContent />
    </Suspense>
  );
}

function EquipmentContent() {
  const { profile } = useAuth();
  const searchParams = useSearchParams();
  const selectedParam = searchParams.get('selected');
  const queryParam = searchParams.get('q');
  const cachedEquipments = useAppCache((s) => s.equipments);
  const equipmentsLoadedAt = useAppCache((s) => s.equipmentsLoadedAt);
  const cachedTasks = useAppCache((s) => s.tasks);
  const cachedCustomers = useAppCache((s) => s.customers);
  const adminDepartmentScope = useAppCache((s) => s.adminDepartmentScope);
  const effectiveScope = getEffectiveDepartmentScope(profile, adminDepartmentScope);
  const isAdmin = profile?.role === 'admin';
  const isCoord = profile?.role === 'admin' || profile?.role === 'coordinator';
  const isTechAllowed = isAdmin
    ? effectiveScope !== 'project'
    : resolveDepartment(profile?.department) === 'tech';

  const [equipments, setEquipments] = useState<Equipment[]>(cachedEquipments);
  const [tasks, setTasks] = useState<Task[]>(cachedTasks);
  const [customers, setCustomers] = useState<Customer[]>(cachedCustomers);
  const [allShipments, setAllShipments] = useState<EquipmentConsumableShipment[]>([]);
  const [shipmentsMigrationPending, setShipmentsMigrationPending] = useState(false);
  const [loading, setLoading] = useState(!equipmentsLoadedAt);
  const [migrationPending, setMigrationPending] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Filtros y búsqueda
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [quickFilter, setQuickFilter] = useState<QuickEquipmentFilter>('all');
  const [customerFilter, setCustomerFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<EquipmentStatus | 'all'>('active');
  const [sortBy, setSortBy] = useState<EquipmentSortOption>('activity_desc');
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const activeSecondaryFiltersCount =
    (customerFilter !== 'all' ? 1 : 0) +
    (statusFilter !== 'active' ? 1 : 0) +
    (sortBy !== 'activity_desc' ? 1 : 0) +
    (quickFilter !== 'all' ? 1 : 0);

  // Ficha 360° de Equipo
  const [selectedEquipmentId, setSelectedEquipmentId] = useState<string | null>(null);
  const [selectedTransfers, setSelectedTransfers] = useState<EquipmentTransfer[]>([]);
  const [transfersMigrationPending, setTransfersMigrationPending] = useState(false);
  const [historyStateFilter, setHistoryStateFilter] = useState<'all' | 'open' | 'closed'>('all');
  const [historyTypeFilter, setHistoryTypeFilter] = useState<'all' | 'cxc_incident' | 'rma_incident'>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  // Modal Transferir equipo entre clientes
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [transferTargetCustomerId, setTransferTargetCustomerId] = useState('all');
  const [transferLocation, setTransferLocation] = useState('');
  const [transferMeterBw, setTransferMeterBw] = useState('');
  const [transferMeterColor, setTransferMeterColor] = useState('');
  const [transferReason, setTransferReason] = useState('');
  const [transferring, setTransferring] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);

  // Modal Crear / Editar Equipo
  const [showFormModal, setShowFormModal] = useState(false);
  const [editingEquipment, setEditingEquipment] = useState<Equipment | null>(null);
  const [formEquipmentType, setFormEquipmentType] = useState<EquipmentType>('cxc');
  const [formModel, setFormModel] = useState('');
  const [formSerial, setFormSerial] = useState('');
  const [formCustomerId, setFormCustomerId] = useState('all');
  const [formLocation, setFormLocation] = useState('');
  const [formStatus, setFormStatus] = useState<EquipmentStatus>('active');
  const [formNotes, setFormNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Modal Envío directo de consumibles / piezas (CXC)
  const [showShipmentModal, setShowShipmentModal] = useState(false);
  const [shipmentTargetEquipmentId, setShipmentTargetEquipmentId] = useState<string | null>(
    null
  );
  const [editingShipment, setEditingShipment] = useState<EquipmentConsumableShipment | null>(
    null
  );

  const isEquipmentFormDirty = useMemo(() => {
    if (!showFormModal) return false;
    if (editingEquipment) {
      const initialType = editingEquipment.equipment_type === 'repair' ? 'repair' : 'cxc';
      return (
        formEquipmentType !== initialType ||
        formModel !== editingEquipment.model ||
        formSerial !== editingEquipment.serial_number ||
        formCustomerId !== (editingEquipment.customer_id || 'all') ||
        formLocation !== (editingEquipment.location || '') ||
        formStatus !== editingEquipment.status ||
        formNotes !== (editingEquipment.notes || '')
      );
    }
    return Boolean(
      formEquipmentType !== 'cxc' ||
        formModel.trim() ||
        formSerial.trim() ||
        formCustomerId !== 'all' ||
        formLocation.trim() ||
        formStatus !== 'active' ||
        formNotes.trim()
    );
  }, [
    showFormModal,
    editingEquipment,
    formEquipmentType,
    formModel,
    formSerial,
    formCustomerId,
    formLocation,
    formStatus,
    formNotes,
  ]);

  const {
    requestDiscard: requestEquipmentDiscard,
    discardModalProps: equipmentDiscardModalProps,
  } = useUnsavedChangesGuard(
    isEquipmentFormDirty,
    'Tienes cambios sin guardar en la ficha del equipo. ¿Seguro que quieres salir?'
  );

  const handleCloseFormModal = useCallback(() => {
    if (saving) return;
    requestEquipmentDiscard(() => setShowFormModal(false));
  }, [saving, requestEquipmentDiscard]);

  // Modal Fusionar Equipos Duplicados
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [mergePrimaryId, setMergePrimaryId] = useState('');
  const [mergeDuplicateIds, setMergeDuplicateIds] = useState<string[]>([]);
  const [mergeFilterQuery, setMergeFilterQuery] = useState('');
  const [mergeUpdateTasks, setMergeUpdateTasks] = useState(true);
  const [merging, setMerging] = useState(false);
  const [mergeError, setMergeError] = useState<string | null>(null);

  const profileId = profile?.id;
  const profileRole = profile?.role;
  const profileDepartment = profile?.department ?? null;

  const showTempMsg = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 4000);
  };

  const load = useCallback(
    async (silent = false) => {
      if (!profileId || !profileRole || !isTechAllowed) {
        setLoading(false);
        return;
      }
      await Promise.resolve();
      const hasCached = useAppCache.getState().equipmentsLoadedAt !== null;
      if (!silent && !hasCached) setLoading(true);
      try {
        const viewer = {
          id: profileId,
          role: profileRole,
          department: profileDepartment,
        } as Profile;
        const [eqRes, tList, cList, shRes] = await Promise.all([
          listEquipments({ force: silent }),
          listTasks(viewer, { force: silent }),
          listCustomers({ force: silent }),
          listAllEquipmentConsumableShipments().catch(() => ({
            shipments: [] as EquipmentConsumableShipment[],
            migrationPending: true,
          })),
        ]);
        setEquipments(eqRes.equipments);
        setMigrationPending(Boolean(eqRes.migrationPending));
        setTasks(tList);
        setCustomers(cList.filter((c) => c.is_active));
        setAllShipments(shRes.shipments);
        setShipmentsMigrationPending(Boolean(shRes.migrationPending));
      } finally {
        setLoading(false);
      }
    },
    [profileId, profileRole, profileDepartment, isTechAllowed]
  );

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const closeEquipmentDetail = useCallback(() => {
    setSelectedEquipmentId(null);
    setConfirmDeleteId(null);
    if (
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).has('selected')
    ) {
      const url = new URL(window.location.href);
      url.searchParams.delete('selected');
      window.history.replaceState(null, '', url.pathname + url.search);
    }
  }, []);

  useEffect(() => {
    if (!queryParam) return;
    const t = setTimeout(() => setSearch(queryParam), 0);
    return () => clearTimeout(t);
  }, [queryParam]);

  useEffect(() => {
    if (!selectedParam) return;
    const t = setTimeout(() => {
      setHistoryStateFilter('all');
      setHistoryTypeFilter('all');
      setConfirmDeleteId(null);
      setSelectedEquipmentId(selectedParam);
    }, 0);
    return () => clearTimeout(t);
  }, [selectedParam]);

  const shipmentsByEquipmentId = useMemo(() => {
    const map = new Map<string, EquipmentConsumableShipment[]>();
    for (const s of allShipments) {
      const bucket = map.get(s.equipment_id) || [];
      bucket.push(s);
      map.set(s.equipment_id, bucket);
    }
    return map;
  }, [allShipments]);

  const allRows = useMemo(
    () => buildEquipmentDirectoryRows(equipments, tasks, new Date(), shipmentsByEquipmentId),
    [equipments, tasks, shipmentsByEquipmentId]
  );

  const rowByEquipmentId = useMemo(() => {
    const map = new Map<string, EquipmentDirectoryRow>();
    for (const r of allRows) map.set(r.equipment.id, r);
    return map;
  }, [allRows]);

  const duplicateGroups = useMemo(
    () => findPotentialDuplicateEquipments(equipments),
    [equipments]
  );

  const mergePrimaryEquipment = useMemo(
    () => equipments.find((e) => e.id === mergePrimaryId) || null,
    [equipments, mergePrimaryId]
  );

  const mergeCandidateDuplicates = useMemo(() => {
    if (!mergePrimaryEquipment) return [];
    const q = mergeFilterQuery.trim().toLowerCase();
    const candidates = equipments
      .filter((e) => e.id !== mergePrimaryEquipment.id)
      .filter((e) => {
        if (!q) return true;
        return (
          e.serial_number.toLowerCase().includes(q) ||
          e.model.toLowerCase().includes(q) ||
          (e.customer?.name || '').toLowerCase().includes(q)
        );
      });

    return candidates.sort((a, b) => {
      const aMatch = areSerialsLikelySameMachine(
        mergePrimaryEquipment.serial_number,
        a.serial_number
      ).match
        ? 1
        : 0;
      const bMatch = areSerialsLikelySameMachine(
        mergePrimaryEquipment.serial_number,
        b.serial_number
      ).match
        ? 1
        : 0;
      if (bMatch !== aMatch) return bMatch - aMatch;
      return a.model.localeCompare(b.model, 'es');
    });
  }, [equipments, mergePrimaryEquipment, mergeFilterQuery]);

  const filteredRows = useMemo(() => {
    const base = allRows.filter((row) => {
      if (statusFilter !== 'all' && row.equipment.status !== statusFilter) return false;
      if (customerFilter !== 'all' && row.equipment.customer_id !== customerFilter) return false;
      if (quickFilter === 'open' && row.history.openTasks === 0) return false;
      if (quickFilter === 'recurrent' && !row.history.isRecurrent) return false;
      if (quickFilter === 'cxc' && row.equipmentType !== 'cxc' && row.cxcCount === 0) return false;
      if (quickFilter === 'rma' && row.equipmentType !== 'repair' && row.rmaCount === 0) return false;
      return true;
    });

    const searched = deferredSearch.trim()
      ? searchEquipmentRows(base, deferredSearch)
      : base;

    return sortEquipmentRows(searched, sortBy);
  }, [allRows, statusFilter, customerFilter, quickFilter, deferredSearch, sortBy]);

  const selectedRow: EquipmentDirectoryRow | null = useMemo(
    () =>
      selectedEquipmentId
        ? allRows.find((r) => r.equipment.id === selectedEquipmentId) || null
        : null,
    [allRows, selectedEquipmentId]
  );

  const shipmentTargetRow: EquipmentDirectoryRow | null = useMemo(() => {
    const targetId = shipmentTargetEquipmentId || selectedEquipmentId;
    return targetId ? allRows.find((r) => r.equipment.id === targetId) || null : null;
  }, [allRows, shipmentTargetEquipmentId, selectedEquipmentId]);

  const selectedShipments: EquipmentConsumableShipment[] = useMemo(
    () => (selectedRow ? shipmentsByEquipmentId.get(selectedRow.equipment.id) ?? [] : []),
    [selectedRow, shipmentsByEquipmentId]
  );

  const selectedUnifiedSupplies = useMemo(
    () =>
      selectedRow
        ? buildUnifiedEquipmentSuppliesHistory(selectedRow.history.tasks, selectedShipments)
        : [],
    [selectedRow, selectedShipments]
  );

  const selectedUnifiedSupplyUnits = useMemo(
    () => selectedUnifiedSupplies.reduce((acc, entry) => acc + entry.totalUnits, 0),
    [selectedUnifiedSupplies]
  );

  useEffect(() => {
    let cancelled = false;
    if (!selectedEquipmentId) {
      queueMicrotask(() => {
        if (!cancelled) {
          setSelectedTransfers([]);
          setTransfersMigrationPending(false);
        }
      });
      return () => {
        cancelled = true;
      };
    }

    listEquipmentTransfers(selectedEquipmentId)
      .then((res) => {
        if (cancelled) return;
        setSelectedTransfers(res.transfers);
        setTransfersMigrationPending(Boolean(res.migrationPending));
      })
      .catch(() => {
        if (!cancelled) setSelectedTransfers([]);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedEquipmentId]);

  const filteredDetailTasks = useMemo(() => {
    if (!selectedRow) return [];
    return selectedRow.history.tasks.filter((t) => {
      const st = normalizeTaskStatus(t.status);
      if (historyStateFilter === 'open' && (st === 'completed' || st === 'cancelled')) {
        return false;
      }
      if (historyStateFilter === 'closed' && st !== 'completed' && st !== 'cancelled') {
        return false;
      }
      if (historyTypeFilter !== 'all' && resolveTaskType(t) !== historyTypeFilter) {
        return false;
      }
      return true;
    });
  }, [selectedRow, historyStateFilter, historyTypeFilter]);

  if (!profile) return null;

  if (!isTechAllowed) {
    return (
      <div className="p-4 sm:p-6 max-w-3xl mx-auto">
        <div className="bg-white border border-border rounded-md shadow-card p-6 space-y-3">
          <div className="flex items-center gap-2 text-navy font-bold text-base">
            <Printer size={20} className="text-magenta" /> Parque / Reparaciones (Solo División Tech)
          </div>
          <p className="text-sm text-dark-grey leading-relaxed">
            La gestión de equipos por Nº de Serie aplica únicamente a incidencias{' '}
            <strong>CXC</strong> y <strong>RMA</strong> de la división <strong>Tech</strong>. En el área{' '}
            <strong>Project</strong> solo se gestionan Montajes y Tareas.
          </p>
          <Link href="/dashboard">
            <Button variant="primary" size="sm">
              Volver al Panel General
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  const openNewEquipmentModal = () => {
    setEditingEquipment(null);
    setFormEquipmentType('cxc');
    setFormModel('');
    setFormSerial('');
    setFormCustomerId('all');
    setFormLocation('');
    setFormStatus('active');
    setFormNotes('');
    setFormError(null);
    setShowFormModal(true);
  };

  const openEditEquipmentModal = (eq: Equipment) => {
    if (!isCoord) return;
    setEditingEquipment(eq);
    setFormEquipmentType(
      resolveEquipmentType(eq, rowByEquipmentId.get(eq.id)?.cxcCount ?? 0)
    );
    setFormModel(eq.model);
    setFormSerial(eq.serial_number);
    setFormCustomerId(eq.customer_id || 'all');
    setFormLocation(eq.location || '');
    setFormStatus(eq.status);
    setFormNotes(eq.notes || '');
    setFormError(null);
    setShowFormModal(true);
  };

  const handleSaveEquipment = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const cleanModel = formModel.trim();
    const cleanSerial = formSerial.trim();
    if (!cleanModel) {
      setFormError('El modelo / nombre del equipo es obligatorio.');
      return;
    }
    if (!cleanSerial) {
      setFormError('El Nº de Serie es obligatorio.');
      return;
    }

    setSaving(true);
    try {
      const targetCustomerId = formCustomerId && formCustomerId !== 'all' ? formCustomerId : null;
      if (editingEquipment) {
        await updateEquipment(editingEquipment.id, {
          model: cleanModel,
          serial_number: cleanSerial,
          equipment_type: formEquipmentType,
          customer_id: targetCustomerId,
          location: formLocation.trim() || null,
          status: formStatus,
          notes: formNotes.trim() || null,
        });
        showTempMsg('Ficha de equipo actualizada correctamente.');
      } else {
        const created = await createEquipment({
          model: cleanModel,
          serial_number: cleanSerial,
          equipment_type: formEquipmentType,
          customer_id: targetCustomerId,
          location: formLocation.trim() || null,
          status: formStatus,
          notes: formNotes.trim() || null,
          created_by: profile.id,
        });
        setSelectedEquipmentId(created.id);
        showTempMsg('Equipo registrado correctamente en el parque.');
      }
      setShowFormModal(false);
      await load(true);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'No se pudo guardar el equipo.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteEquipment = async (eq: Equipment) => {
    if (!isCoord) return;
    setDeleting(true);
    try {
      await deleteEquipment(eq.id, profile);
      setConfirmDeleteId(null);
      setSelectedEquipmentId(null);
      showTempMsg(
        `Equipo S/N ${eq.serial_number} enviado a la Papelera (recuperable durante 30 días).`
      );
      await load(true);
    } catch (err) {
      showTempMsg(
        err instanceof Error ? err.message : 'No se pudo eliminar el equipo.'
      );
    } finally {
      setDeleting(false);
    }
  };

  const openMergeModal = (groupIndex?: number) => {
    if (!isCoord) return;
    setMergeFilterQuery('');
    setMergeUpdateTasks(true);
    setMergeError(null);

    if (typeof groupIndex === 'number' && duplicateGroups[groupIndex]) {
      const grp = duplicateGroups[groupIndex];
      setMergePrimaryId(grp.equipments[0].id);
      setMergeDuplicateIds(grp.equipments.slice(1).map((e) => e.id));
    } else if (equipments.length >= 2) {
      const fallbackGroup = duplicateGroups[0];
      if (fallbackGroup) {
        setMergePrimaryId(fallbackGroup.equipments[0].id);
        setMergeDuplicateIds(fallbackGroup.equipments.slice(1).map((e) => e.id));
      } else {
        setMergePrimaryId(equipments[0].id);
        setMergeDuplicateIds([]);
      }
    }
    setShowMergeModal(true);
  };

  const handleConfirmMerge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isCoord || !mergePrimaryEquipment || mergeDuplicateIds.length === 0) return;
    const duplicates = equipments.filter((eq) => mergeDuplicateIds.includes(eq.id));
    if (duplicates.length === 0) {
      setMergeError('Selecciona al menos un equipo duplicado para fusionar.');
      return;
    }

    setMerging(true);
    setMergeError(null);
    try {
      const res = await mergeEquipments(mergePrimaryEquipment, duplicates, {
        updateTasks: mergeUpdateTasks,
      });
      setShowMergeModal(false);
      if (selectedEquipmentId && mergeDuplicateIds.includes(selectedEquipmentId)) {
        setSelectedEquipmentId(mergePrimaryEquipment.id);
      }
      showTempMsg(
        `${res.deletedCount} ficha${res.deletedCount === 1 ? '' : 's'} fusionada${res.deletedCount === 1 ? '' : 's'} en S/N ${mergePrimaryEquipment.serial_number}${
          res.updatedTasksCount > 0
            ? ` · ${res.updatedTasksCount} parte${res.updatedTasksCount === 1 ? '' : 's'} actualizado${res.updatedTasksCount === 1 ? '' : 's'}`
            : ''
        }.`
      );
      await load(true);
    } catch (err) {
      setMergeError(
        err instanceof Error ? err.message : 'No se pudieron fusionar los equipos.'
      );
    } finally {
      setMerging(false);
    }
  };

  const handleExportCsv = () => {
    const csv = buildEquipmentsCsv(filteredRows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `VistaSatPRO_equipos_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportEquipmentPdf = (row: EquipmentDirectoryRow) => {
    setExportingPdf(true);
    try {
      downloadEquipmentHistoryPdf({
        equipment: row.equipment,
        history: row.history,
        transfers: selectedTransfers,
        shipments: shipmentsByEquipmentId.get(row.equipment.id) ?? [],
        viewer: profile,
      });
    } finally {
      setExportingPdf(false);
    }
  };

  const openNewShipmentModal = (targetEquipmentId?: string) => {
    setShipmentTargetEquipmentId(targetEquipmentId ?? selectedEquipmentId ?? null);
    setEditingShipment(null);
    setShowShipmentModal(true);
  };

  const openEditShipmentModal = (shipment: EquipmentConsumableShipment) => {
    setShipmentTargetEquipmentId(shipment.equipment_id || selectedEquipmentId || null);
    setEditingShipment(shipment);
    setShowShipmentModal(true);
  };

  const handleDeleteShipment = async (shipmentId: string) => {
    try {
      await deleteEquipmentConsumableShipment(shipmentId, profile);
      setAllShipments((prev) => prev.filter((s) => s.id !== shipmentId));
      showTempMsg('Envío de consumibles enviado a la Papelera General (recuperable durante 30 días).');
      await load(true);
    } catch (err) {
      showTempMsg(
        err instanceof Error ? err.message : 'No se pudo eliminar el envío de consumibles.'
      );
    }
  };

  const openTransferModal = (row: EquipmentDirectoryRow) => {
    if (!isCoord) return;
    const latestMeter = row.history.meterHistory[0] ?? null;
    setTransferTargetCustomerId('all');
    setTransferLocation(row.equipment.location || '');
    setTransferMeterBw(
      latestMeter?.meterBw !== null && latestMeter?.meterBw !== undefined
        ? String(latestMeter.meterBw)
        : ''
    );
    setTransferMeterColor(
      latestMeter?.meterColor !== null && latestMeter?.meterColor !== undefined
        ? String(latestMeter.meterColor)
        : ''
    );
    setTransferReason('');
    setTransferError(null);
    setShowTransferModal(true);
  };

  const handleConfirmTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRow || !profile) return;
    setTransferError(null);

    if (!transferTargetCustomerId || transferTargetCustomerId === 'all') {
      setTransferError('Selecciona el cliente destino al que se traslada la máquina.');
      return;
    }

    if (transferTargetCustomerId === selectedRow.equipment.customer_id) {
      setTransferError('El cliente destino coincide con el cliente actual del equipo.');
      return;
    }

    const targetCustomer = customers.find((c) => c.id === transferTargetCustomerId);
    const parseOptNum = (raw: string): number | null => {
      const clean = raw.trim();
      if (!clean) return null;
      const n = Number(clean);
      if (!Number.isFinite(n) || n < 0) return Number.NaN;
      return Math.round(n);
    };

    const parsedBw = parseOptNum(transferMeterBw);
    const parsedColor = parseOptNum(transferMeterColor);
    if (Number.isNaN(parsedBw) || Number.isNaN(parsedColor)) {
      setTransferError('Los contadores B/N y Color deben ser números positivos válidos.');
      return;
    }

    setTransferring(true);
    try {
      const result = await transferEquipmentToCustomer({
        equipment: selectedRow.equipment,
        toCustomerId: transferTargetCustomerId,
        toCustomerName: targetCustomer?.name || null,
        toLocation: transferLocation,
        meterBw: parsedBw,
        meterColor: parsedColor,
        reason: transferReason,
        actorId: profile.id,
        actorName: profile.full_name,
      });

      setSelectedTransfers((prev) => [result.transfer, ...prev]);
      setShowTransferModal(false);
      showTempMsg(
        `Equipo S/N ${selectedRow.equipment.serial_number} trasladado a ${targetCustomer?.name || 'nuevo cliente'}.`
      );
      await load(true);
    } catch (err) {
      setTransferError(
        err instanceof Error ? err.message : 'No se pudo completar el traslado del equipo.'
      );
    } finally {
      setTransferring(false);
    }
  };

  const buildNewIncidentHref = (
    row: EquipmentDirectoryRow,
    type: 'cxc_incident' | 'rma_incident'
  ) => {
    const params = new URLSearchParams();
    params.set('type', type);
    if (row.equipment.customer_id) params.set('customerId', row.equipment.customer_id);
    if (row.equipment.model) params.set('equipmentRef', row.equipment.model);
    params.set('equipmentSn', row.equipment.serial_number);
    return `/tasks/new?${params.toString()}`;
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
            <strong>Migración 0033 pendiente en Supabase:</strong> Ejecuta el script{' '}
            <code>0033_equipments_registry.sql</code> en Supabase SQL Editor para crear la tabla{' '}
            <code>equipments</code> e importar automáticamente los equipos existentes de partes CXC y RMA.
          </div>
        </div>
      )}

      {/* Cabecera */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-charcoal flex items-center gap-2">
            <Printer size={22} className="text-navy" /> Parque / Reparaciones
          </h1>
          <p className="text-xs text-mid-grey mt-0.5">
            {filteredRows.length} de {allRows.length} equipo{allRows.length === 1 ? '' : 's'} con Nº de Serie · Excluye máquinas externas, Tareas e Instalaciones
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {filteredRows.length > 0 && (
            <Button type="button" variant="secondary" size="sm" onClick={handleExportCsv}>
              <Download size={15} /> Exportar CSV
            </Button>
          )}
          {isCoord && equipments.length >= 2 && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => openMergeModal()}
            >
              <GitMerge size={15} /> Fusionar duplicados
            </Button>
          )}
          <Button type="button" variant="accent" size="sm" onClick={openNewEquipmentModal}>
            <Plus size={16} /> Nuevo Equipo
          </Button>
        </div>
      </div>

      {/* Aviso proactivo de posibles duplicados por variación de ceros (00 / 0 inicial) */}
      {isCoord && duplicateGroups.length > 0 && (
        <div className="p-3.5 bg-amber-50 border border-amber-300 border-l-4 border-l-amber-500 rounded-xs text-xs text-amber-950 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-2">
            <AlertTriangle size={16} className="text-amber-600 flex-shrink-0 mt-0.5" />
            <div>
              <strong className="block">
                {duplicateGroups.length === 1
                  ? 'Detectado 1 posible equipo duplicado por variación de ceros (00 / 0 inicial)'
                  : `Detectados ${duplicateGroups.length} grupos de posibles equipos duplicados por variación de ceros`}
              </strong>
              <p className="text-[11px] text-amber-900/90 mt-0.5">
                Ej.: {duplicateGroups[0].equipments.map((e) => `S/N ${e.serial_number}`).join(' ↔ ')} ({duplicateGroups[0].reasonLabel})
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => openMergeModal(0)}
            className="flex-shrink-0 !border-amber-500 !text-amber-950 hover:!bg-amber-100"
          >
            <GitMerge size={14} /> Revisar y fusionar
          </Button>
        </div>
      )}

      {/* Buscador y filtros */}
      <div className="bg-white rounded-md border border-border/60 shadow-card p-3 sm:p-3.5 space-y-2.5 sm:space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
          <div className="flex items-center gap-2 lg:col-span-2">
            <div className="relative flex-1 min-w-0">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-mid-grey" />
              <input
                type="search"
                enterKeyHint="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por S/N, modelo, cliente..."
                className="w-full pl-9 pr-3 py-2 bg-bg-input border border-border text-sm text-charcoal rounded-xs"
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
            <CustomerCombobox
              mode="filter"
              compact
              customers={customers}
              selectedCustomerId={customerFilter}
              onSelectCustomer={setCustomerFilter}
              allLabel="Todos los clientes"
            />

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as EquipmentStatus | 'all')}
              aria-label="Filtrar por estado del equipo"
              className="px-3 py-2 bg-bg-input border border-border text-xs text-charcoal rounded-xs"
            >
              <option value="active">Estado: Activos</option>
              <option value="workshop">Estado: En taller</option>
              <option value="retired">Estado: Retirados</option>
              <option value="all">Estado: Todos</option>
            </select>

            <div className="relative">
              <ArrowUpDown
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-mid-grey pointer-events-none"
              />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as EquipmentSortOption)}
                aria-label="Ordenar equipos"
                className="w-full pl-8 pr-3 py-2 bg-bg-input border border-border text-xs text-charcoal rounded-xs"
              >
                <option value="activity_desc">Orden: Última actividad</option>
                <option value="incidents_desc">Orden: Más incidencias</option>
                <option value="model_asc">Orden: Modelo A–Z</option>
                <option value="meter_desc">Orden: Mayor contador</option>
              </select>
            </div>
          </div>
        </div>

        {/* Pills rápidas */}
        <div
          className={`${
            mobileFiltersOpen ? 'flex' : 'hidden'
          } sm:flex flex-wrap items-center gap-1.5`}
        >
          {(
            [
              { id: 'all', label: 'Todos' },
              { id: 'open', label: 'Con incidencias abiertas' },
              { id: 'recurrent', label: 'Reincidentes (≥2 en 60d)' },
              { id: 'cxc', label: 'Con CXC' },
              { id: 'rma', label: 'Con RMA' },
            ] as const
          ).map((chip) => {
            const active = quickFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => setQuickFilter(chip.id)}
                className={`px-2.5 py-1 text-xs font-bold rounded-full border transition-colors ${
                  active
                    ? chip.id === 'recurrent'
                      ? 'bg-magenta text-white border-magenta'
                      : 'bg-navy text-white border-navy'
                    : 'bg-off-white text-dark-grey border-border hover:border-navy'
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Listado de equipos */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-36 bg-white rounded-md animate-pulse shadow-card" />
          ))}
        </div>
      ) : filteredRows.length === 0 ? (
        <div className="bg-white rounded-md p-8 text-center shadow-card border border-border/60">
          <Printer size={28} className="mx-auto text-mid-grey mb-2" />
          <p className="font-bold text-charcoal">No hay equipos que coincidan</p>
          <p className="text-xs text-mid-grey mt-1">
            Los equipos con Nº de Serie en incidencias CXC (no externas) y RMA se añaden aquí automáticamente, o puedes dar de alta uno manualmente.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredRows.map((row) => {
            const eq = row.equipment;
            const statusMeta = EQUIPMENT_STATUS_META[eq.status];
            const latestMeter = row.history.meterHistory[0] ?? null;
            const latestTask = row.history.tasks[0] ?? null;
            const latestSupply = row.latestSupply;
            const firstSupplyItem = latestSupply?.items[0] ?? null;
            const extraSupplyItemsCount = latestSupply
              ? Math.max(0, latestSupply.items.length - 1)
              : 0;
            const canSendConsumables = canEquipmentSendConsumables(eq, row.cxcCount);
            const hasNotes = Boolean(eq.notes?.trim());
            const leftAccentClass = row.history.isRecurrent
              ? 'border-l-magenta'
              : row.history.openTasks > 0
              ? 'border-l-amber-500'
              : 'border-l-navy';
            const latestSupplyOrigin = latestSupply
              ? latestSupply.source === 'shipment'
                ? latestSupply.deliveryNote
                  ? `Alb. ${latestSupply.deliveryNote}`
                  : 'Envío directo'
                : latestSupply.taskCode ||
                  (latestSupply.source === 'cxc_incident' ? 'CXC' : 'RMA')
              : null;

            return (
              <div
                key={eq.id}
                onClick={() => {
                  setHistoryStateFilter('all');
                  setHistoryTypeFilter('all');
                  setConfirmDeleteId(null);
                  setSelectedEquipmentId(eq.id);
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setHistoryStateFilter('all');
                    setHistoryTypeFilter('all');
                    setConfirmDeleteId(null);
                    setSelectedEquipmentId(eq.id);
                  }
                }}
                className={`group bg-white rounded-md shadow-card border border-border/70 border-l-4 p-4 flex flex-col justify-between gap-3 cursor-pointer hover:border-navy/50 hover:shadow-elevated transition-all ${leftAccentClass}`}
              >
                {/* Franja 1: Identidad, estado y ubicación */}
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="px-2 py-0.5 bg-navy text-white text-[11px] font-extrabold tracking-wide rounded-xs">
                          S/N {eq.serial_number}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-bold uppercase border rounded-xs ${EQUIPMENT_TYPE_META[row.equipmentType].badgeClass}`}
                        >
                          {EQUIPMENT_TYPE_META[row.equipmentType].shortLabel}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-bold uppercase border rounded-xs ${statusMeta.badgeClass}`}
                        >
                          {statusMeta.label}
                        </span>
                        {row.history.isRecurrent && (
                          <span className="px-1.5 py-0.5 bg-magenta text-white text-[10px] font-bold uppercase rounded-xs">
                            Reincidente
                          </span>
                        )}
                        {hasNotes && (
                          <span
                            title={eq.notes || 'Equipo con notas técnicas permanentes'}
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 bg-petrol/10 text-petrol border border-petrol/20 text-[10px] font-bold rounded-xs"
                          >
                            <StickyNote size={10} /> Nota
                          </span>
                        )}
                      </div>
                      <h2 className="text-base font-bold text-charcoal mt-1.5 truncate">
                        {eq.model}
                      </h2>
                    </div>

                    <div className="flex flex-col items-end gap-1 flex-shrink-0">
                      <span className="text-xs font-extrabold text-navy bg-navy/5 border border-navy/15 px-2 py-0.5 rounded-xs tabular-nums">
                        {row.history.totalTasks} parte{row.history.totalTasks === 1 ? '' : 's'}
                      </span>
                      {row.history.openTasks > 0 && (
                        <span className="px-1.5 py-0.5 bg-amber-100 text-amber-900 border border-amber-300/70 text-[10px] font-extrabold rounded-xs tabular-nums">
                          {row.history.openTasks} abierta{row.history.openTasks === 1 ? '' : 's'}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="text-xs text-dark-grey flex flex-wrap items-center gap-x-3 gap-y-0.5">
                    <p className="flex items-center gap-1.5 min-w-0 truncate">
                      <Building2 size={13} className="text-navy flex-shrink-0" />
                      <span className="font-semibold truncate">{row.customerName}</span>
                      {eq.customer?.city && (
                        <span className="text-mid-grey flex-shrink-0">· {eq.customer.city}</span>
                      )}
                    </p>
                    {eq.location && (
                      <p className="flex items-center gap-1 text-mid-grey min-w-0 truncate">
                        <MapPin size={12} className="text-magenta flex-shrink-0" />
                        <span className="truncate">{eq.location}</span>
                      </p>
                    )}
                  </div>
                </div>

                {/* Franja 2: Resumen operativo (Contador / Avería + Último suministro) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {/* Bloque izquierdo: Último contador o última avería RMA */}
                  <div className="bg-off-white/75 border border-border/60 rounded-xs px-2.5 py-2 min-w-0">
                    {latestMeter ? (
                      <>
                        <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase text-mid-grey">
                          <span className="inline-flex items-center gap-1 text-navy">
                            <Gauge size={11} /> Últ. contador
                          </span>
                          <span className="tabular-nums">{formatDateShort(latestMeter.dateIso)}</span>
                        </div>
                        <div className="mt-0.5 flex items-baseline justify-between gap-1">
                          <span className="text-sm font-extrabold text-charcoal tabular-nums truncate">
                            {formatNum(latestMeter.total)}
                            <span className="text-[10px] font-semibold text-mid-grey ml-1">
                              copias
                            </span>
                          </span>
                          {row.history.estimatedMonthlyCopies != null && (
                            <span className="text-[10px] font-bold text-petrol tabular-nums flex-shrink-0">
                              ~{formatNum(row.history.estimatedMonthlyCopies)}/mes
                            </span>
                          )}
                        </div>
                        {(latestMeter.meterBw !== null || latestMeter.meterColor !== null) && (
                          <p className="text-[10px] text-mid-grey tabular-nums truncate mt-0.5">
                            B/N {formatNum(latestMeter.meterBw)} · Col {formatNum(latestMeter.meterColor)}
                          </p>
                        )}
                      </>
                    ) : row.equipmentType === 'repair' ? (
                      <>
                        <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase text-mid-grey">
                          <span className="inline-flex items-center gap-1 text-navy">
                            <Wrench size={11} /> Últ. intervención
                          </span>
                          {latestTask && (
                            <span className="tabular-nums">
                              {formatDateShort(latestTask.created_at)}
                            </span>
                          )}
                        </div>
                        {latestTask ? (
                          <p className="mt-0.5 text-[11px] font-semibold text-charcoal truncate">
                            <span className="text-navy font-extrabold">{latestTask.code}</span>
                            {latestTask.problem_desc?.trim()
                              ? ` · ${latestTask.problem_desc.trim()}`
                              : ''}
                          </p>
                        ) : (
                          <p className="mt-0.5 text-[11px] text-mid-grey italic">
                            Sin partes RMA todavía
                          </p>
                        )}
                      </>
                    ) : (
                      <>
                        <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase text-mid-grey">
                          <span className="inline-flex items-center gap-1 text-navy">
                            <Gauge size={11} /> Contadores
                          </span>
                          {latestTask && (
                            <span className="tabular-nums">
                              {formatDateShort(latestTask.created_at)}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] text-mid-grey italic truncate">
                          {latestTask
                            ? `${latestTask.code} · Sin lectura aún`
                            : 'Sin lectura de copias aún'}
                        </p>
                      </>
                    )}
                  </div>

                  {/* Bloque derecho: Último consumible / repuesto */}
                  <div className="bg-off-white/75 border border-border/60 rounded-xs px-2.5 py-2 min-w-0">
                    <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase text-mid-grey">
                      <span className="inline-flex items-center gap-1 text-petrol">
                        <Package size={11} /> Últ. suministro
                      </span>
                      {latestSupply && (
                        <span className="tabular-nums">
                          {formatDateShort(latestSupply.dateIso)}
                        </span>
                      )}
                    </div>
                    {latestSupply && firstSupplyItem ? (
                      <>
                        <p className="mt-0.5 text-[11px] font-bold text-charcoal truncate">
                          {firstSupplyItem.name}{' '}
                          <span className="text-navy">×{firstSupplyItem.qty}</span>
                          {extraSupplyItemsCount > 0 && (
                            <span className="text-mid-grey font-semibold">
                              {' '}
                              +{extraSupplyItemsCount} más
                            </span>
                          )}
                        </p>
                        <p className="text-[10px] text-mid-grey truncate mt-0.5 tabular-nums">
                          {latestSupplyOrigin}
                          {row.totalSupplyUnits > 0 && ` · ${row.totalSupplyUnits} ud. hist.`}
                        </p>
                      </>
                    ) : (
                      <p className="mt-0.5 text-[11px] text-mid-grey italic truncate">
                        Sin envíos ni repuestos aún
                      </p>
                    )}
                  </div>
                </div>

                {/* Franja 3: Métricas + Acción rápida directa */}
                <div className="pt-2.5 border-t border-border flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-bold tabular-nums">
                    <span className="text-magenta">CXC: {row.cxcCount}</span>
                    <span className="text-navy">RMA: {row.rmaCount}</span>
                    {row.shipmentsCount > 0 && (
                      <span className="text-petrol">Envíos: {row.shipmentsCount}</span>
                    )}
                    {!latestMeter && !latestSupply && (
                      <span className="text-mid-grey font-semibold">
                        Act.: {formatDateShort(row.lastActivityAt)}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 ml-auto">
                    {canSendConsumables ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openNewShipmentModal(eq.id);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-navy/5 hover:bg-navy text-navy hover:text-white border border-navy/25 rounded-xs text-[11px] font-bold transition-colors"
                      >
                        <PackagePlus size={12} /> + Consumible
                      </button>
                    ) : (
                      <Link
                        href={buildNewIncidentHref(row, 'rma_incident')}
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-magenta/5 hover:bg-magenta text-magenta hover:text-white border border-magenta/25 rounded-xs text-[11px] font-bold transition-colors"
                      >
                        <Wrench size={12} /> + RMA
                      </Link>
                    )}
                    <span className="inline-flex items-center gap-0.5 text-navy font-bold group-hover:translate-x-0.5 transition-transform">
                      Ver ficha <ChevronRight size={13} />
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── MODAL FICHA DE EQUIPO 360° ────────────────────────────────────────── */}
      {selectedRow && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-5 modal-backdrop-enter"
          onClick={closeEquipmentDetail}
          role="dialog"
          aria-modal="true"
          aria-labelledby="equipment-360-title"
        >
          <div
            className="w-full max-w-4xl max-h-[92dvh] bg-white border border-border rounded-t-2xl sm:rounded-md shadow-elevated flex flex-col overflow-hidden mobile-sheet-enter"
            style={{ paddingBottom: 'var(--safe-bottom)' }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Cabecera azul corporativa */}
            <div className="bg-navy text-white px-4 py-3.5 sm:px-5 sm:py-4 border-b-4 border-magenta flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2 py-0.5 bg-white/15 text-white text-[11px] font-extrabold tracking-wide rounded-xs">
                    S/N {selectedRow.equipment.serial_number}
                  </span>
                  <span className="px-2 py-0.5 bg-magenta text-white text-[10px] font-bold uppercase rounded-xs">
                    {EQUIPMENT_TYPE_META[selectedRow.equipmentType].label}
                  </span>
                  <span className="px-2 py-0.5 bg-white text-navy text-[10px] font-bold uppercase rounded-xs">
                    {EQUIPMENT_STATUS_META[selectedRow.equipment.status].label}
                  </span>
                  {selectedRow.history.isRecurrent && (
                    <span className="px-2 py-0.5 bg-magenta text-white text-[10px] font-bold uppercase rounded-xs inline-flex items-center gap-1">
                      <AlertTriangle size={11} /> Reincidente ({selectedRow.history.recentIncidents60d} en 60d)
                    </span>
                  )}
                </div>
                <h2 id="equipment-360-title" className="text-lg sm:text-xl font-extrabold mt-1">
                  {selectedRow.equipment.model}
                </h2>
                <p className="text-xs text-white/80 mt-0.5">
                  {[
                    selectedRow.customerName,
                    selectedRow.equipment.customer?.city,
                    selectedRow.equipment.location,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <button
                type="button"
                onClick={closeEquipmentDetail}
                aria-label="Cerrar ficha de equipo"
                className="p-1.5 text-white/80 hover:text-white hover:bg-white/10 rounded-xs"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5 bg-bg-app">
              {/* Barra de acciones compacta (2 columnas en móvil, flexible en escritorio) */}
              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
                {canEquipmentSendConsumables(selectedRow.equipment, selectedRow.cxcCount) && (
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() => openNewShipmentModal(selectedRow.equipment.id)}
                    className="col-span-2 sm:col-span-1 sm:flex-1 whitespace-nowrap !px-2.5 !py-1.5 !min-h-[34px] !text-[11px] !bg-petrol hover:!bg-petrol/90"
                  >
                    <PackagePlus size={13} /> Enviar Consumible
                  </Button>
                )}
                <Link
                  href={buildNewIncidentHref(selectedRow, 'cxc_incident')}
                  className="w-full sm:flex-1"
                >
                  <Button
                    type="button"
                    variant="accent"
                    size="sm"
                    className="w-full whitespace-nowrap !px-2.5 !py-1.5 !min-h-[34px] !text-[11px]"
                  >
                    <Plus size={13} /> Nueva CXC
                  </Button>
                </Link>
                <Link
                  href={buildNewIncidentHref(selectedRow, 'rma_incident')}
                  className="w-full sm:flex-1"
                >
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    className="w-full whitespace-nowrap !px-2.5 !py-1.5 !min-h-[34px] !text-[11px]"
                  >
                    <Plus size={13} /> Nueva RMA
                  </Button>
                </Link>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  isLoading={exportingPdf}
                  onClick={() => handleExportEquipmentPdf(selectedRow)}
                  className={`w-full sm:flex-1 whitespace-nowrap !px-2.5 !py-1.5 !min-h-[34px] !text-[11px] ${
                    !isCoord ? 'col-span-2 sm:col-span-1' : ''
                  }`}
                >
                  <FileDown size={13} /> Historial PDF
                </Button>
                {isCoord && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => openEditEquipmentModal(selectedRow.equipment)}
                    className="w-full sm:flex-1 whitespace-nowrap !px-2.5 !py-1.5 !min-h-[34px] !text-[11px]"
                  >
                    <Pencil size={13} /> Editar ficha
                  </Button>
                )}
                {isCoord && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => openTransferModal(selectedRow)}
                    className="w-full sm:flex-1 whitespace-nowrap !px-2.5 !py-1.5 !min-h-[34px] !text-[11px]"
                  >
                    <ArrowRightLeft size={13} /> Transferir cliente
                  </Button>
                )}
                {isCoord && (
                  confirmDeleteId === selectedRow.equipment.id ? (
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      isLoading={deleting}
                      onClick={() => handleDeleteEquipment(selectedRow.equipment)}
                      className="col-span-2 sm:col-span-1 w-full sm:flex-1 whitespace-nowrap !px-2.5 !py-1.5 !min-h-[34px] !text-[11px]"
                    >
                      <Trash2 size={13} /> Enviar a Papelera
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      onClick={() => setConfirmDeleteId(selectedRow.equipment.id)}
                      className="col-span-2 sm:col-span-1 w-full sm:flex-1 whitespace-nowrap !px-2.5 !py-1.5 !min-h-[34px] !text-[11px]"
                    >
                      <Trash2 size={13} /> Eliminar
                    </Button>
                  )
                )}
              </div>

              {/* Notas técnicas permanentes */}
              {selectedRow.equipment.notes?.trim() && (
                <div className="bg-white border border-border border-l-4 border-l-petrol rounded-sm p-3 text-xs text-charcoal flex items-start gap-2">
                  <StickyNote size={15} className="text-petrol flex-shrink-0 mt-0.5" />
                  <div>
                    <strong className="block text-[11px] uppercase text-navy">
                      Notas técnicas permanentes del equipo
                    </strong>
                    <p className="mt-0.5 whitespace-pre-wrap">{selectedRow.equipment.notes}</p>
                  </div>
                </div>
              )}

              {/* 5 Mini-KPIs */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <div className="bg-white border border-border rounded-sm p-3">
                  <span className="text-[10px] font-bold uppercase text-mid-grey block">
                    Incidencias CXC/RMA
                  </span>
                  <span className="text-lg font-extrabold text-navy tabular-nums">
                    {selectedRow.history.totalTasks}
                  </span>
                </div>
                <div className="bg-white border border-border rounded-sm p-3">
                  <span className="text-[10px] font-bold uppercase text-mid-grey block">
                    Abiertas / Cerradas
                  </span>
                  <span className="text-lg font-extrabold text-charcoal tabular-nums">
                    {selectedRow.history.openTasks} / {selectedRow.history.completedTasks}
                  </span>
                </div>
                <div className="bg-white border border-border rounded-sm p-3">
                  <span className="text-[10px] font-bold uppercase text-mid-grey block">
                    Último Total Copias
                  </span>
                  <span className="text-lg font-extrabold text-navy tabular-nums">
                    {formatNum(selectedRow.latestMeterTotal)}
                  </span>
                </div>
                <div className="bg-white border border-border rounded-sm p-3">
                  <span className="text-[10px] font-bold uppercase text-mid-grey block">
                    Media Mensual Est.
                  </span>
                  <span className="text-lg font-extrabold text-petrol tabular-nums">
                    {selectedRow.history.estimatedMonthlyCopies != null
                      ? `${formatNum(selectedRow.history.estimatedMonthlyCopies)}/mes`
                      : '—'}
                  </span>
                  {selectedRow.history.estimatedMonthlyCopies != null &&
                  (selectedRow.history.estimatedMonthlyBw != null ||
                    selectedRow.history.estimatedMonthlyColor != null) ? (
                    <span className="text-[10px] text-mid-grey block mt-0.5 tabular-nums">
                      {[
                        selectedRow.history.estimatedMonthlyBw != null
                          ? `B/N ${formatNum(selectedRow.history.estimatedMonthlyBw)}`
                          : null,
                        selectedRow.history.estimatedMonthlyColor != null
                          ? `Col ${formatNum(selectedRow.history.estimatedMonthlyColor)}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  ) : selectedRow.history.meterHistory.length >= 2 ? (
                    <span className="text-[10px] text-mid-grey block mt-0.5">
                      {selectedRow.history.hasNegativeMeterDelta
                        ? 'Reinicio de contador'
                        : 'Requiere ≥ 7 días'}
                    </span>
                  ) : null}
                </div>
                <div className="col-span-2 sm:col-span-1 bg-white border border-border rounded-sm p-3">
                  <span className="text-[10px] font-bold uppercase text-mid-grey block">
                    Consumibles / Piezas
                  </span>
                  <span className="text-lg font-extrabold text-magenta tabular-nums">
                    {selectedUnifiedSupplies.length}
                  </span>
                  {selectedUnifiedSupplyUnits > 0 && (
                    <span className="text-[10px] text-mid-grey block mt-0.5 tabular-nums">
                      {selectedUnifiedSupplyUnits} ud. totales
                    </span>
                  )}
                </div>
              </div>

              {/* Evolución de contadores CXC */}
              {selectedRow.history.meterHistory.length > 0 && (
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
                        {selectedRow.history.meterHistory.map((pt) => (
                          <tr key={pt.taskId} className="hover:bg-off-white/50">
                            <td className="py-2 px-3 text-mid-grey">
                              {formatDateShort(pt.dateIso)}
                            </td>
                            <td className="py-2 px-3 font-bold text-navy">
                              {pt.source === 'shipment' ? (
                                <span className="inline-flex items-center gap-1.5">
                                  <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase rounded-xs bg-petrol/15 text-petrol">
                                    Envío
                                  </span>
                                  <span>
                                    {pt.deliveryNote
                                      ? `Alb. ${pt.deliveryNote}`
                                      : 'Consumible'}
                                  </span>
                                </span>
                              ) : (
                                <Link href={`/tasks/${pt.taskId}`} className="hover:underline">
                                  {pt.code}
                                </Link>
                              )}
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

              {/* Historial unificado de consumibles y repuestos (Envíos + CXC + RMA) */}
              <UnifiedEquipmentSuppliesSection
                key={selectedRow.equipment.id}
                entries={selectedUnifiedSupplies}
                canSendConsumables={canEquipmentSendConsumables(
                  selectedRow.equipment,
                  selectedRow.cxcCount
                )}
                shipmentsMigrationPending={shipmentsMigrationPending}
                isCoord={isCoord}
                currentUserId={profile.id}
                onNewShipment={() => openNewShipmentModal(selectedRow.equipment.id)}
                onEditShipment={openEditShipmentModal}
                onDeleteShipment={handleDeleteShipment}
              />

              {/* Historial de traslados entre clientes */}
              {(transfersMigrationPending || selectedTransfers.length > 0) && (
                <section className="bg-white border border-border rounded-sm overflow-hidden">
                  <div className="px-3.5 py-2.5 bg-off-white border-b border-border flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ArrowRightLeft size={15} className="text-petrol" />
                      <h3 className="text-xs font-bold uppercase text-navy">
                        Historial de Traslados entre Clientes ({selectedTransfers.length})
                      </h3>
                    </div>
                  </div>
                  {transfersMigrationPending ? (
                    <p className="p-3.5 text-xs text-amber-800 bg-amber-50">
                      Ejecuta la migración SQL <code>0036_equipment_transfers_and_customer_merge.sql</code> para habilitar el registro de traslados entre clientes.
                    </p>
                  ) : (
                    <ul className="divide-y divide-border/60 text-xs">
                      {selectedTransfers.map((tr) => (
                        <li key={tr.id} className="px-3.5 py-2.5 space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5 font-semibold text-charcoal">
                              <span className="text-mid-grey">
                                {tr.from_customer_name || 'Sin cliente'}
                              </span>
                              <span className="text-magenta font-bold">→</span>
                              <span className="text-navy font-bold">
                                {tr.to_customer_name || 'Sin cliente'}
                              </span>
                            </div>
                            <span className="text-[11px] text-mid-grey">
                              {formatDateShort(tr.transferred_at)} · {tr.transferred_by_name || 'Usuario'}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-dark-grey">
                            {tr.to_location?.trim() && (
                              <span>Nueva ubicación: <strong>{tr.to_location}</strong></span>
                            )}
                            {tr.meter_bw !== null && tr.meter_bw !== undefined && (
                              <span>Contador B/N: <strong>{tr.meter_bw.toLocaleString('es-ES')}</strong></span>
                            )}
                            {tr.meter_color !== null && tr.meter_color !== undefined && (
                              <span>Color: <strong>{tr.meter_color.toLocaleString('es-ES')}</strong></span>
                            )}
                            {tr.reason?.trim() && (
                              <span className="text-charcoal">Motivo: {tr.reason}</span>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}

              {/* Historial de incidencias CXC / RMA filtrable */}
              <section className="bg-white border border-border rounded-sm overflow-hidden">
                <div className="px-3.5 py-2.5 bg-off-white border-b border-border flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Wrench size={15} className="text-magenta" />
                    <h3 className="text-xs font-bold uppercase text-navy">
                      Historial de Incidencias CXC y RMA ({filteredDetailTasks.length})
                    </h3>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                    <div className="inline-flex border border-border rounded-xs overflow-hidden bg-white">
                      {(
                        [
                          { id: 'all', label: 'Todas' },
                          { id: 'open', label: 'Abiertas' },
                          { id: 'closed', label: 'Cerradas' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setHistoryStateFilter(opt.id)}
                          className={`px-2 py-1 ${
                            historyStateFilter === opt.id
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
                          { id: 'all', label: 'CXC + RMA' },
                          { id: 'cxc_incident', label: 'CXC' },
                          { id: 'rma_incident', label: 'RMA' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setHistoryTypeFilter(opt.id)}
                          className={`px-2 py-1 ${
                            historyTypeFilter === opt.id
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

                {filteredDetailTasks.length === 0 ? (
                  <p className="p-4 text-xs text-mid-grey">
                    No hay incidencias CXC o RMA con estos filtros para este equipo.
                  </p>
                ) : (
                  <div className="divide-y divide-border/60">
                    {filteredDetailTasks.map((item) => (
                      <div key={item.id} className="p-3.5 space-y-1.5 hover:bg-off-white/40">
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
                          </div>
                          <div className="flex items-center gap-2 text-[11px] text-mid-grey">
                            <span>{formatDateShort(item.created_at)}</span>
                            <Link
                              href={`/tasks/${item.id}`}
                              className="inline-flex items-center gap-1 px-2 py-0.5 border border-navy/30 text-navy font-bold hover:bg-navy hover:text-white rounded-xs transition-colors"
                            >
                              Abrir <ExternalLink size={11} />
                            </Link>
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
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL CREAR / EDITAR EQUIPO ───────────────────────────────────────── */}
      {showFormModal && (
        <div
          className="fixed inset-0 z-[60] bg-charcoal/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={handleCloseFormModal}
        >
          <div
            className="bg-white w-full sm:max-w-lg rounded-t-lg sm:rounded-lg shadow-elevated overflow-hidden max-h-[90dvh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-navy text-white px-5 py-4 border-b-4 border-magenta flex items-center justify-between">
              <h2 className="text-base font-bold">
                {editingEquipment ? 'Editar Ficha de Equipo' : 'Nuevo Equipo (CXC / RMA)'}
              </h2>
              <button
                type="button"
                disabled={saving}
                onClick={handleCloseFormModal}
                className="p-1 text-white/80 hover:text-white"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveEquipment} className="p-5 space-y-3.5 overflow-y-auto">
              {formError && (
                <p className="text-xs font-semibold text-danger bg-danger/10 p-2.5 border-l-4 border-danger">
                  {formError}
                </p>
              )}

              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1.5">
                  Tipo de ficha *
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setFormEquipmentType('cxc')}
                    className={`p-2.5 text-left rounded-sm border transition-all ${
                      formEquipmentType === 'cxc'
                        ? 'border-magenta bg-magenta/10 ring-1 ring-magenta'
                        : 'border-border bg-bg-input hover:border-navy/40'
                    }`}
                  >
                    <span className="block text-xs font-extrabold text-navy">
                      Máquina CXC
                    </span>
                    <span className="block text-[10px] text-dark-grey mt-0.5 leading-snug">
                      Contrato / copias · Permite enviar consumibles
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormEquipmentType('repair')}
                    className={`p-2.5 text-left rounded-sm border transition-all ${
                      formEquipmentType === 'repair'
                        ? 'border-navy bg-navy/10 ring-1 ring-navy'
                        : 'border-border bg-bg-input hover:border-navy/40'
                    }`}
                  >
                    <span className="block text-xs font-extrabold text-navy">
                      Producto de Reparación
                    </span>
                    <span className="block text-[10px] text-dark-grey mt-0.5 leading-snug">
                      Taller / RMA · Sin envío de consumibles
                    </span>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  Modelo / Nombre del equipo *
                </label>
                <input
                  type="text"
                  required
                  value={formModel}
                  onChange={(e) => setFormModel(e.target.value)}
                  placeholder="Ej. Sharp MX-4051"
                  className="w-full px-3 py-2.5 bg-bg-input border border-border text-sm text-charcoal"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  Nº de Serie *
                </label>
                <input
                  type="text"
                  required
                  value={formSerial}
                  onChange={(e) => setFormSerial(e.target.value)}
                  placeholder="Ej. 08000404100"
                  className="w-full px-3 py-2.5 bg-bg-input border border-border text-sm text-charcoal"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  Cliente asignado (opcional)
                </label>
                <CustomerCombobox
                  mode="filter"
                  customers={customers}
                  selectedCustomerId={formCustomerId}
                  onSelectCustomer={setFormCustomerId}
                  allLabel="Sin cliente asignado"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                    Ubicación / Aula / Planta
                  </label>
                  <input
                    type="text"
                    value={formLocation}
                    onChange={(e) => setFormLocation(e.target.value)}
                    placeholder="Ej. Secretaría · 1ª Planta"
                    className="w-full px-3 py-2.5 bg-bg-input border border-border text-sm text-charcoal"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                    Estado del equipo
                  </label>
                  <select
                    value={formStatus}
                    onChange={(e) => setFormStatus(e.target.value as EquipmentStatus)}
                    className="w-full px-3 py-2.5 bg-bg-input border border-border text-sm text-charcoal"
                  >
                    <option value="active">Activo</option>
                    <option value="workshop">En taller</option>
                    <option value="retired">Retirado</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  Notas técnicas permanentes (opc.)
                </label>
                <textarea
                  rows={3}
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder="IP fija, contraseña admin, observaciones de mantenimiento..."
                  className="w-full px-3 py-2.5 bg-bg-input border border-border text-sm text-charcoal"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={saving}
                  onClick={handleCloseFormModal}
                >
                  Cancelar
                </Button>
                <Button type="submit" variant="accent" isLoading={saving}>
                  Guardar equipo
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── MODAL TRANSFERIR EQUIPO ENTRE CLIENTES ──────────────────────────── */}
      {showTransferModal && selectedRow && (
        <div
          className="fixed inset-0 z-[60] bg-charcoal/75 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => !transferring && setShowTransferModal(false)}
        >
          <div
            className="bg-white w-full sm:max-w-lg rounded-t-lg sm:rounded-lg shadow-elevated overflow-hidden max-h-[92dvh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-navy text-white px-5 py-4 border-b-4 border-magenta flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold flex items-center gap-2">
                  <ArrowRightLeft size={17} /> Transferir Máquina de Cliente
                </h2>
                <p className="text-[11px] text-white/80 mt-0.5">
                  {selectedRow.equipment.model} · S/N {selectedRow.equipment.serial_number}
                </p>
              </div>
              <button
                type="button"
                disabled={transferring}
                onClick={() => setShowTransferModal(false)}
                className="p-1 text-white/80 hover:text-white"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleConfirmTransfer} className="p-5 space-y-3.5 overflow-y-auto">
              {transferError && (
                <p className="text-xs font-semibold text-danger bg-danger/10 p-2.5 border-l-4 border-danger">
                  {transferError}
                </p>
              )}

              <div className="p-3 bg-off-white border border-border rounded-xs text-xs space-y-1">
                <span className="text-[10px] font-bold uppercase text-mid-grey block">
                  Cliente actual
                </span>
                <strong className="text-navy">
                  {selectedRow.equipment.customer?.name || 'Sin cliente asignado'}
                </strong>
                {selectedRow.equipment.location && (
                  <span className="block text-[11px] text-dark-grey">
                    Ubicación actual: {selectedRow.equipment.location}
                  </span>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  Nuevo cliente destino *
                </label>
                <CustomerCombobox
                  mode="filter"
                  customers={customers.filter((c) => c.id !== selectedRow.equipment.customer_id)}
                  selectedCustomerId={transferTargetCustomerId}
                  onSelectCustomer={setTransferTargetCustomerId}
                  allLabel="Selecciona el cliente destino..."
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  Nueva ubicación en destino (opcional)
                </label>
                <input
                  type="text"
                  value={transferLocation}
                  onChange={(e) => setTransferLocation(e.target.value)}
                  placeholder="Ej. Recepción · Planta Baja"
                  className="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                    Contador B/N traslado
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={transferMeterBw}
                    onChange={(e) => setTransferMeterBw(e.target.value)}
                    placeholder="Opcional"
                    className="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                    Contador Color traslado
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={transferMeterColor}
                    onChange={(e) => setTransferMeterColor(e.target.value)}
                    placeholder="Opcional"
                    className="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  Motivo / Observaciones del traslado
                </label>
                <textarea
                  rows={2}
                  value={transferReason}
                  onChange={(e) => setTransferReason(e.target.value)}
                  placeholder="Ej. Reubicación de contrato de renting / máquina de sustitución..."
                  className="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
                />
              </div>

              <p className="text-[11px] text-dark-grey bg-navy/5 border-l-4 border-petrol p-2.5">
                Los partes históricos de este equipo conservarán su cliente original para mantener íntegra la facturación y trazabilidad pasada.
              </p>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={transferring}
                  onClick={() => setShowTransferModal(false)}
                >
                  Cancelar
                </Button>
                <Button type="submit" variant="accent" isLoading={transferring}>
                  <ArrowRightLeft size={15} /> Confirmar traslado
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── MODAL FUSIONAR EQUIPOS DUPLICADOS ─────────────────────────────────── */}
      {showMergeModal && isCoord && (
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
                <GitMerge size={18} className="text-magenta" /> Fusionar Equipos Duplicados
              </h2>
              <button
                type="button"
                disabled={merging}
                onClick={() => setShowMergeModal(false)}
                aria-label="Cerrar fusión de equipos"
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
                  1. Equipo principal que se conservará *
                </label>
                <select
                  value={mergePrimaryId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setMergePrimaryId(nextId);
                    const grp = duplicateGroups.find((g) =>
                      g.equipments.some((eq) => eq.id === nextId)
                    );
                    if (grp) {
                      setMergeDuplicateIds(
                        grp.equipments.filter((eq) => eq.id !== nextId).map((eq) => eq.id)
                      );
                    } else {
                      setMergeDuplicateIds([]);
                    }
                  }}
                  className="w-full px-3 py-2.5 bg-bg-input border border-border text-sm text-charcoal"
                >
                  {equipments.map((eq) => {
                    const row = rowByEquipmentId.get(eq.id);
                    const total = row?.history.totalTasks ?? 0;
                    const cust = row?.customerName || 'Sin cliente';
                    return (
                      <option key={eq.id} value={eq.id}>
                        S/N {eq.serial_number} · {eq.model} · {cust} ({total} parte{total === 1 ? '' : 's'})
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  2. Fichas duplicadas a absorber y eliminar *
                </label>
                <input
                  type="search"
                  value={mergeFilterQuery}
                  onChange={(e) => setMergeFilterQuery(e.target.value)}
                  placeholder="Filtrar candidatos por Nº de Serie, modelo o cliente..."
                  className="w-full px-3 py-2 mb-2 bg-bg-input border border-border text-xs text-charcoal"
                />
                <div className="max-h-52 overflow-y-auto border border-border divide-y divide-border/60 rounded-xs bg-off-white/40">
                  {mergeCandidateDuplicates.length === 0 ? (
                    <p className="p-3 text-xs text-mid-grey">
                      No hay otros equipos que coincidan con el filtro.
                    </p>
                  ) : (
                    mergeCandidateDuplicates.map((cand) => {
                      const checked = mergeDuplicateIds.includes(cand.id);
                      const candRow = rowByEquipmentId.get(cand.id);
                      const candTasks = candRow?.history.totalTasks ?? 0;
                      const zeroRes = mergePrimaryEquipment
                        ? areSerialsLikelySameMachine(
                            mergePrimaryEquipment.serial_number,
                            cand.serial_number
                          )
                        : { match: false, reason: null };
                      const isZeroSuspect =
                        zeroRes.match && zeroRes.reason && zeroRes.reason !== 'exact';

                      return (
                        <label
                          key={cand.id}
                          className={`flex items-center justify-between gap-2 px-3 py-2 text-xs cursor-pointer transition-colors ${
                            checked
                              ? 'bg-magenta/10'
                              : isZeroSuspect
                              ? 'bg-amber-50 hover:bg-amber-100/70'
                              : 'hover:bg-white'
                          }`}
                        >
                          <span className="flex items-start gap-2 min-w-0">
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
                              className="accent-magenta w-4 h-4 mt-0.5 flex-shrink-0"
                            />
                            <span className="min-w-0">
                              <span className="flex flex-wrap items-center gap-1.5">
                                <strong className="text-navy">S/N {cand.serial_number}</strong>
                                {isZeroSuspect && (
                                  <span className="px-1.5 py-0.5 text-[10px] font-bold bg-amber-200/80 text-amber-950 rounded-xs">
                                    Posible duplicado (00 / 0)
                                  </span>
                                )}
                              </span>
                              <span className="block text-[11px] text-dark-grey truncate">
                                {cand.model} · {candRow?.customerName || 'Sin cliente'}
                              </span>
                            </span>
                          </span>
                          <span className="text-[11px] text-mid-grey flex-shrink-0 tabular-nums">
                            {candTasks} parte{candTasks === 1 ? '' : 's'}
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
                    Actualizar también el Nº de Serie en los partes CXC y RMA existentes
                  </strong>
                  <span className="text-[11px] text-mid-grey">
                    Recomendado: sustituye el Nº de Serie antiguo por «{mergePrimaryEquipment?.serial_number || 'el principal'}» en los partes activos para unificar todo su historial y contadores.
                  </span>
                </span>
              </label>

              {mergePrimaryEquipment && mergeDuplicateIds.length > 0 && (
                <div className="p-2.5 bg-off-white border border-border rounded-xs text-[11px] text-charcoal">
                  Se eliminarán <strong>{mergeDuplicateIds.length}</strong> ficha
                  {mergeDuplicateIds.length === 1 ? '' : 's'} duplicada
                  {mergeDuplicateIds.length === 1 ? '' : 's'} y se unificará toda la
                  información en <strong>S/N {mergePrimaryEquipment.serial_number}</strong> ({mergePrimaryEquipment.model}).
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
                  disabled={!mergePrimaryEquipment || mergeDuplicateIds.length === 0}
                >
                  <GitMerge size={15} /> Fusionar ({mergeDuplicateIds.length})
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showShipmentModal && shipmentTargetRow && (
        <ConsumableShipmentModal
          row={shipmentTargetRow}
          currentUser={profile}
          editingShipment={editingShipment}
          onClose={() => {
            setShowShipmentModal(false);
            setShipmentTargetEquipmentId(null);
            setEditingShipment(null);
          }}
          onSaved={async ({ shipment, isEdit, createdCatalogCount }) => {
            setAllShipments((prev) => {
              const others = prev.filter((s) => s.id !== shipment.id);
              return [shipment, ...others].sort((a, b) =>
                (b.shipped_at || '').localeCompare(a.shipped_at || '')
              );
            });
            setShowShipmentModal(false);
            setShipmentTargetEquipmentId(null);
            setEditingShipment(null);
            showTempMsg(
              isEdit
                ? 'Envío de consumibles actualizado.'
                : createdCatalogCount > 0
                ? 'Envío registrado y nuevo consumible añadido al Catálogo.'
                : 'Envío de consumibles registrado correctamente.'
            );
            await load(true);
          }}
        />
      )}

      <ConfirmModal {...equipmentDiscardModalProps} />
    </div>
  );
}
