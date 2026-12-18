'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ClipboardCheck,
  FileUp,
  History,
  Layers,
  Package,
  PackagePlus,
  Plus,
  Printer,
  Trash2,
  UserCheck,
  Wrench,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { CustomerCombobox } from '@/components/ui/CustomerCombobox';
import { InstallationMultiDatePicker } from '@/components/ui/InstallationMultiDatePicker';
import { CxcMeterValidationBanner } from '@/components/tasks/CxcMeterValidationBanner';
import {
  SerialNumberAutocomplete,
  SerialZeroVariationNotice,
} from '@/components/tasks/SerialNumberAutocomplete';
import { UserAvatar } from '@/components/ui/UserAvatar';

const EquipmentHistoryModal = dynamic(
  () =>
    import('@/components/tasks/EquipmentHistoryModal').then(
      (m) => m.EquipmentHistoryModal
    ),
  { ssr: false }
);
import { useAuth } from '@/hooks/useAuth';
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
import {
  createCustomer,
  createTask,
  ensureEquipmentFromTask,
  ensurePartsCatalogItems,
  listCustomers,
  listEquipments,
  listPartsCatalog,
  listProfiles,
  listTasksBySerialNumber,
  uploadTaskAttachment,
} from '@/lib/data-service';
import {
  buildEquipmentHistory,
  normalizeSerialNumber,
  validateCxcMeterReadings,
} from '@/lib/equipment-history';
import { searchPartsCatalog } from '@/lib/parts-catalog-helpers';
import {
  DEPARTMENT_META,
  DEPARTMENT_ORDER,
  resolveDepartment,
} from '@/lib/departments';
import {
  getAllowedTaskTypesForDepartment,
  getInstallationVocabulary,
  getTaskTypeDescription,
  getTaskTypeLabel,
  isTaskTypeAllowedForDepartment,
} from '@/lib/task-type-labels';
import { formatInstallationDatesSummary } from '@/lib/installation-dates';
import { formatInstallationProductsSummary } from '@/lib/installation-products';
import {
  buildUnifiedTaskDatePatch,
  dateInputToIso,
  formatDateOnlyEs,
  normalizeOptionalTime,
} from '@/lib/task-dates';
import { findPotentialDuplicateCustomers } from '@/lib/customer-helpers';
import { useAppCache } from '@/store/app-cache';
import {
  TASK_PRIORITY_META,
  type Customer,
  type Department,
  type Equipment,
  type InstallationProductItem,
  type PartCatalogItem,
  type Profile,
  type TaskPriority,
  type TaskType,
} from '@/types/database';

interface DraftInstallationProductRow {
  id: string;
  name: string;
  qty: string;
  serial_number: string;
}

export default function NewTaskPage() {
  return <NewTaskContent />;
}

