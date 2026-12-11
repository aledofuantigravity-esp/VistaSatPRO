'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ClipboardCheck,
  FileUp,
  Layers,
  Lock,
  Package,
  PackagePlus,
  Plus,
  Trash2,
  UserCheck,
  Wrench,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { InstallationMultiDatePicker } from '@/components/ui/InstallationMultiDatePicker';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { useAuth } from '@/hooks/useAuth';
import {
  createCustomer,
  createTask,
  ensurePartsCatalogItems,
  listCustomers,
  listPartsCatalog,
  listProfiles,
  uploadTaskAttachment,
} from '@/lib/data-service';
import {
  DEPARTMENT_META,
  DEPARTMENT_ORDER,
  resolveDepartment,
} from '@/lib/departments';
import {
  getInstallationVocabulary,
  getTaskTypeDescription,
  getTaskTypeLabel,
  isTaskTypeAllowedForDepartment,
} from '@/lib/task-type-labels';
import { formatInstallationDatesSummary } from '@/lib/installation-dates';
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
  type InstallationProductItem,
  type MaterialItem,
  type PartCatalogItem,
  type Profile,
  type TaskPriority,
  type TaskType,
} from '@/types/database';

interface DraftPieceRow {
  id: string;
  name: string;
  ref: string;
  qty: string;
}

interface DraftInstallationProductRow {
  id: string;
  name: string;
  qty: string;
}

export default function NewTaskPage() {
  return <NewTaskContent />;
}

const TASK_TYPE_ORDER: TaskType[] = [
  'installation',
  'rma_incident',
  'cxc_incident',
  'task',
];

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
  const [problemDesc, setProblemDesc] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');

  // Instalación
  const [installationProducts, setInstallationProducts] = useState<
    DraftInstallationProductRow[]
  >([{ id: 'inst-prod-1', name: '', qty: '1' }]);
  const [orderFile, setOrderFile] = useState<File | null>(null);
  const [interestFiles, setInterestFiles] = useState<File[]>([]);

  // Incidencia CXC (copias y piezas con botón +)
  const [isExternalMachine, setIsExternalMachine] = useState(false);
  const [meterBw, setMeterBw] = useState('');
  const [meterColor, setMeterColor] = useState('');
  const [cxcPieces, setCxcPieces] = useState<DraftPieceRow[]>([
    { id: 'piece-1', name: '', ref: '', qty: '1' },
  ]);
  const [crmDeliveryNote, setCrmDeliveryNote] = useState('');

  // Paso 3: Asignación
  const [assignedTo, setAssignedTo] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [suggestedInstallationDates, setSuggestedInstallationDates] = useState<string[]>([]);
  const [suggestedInstallationTime, setSuggestedInstallationTime] = useState('');

  const cachedParts = useAppCache((s) => s.partsCatalog);
  const partsLoadedAt = useAppCache((s) => s.partsLoadedAt);
  const [activeCatalogRowKey, setActiveCatalogRowKey] = useState<string | null>(null);

  const isTechnician = profile?.role === 'technician';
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
    if (!query.trim()) return deptCatalogParts.slice(0, 6);
    const q = query.trim().toLowerCase();
    return deptCatalogParts
      .filter((p) =>
        [p.name, p.ref, p.category].filter(Boolean).join(' ').toLowerCase().includes(q)
      )
      .slice(0, 6);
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
      setTaskType('installation');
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
    const [custs, profs] = await Promise.all([
      listCustomers(),
      profile?.role === 'technician' ? Promise.resolve([]) : listProfiles({ force: true }),
    ]);
    const activeCusts = custs.filter((c) => c.is_active);
    const activeTechs = profs.filter((p) => p.role === 'technician' && p.is_active);
    setCustomers(activeCusts);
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

  if (!profile) return null;

  const handleSelectCustomer = (id: string) => {
    setCustomerId(id);
    if (!id) return;
    const c = customers.find((item) => item.id === id);
    if (c) {
      setSiteContactName(c.contact_name || '');
      setSiteContactPhone(c.contact_phone || '');
      setSiteAddress(c.address || '');
      setSiteCity(c.city || '');
    }
  };

  const addCxcPieceRow = () => {
    setCxcPieces((prev) => [
      ...prev,
      { id: `piece-${Date.now()}-${prev.length + 1}`, name: '', ref: '', qty: '1' },
    ]);
  };

  const updateCxcPieceRow = (id: string, field: keyof DraftPieceRow, value: string) => {
    setCxcPieces((prev) =>
      prev.map((row) => (row.id === id ? { ...row, [field]: value } : row))
    );
  };

  const removeCxcPieceRow = (id: string) => {
    setCxcPieces((prev) => (prev.length <= 1 ? prev : prev.filter((r) => r.id !== id)));
  };

  const addInstallationProductRow = () => {
    setInstallationProducts((prev) => [
      ...prev,
      { id: `inst-prod-${Date.now()}-${prev.length + 1}`, name: '', qty: '1' },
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
        return [{ id: prev[0]?.id || 'inst-prod-1', name: '', qty: '1' }];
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

  const normalizedMaterials: MaterialItem[] = cxcPieces
    .filter((r) => r.name.trim().length > 0)
    .map((r) => ({
      id: r.id,
      name: r.name.trim(),
      ref: r.ref.trim() || undefined,
      qty: Math.max(1, parseInt(r.qty, 10) || 1),
    }));

  const normalizedInstallationProducts: InstallationProductItem[] = installationProducts
    .filter((r) => r.name.trim().length > 0)
    .map((r) => ({
      id: r.id,
      name: r.name.trim(),
      qty: Math.max(1, parseInt(r.qty, 10) || 1),
    }));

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

      const created = await createTask(
        {
          task_type: taskType,
          department: effectiveDepartment,
          customer_id: resolvedCustomerId,
          site_contact_name: siteContactName || undefined,
          site_contact_phone: siteContactPhone || undefined,
          site_address: siteAddress || undefined,
          site_city: siteCity || undefined,
          equipment_ref: taskType === 'task' ? undefined : equipmentRef || undefined,
          equipment_sn: taskType === 'task' ? undefined : equipmentSn.trim() || undefined,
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
          materials_used: taskType === 'cxc_incident' ? normalizedMaterials : undefined,
          crm_delivery_note:
            taskType === 'cxc_incident' && normalizedMaterials.length > 0
              ? crmDeliveryNote.trim() || null
              : undefined,
          installation_products:
            taskType === 'installation' ? normalizedInstallationProducts : undefined,
        },
        profile
      );

      // Registrar automáticamente en Catálogo de Productos / Servicios los elementos escritos manualmente
      if (taskType === 'installation' && normalizedInstallationProducts.length > 0) {
        await ensurePartsCatalogItems(
          normalizedInstallationProducts.map((p) => ({ name: p.name })),
          { department: effectiveDepartment, createdBy: profile.id }
        );
      } else if (taskType === 'cxc_incident' && normalizedMaterials.length > 0) {
        await ensurePartsCatalogItems(
          normalizedMaterials.map((m) => ({ name: m.name, ref: m.ref })),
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
      case 'task':
        return <ClipboardCheck size={18} />;
      default:
        return <Wrench size={18} />;
    }
  };

  return (
    <div className="p-4 sm:p-6 max-w-2xl mx-auto space-y-5">
      <div className="flex items-center gap-3">
        <Link href="/tasks" className="p-2 bg-white border border-border text-navy">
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
                {TASK_TYPE_ORDER.map((tType) => {
                  const allowed = isTaskTypeAllowedForDepartment(
                    tType,
                    effectiveDepartment
                  );
                  const active = taskType === tType && allowed;
                  const typeLabel = getTaskTypeLabel(tType, effectiveDepartment);
                  const typeDesc = getTaskTypeDescription(tType, effectiveDepartment);
                  return (
                    <button
                      key={tType}
                      type="button"
                      disabled={!allowed}
                      onClick={() => {
                        if (allowed) {
                          setTaskType(tType);
                          if (tType !== 'cxc_incident') {
                            setIsExternalMachine(false);
                          }
                        }
                      }}
                      className={`p-3 border-2 text-left transition-all rounded-sm flex items-start gap-2.5 ${
                        !allowed
                          ? 'opacity-45 bg-off-white/40 border-border/60 cursor-not-allowed'
                          : active
                          ? 'border-magenta bg-navy/5'
                          : 'border-border bg-off-white/60 hover:border-navy/40'
                      }`}
                    >
                      <span
                        className={`p-2 rounded-sm flex-shrink-0 ${
                          !allowed
                            ? 'bg-off-white text-mid-grey border border-border/60'
                            : active
                            ? 'bg-navy text-white'
                            : 'bg-white text-navy border border-border'
                        }`}
                      >
                        {!allowed ? <Lock size={16} /> : getTypeIcon(tType)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <p
                            className={`text-sm font-bold ${
                              !allowed ? 'text-mid-grey' : 'text-charcoal'
                            }`}
                          >
                            {typeLabel}
                          </p>
                          {!allowed && (
                            <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase bg-border/60 text-dark-grey rounded-xs flex-shrink-0">
                              Solo Tech
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-mid-grey leading-snug mt-0.5">
                          {!allowed
                            ? 'No disponible en Project (solo Montajes y Tareas).'
                            : typeDesc}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-2 border-t border-border">
              <label className="block text-sm font-bold text-charcoal mb-1.5">
                Cliente existente (opcional)
              </label>
              <select
                value={customerId}
                onChange={(e) => handleSelectCustomer(e.target.value)}
                className="w-full px-3 py-3 bg-bg-input border border-border text-charcoal"
              >
                <option value="">
                  — Sin seleccionar (crear nuevo cliente manualmente) —
                </option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.city ? `(${c.city})` : ''}
                  </option>
                ))}
              </select>
            </div>

            {!customerId && (
              <div className="p-3.5 bg-navy/5 border-l-4 border-magenta space-y-3">
                <p className="text-xs font-bold uppercase text-navy">
                  Datos del nuevo cliente (se dará de alta automáticamente)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                      Nombre / Razón social *
                    </label>
                    <input
                      type="text"
                      value={manualCustomerName}
                      onChange={(e) => setManualCustomerName(e.target.value)}
                      placeholder="Ej. Farmacia Central S.L."
                      className="w-full px-3 py-2.5 bg-white border border-border text-charcoal"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                      CIF / NIF
                    </label>
                    <input
                      type="text"
                      value={manualTaxId}
                      onChange={(e) => setManualTaxId(e.target.value)}
                      placeholder="Opcional"
                      className="w-full px-3 py-2.5 bg-white border border-border text-charcoal"
                    />
                  </div>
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
                            onClick={() => {
                              handleSelectCustomer(dup.id);
                              setManualCustomerName('');
                              setManualTaxId('');
                            }}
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

            <div className="pt-2 flex justify-end">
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
                  <strong>Solicitud de {instVocab.singular}:</strong> Adjunta el{' '}
                  {instVocab.orderDoc.toLowerCase()} y los documentos de interés (PDF o
                  imágenes). La fecha acordada se fijará dentro del parte una vez creado.
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                      Equipo / Sistema ({instVocab.lowerSingular})
                    </label>
                    <input
                      type="text"
                      value={equipmentRef}
                      onChange={(e) => setEquipmentRef(e.target.value)}
                      placeholder="Ej. Ricoh IM C3500 + Finisher"
                      className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                      Nº de Serie (si disponible)
                    </label>
                    <input
                      type="text"
                      value={equipmentSn}
                      onChange={(e) => setEquipmentSn(e.target.value)}
                      placeholder="Opcional"
                      className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                    Solicitud de {instVocab.lowerSingular} / Alcance (opcional)
                  </label>
                  <textarea
                    rows={3}
                    value={problemDesc}
                    onChange={(e) => setProblemDesc(e.target.value)}
                    placeholder={`Indica detalles de la solicitud de ${instVocab.lowerSingular}, ubicación, red, requisitos (opcional)...`}
                    className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal"
                  />
                </div>

                {/* Productos a instalar/montar */}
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

                  <div className="space-y-2">
                    {installationProducts.map((row, idx) => {
                      const rowKey = `inst-${row.id}`;
                      const rowSuggestions = getCatalogSuggestions(row.name);
                      const showDropdown =
                        activeCatalogRowKey === rowKey && rowSuggestions.length > 0;
                      return (
                        <div key={row.id} className="grid grid-cols-12 gap-2 items-center">
                          <div className="col-span-7 sm:col-span-8 relative">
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
                              placeholder={`Producto ${idx + 1} (escribe o elige del catálogo)`}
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
                          <input
                            type="number"
                            min={1}
                            value={row.qty}
                            onChange={(e) =>
                              updateInstallationProductRow(row.id, 'qty', e.target.value)
                            }
                            aria-label={`Cantidad del producto ${idx + 1}`}
                            className="col-span-3 sm:col-span-2 px-2 py-2 bg-bg-input border border-border text-xs text-center text-charcoal"
                          />
                          <div className="col-span-2 flex items-center gap-1">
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
                            {(installationProducts.length > 1 || row.name.trim().length > 0) && (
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
                    <input
                      type="text"
                      value={equipmentSn}
                      onChange={(e) => setEquipmentSn(e.target.value)}
                      placeholder="Opcional"
                      className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal"
                    />
                  </div>
                </div>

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
                    <input
                      type="text"
                      value={equipmentSn}
                      onChange={(e) => setEquipmentSn(e.target.value)}
                      placeholder={
                        isExternalMachine
                          ? 'Opcional (máquina externa)'
                          : 'Ej. SN-CXC-90412 (opcional al crear)'
                      }
                      className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                        Nº Copias B/N actuales
                      </label>
                      <input
                        type="number"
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
                        min={0}
                        value={meterColor}
                        onChange={(e) => setMeterColor(e.target.value)}
                        placeholder="Ej. 18400"
                        className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal tabular-nums"
                      />
                    </div>
                  </div>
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

                {/* Piezas dinámicas con botón + */}
                <div className="space-y-2 pt-2 border-t border-border">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold uppercase text-navy">
                      Piezas a utilizar (opcional)
                    </label>
                    <button
                      type="button"
                      onClick={addCxcPieceRow}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-navy text-white text-xs font-bold hover:bg-navy-dark"
                      aria-label="Añadir fila de pieza"
                    >
                      <Plus size={14} /> Añadir pieza
                    </button>
                  </div>

                  <div className="space-y-2">
                    {cxcPieces.map((row, idx) => {
                      const rowKey = `cxc-${row.id}`;
                      const rowSuggestions = getCatalogSuggestions(row.name);
                      const showDropdown =
                        activeCatalogRowKey === rowKey && rowSuggestions.length > 0;
                      return (
                        <div key={row.id} className="grid grid-cols-12 gap-2 items-center">
                          <div className="col-span-6 relative">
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
                                updateCxcPieceRow(row.id, 'name', e.target.value);
                                setActiveCatalogRowKey(rowKey);
                              }}
                              placeholder={`Pieza ${idx + 1} (catálogo)`}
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
                                      setCxcPieces((prev) =>
                                        prev.map((r) =>
                                          r.id === row.id
                                            ? { ...r, name: part.name, ref: part.ref || r.ref }
                                            : r
                                        )
                                      );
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
                          <input
                            type="text"
                            value={row.ref}
                            onChange={(e) => updateCxcPieceRow(row.id, 'ref', e.target.value)}
                            placeholder="Ref."
                            className="col-span-3 px-2.5 py-2 bg-bg-input border border-border text-xs text-charcoal"
                          />
                          <input
                            type="number"
                            min={1}
                            value={row.qty}
                            onChange={(e) => updateCxcPieceRow(row.id, 'qty', e.target.value)}
                            className="col-span-2 px-2 py-2 bg-bg-input border border-border text-xs text-center text-charcoal"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              idx === cxcPieces.length - 1
                                ? addCxcPieceRow()
                                : removeCxcPieceRow(row.id)
                            }
                            className={`col-span-1 h-9 flex items-center justify-center ${
                              idx === cxcPieces.length - 1
                                ? 'bg-navy text-white hover:bg-navy-dark'
                                : 'border border-border text-mid-grey hover:text-danger'
                            }`}
                            aria-label={
                              idx === cxcPieces.length - 1 ? 'Añadir pieza' : 'Quitar pieza'
                            }
                          >
                            {idx === cxcPieces.length - 1 ? (
                              <Plus size={15} />
                            ) : (
                              <Trash2 size={14} />
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {normalizedMaterials.length > 0 && (
                    <div className="pt-2 border-t border-border/70">
                      <label
                        htmlFor="cxc-crm-delivery-note"
                        className="block text-xs font-bold uppercase text-mid-grey mb-1"
                      >
                        Nº de albarán de CRM (opcional)
                      </label>
                      <input
                        id="cxc-crm-delivery-note"
                        type="text"
                        value={crmDeliveryNote}
                        onChange={(e) => setCrmDeliveryNote(e.target.value)}
                        placeholder="Ej. ALB-CRM-2026-0045"
                        aria-label="Nº de albarán de CRM"
                        className="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
                      />
                    </div>
                  )}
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

            <div className="pt-2 flex justify-between">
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
                  Equipo y Roles antes de crear el parte.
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
                              .map((p) => `${p.name} (x${p.qty})`)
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
                    <div className="sm:col-span-2">
                      <dt className="text-[10px] font-bold uppercase tracking-wider text-mid-grey">
                        Piezas previstas
                      </dt>
                      <dd className="text-xs sm:text-sm font-semibold text-charcoal mt-0.5 break-words">
                        {normalizedMaterials.length > 0
                          ? normalizedMaterials.map((m) => `${m.name} (x${m.qty})`).join(', ')
                          : 'Ninguna añadida'}
                      </dd>
                    </div>
                    {normalizedMaterials.length > 0 && crmDeliveryNote.trim() && (
                      <div className="sm:col-span-2">
                        <dt className="text-[10px] font-bold uppercase tracking-wider text-mid-grey">
                          Nº de albarán de CRM
                        </dt>
                        <dd className="text-xs sm:text-sm font-semibold text-charcoal mt-0.5 tabular-nums">
                          {crmDeliveryNote.trim()}
                        </dd>
                      </div>
                    )}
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

            <div className="pt-2 flex justify-between gap-3">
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
    </div>
  );
}