function NewTaskContent() {
  const { profile } = useAuth();
  const router = useRouter();
  const adminDepartmentScope = useAppCache((s) => s.adminDepartmentScope);
  const isAdmin = profile?.role === 'admin';

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [department, setDepartment] = useState<Department>(() => {
    if (profile && profile.role !== 'admin') {
      return resolveDepartment(profile.department);
    }
    return adminDepartmentScope === 'all' ? 'tech' : adminDepartmentScope;
  });
  const [taskType, setTaskType] = useState<TaskType>(() => {
    const initDept =
      profile && profile.role !== 'admin'
        ? resolveDepartment(profile.department)
        : adminDepartmentScope === 'all'
        ? 'tech'
        : adminDepartmentScope;
    return initDept === 'project' ? 'installation' : 'rma_incident';
  });
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [equipments, setEquipments] = useState<Equipment[]>([]);
  const [allActiveTechs, setAllActiveTechs] = useState<Profile[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Paso 1: Cliente y sitio (existente o alta manual automática)
  const [customerId, setCustomerId] = useState('');
  const [manualCustomerName, setManualCustomerName] = useState('');
  const [manualTaxId, setManualTaxId] = useState('');
  const [siteContactName, setSiteContactName] = useState('');
  const [siteContactPhone, setSiteContactPhone] = useState('');
  const [siteAddress, setSiteAddress] = useState('');
  const [siteCity, setSiteCity] = useState('');

  // Paso 2: Campos comunes y específicos según tipo
  const [equipmentRef, setEquipmentRef] = useState('');
  const [equipmentSn, setEquipmentSn] = useState('');
  const [crmDeliveryNote, setCrmDeliveryNote] = useState('');
  const [problemDesc, setProblemDesc] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');

  // Instalación
  const [installationProducts, setInstallationProducts] = useState<
    DraftInstallationProductRow[]
  >([{ id: 'inst-prod-1', name: '', qty: '1', serial_number: '' }]);
  const [orderFile, setOrderFile] = useState<File | null>(null);
  const [interestFiles, setInterestFiles] = useState<File[]>([]);

  // Incidencia CXC (máquina externa y copias)
  const [isExternalMachine, setIsExternalMachine] = useState(false);
  const [meterBw, setMeterBw] = useState('');
  const [meterColor, setMeterColor] = useState('');
  const [serialHistoryMatches, setSerialHistoryMatches] = useState<
    import('@/types/database').Task[]
  >([]);
  const [showSerialHistoryModal, setShowSerialHistoryModal] = useState(false);

  // Paso 3: Asignación
  const [assignedTo, setAssignedTo] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [suggestedInstallationDates, setSuggestedInstallationDates] = useState<string[]>([]);
  const [suggestedInstallationTime, setSuggestedInstallationTime] = useState('');

  const cachedParts = useAppCache((s) => s.partsCatalog);
  const partsLoadedAt = useAppCache((s) => s.partsLoadedAt);
  const customerCounts = useAppCache((s) => s.customerCounts);
  const [activeCatalogRowKey, setActiveCatalogRowKey] = useState<string | null>(null);

  const isTechnician = profile?.role === 'technician';
  const hasUnsavedDraft =
    !submitting &&
    Boolean(
      problemDesc.trim() ||
        equipmentRef.trim() ||
        equipmentSn.trim() ||
        crmDeliveryNote.trim() ||
        manualCustomerName.trim() ||
        manualTaxId.trim() ||
        meterBw.trim() ||
        meterColor.trim() ||
        orderFile ||
        interestFiles.length > 0 ||
        installationProducts.some((row) =>
          Boolean(row.name.trim() || row.serial_number.trim())
        )
    );
  const { requestDiscard, discardModalProps } = useUnsavedChangesGuard(
    hasUnsavedDraft,
    'Tienes un borrador de parte sin guardar. ¿Seguro que quieres salir y perder los datos?'
  );
  const effectiveDepartment: Department = isAdmin
    ? department
    : resolveDepartment(profile?.department);
  const instVocab = getInstallationVocabulary(effectiveDepartment);

  const deptCatalogParts = useMemo(
    () =>
      cachedParts.filter(
        (p) => p.is_active && resolveDepartment(p.department) === effectiveDepartment
      ),
    [cachedParts, effectiveDepartment]
  );

  const getCatalogSuggestions = (query: string): PartCatalogItem[] => {
    return searchPartsCatalog(deptCatalogParts, query, { limit: 8 }).items;
  };

  const technicians = useMemo(
    () =>
      allActiveTechs.filter(
        (t) => resolveDepartment(t.department) === effectiveDepartment
      ),
    [allActiveTechs, effectiveDepartment]
  );

  const duplicateCustomerMatches = useMemo(
    () =>
      !customerId
        ? findPotentialDuplicateCustomers(
            { name: manualCustomerName, taxId: manualTaxId },
            customers
          )
        : [],
    [customerId, manualCustomerName, manualTaxId, customers]
  );

  const handleSelectDepartment = (nextDept: Department) => {
    setDepartment(nextDept);
    if (!isTaskTypeAllowedForDepartment(taskType, nextDept)) {
      setTaskType(nextDept === 'project' ? 'installation' : 'rma_incident');
      setIsExternalMachine(false);
    }
    const deptTechs = allActiveTechs.filter(
      (t) => resolveDepartment(t.department) === nextDept
    );
    if (deptTechs.length === 1) {
      setAssignedTo(deptTechs[0].id);
    } else if (!deptTechs.some((t) => t.id === assignedTo)) {
      setAssignedTo('');
    }
  };

  const loadRefs = useCallback(async () => {
    const canTrackEquipment =
      profile?.role === 'admin' || resolveDepartment(profile?.department) === 'tech';
    const [custs, profs, eqRes] = await Promise.all([
      listCustomers(),
      profile?.role === 'technician' ? Promise.resolve([]) : listProfiles({ force: true }),
      canTrackEquipment
        ? listEquipments().catch(() => ({ equipments: [] as Equipment[] }))
        : Promise.resolve({ equipments: [] as Equipment[] }),
    ]);
    const activeCusts = custs.filter((c) => c.is_active);
    const activeTechs = profs.filter((p) => p.role === 'technician' && p.is_active);
    setCustomers(activeCusts);
    setEquipments(eqRes.equipments);
    setAllActiveTechs(activeTechs);
    const initialDept: Department =
      profile?.role === 'admin'
        ? adminDepartmentScope === 'all'
          ? 'tech'
          : adminDepartmentScope
        : resolveDepartment(profile?.department);
    const deptTechs = activeTechs.filter(
      (p) => resolveDepartment(p.department) === initialDept
    );
    if (deptTechs.length === 1) {
      setAssignedTo(deptTechs[0].id);
    }

    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const preselectedType = params.get('type');
      if (
        (preselectedType === 'installation' ||
          preselectedType === 'rma_incident' ||
          preselectedType === 'cxc_incident' ||
          preselectedType === 'project_incident' ||
          preselectedType === 'task') &&
        isTaskTypeAllowedForDepartment(preselectedType, initialDept)
      ) {
        setTaskType(preselectedType);
      } else if (initialDept === 'project') {
        setTaskType('installation');
      }

      const preselectedCust = params.get('customerId');
      if (preselectedCust) {
        const match = activeCusts.find((c) => c.id === preselectedCust);
        if (match) {
          setCustomerId(match.id);
          setSiteContactName(match.contact_name || '');
          setSiteContactPhone(match.contact_phone || '');
          setSiteAddress(match.address || '');
          setSiteCity(match.city || '');
        }
      }

      const preselectedEqRef = params.get('equipmentRef');
      const preselectedEqSn = params.get('equipmentSn');
      if (preselectedEqRef) setEquipmentRef(preselectedEqRef);
      if (preselectedEqSn) setEquipmentSn(preselectedEqSn);
    }
  }, [profile?.role, profile?.department, adminDepartmentScope]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadRefs();
      if (partsLoadedAt === null) {
        void listPartsCatalog().catch(() => undefined);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [loadRefs, partsLoadedAt]);

  const serialKey = normalizeSerialNumber(equipmentSn);
  const trackSerialHere =
    taskType === 'rma_incident' || (taskType === 'cxc_incident' && !isExternalMachine);

  useEffect(() => {
    if (!profile || !trackSerialHere || serialKey.length < 4) return;
    let active = true;
    const timer = setTimeout(() => {
      void listTasksBySerialNumber(equipmentSn, profile)
        .then((res) => {
          if (active) setSerialHistoryMatches(res);
        })
        .catch(() => undefined);
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [equipmentSn, serialKey, profile, trackSerialHere]);

  const serialHistorySummary = useMemo(() => {
    if (!trackSerialHere || serialKey.length < 4) return null;
    const matched = serialHistoryMatches.filter(
      (t) => normalizeSerialNumber(t.equipment_sn) === serialKey
    );
    if (matched.length === 0) return null;
    return buildEquipmentHistory(equipmentSn, matched);
  }, [equipmentSn, serialKey, serialHistoryMatches, trackSerialHere]);

  const cxcMeterValidation = useMemo(() => {
    if (taskType !== 'cxc_incident') {
      return validateCxcMeterReadings([], { bwInput: '', colorInput: '' });
    }
    return validateCxcMeterReadings(serialHistorySummary?.meterHistory ?? [], {
      bwInput: meterBw,
      colorInput: meterColor,
      isExternalMachine,
    });
  }, [taskType, serialHistorySummary, meterBw, meterColor, isExternalMachine]);

  const customerRegisteredEquipments = useMemo(() => {
    if (!customerId || !trackSerialHere) return [];
    return equipments.filter(
      (eq) => eq.customer_id === customerId && eq.status !== 'retired'
    );
  }, [customerId, trackSerialHere, equipments]);

  if (!profile) return null;

  const handleSelectCustomer = (id: string) => {
    setCustomerId(id);
    if (!id) return;
    setManualCustomerName('');
    setManualTaxId('');
    const c = customers.find((item) => item.id === id);
    if (c) {
      setSiteContactName(c.contact_name || '');
      setSiteContactPhone(c.contact_phone || '');
      setSiteAddress(c.address || '');
      setSiteCity(c.city || '');
    }
  };

  const handleClearCustomerSelection = () => {
    setCustomerId('');
    setManualCustomerName('');
    setManualTaxId('');
    setSiteContactName('');
    setSiteContactPhone('');
    setSiteAddress('');
    setSiteCity('');
  };

  const addInstallationProductRow = () => {
    setInstallationProducts((prev) => [
      ...prev,
      {
        id: `inst-prod-${Date.now()}-${prev.length + 1}`,
        name: '',
        qty: '1',
        serial_number: '',
      },
    ]);
  };

  const updateInstallationProductRow = (
    id: string,
    field: keyof Omit<DraftInstallationProductRow, 'id'>,
    value: string
  ) => {
    setInstallationProducts((prev) =>
      prev.map((row) => (row.id === id ? { ...row, [field]: value } : row))
    );
  };

  const removeInstallationProductRow = (id: string) => {
    setInstallationProducts((prev) => {
      if (prev.length <= 1) {
        return [
          {
            id: prev[0]?.id || 'inst-prod-1',
            name: '',
            qty: '1',
            serial_number: '',
          },
        ];
      }
      return prev.filter((r) => r.id !== id);
    });
  };

  const isAllowedInstallationDoc = (file: File): boolean => {
    const allowedMime = [
      'application/pdf',
      'application/x-pdf',
      'image/jpeg',
      'image/jpg',
      'image/png',
      'image/webp',
    ];
    if (file.type && allowedMime.includes(file.type.toLowerCase())) {
      return true;
    }
    return /\.(pdf|jpe?g|png|webp)$/i.test(file.name);
  };

  const handleOrderFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    e.target.value = '';
    if (!file) return;
    if (!isAllowedInstallationDoc(file)) {
      setError(`El ${instVocab.orderDoc.toLowerCase()} debe ser PDF o imagen (JPG, PNG, WEBP).`);
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError(`El ${instVocab.orderDoc.toLowerCase()} supera el máximo permitido de 10 MB.`);
      return;
    }
    setError(null);
    setOrderFile(file);
  };

  const handleInterestFilesChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (picked.length === 0) return;

    const valid: File[] = [];
    for (const file of picked) {
      if (!isAllowedInstallationDoc(file)) {
        setError('Los documentos de interés deben ser PDF o imagen (JPG, PNG, WEBP).');
        return;
      }
      if (file.size > 10 * 1024 * 1024) {
        setError(`El archivo "${file.name}" supera el máximo permitido de 10 MB.`);
        return;
      }
      valid.push(file);
    }

    setError(null);
    setInterestFiles((prev) => {
      const next = [...prev];
      for (const f of valid) {
        if (!next.some((existing) => existing.name === f.name && existing.size === f.size)) {
          next.push(f);
        }
      }
      return next;
    });
  };

  const normalizedInstallationProducts: InstallationProductItem[] = installationProducts
    .filter((r) => r.name.trim().length > 0)
    .map((r) => {
      const cleanSn = r.serial_number.trim();
      return {
        id: r.id,
        name: r.name.trim(),
        qty: Math.max(1, parseInt(r.qty, 10) || 1),
        ...(cleanSn ? { serial_number: cleanSn } : {}),
      };
    });

  const step2Valid = taskType === 'installation' || problemDesc.trim().length > 0;

  const handleSubmit = async () => {
    setError(null);
    if (!customerId && !manualCustomerName.trim()) {
      setError('Indica un cliente antes de crear el parte.');
      return;
    }
    if (taskType !== 'installation' && !problemDesc.trim()) {
      setError('Indica la descripción del trabajo o incidencia.');
      return;
    }

    const resolvedAssignee = isTechnician
      ? profile.id
      : technicians.length === 1
      ? technicians[0].id
      : assignedTo.trim();

    if (!resolvedAssignee) {
      setError('Debes asignar la tarea a un técnico activo antes de crearla.');
      return;
    }

    setSubmitting(true);
    try {
      let resolvedCustomerId = customerId;

      if (!resolvedCustomerId) {
        const createdCustomer = await createCustomer({
          name: manualCustomerName.trim(),
          tax_id: manualTaxId.trim() || null,
          address: siteAddress.trim() || null,
          city: siteCity.trim() || null,
          postal_code: null,
          contact_name: siteContactName.trim() || null,
          contact_phone: siteContactPhone.trim() || null,
          contact_email: null,
          notes: null,
          created_by: profile.id,
        });
        resolvedCustomerId = createdCustomer.id;
        setCustomerId(createdCustomer.id);
        setCustomers((prev) => [...prev, createdCustomer]);
      }

      const parsedBw =
        taskType === 'cxc_incident' && meterBw.trim() !== ''
          ? Math.max(0, parseInt(meterBw, 10) || 0)
          : null;
      const parsedColor =
        taskType === 'cxc_incident' && meterColor.trim() !== ''
          ? Math.max(0, parseInt(meterColor, 10) || 0)
          : null;

      const unifiedDates =
        !isTechnician && taskType !== 'installation'
          ? buildUnifiedTaskDatePatch(targetDate)
          : { scheduled_date: null, due_date: null };
      const normalizedInstTime =
        !isTechnician && taskType === 'installation'
          ? normalizeOptionalTime(suggestedInstallationTime)
          : null;

      const normalizedProjectProducts: InstallationProductItem[] =
        normalizedInstallationProducts.map((p) => ({
          id: p.id,
          name: p.name,
          qty: p.qty,
        }));

      const created = await createTask(
        {
          task_type: taskType,
          department: effectiveDepartment,
          customer_id: resolvedCustomerId,
          site_contact_name: siteContactName || undefined,
          site_contact_phone: siteContactPhone || undefined,
          site_address: siteAddress || undefined,
          site_city: siteCity || undefined,
          equipment_ref:
            taskType === 'task' || taskType === 'installation'
              ? undefined
              : taskType === 'project_incident'
              ? normalizedProjectProducts.length > 0
                ? formatInstallationProductsSummary(normalizedProjectProducts)
                : undefined
              : equipmentRef || undefined,
          equipment_sn:
            taskType === 'task' ||
            taskType === 'installation' ||
            taskType === 'project_incident'
              ? undefined
              : equipmentSn.trim() || undefined,
          crm_delivery_note:
            taskType === 'project_incident'
              ? crmDeliveryNote.trim() || undefined
              : undefined,
          problem_desc: problemDesc.trim(),
          priority,
          assigned_to: resolvedAssignee,
          due_date: unifiedDates.due_date,
          scheduled_date: unifiedDates.scheduled_date,
          scheduled_time: normalizedInstTime,
          suggested_dates:
            !isTechnician && taskType === 'installation' && suggestedInstallationDates.length > 0
              ? suggestedInstallationDates
              : undefined,
          merchandise_check_done: taskType === 'installation' ? null : undefined,
          meter_bw: parsedBw,
          meter_color: parsedColor,
          is_external_machine:
            taskType === 'cxc_incident' ? isExternalMachine : undefined,
          installation_products:
            taskType === 'installation'
              ? normalizedInstallationProducts
              : taskType === 'project_incident'
              ? normalizedProjectProducts
              : undefined,
        },
        profile
      );

      // Registrar automáticamente en Parque de Equipos si es CXC (no externa) o RMA con Nº de Serie
      if (
        (taskType === 'cxc_incident' && !isExternalMachine) ||
        taskType === 'rma_incident'
      ) {
        const cleanSn = equipmentSn.trim();
        if (cleanSn) {
          await ensureEquipmentFromTask({
            taskType,
            isExternalMachine: taskType === 'cxc_incident' ? isExternalMachine : false,
            serialNumber: cleanSn,
            model: equipmentRef,
            customerId: resolvedCustomerId,
            createdBy: profile.id,
          });
        }
      }

      // Registrar automáticamente en Catálogo de Productos / Servicios los productos añadidos manualmente
      const catalogProductsToEnsure =
        taskType === 'installation'
          ? normalizedInstallationProducts
          : taskType === 'project_incident'
          ? normalizedProjectProducts
          : [];
      if (catalogProductsToEnsure.length > 0) {
        await ensurePartsCatalogItems(
          catalogProductsToEnsure.map((p) => ({ name: p.name })),
          { department: effectiveDepartment, createdBy: profile.id }
        );
      }

      // Si es Instalación/Montaje y adjuntó pedido o documentos de interés, subirlos automáticamente
      if (taskType === 'installation' && orderFile) {
        await uploadTaskAttachment(
          created.id,
          orderFile,
          `${instVocab.orderDoc}: ${orderFile.name}`,
          profile,
          { kind: 'installation_order' }
        );
      }

      if (taskType === 'installation' && interestFiles.length > 0) {
        for (const docFile of interestFiles) {
          await uploadTaskAttachment(
            created.id,
            docFile,
            `Documento de interés: ${docFile.name}`,
            profile,
            { kind: 'interest_document' }
          );
        }
      }

      router.push(`/tasks/${created.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error creando la tarea');
      setSubmitting(false);
    }
  };

  const customerEquipmentsPicker =
    customerRegisteredEquipments.length > 0 ? (
      <div className="p-2.5 bg-off-white border border-border rounded-xs space-y-1.5">
        <span className="text-[11px] font-bold uppercase text-navy flex items-center gap-1.5">
          <Printer size={13} className="text-magenta" /> Equipos registrados de este cliente (1 clic para rellenar)
        </span>
        <div className="flex flex-wrap gap-1.5">
          {customerRegisteredEquipments.map((eq) => {
            const isSelected =
              normalizeSerialNumber(equipmentSn) ===
              (eq.normalized_serial || normalizeSerialNumber(eq.serial_number));
            return (
              <button
                key={eq.id}
                type="button"
                onClick={() => {
                  setEquipmentRef(eq.model);
                  setEquipmentSn(eq.serial_number);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold border rounded-xs transition-colors ${
                  isSelected
                    ? 'bg-navy text-white border-navy'
                    : 'bg-white text-charcoal border-border hover:border-navy'
                }`}
              >
                <span className="font-bold">{eq.model}</span>
                <span className={isSelected ? 'text-white/80' : 'text-mid-grey'}>
                  · S/N {eq.serial_number}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    ) : null;

  const serialHistoryBanner = serialHistorySummary ? (
    <div className="p-2.5 bg-navy/5 border-l-4 border-navy flex flex-wrap items-center justify-between gap-2 text-xs">
      <div className="flex items-center gap-2 text-charcoal">
        <History size={15} className="text-magenta flex-shrink-0" />
        <span>
          Este equipo tiene{' '}
          <strong>{serialHistorySummary.totalTasks} parte(s)</strong> previo(s)
          {serialHistorySummary.isRecurrent && (
            <span className="ml-1.5 px-1.5 py-0.5 bg-magenta text-white text-[10px] font-bold uppercase rounded-xs">
              Reincidente ({serialHistorySummary.recentIncidents60d} en 60d)
            </span>
          )}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {!equipmentRef.trim() && serialHistorySummary.latestModel && (
          <button
            type="button"
            onClick={() => setEquipmentRef(serialHistorySummary.latestModel || '')}
            className="px-2 py-1 bg-white border border-navy/30 text-navy font-bold hover:bg-navy hover:text-white rounded-xs transition-colors"
          >
            Usar modelo «{serialHistorySummary.latestModel}»
          </button>
        )}
        <button
          type="button"
          onClick={() => setShowSerialHistoryModal(true)}
          className="px-2.5 py-1 bg-navy text-white font-bold rounded-xs hover:bg-navy-dark transition-colors"
        >
          Ver historial
        </button>
      </div>
    </div>
  ) : null;

  const selectedCustomer = customers.find((c) => c.id === customerId);
  const displayCustomerName = selectedCustomer
    ? selectedCustomer.name
    : `${manualCustomerName.trim()} (nuevo cliente)`;
  const singleTechnician = !isTechnician && technicians.length === 1 ? technicians[0] : null;
  const selectedTech = isTechnician
    ? profile
    : singleTechnician || technicians.find((t) => t.id === assignedTo);

  const resolvedTaskTypeLabel = getTaskTypeLabel(taskType, effectiveDepartment);

  const getTypeIcon = (type: TaskType) => {
    switch (type) {
      case 'installation':
        return <PackagePlus size={18} />;
      case 'cxc_incident':
        return <Layers size={18} />;
      case 'project_incident':
        return <AlertTriangle size={18} />;
      case 'task':
        return <ClipboardCheck size={18} />;
      default:
        return <Wrench size={18} />;
    }
  };

  const renderProductRowsEditor = (withSerial: boolean) => (
    <div className="space-y-2">
      <div className="hidden sm:grid grid-cols-12 gap-2 px-1 text-[10px] font-bold uppercase text-mid-grey">
        <span className={withSerial ? 'col-span-6' : 'col-span-9'}>
          {withSerial ? 'Producto / Equipo' : 'Artículo / Mobiliario'}
        </span>
        {withSerial && <span className="col-span-3">Nº de Serie (opc.)</span>}
        <span className="col-span-1 text-center">Cant.</span>
        <span className="col-span-2 text-right">Acciones</span>
      </div>
      {installationProducts.map((row, idx) => {
        const rowKey = `inst-${row.id}`;
        const rowSuggestions = getCatalogSuggestions(row.name);
        const showDropdown =
          activeCatalogRowKey === rowKey && rowSuggestions.length > 0;
        return (
          <div
            key={row.id}
            className="grid grid-cols-12 gap-2 items-center p-2 sm:p-0 bg-off-white/60 sm:bg-transparent border border-border/70 sm:border-0 rounded-xs"
          >
            <div
              className={`col-span-12 ${
                withSerial ? 'sm:col-span-6' : 'sm:col-span-9'
              } relative`}
            >
              <input
                type="text"
                value={row.name}
                onFocus={() => setActiveCatalogRowKey(rowKey)}
                onBlur={() =>
                  setTimeout(
                    () =>
                      setActiveCatalogRowKey((curr) =>
                        curr === rowKey ? null : curr
                      ),
                    150
                  )
                }
                onChange={(e) => {
                  updateInstallationProductRow(row.id, 'name', e.target.value);
                  setActiveCatalogRowKey(rowKey);
                }}
                placeholder={
                  withSerial
                    ? `Producto / equipo ${idx + 1} (escribe o elige del catálogo)`
                    : `Artículo de mobiliario ${idx + 1} (escribe o elige del catálogo)`
                }
                aria-label={`Nombre del producto ${idx + 1}`}
                className="w-full px-2.5 py-2 bg-bg-input border border-border text-xs text-charcoal"
              />
              {showDropdown && (
                <div className="absolute left-0 right-0 top-full z-20 bg-white border border-navy/40 shadow-elevated max-h-44 overflow-y-auto divide-y divide-border/50">
                  {rowSuggestions.map((part) => (
                    <button
                      key={part.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        updateInstallationProductRow(row.id, 'name', part.name);
                        setActiveCatalogRowKey(null);
                      }}
                      className="w-full text-left px-3 py-2 hover:bg-navy/5 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="font-bold text-charcoal truncate">
                        {part.name}
                      </span>
                      <span className="text-[11px] text-mid-grey flex-shrink-0">
                        {part.ref ? `Ref. ${part.ref}` : part.category || 'Catálogo'}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            {withSerial && (
              <input
                type="text"
                value={row.serial_number}
                onChange={(e) =>
                  updateInstallationProductRow(
                    row.id,
                    'serial_number',
                    e.target.value
                  )
                }
                placeholder="Nº de Serie (opc.)"
                aria-label={`Nº de Serie del producto ${idx + 1}`}
                className="col-span-6 sm:col-span-3 px-2 py-2 bg-bg-input border border-border text-xs text-charcoal"
              />
            )}
            <input
              type="number"
              inputMode="numeric"
              min={1}
              value={row.qty}
              onChange={(e) =>
                updateInstallationProductRow(row.id, 'qty', e.target.value)
              }
              aria-label={`Cantidad del producto ${idx + 1}`}
              className={`${
                withSerial ? 'col-span-3 sm:col-span-1' : 'col-span-6 sm:col-span-1'
              } px-2 py-2 bg-bg-input border border-border text-xs text-center text-charcoal`}
            />
            <div
              className={`${
                withSerial ? 'col-span-3 sm:col-span-2' : 'col-span-6 sm:col-span-2'
              } flex items-center gap-1`}
            >
              {idx === installationProducts.length - 1 && (
                <button
                  type="button"
                  onClick={addInstallationProductRow}
                  className="flex-1 h-9 bg-navy text-white hover:bg-navy-dark flex items-center justify-center"
                  aria-label="Añadir producto"
                  title="Añadir otra línea de producto"
                >
                  <Plus size={15} />
                </button>
              )}
              {(installationProducts.length > 1 ||
                row.name.trim().length > 0 ||
                (withSerial && row.serial_number.trim().length > 0)) && (
                <button
                  type="button"
                  onClick={() => removeInstallationProductRow(row.id)}
                  className="flex-1 h-9 border border-border text-mid-grey hover:text-danger flex items-center justify-center"
                  aria-label={`Quitar producto ${idx + 1}`}
                  title="Quitar línea"
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="p-4 pb-24 sm:p-6 sm:pb-6 max-w-2xl mx-auto space-y-4 sm:space-y-5">
      <div className="flex items-center gap-3">
        <Link
          href="/tasks"
          onClick={(e) => {
            if (hasUnsavedDraft) {
              e.preventDefault();
              requestDiscard(() => router.push('/tasks'));
            }
          }}
          className="p-2 bg-white border border-border text-navy"
        >
          <ArrowLeft size={18} />
        </Link>
        <div>
          <h1 className="text-xl font-bold text-charcoal">Nueva Tarea</h1>
          <p className="text-xs text-mid-grey">
            Paso {step} de 3 · {resolvedTaskTypeLabel} · Código correlativo automático
          </p>
        </div>
      </div>

      {/* Indicador de pasos */}
      <nav
        aria-label="Progreso de creación de tarea"
        className="bg-white rounded-md shadow-card border border-border/60 px-3 py-3 sm:px-5 sm:py-3.5"
      >
        <ol className="grid grid-cols-3 items-start gap-2">
          {[
            { n: 1, label: 'Tipo y Cliente' },
            {
              n: 2,
              label:
                taskType === 'installation'
                  ? instVocab.singular
                  : taskType === 'cxc_incident'
                  ? 'Datos CXC'
                  : taskType === 'project_incident'
                  ? 'Incidencia'
                  : taskType === 'task'
                  ? 'Tarea'
                  : 'Avería RMA',
            },
            { n: 3, label: 'Asignación' },
          ].map((item, idx) => {
            const isCompleted = step > item.n;
            const isCurrent = step === item.n;
            return (
              <li
                key={item.n}
                className="relative flex flex-col items-center text-center min-w-0"
              >
                {idx < 2 && (
                  <span
                    aria-hidden="true"
                    className={`absolute top-3.5 left-[calc(50%+16px)] right-[calc(-50%+16px)] h-0.5 transition-colors ${
                      step > item.n ? 'bg-success' : 'bg-border'
                    }`}
                  />
                )}
                <span
                  className={`relative z-[1] w-7 h-7 rounded-full inline-flex items-center justify-center text-xs font-extrabold tabular-nums transition-all ${
                    isCompleted
                      ? 'bg-success text-white'
                      : isCurrent
                      ? 'bg-magenta text-white ring-4 ring-magenta/15'
                      : 'bg-off-white border border-border text-mid-grey'
                  }`}
                >
                  {isCompleted ? <Check size={14} strokeWidth={3} /> : item.n}
                </span>
                <span
                  className={`mt-1.5 text-[11px] sm:text-xs leading-tight truncate max-w-full ${
                    isCurrent
                      ? 'font-bold text-navy'
                      : isCompleted
                      ? 'font-bold text-success'
                      : 'font-semibold text-mid-grey'
                  }`}
                >
                  {item.label}
                </span>
              </li>
            );
          })}
        </ol>
      </nav>

      {/* Contenido de cada paso */}
      <div className="bg-white rounded-md shadow-card p-5 border border-border/60 space-y-4">
        {step === 1 && (
          <>
            {/* Selector de Departamento (Admin elige Tech/Project; resto fijado a su departamento) */}
            <div>
              <label className="block text-sm font-bold text-charcoal mb-2">
                Departamento *
              </label>
              {isAdmin ? (
                <div className="grid grid-cols-2 gap-2.5">
                  {DEPARTMENT_ORDER.map((deptKey) => {
                    const meta = DEPARTMENT_META[deptKey];
                    const active = department === deptKey;
                    return (
                      <button
                        key={deptKey}
                        type="button"
                        onClick={() => handleSelectDepartment(deptKey)}
                        className={`py-2.5 px-3 border-2 text-xs font-extrabold uppercase tracking-wider rounded-sm transition-colors ${
                          active
                            ? deptKey === 'project'
                              ? 'border-petrol bg-petrol text-white'
                              : 'border-plum bg-plum text-white'
                            : 'border-border bg-off-white/70 text-charcoal hover:border-navy/40'
                        }`}
                      >
                        {meta.label}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-off-white border border-border rounded-sm text-xs font-bold text-navy">
                  Área asignada: {DEPARTMENT_META[effectiveDepartment].label}
                </div>
              )}
            </div>

            {/* Selector de Tipo de Tarea */}
            <div>
              <label className="block text-sm font-bold text-charcoal mb-2">
                Tipo de tarea *
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {getAllowedTaskTypesForDepartment(effectiveDepartment).map((tType) => {
                  const active = taskType === tType;
                  const typeLabel = getTaskTypeLabel(tType, effectiveDepartment);
                  const typeDesc = getTaskTypeDescription(tType, effectiveDepartment);
                  return (
                    <button
                      key={tType}
                      type="button"
                      onClick={() => {
                        setTaskType(tType);
                        if (tType !== 'cxc_incident') {
                          setIsExternalMachine(false);
                        }
                      }}
                      className={`p-3 border-2 text-left transition-all rounded-sm flex items-start gap-2.5 ${
                        active
                          ? 'border-magenta bg-navy/5'
                          : 'border-border bg-off-white/60 hover:border-navy/40'
                      }`}
                    >
                      <span
                        className={`p-2 rounded-sm flex-shrink-0 ${
                          active
                            ? 'bg-navy text-white'
                            : 'bg-white text-navy border border-border'
                        }`}
                      >
                        {getTypeIcon(tType)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-charcoal">{typeLabel}</p>
                        <p className="text-[11px] text-mid-grey leading-snug mt-0.5">
                          {typeDesc}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-2 border-t border-border">
              <label
                htmlFor="new-task-customer-combobox"
                className="block text-sm font-bold text-charcoal mb-1.5"
              >
                Cliente *
              </label>
              <CustomerCombobox
                inputId="new-task-customer-combobox"
                mode="create-or-select"
                customers={customers}
                selectedCustomerId={customerId}
                onSelectCustomer={handleSelectCustomer}
                manualName={manualCustomerName}
                onManualNameChange={setManualCustomerName}
                onClearSelection={handleClearCustomerSelection}
                counts={customerCounts}
              />
              {!customerId && !manualCustomerName.trim() && (
                <p className="text-[11px] text-mid-grey mt-1.5">
                  Busca por nombre, CIF, ciudad o teléfono, o escribe un nombre nuevo para darlo de alta automáticamente al crear el parte.
                </p>
              )}
            </div>

            {!customerId && manualCustomerName.trim().length > 0 && (
              <div className="p-3.5 bg-navy/5 border-l-4 border-magenta space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-bold uppercase text-magenta">
                      Nuevo cliente (se dará de alta automáticamente)
                    </p>
                    <p className="text-sm font-bold text-navy mt-0.5">
                      {manualCustomerName.trim()}
                    </p>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                    CIF / NIF (opcional)
                  </label>
                  <input
                    type="text"
                    value={manualTaxId}
                    onChange={(e) => setManualTaxId(e.target.value)}
                    placeholder="Ej. B12345678"
                    className="w-full sm:max-w-xs px-3 py-2.5 bg-white border border-border text-charcoal"
                  />
                </div>
                {duplicateCustomerMatches.length > 0 && (
                  <div className="p-3 bg-amber-50 border border-amber-300 text-xs text-amber-900 space-y-2">
                    <div className="flex items-start gap-2 font-bold">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <span>
                        Posible cliente duplicado detectado en el directorio ({duplicateCustomerMatches.length})
                      </span>
                    </div>
                    <ul className="space-y-1.5">
                      {duplicateCustomerMatches.map(({ customer: dup, label }) => (
                        <li
                          key={dup.id}
                          className="flex flex-wrap items-center justify-between gap-2 bg-white/80 px-2.5 py-1.5 border border-amber-200"
                        >
                          <div className="min-w-0">
                            <span className="font-bold text-charcoal">{dup.name}</span>
                            {dup.tax_id && (
                              <span className="text-mid-grey ml-2">CIF: {dup.tax_id}</span>
                            )}
                            {dup.city && (
                              <span className="text-mid-grey ml-2">· {dup.city}</span>
                            )}
                            <span className="block text-[11px] text-amber-800">{label}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleSelectCustomer(dup.id)}
                            className="px-2.5 py-1 bg-navy text-white text-[11px] font-bold uppercase hover:opacity-90 shrink-0"
                          >
                            Usar este cliente
                          </button>
                        </li>
                      ))}
                    </ul>
                    <p className="text-[11px] text-amber-800">
                      Si realmente es otro centro o empresa distinta, puedes continuar igualmente sin seleccionar ninguno.
                    </p>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  Persona de contacto
                </label>
                <input
                  type="text"
                  value={siteContactName}
                  onChange={(e) => setSiteContactName(e.target.value)}
                  className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal"
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  Teléfono en sitio
                </label>
                <input
                  type="tel"
                  inputMode="tel"
                  value={siteContactPhone}
                  onChange={(e) => setSiteContactPhone(e.target.value)}
                  className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  Dirección de intervención
                </label>
                <input
                  type="text"
                  value={siteAddress}
                  onChange={(e) => setSiteAddress(e.target.value)}
                  className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal"
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  Ciudad
                </label>
                <input
                  type="text"
                  value={siteCity}
                  onChange={(e) => setSiteCity(e.target.value)}
                  className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal"
                />
              </div>
            </div>

            <div className="pt-2 hidden sm:flex justify-end">
              <Button
                type="button"
                disabled={!customerId && !manualCustomerName.trim()}
                onClick={() => setStep(2)}
              >
                Siguiente <ArrowRight size={16} />
              </Button>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            {/* ── BLOQUE ESPECÍFICO: INSTALACIÓN / MONTAJE ───────────────── */}
            {taskType === 'installation' && (
              <>
                <div className="p-3 bg-petrol/10 border-l-4 border-petrol text-xs text-charcoal">
                  <strong>Solicitud de {instVocab.singular}:</strong> explica el contexto o
                  requisitos del trabajo y añade debajo los{' '}
                  {instVocab.productsLower} (con cantidad y Nº de serie si aplica). También
                  podrás completarlos o editarlos con el parte abierto.
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                    Solicitud de {instVocab.lowerSingular} / Contexto (opcional)
                  </label>
                  <textarea
                    rows={3}
                    value={problemDesc}
                    onChange={(e) => setProblemDesc(e.target.value)}
                    placeholder={`Indica detalles de la solicitud de ${instVocab.lowerSingular}, ubicación, horario, red, requisitos previos...`}
                    className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal"
                  />
                </div>

                {/* Productos y equipos a instalar/montar (unificado con Nº de Serie opcional) */}
                <div className="space-y-2 pt-2 border-t border-border">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-bold uppercase text-navy flex items-center gap-1.5">
                      <Package size={14} className="text-magenta" /> {instVocab.productsTitle}{' '}
                      (opcional)
                    </label>
                    <button
                      type="button"
                      onClick={addInstallationProductRow}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-navy text-white text-xs font-bold hover:bg-navy-dark"
                      aria-label="Añadir línea de producto"
                    >
                      <Plus size={14} /> Añadir producto
                    </button>
                  </div>

                  {renderProductRowsEditor(true)}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold uppercase text-mid-grey mb-1 flex items-center gap-1">
                      <FileUp size={13} className="text-magenta" /> Adjuntar {instVocab.orderDoc}
                    </label>
                    <label className="relative flex items-center justify-center gap-2 px-3 py-2.5 bg-bg-input border border-dashed border-navy/50 text-xs font-bold text-navy cursor-pointer hover:bg-navy/5 min-h-[46px]">
                      <FileUp size={15} />
                      <span className="truncate">
                        {orderFile ? orderFile.name : 'Subir PDF o imagen (máx. 10 MB)'}
                      </span>
                      <input
                        type="file"
                        accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                        onChange={handleOrderFileChange}
                        className="sr-only"
                      />
                    </label>
                    {orderFile && (
                      <button
                        type="button"
                        onClick={() => setOrderFile(null)}
                        className="text-[11px] font-bold text-danger mt-1 hover:underline"
                      >
                        Quitar archivo adjunto
                      </button>
                    )}
                  </div>

                  <div>
                    <label className="text-xs font-bold uppercase text-mid-grey mb-1 flex items-center gap-1">
                      <FileUp size={13} className="text-magenta" /> Documentos de Interés
                    </label>
                    <label className="relative flex items-center justify-center gap-2 px-3 py-2.5 bg-bg-input border border-dashed border-navy/50 text-xs font-bold text-navy cursor-pointer hover:bg-navy/5 min-h-[46px]">
                      <FileUp size={15} />
                      <span className="truncate">
                        {interestFiles.length > 0
                          ? `${interestFiles.length} documento(s) · Añadir más`
                          : 'Subir PDF o imágenes (máx. 10 MB)'}
                      </span>
                      <input
                        type="file"
                        accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                        multiple
                        aria-label="Documentos de Interés"
                        onChange={handleInterestFilesChange}
                        className="sr-only"
                      />
                    </label>
                    {interestFiles.length > 0 && (
                      <ul className="mt-1.5 space-y-1">
                        {interestFiles.map((f, idx) => (
                          <li
                            key={`${f.name}-${f.size}`}
                            className="flex items-center justify-between gap-2 text-[11px] text-charcoal bg-off-white px-2 py-1 border border-border rounded-xs"
                          >
                            <span className="truncate font-semibold">{f.name}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setInterestFiles((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="text-danger font-bold hover:underline flex-shrink-0"
                            >
                              Quitar
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </>
            )}

            {/* ── BLOQUE ESPECÍFICO: INCIDENCIA RMA ──────────────────────── */}
            {taskType === 'rma_incident' && (
              <>
                {customerEquipmentsPicker}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                      Equipo / Modelo
                    </label>
                    <input
                      type="text"
                      value={equipmentRef}
                      onChange={(e) => setEquipmentRef(e.target.value)}
                      placeholder="Ej. Impresora Ricoh IM C3000"
                      className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                      Nº de Serie
                    </label>
                    <SerialNumberAutocomplete
                      value={equipmentSn}
                      onChange={setEquipmentSn}
                      equipments={equipments}
                      customerId={customerId || null}
                      onSelectEquipment={(eq) => {
                        setEquipmentSn(eq.serial_number);
                        if (eq.model && eq.model !== 'Equipo sin modelo') {
                          setEquipmentRef(eq.model);
                        }
                      }}
                      placeholder="Opcional (escribe para buscar existentes)"
                      hideVariationWarning
                    />
                  </div>
                </div>

                <SerialZeroVariationNotice
                  equipments={equipments}
                  value={equipmentSn}
                  customerId={customerId || null}
                  onSelectEquipment={(eq) => {
                    setEquipmentSn(eq.serial_number);
                    if (eq.model && eq.model !== 'Equipo sin modelo') {
                      setEquipmentRef(eq.model);
                    }
                  }}
                />

                {serialHistoryBanner}

                <div>
                  <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                    Descripción del problema *
                  </label>
                  <textarea
                    rows={4}
                    required
                    value={problemDesc}
                    onChange={(e) => setProblemDesc(e.target.value)}
                    placeholder="Describe síntomas, código de error o instrucciones previas..."
                    className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal"
                  />
                </div>
              </>
            )}

            {/* ── BLOQUE ESPECÍFICO: INCIDENCIA CXC ──────────────────────── */}
            {taskType === 'cxc_incident' && (
              <>
                <div className="p-3 bg-magenta/10 border-l-4 border-magenta text-xs text-charcoal">
                  <strong>Incidencia CXC:</strong>{' '}
                  {isExternalMachine
                    ? 'Al tratarse de una máquina externa, no es obligatorio indicar Nº de serie ni copias al cerrar el parte.'
                    : 'El nº de serie es opcional al crear la incidencia, pero será obligatorio en la ficha para poder cerrarla. Se recomienda añadir también el nº de copias.'}
                </div>

                <label
                  htmlFor="new-cxc-external-machine"
                  className={`flex items-start gap-2.5 p-3 border rounded-xs cursor-pointer transition-colors ${
                    isExternalMachine
                      ? 'bg-petrol/[0.06] border-petrol/40'
                      : 'bg-off-white/70 border-border hover:border-navy/40'
                  }`}
                >
                  <input
                    id="new-cxc-external-machine"
                    type="checkbox"
                    checked={isExternalMachine}
                    onChange={(e) => setIsExternalMachine(e.target.checked)}
                    className="mt-0.5 accent-navy w-4 h-4 cursor-pointer"
                  />
                  <span className="text-xs leading-snug">
                    <strong className="text-charcoal block">Máquina externa</strong>
                    <span className="text-[11px] text-mid-grey">
                      Si se marca, no será obligatorio indicar el Nº de Serie ni las copias.
                    </span>
                  </span>
                </label>

                {customerEquipmentsPicker}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                      Equipo / Modelo
                    </label>
                    <input
                      type="text"
                      value={equipmentRef}
                      onChange={(e) => setEquipmentRef(e.target.value)}
                      placeholder="Ej. Ricoh IM C3000"
                      className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                      {isExternalMachine
                        ? 'Nº de Serie (opcional · máquina externa)'
                        : 'Nº de Serie (obligatorio al cerrar)'}
                    </label>
                    {isExternalMachine ? (
                      <input
                        type="text"
                        value={equipmentSn}
                        onChange={(e) => setEquipmentSn(e.target.value)}
                        placeholder="Opcional (máquina externa)"
                        className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal"
                      />
                    ) : (
                      <SerialNumberAutocomplete
                        value={equipmentSn}
                        onChange={setEquipmentSn}
                        equipments={equipments}
                        customerId={customerId || null}
                        onSelectEquipment={(eq) => {
                          setEquipmentSn(eq.serial_number);
                          if (eq.model && eq.model !== 'Equipo sin modelo') {
                            setEquipmentRef(eq.model);
                          }
                        }}
                        placeholder="Ej. 08000404100 (opcional al crear)"
                        hideVariationWarning
                      />
                    )}
                  </div>
                </div>

                {!isExternalMachine && (
                  <SerialZeroVariationNotice
                    equipments={equipments}
                    value={equipmentSn}
                    customerId={customerId || null}
                    onSelectEquipment={(eq) => {
                      setEquipmentSn(eq.serial_number);
                      if (eq.model && eq.model !== 'Equipo sin modelo') {
                        setEquipmentRef(eq.model);
                      }
                    }}
                  />
                )}

                {serialHistoryBanner}

                <div className="space-y-1.5">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                        Nº Copias B/N actuales
                      </label>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        value={meterBw}
                        onChange={(e) => setMeterBw(e.target.value)}
                        placeholder="Ej. 45200"
                        className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                        Nº Copias Color actuales
                      </label>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        value={meterColor}
                        onChange={(e) => setMeterColor(e.target.value)}
                        placeholder="Ej. 18400"
                        className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal tabular-nums"
                      />
                    </div>
                  </div>
                  {!isExternalMachine && (
                    <CxcMeterValidationBanner
                      validation={cxcMeterValidation}
                      onApplySuggestion={(field, val) => {
                        if (field === 'bw') setMeterBw(String(val));
                        else setMeterColor(String(val));
                      }}
                    />
                  )}
                  {!isExternalMachine && (
                    <p className="text-[11px] text-mid-grey">
                      Se recomienda añadir el nº de copias (B/N o Color).
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                    Descripción de la incidencia CXC *
                  </label>
                  <textarea
                    rows={3}
                    required
                    value={problemDesc}
                    onChange={(e) => setProblemDesc(e.target.value)}
                    placeholder="Describe la incidencia CXC detectada..."
                    className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal"
                  />
                </div>
              </>
            )}

            {/* ── BLOQUE ESPECÍFICO: INCIDENCIA MOBILIARIO (PROJECT) ───────── */}
            {taskType === 'project_incident' && (
              <>
                <div className="p-3 bg-amber-500/10 border-l-4 border-amber-600 text-xs text-charcoal">
                  <strong>Incidencia de mobiliario (Project):</strong> detalla los artículos
                  afectados y explica qué ha ocurrido (golpes, herrajes, piezas dañadas o
                  reposición). Podrás adjuntar fotos y piezas en la ficha del parte.
                </div>

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-bold uppercase text-navy flex items-center gap-1.5">
                      <Package size={14} className="text-magenta" /> Mobiliario / Productos
                      afectados (opcional)
                    </label>
                    <button
                      type="button"
                      onClick={addInstallationProductRow}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-navy text-white text-xs font-bold hover:bg-navy-dark"
                      aria-label="Añadir artículo de mobiliario"
                    >
                      <Plus size={14} /> Añadir artículo
                    </button>
                  </div>
                  {renderProductRowsEditor(false)}
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                    Pedido / Albarán de origen (opcional)
                  </label>
                  <input
                    type="text"
                    value={crmDeliveryNote}
                    onChange={(e) => setCrmDeliveryNote(e.target.value)}
                    placeholder="Ej. PED-2026-0142 o Nº de Albarán"
                    className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                    Descripción de la incidencia *
                  </label>
                  <textarea
                    rows={4}
                    required
                    value={problemDesc}
                    onChange={(e) => setProblemDesc(e.target.value)}
                    placeholder="Describe los desperfectos, piezas faltantes, medidas o actuaciones necesarias..."
                    className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal"
                  />
                </div>
              </>
            )}

            {/* ── BLOQUE ESPECÍFICO: TAREA GENERAL ───────────────────────── */}
            {taskType === 'task' && (
              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  Añadir tarea / Descripción *
                </label>
                <textarea
                  rows={4}
                  required
                  value={problemDesc}
                  onChange={(e) => setProblemDesc(e.target.value)}
                  placeholder="Describe la tarea a realizar para que el técnico pueda informar de su avance hasta finalizar..."
                  className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-bold uppercase text-mid-grey mb-2">
                Prioridad
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(Object.keys(TASK_PRIORITY_META) as TaskPriority[]).map((p) => {
                  const meta = TASK_PRIORITY_META[p];
                  const active = priority === p;
                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPriority(p)}
                      className={`py-2.5 px-3 border text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 min-h-[44px] ${
                        active
                          ? 'border-navy bg-navy text-white'
                          : 'border-border bg-white text-dark-grey'
                      }`}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: meta.dotColor }}
                      />
                      {meta.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-2 hidden sm:flex justify-between">
              <Button type="button" variant="secondary" onClick={() => setStep(1)}>
                <ArrowLeft size={16} /> Atrás
              </Button>
              <Button
                type="button"
                disabled={!step2Valid}
                onClick={() => {
                  setError(null);
                  setStep(3);
                }}
              >
                Siguiente <ArrowRight size={16} />
              </Button>
            </div>
          </>
        )}

        {step === 3 && (
          <>
            {isTechnician ? (
              <div className="p-4 bg-navy/5 border-l-4 border-navy flex items-start gap-3">
                <UserCheck size={20} className="text-navy flex-shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold uppercase text-navy">
                    Asignación automática
                  </p>
                  <p className="text-sm text-charcoal mt-0.5">
                    Esta tarea se asignará automáticamente a{' '}
                    <strong>{profile.full_name}</strong> con estado <strong>Pendiente</strong>.
                  </p>
                </div>
              </div>
            ) : singleTechnician ? (
              <div className="p-4 bg-navy/5 border-l-4 border-navy flex items-start gap-3">
                <UserCheck size={20} className="text-navy flex-shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold uppercase text-navy">
                    Asignación automática (único técnico activo)
                  </p>
                  <p className="text-sm text-charcoal mt-0.5">
                    Al haber un único técnico activo en la aplicación, este parte se asignará
                    automáticamente a <strong>{singleTechnician.full_name}</strong> con estado{' '}
                    <strong>Pendiente</strong>.
                  </p>
                </div>
              </div>
            ) : technicians.length === 0 ? (
              <div className="p-4 bg-danger/10 border-l-4 border-danger text-sm text-charcoal space-y-1">
                <p className="font-bold text-danger uppercase text-xs">
                  No hay técnicos activos en {DEPARTMENT_META[effectiveDepartment].label}
                </p>
                <p>
                  Toda tarea de <strong>{DEPARTMENT_META[effectiveDepartment].label}</strong> debe quedar
                  asignada a un técnico activo del mismo departamento. Da de alta o activa uno en
                  Usuarios y Roles antes de crear el parte.
                </p>
              </div>
            ) : (
              <div>
                <label
                  htmlFor="new-task-assignee"
                  className="block text-xs font-bold uppercase text-mid-grey mb-1"
                >
                  Asignar a Técnico *
                </label>
                <select
                  id="new-task-assignee"
                  required
                  aria-required="true"
                  value={assignedTo}
                  onChange={(e) => {
                    setAssignedTo(e.target.value);
                    if (error) setError(null);
                  }}
                  className="w-full px-3 py-3 bg-bg-input border border-border text-charcoal"
                >
                  <option value="" disabled>
                    Selecciona un técnico...
                  </option>
                  {technicians.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.full_name} {t.phone ? `· ${t.phone}` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {!isTechnician && (
              <div className="space-y-3">
                {taskType === 'installation' ? (
                  <div className="p-3.5 bg-off-white/70 border border-border rounded-sm">
                    <InstallationMultiDatePicker
                      value={suggestedInstallationDates}
                      onChange={setSuggestedInstallationDates}
                      timeValue={suggestedInstallationTime}
                      onTimeChange={setSuggestedInstallationTime}
                      label={`Fechas sugeridas de ${instVocab.lowerSingular} (opcional)`}
                      helperText="Propón una o varias fechas orientativas (seguidas o salteadas) y, si lo deseas, una hora aproximada. Aparecerán en el Calendario hasta confirmar las fechas acordadas."
                    />
                  </div>
                ) : (
                  <div className="flex flex-col max-w-sm">
                    <label
                      htmlFor="new-task-target-date"
                      className="text-xs font-bold uppercase text-mid-grey mb-1.5 leading-tight"
                    >
                      Fecha límite / Objetivo (opcional)
                    </label>
                    <input
                      id="new-task-target-date"
                      type="date"
                      value={targetDate}
                      onChange={(e) => setTargetDate(e.target.value)}
                      className="w-full h-[46px] px-3 py-2 bg-bg-input border border-border text-charcoal"
                    />
                    <p className="text-[11px] text-mid-grey mt-1">
                      Aparecerá en el calendario y activará los avisos de vencimiento.
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* Resumen */}
            <div className="p-4 bg-off-white border-l-4 border-navy rounded-r-sm space-y-3">
              <p className="text-xs font-extrabold uppercase tracking-wider text-navy border-b border-border/70 pb-2">
                Resumen de la tarea
              </p>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-2.5 text-sm">
                <div>
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-mid-grey">
                    Departamento
                  </dt>
                  <dd className="text-xs sm:text-sm font-semibold text-charcoal mt-0.5">
                    {DEPARTMENT_META[effectiveDepartment].label}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-mid-grey">
                    Tipo
                  </dt>
                  <dd className="text-xs sm:text-sm font-semibold text-charcoal mt-0.5">
                    {resolvedTaskTypeLabel}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-mid-grey">
                    Cliente
                  </dt>
                  <dd className="text-xs sm:text-sm font-semibold text-charcoal mt-0.5 break-words">
                    {displayCustomerName}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-mid-grey">
                    Prioridad
                  </dt>
                  <dd className="text-xs sm:text-sm font-semibold text-charcoal mt-0.5">
                    {TASK_PRIORITY_META[priority].label}
                  </dd>
                </div>

                {taskType !== 'task' && (
                  <div className="sm:col-span-2">
                    <dt className="text-[10px] font-bold uppercase tracking-wider text-mid-grey">
                      Equipo
                    </dt>
                    <dd className="text-xs sm:text-sm font-semibold text-charcoal mt-0.5 break-words">
                      {equipmentRef || 'No especificado'}
                      {equipmentSn ? ` (S/N: ${equipmentSn})` : ''}
                    </dd>
                  </div>
                )}

                {taskType === 'installation' && (
                  <>
                    <div className="sm:col-span-2">
                      <dt className="text-[10px] font-bold uppercase tracking-wider text-mid-grey">
                        Solicitud / Alcance
                      </dt>
                      <dd className="text-xs sm:text-sm font-semibold text-charcoal mt-0.5 break-words">
                        {problemDesc.trim() || 'No especificada (opcional)'}
                      </dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="text-[10px] font-bold uppercase tracking-wider text-mid-grey">
                        Fechas sugeridas
                      </dt>
                      <dd className="text-xs sm:text-sm font-semibold text-charcoal mt-0.5 break-words">
                        {!isTechnician && suggestedInstallationDates.length > 0
                          ? `${formatInstallationDatesSummary(
                              suggestedInstallationDates,
                              'full',
                              suggestedInstallationTime
                            )} (pendiente de confirmar con cliente)`
                          : !isTechnician && normalizeOptionalTime(suggestedInstallationTime)
                          ? `Hora prevista ${normalizeOptionalTime(suggestedInstallationTime)} (fecha pendiente de acordar)`
                          : 'Pendiente de acordar dentro del parte'}
                      </dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="text-[10px] font-bold uppercase tracking-wider text-mid-grey">
                        {instVocab.productsTitle}
                      </dt>
                      <dd className="text-xs sm:text-sm font-semibold text-charcoal mt-0.5 break-words">
                        {normalizedInstallationProducts.length > 0
                          ? normalizedInstallationProducts
                              .map(
                                (p) =>
                                  `${p.name} (x${p.qty}${
                                    p.serial_number ? ` · S/N ${p.serial_number}` : ''
                                  })`
                              )
                              .join(', ')
                          : 'Sin productos especificados'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-bold uppercase tracking-wider text-mid-grey">
                        Pedido adjunto
                      </dt>
                      <dd className="text-xs sm:text-sm font-semibold text-charcoal mt-0.5 break-words">
                        {orderFile ? orderFile.name : 'Sin adjuntar'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-bold uppercase tracking-wider text-mid-grey">
                        Documentos de interés
                      </dt>
                      <dd className="text-xs sm:text-sm font-semibold text-charcoal mt-0.5 break-words">
                        {interestFiles.length > 0
                          ? interestFiles.map((f) => f.name).join(', ')
                          : 'Sin adjuntar'}
                      </dd>
                    </div>
                  </>
                )}

                {taskType === 'cxc_incident' && (
                  <>
                    <div>
                      <dt className="text-[10px] font-bold uppercase tracking-wider text-mid-grey">
                        Máquina externa
                      </dt>
                      <dd className="text-xs sm:text-sm font-semibold text-charcoal mt-0.5">
                        {isExternalMachine ? 'Sí (S/N y copias opcionales)' : 'No'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[10px] font-bold uppercase tracking-wider text-mid-grey">
                        Copias actuales
                      </dt>
                      <dd className="text-xs sm:text-sm font-semibold text-charcoal mt-0.5 tabular-nums">
                        B/N {meterBw || '—'} · Color {meterColor || '—'}
                      </dd>
                    </div>
                  </>
                )}

                {!isTechnician && taskType !== 'installation' && targetDate && (
                  <div>
                    <dt className="text-[10px] font-bold uppercase tracking-wider text-mid-grey">
                      Fecha límite / Objetivo
                    </dt>
                    <dd className="text-xs sm:text-sm font-semibold text-charcoal mt-0.5 tabular-nums">
                      {formatDateOnlyEs(dateInputToIso(targetDate), 'full')}
                    </dd>
                  </div>
                )}

                <div className="sm:col-span-2 pt-2 border-t border-border/60">
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-mid-grey">
                    Asignado a
                  </dt>
                  <dd className="text-xs sm:text-sm font-semibold text-charcoal mt-1 flex items-center gap-2">
                    <UserAvatar
                      name={selectedTech?.full_name}
                      unassigned={!selectedTech}
                      size="xs"
                    />
                    <span>
                      {selectedTech?.full_name || 'Pendiente de seleccionar (obligatorio)'}
                    </span>
                  </dd>
                </div>
              </dl>
            </div>

            <div className="pt-2 hidden sm:flex justify-between gap-3">
              <Button type="button" variant="secondary" onClick={() => setStep(2)}>
                <ArrowLeft size={16} /> Atrás
              </Button>
              <Button
                type="button"
                variant="accent"
                isLoading={submitting}
                disabled={!isTechnician && technicians.length === 0}
                onClick={handleSubmit}
              >
                <Check size={16} /> Crear Tarea
              </Button>
            </div>
          </>
        )}

        {error && (
          <p
            role="alert"
            className="text-xs font-semibold text-danger bg-danger/10 p-3 border-l-4 border-danger"
          >
            {error}
          </p>
        )}
      </div>

      {/* Barra inferior fija contextual en Smartphone */}
      <div
        className="sm:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-xs border-t border-border shadow-nav px-3 pt-2.5 flex items-center gap-2.5"
        style={{ paddingBottom: 'max(0.625rem, var(--safe-bottom))' }}
      >
        {step === 1 && (
          <>
            <Link
              href="/tasks"
              className="px-4 py-2.5 rounded-lg border border-border bg-off-white text-dark-grey text-xs font-bold inline-flex items-center justify-center min-h-[44px]"
            >
              Cancelar
            </Link>
            <Button
              type="button"
              disabled={!customerId && !manualCustomerName.trim()}
              onClick={() => setStep(2)}
              className="flex-1 !min-h-[44px] rounded-lg"
            >
              Siguiente <ArrowRight size={16} />
            </Button>
          </>
        )}

        {step === 2 && (
          <>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setStep(1)}
              className="!min-h-[44px] rounded-lg"
            >
              <ArrowLeft size={16} /> Atrás
            </Button>
            <Button
              type="button"
              disabled={!step2Valid}
              onClick={() => {
                setError(null);
                setStep(3);
              }}
              className="flex-1 !min-h-[44px] rounded-lg"
            >
              Siguiente <ArrowRight size={16} />
            </Button>
          </>
        )}

        {step === 3 && (
          <>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setStep(2)}
              className="!min-h-[44px] rounded-lg"
            >
              <ArrowLeft size={16} /> Atrás
            </Button>
            <Button
              type="button"
              variant="accent"
              isLoading={submitting}
              disabled={!isTechnician && technicians.length === 0}
              onClick={handleSubmit}
              className="flex-1 !min-h-[44px] rounded-lg"
            >
              <Check size={16} /> Crear Tarea
            </Button>
          </>
        )}
      </div>

      {showSerialHistoryModal && serialKey.length >= 4 && (
        <EquipmentHistoryModal
          serial={equipmentSn}
          viewer={profile}
          initialTasks={serialHistorySummary?.tasks}
          onClose={() => setShowSerialHistoryModal(false)}
        />
      )}

      <ConfirmModal {...discardModalProps} />
    </div>
  );
}
