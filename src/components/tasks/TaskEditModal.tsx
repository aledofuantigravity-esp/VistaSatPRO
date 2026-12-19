'use client';

import { useEffect, useState } from 'react';
import { Pencil, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { CustomerCombobox } from '@/components/ui/CustomerCombobox';
import { InstallationMultiDatePicker } from '@/components/ui/InstallationMultiDatePicker';
import {
  SerialNumberAutocomplete,
  SerialZeroVariationNotice,
} from '@/components/tasks/SerialNumberAutocomplete';
import {
  ensureEquipmentFromTask,
  listCustomers,
  listEquipments,
  updateTaskFields,
} from '@/lib/data-service';
import {
  DEPARTMENT_META,
  DEPARTMENT_ORDER,
  resolveDepartment,
} from '@/lib/departments';
import {
  getEffectiveInstallationScheduledDates,
  getEffectiveInstallationSuggestedDates,
  normalizeDateKeys,
} from '@/lib/installation-dates';
import {
  getAllowedTaskTypesForDepartment,
  getInstallationVocabulary,
  getTaskTypeShortLabel,
  isTaskTypeAllowedForDepartment,
} from '@/lib/task-type-labels';
import {
  buildUnifiedTaskDatePatch,
  getUnifiedTaskDateInputValue,
  normalizeOptionalTime,
} from '@/lib/task-dates';
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
import { useAppCache } from '@/store/app-cache';
import {
  TASK_PRIORITY_META,
  type Customer,
  type Department,
  type Equipment,
  type Profile,
  type Task,
  type TaskPriority,
  type TaskType,
} from '@/types/database';

interface TaskEditModalProps {
  task: Task;
  taskType: TaskType;
  profile: Profile;
  isCoord: boolean;
  technicians?: Profile[];
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}

export function TaskEditModal({
  task,
  taskType,
  profile,
  isCoord,
  technicians = [],
  onClose,
  onSaved,
}: TaskEditModalProps) {
  const isAdmin = profile.role === 'admin';
  const cachedCustomers = useAppCache((s) => s.customers);
  const cachedEquipments = useAppCache((s) => s.equipments);
  const [customers, setCustomers] = useState<Customer[]>(() =>
    cachedCustomers.filter((c) => c.is_active)
  );
  const [equipments, setEquipments] = useState<Equipment[]>(cachedEquipments);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const [editDepartment, setEditDepartment] = useState<Department>(() =>
    resolveDepartment(task.department)
  );
  const [editTaskType, setEditTaskType] = useState<TaskType>(taskType);
  const [editAssignedTo, setEditAssignedTo] = useState(task.assigned_to || '');
  const [editCustomerId, setEditCustomerId] = useState(task.customer_id);
  const [editPriority, setEditPriority] = useState<TaskPriority>(task.priority);
  const [editEquipmentRef, setEditEquipmentRef] = useState(task.equipment_ref || '');
  const [editEquipmentSn, setEditEquipmentSn] = useState(task.equipment_sn || '');
  const [editExternalMachine, setEditExternalMachine] = useState(
    Boolean(task.is_external_machine)
  );
  const [editCrmDeliveryNote, setEditCrmDeliveryNote] = useState(
    task.crm_delivery_note || ''
  );
  const [editProblemDesc, setEditProblemDesc] = useState(task.problem_desc);
  const [editSiteContactName, setEditSiteContactName] = useState(
    task.site_contact_name || ''
  );
  const [editSiteContactPhone, setEditSiteContactPhone] = useState(
    task.site_contact_phone || ''
  );
  const [editSiteAddress, setEditSiteAddress] = useState(task.site_address || '');
  const [editSiteCity, setEditSiteCity] = useState(task.site_city || '');
  const [editTargetDate, setEditTargetDate] = useState(() =>
    getUnifiedTaskDateInputValue(task)
  );
  const [editScheduledDates, setEditScheduledDates] = useState<string[]>(() =>
    getEffectiveInstallationScheduledDates(task)
  );
  const [editSuggestedDates, setEditSuggestedDates] = useState<string[]>(() =>
    getEffectiveInstallationSuggestedDates(task)
  );
  const [editScheduledTime, setEditScheduledTime] = useState(
    () => normalizeOptionalTime(task.scheduled_time) || ''
  );

  // Cargar clientes y equipos bajo demanda al abrir el modal de edición
  useEffect(() => {
    let active = true;
    void listCustomers()
      .then((list) => {
        if (active) setCustomers(list.filter((c) => c.is_active));
      })
      .catch(() => undefined);
    if (editTaskType === 'cxc_incident' || editTaskType === 'rma_incident') {
      void listEquipments()
        .then((res) => {
          if (active) setEquipments(res.equipments);
        })
        .catch(() => undefined);
    }
    return () => {
      active = false;
    };
  }, [editTaskType]);

  const customerOptions =
    customers.length > 0
      ? customers
      : task.customer
      ? [task.customer]
      : [];

  const deptTechnicians = technicians.filter(
    (tech) => resolveDepartment(tech.department) === editDepartment
  );
  const instVocab = getInstallationVocabulary(editDepartment);

  const isDirty = (() => {
    if (savingEdit) return false;
    if (isAdmin && editDepartment !== resolveDepartment(task.department)) return true;
    if (editTaskType !== taskType) return true;
    if (isAdmin && editAssignedTo && editAssignedTo !== (task.assigned_to || '')) return true;
    if (editCustomerId !== task.customer_id) return true;
    if (editPriority !== task.priority) return true;
    if (editEquipmentRef.trim() !== (task.equipment_ref || '')) return true;
    if (editEquipmentSn.trim() !== (task.equipment_sn || '')) return true;
    if (
      editTaskType === 'cxc_incident' &&
      editExternalMachine !== Boolean(task.is_external_machine)
    ) {
      return true;
    }
    if (
      editTaskType === 'project_incident' &&
      editCrmDeliveryNote.trim() !== (task.crm_delivery_note || '')
    ) {
      return true;
    }
    if (editProblemDesc.trim() !== task.problem_desc) return true;
    if (editSiteContactName.trim() !== (task.site_contact_name || '')) return true;
    if (editSiteContactPhone.trim() !== (task.site_contact_phone || '')) return true;
    if (editSiteAddress.trim() !== (task.site_address || '')) return true;
    if (editSiteCity.trim() !== (task.site_city || '')) return true;
    if (isCoord) {
      if (editTaskType === 'installation') {
        const nextSched = normalizeDateKeys(editScheduledDates);
        const prevSched = getEffectiveInstallationScheduledDates(task);
        if (JSON.stringify(nextSched) !== JSON.stringify(prevSched)) return true;
        const nextSugg = normalizeDateKeys(editSuggestedDates);
        const prevSugg = getEffectiveInstallationSuggestedDates(task);
        if (JSON.stringify(nextSugg) !== JSON.stringify(prevSugg)) return true;
        if (normalizeOptionalTime(editScheduledTime) !== normalizeOptionalTime(task.scheduled_time)) {
          return true;
        }
      } else if (editTargetDate !== getUnifiedTaskDateInputValue(task)) {
        return true;
      }
    }
    return false;
  })();

  const { requestDiscard, discardModalProps } = useUnsavedChangesGuard(
    isDirty,
    'Tienes modificaciones sin guardar en este parte. ¿Descartar los cambios?'
  );

  const handleRequestClose = () => {
    requestDiscard(onClose);
  };

  const handleSelectEditDepartment = (nextDept: Department) => {
    setEditDepartment(nextDept);
    if (!isTaskTypeAllowedForDepartment(editTaskType, nextDept)) {
      const fallbackType: TaskType =
        nextDept === 'project' ? 'project_incident' : 'rma_incident';
      setEditTaskType(fallbackType);
      setEditExternalMachine(false);
    }
    const compatible = technicians.filter(
      (tech) => resolveDepartment(tech.department) === nextDept
    );
    if (!compatible.some((tech) => tech.id === editAssignedTo)) {
      setEditAssignedTo(compatible.length === 1 ? compatible[0].id : '');
    }
  };

  const handleSelectEditTaskType = (nextType: TaskType) => {
    setEditTaskType(nextType);
    if (nextType !== 'cxc_incident') {
      setEditExternalMachine(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editCustomerId || (editTaskType !== 'installation' && !editProblemDesc.trim())) {
      setEditError(
        editTaskType === 'installation'
          ? 'El cliente es obligatorio.'
          : 'El cliente y la descripción son obligatorios.'
      );
      return;
    }
    if (
      editTaskType === 'cxc_incident' &&
      task.status === 'completed' &&
      !editExternalMachine &&
      !editEquipmentSn.trim()
    ) {
      setEditError('El nº de serie es obligatorio cuando la Incidencia CXC está cerrada (salvo máquina externa).');
      return;
    }
    if (isAdmin && editDepartment !== resolveDepartment(task.department) && !editAssignedTo.trim()) {
      setEditError(
        `Al cambiar el parte a ${DEPARTMENT_META[editDepartment].label} debes seleccionar un técnico de ese departamento.`
      );
      return;
    }

    const patch: Parameters<typeof updateTaskFields>[1] = {};
    const isTaskTypeChanged = editTaskType !== taskType;
    if (isAdmin && editDepartment !== resolveDepartment(task.department)) {
      patch.department = editDepartment;
    }
    if (isTaskTypeChanged) {
      patch.task_type = editTaskType;
      if (editTaskType !== 'cxc_incident' && task.is_external_machine) {
        patch.is_external_machine = false;
      }
      if (editTaskType === 'installation' && task.due_date) {
        patch.due_date = null;
      }
      if (editTaskType === 'project_incident') {
        if (task.equipment_sn) patch.equipment_sn = null;
        if (task.is_external_machine) patch.is_external_machine = false;
      }
      if (taskType === 'installation' && editTaskType !== 'installation') {
        const hadSched = getEffectiveInstallationScheduledDates(task).length > 0;
        const hadSugg = getEffectiveInstallationSuggestedDates(task).length > 0;
        const hadTime = Boolean(normalizeOptionalTime(task.scheduled_time));
        if (hadSched) patch.scheduled_dates = [];
        if (hadSugg) patch.suggested_dates = [];
        if (hadTime) patch.scheduled_time = null;
      }
    }
    if (isAdmin && editAssignedTo && editAssignedTo !== (task.assigned_to || '')) {
      patch.assigned_to = editAssignedTo;
    }
    if (editCustomerId !== task.customer_id) patch.customer_id = editCustomerId;
    if (editPriority !== task.priority) patch.priority = editPriority;
    if (editTaskType === 'rma_incident' || editTaskType === 'cxc_incident') {
      if (editEquipmentRef.trim() !== (task.equipment_ref || '')) {
        patch.equipment_ref = editEquipmentRef.trim() || null;
      }
      if (editEquipmentSn.trim() !== (task.equipment_sn || '')) {
        patch.equipment_sn = editEquipmentSn.trim() || null;
      }
    }
    if (
      editTaskType === 'project_incident' &&
      editCrmDeliveryNote.trim() !== (task.crm_delivery_note || '')
    ) {
      patch.crm_delivery_note = editCrmDeliveryNote.trim() || null;
    }
    if (
      editTaskType === 'cxc_incident' &&
      editExternalMachine !== Boolean(task.is_external_machine)
    ) {
      patch.is_external_machine = editExternalMachine;
    }
    if (editProblemDesc.trim() !== task.problem_desc) {
      patch.problem_desc = editProblemDesc.trim();
    }
    if (editSiteContactName.trim() !== (task.site_contact_name || '')) {
      patch.site_contact_name = editSiteContactName.trim() || null;
    }
    if (editSiteContactPhone.trim() !== (task.site_contact_phone || '')) {
      patch.site_contact_phone = editSiteContactPhone.trim() || null;
    }
    if (editSiteAddress.trim() !== (task.site_address || '')) {
      patch.site_address = editSiteAddress.trim() || null;
    }
    if (editSiteCity.trim() !== (task.site_city || '')) {
      patch.site_city = editSiteCity.trim() || null;
    }
    if (isCoord) {
      if (editTaskType === 'installation') {
        const nextSched = normalizeDateKeys(editScheduledDates);
        const prevSched = getEffectiveInstallationScheduledDates(task);
        if (JSON.stringify(nextSched) !== JSON.stringify(prevSched)) {
          patch.scheduled_dates = nextSched;
        }

        const nextSugg = normalizeDateKeys(editSuggestedDates);
        const prevSugg = getEffectiveInstallationSuggestedDates(task);
        if (JSON.stringify(nextSugg) !== JSON.stringify(prevSugg)) {
          patch.suggested_dates = nextSugg;
        }

        const nextTime = normalizeOptionalTime(editScheduledTime);
        const prevTime = normalizeOptionalTime(task.scheduled_time);
        if (nextTime !== prevTime) {
          patch.scheduled_time = nextTime;
        }
      } else {
        const prevUnifiedKey = getUnifiedTaskDateInputValue(task);
        if (editTargetDate !== prevUnifiedKey) {
          Object.assign(patch, buildUnifiedTaskDatePatch(editTargetDate));
        }
      }
    }

    if (Object.keys(patch).length === 0) {
      onClose();
      return;
    }

    setSavingEdit(true);
    setEditError(null);
    try {
      await updateTaskFields(task.id, patch, profile, {
        ...(patch.department !== undefined
          ? { previousDepartment: resolveDepartment(task.department) }
          : {}),
        silent: isTaskTypeChanged,
      });
      if (
        (editTaskType === 'cxc_incident' && !editExternalMachine) ||
        editTaskType === 'rma_incident'
      ) {
        const finalSn = editEquipmentSn.trim();
        if (finalSn) {
          void ensureEquipmentFromTask({
            taskType: editTaskType,
            isExternalMachine: editTaskType === 'cxc_incident' ? editExternalMachine : false,
            serialNumber: finalSn,
            model: editEquipmentRef.trim() || task.equipment_ref,
            customerId: editCustomerId || task.customer_id,
            createdBy: profile.id,
          });
        }
      }
      await onSaved(
        isTaskTypeChanged
          ? 'Parte actualizado (cambio de tipo registrado sin notificaciones).'
          : 'Datos del parte actualizados y auditados en el historial.'
      );
    } catch (err) {
      setEditError(
        err instanceof Error ? err.message : 'No se pudieron guardar los cambios.'
      );
    } finally {
      setSavingEdit(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-charcoal/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={handleRequestClose}
    >
      <div
        className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-lg p-5 space-y-4 max-h-[90dvh] overflow-y-auto mobile-sheet-enter"
        style={{ paddingBottom: 'max(1.25rem, var(--safe-bottom))' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-2 border-b border-border">
          <h3 className="text-base font-bold text-charcoal flex items-center gap-2">
            <Pencil size={16} className="text-magenta" /> Modificar Parte {task.code}
          </h3>
          <button type="button" onClick={handleRequestClose} className="p-1 text-mid-grey">
            <X size={20} />
          </button>
        </div>

        {editError && (
          <div className="p-3 bg-danger/10 border-l-4 border-danger text-xs font-bold text-danger">
            {editError}
          </div>
        )}

        <form onSubmit={handleSaveEdit} className="space-y-3">
          {isAdmin && (
            <div className="p-3 bg-off-white border border-border rounded-sm space-y-2">
              <label className="block text-xs font-bold uppercase text-mid-grey">
                Departamento del parte
              </label>
              <div className="grid grid-cols-2 gap-2">
                {DEPARTMENT_ORDER.map((deptKey) => {
                  const active = editDepartment === deptKey;
                  return (
                    <button
                      key={deptKey}
                      type="button"
                      onClick={() => handleSelectEditDepartment(deptKey)}
                      className={`py-2 px-3 text-xs font-extrabold uppercase border rounded-xs transition-colors ${
                        active
                          ? deptKey === 'project'
                            ? 'bg-petrol text-white border-petrol'
                            : 'bg-plum text-white border-plum'
                          : 'bg-white text-charcoal border-border hover:border-navy/40'
                      }`}
                    >
                      {DEPARTMENT_META[deptKey].label}
                    </button>
                  );
                })}
              </div>
              {editDepartment !== resolveDepartment(task.department) && (
                <div>
                  <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                    Técnico en {DEPARTMENT_META[editDepartment].label} *
                  </label>
                  <select
                    value={editAssignedTo}
                    onChange={(e) => setEditAssignedTo(e.target.value)}
                    required
                    className="w-full px-3 py-2 bg-white border border-border text-sm text-charcoal"
                  >
                    <option value="">Selecciona técnico de {DEPARTMENT_META[editDepartment].label}...</option>
                    {deptTechnicians.map((tech) => (
                      <option key={tech.id} value={tech.id}>
                        {tech.full_name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          <div className="p-3 bg-off-white border border-border rounded-sm space-y-2">
            <label className="block text-xs font-bold uppercase text-mid-grey">
              Tipo de parte
            </label>
            <div
              className={`grid gap-1.5 ${
                editDepartment === 'project'
                  ? 'grid-cols-3'
                  : 'grid-cols-2 sm:grid-cols-4'
              }`}
            >
              {getAllowedTaskTypesForDepartment(editDepartment).map((tt) => {
                const active = editTaskType === tt;
                return (
                  <button
                    key={tt}
                    type="button"
                    onClick={() => handleSelectEditTaskType(tt)}
                    className={`py-2 px-2 text-xs font-bold border rounded-xs transition-colors cursor-pointer ${
                      active
                        ? 'bg-navy text-white border-navy'
                        : 'bg-white text-charcoal border-border hover:border-navy/40'
                    }`}
                  >
                    {getTaskTypeShortLabel(tt, editDepartment)}
                  </button>
                );
              })}
            </div>
            {editTaskType !== taskType && (
              <div className="p-2 bg-navy/5 border border-navy/20 rounded-xs text-[11px] text-navy space-y-0.5">
                <p className="font-semibold">
                  El cambio de tipo quedará registrado en el historial sin enviar notificaciones.
                </p>
                {editTaskType === 'task' && task.tracking_enabled && (
                  <p>El enlace de seguimiento de cliente se desactivará automáticamente.</p>
                )}
                {editTaskType === 'project_incident' &&
                  Boolean(editEquipmentSn.trim() || task.equipment_sn) && (
                    <p>Se limpiarán el Nº de Serie y contadores (no aplican en mobiliario).</p>
                  )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="edit-task-customer-combobox"
                className="block text-xs font-bold uppercase text-mid-grey mb-1"
              >
                Cliente *
              </label>
              <CustomerCombobox
                inputId="edit-task-customer-combobox"
                mode="select-only"
                compact
                customers={customerOptions}
                selectedCustomerId={editCustomerId}
                onSelectCustomer={setEditCustomerId}
              />
            </div>

            <div>
              <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                Prioridad
              </label>
              <select
                value={editPriority}
                onChange={(e) => setEditPriority(e.target.value as TaskPriority)}
                className="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
              >
                {Object.entries(TASK_PRIORITY_META).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {(editTaskType === 'rma_incident' || editTaskType === 'cxc_incident') && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  Equipo / Modelo
                </label>
                <input
                  type="text"
                  value={editEquipmentRef}
                  onChange={(e) => setEditEquipmentRef(e.target.value)}
                  placeholder="Ej. Enfriadora Daikin EWYT-B"
                  className="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  Nº de Serie{' '}
                  {editTaskType === 'cxc_incident'
                    ? editExternalMachine
                      ? '(opcional · máquina externa)'
                      : '(obligatorio al cerrar)'
                    : ''}
                </label>
                {(editTaskType === 'cxc_incident' && !editExternalMachine) ||
                editTaskType === 'rma_incident' ? (
                  <SerialNumberAutocomplete
                    value={editEquipmentSn}
                    onChange={setEditEquipmentSn}
                    equipments={equipments}
                    customerId={editCustomerId || null}
                    required={
                      editTaskType === 'cxc_incident' &&
                      task.status === 'completed' &&
                      !editExternalMachine
                    }
                    onSelectEquipment={(eq) => {
                      setEditEquipmentSn(eq.serial_number);
                      if (eq.model && eq.model !== 'Equipo sin modelo') {
                        setEditEquipmentRef(eq.model);
                      }
                    }}
                    placeholder="Ej. 08000404100"
                    inputClassName="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
                    hideVariationWarning
                  />
                ) : (
                  <input
                    type="text"
                    required={
                      editTaskType === 'cxc_incident' &&
                      task.status === 'completed' &&
                      !editExternalMachine
                    }
                    value={editEquipmentSn}
                    onChange={(e) => setEditEquipmentSn(e.target.value)}
                    placeholder="Ej. SN-12345"
                    className="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
                  />
                )}
              </div>
            </div>
          )}

          {((editTaskType === 'cxc_incident' && !editExternalMachine) ||
            editTaskType === 'rma_incident') && (
            <SerialZeroVariationNotice
              equipments={equipments}
              value={editEquipmentSn}
              customerId={editCustomerId || null}
              onSelectEquipment={(eq) => {
                setEditEquipmentSn(eq.serial_number);
                if (eq.model && eq.model !== 'Equipo sin modelo') {
                  setEditEquipmentRef(eq.model);
                }
              }}
            />
          )}

          {editTaskType === 'cxc_incident' && (
            <label
              htmlFor="edit-cxc-external-machine"
              className={`flex items-start gap-2.5 p-2.5 border rounded-xs cursor-pointer transition-colors ${
                editExternalMachine
                  ? 'bg-petrol/[0.06] border-petrol/40'
                  : 'bg-off-white/70 border-border hover:border-navy/40'
              }`}
            >
              <input
                id="edit-cxc-external-machine"
                type="checkbox"
                checked={editExternalMachine}
                onChange={(e) => setEditExternalMachine(e.target.checked)}
                className="mt-0.5 accent-navy w-4 h-4 cursor-pointer"
              />
              <span className="text-xs leading-snug">
                <strong className="text-charcoal block">Máquina externa</strong>
                <span className="text-[11px] text-mid-grey">
                  Exime de rellenar el Nº de Serie y las copias en esta incidencia CXC.
                </span>
              </span>
            </label>
          )}

          {editTaskType === 'project_incident' && (
            <div>
              <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                Pedido / Albarán de origen (opcional)
              </label>
              <input
                type="text"
                value={editCrmDeliveryNote}
                onChange={(e) => setEditCrmDeliveryNote(e.target.value)}
                placeholder="Ej. PED-2026-0142 o Nº Albarán"
                className="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
              {editTaskType === 'installation'
                ? 'Solicitud de instalación / Alcance (opcional)'
                : editTaskType === 'project_incident'
                ? 'Descripción de la incidencia *'
                : 'Descripción de la Avería / Trabajo *'}
            </label>
            <textarea
              rows={3}
              value={editProblemDesc}
              onChange={(e) => setEditProblemDesc(e.target.value)}
              className="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
              required={editTaskType !== 'installation'}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                Contacto en sitio
              </label>
              <input
                type="text"
                value={editSiteContactName}
                onChange={(e) => setEditSiteContactName(e.target.value)}
                className="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                Teléfono contacto
              </label>
              <input
                type="text"
                value={editSiteContactPhone}
                onChange={(e) => setEditSiteContactPhone(e.target.value)}
                className="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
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
                value={editSiteAddress}
                onChange={(e) => setEditSiteAddress(e.target.value)}
                className="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                Localidad
              </label>
              <input
                type="text"
                value={editSiteCity}
                onChange={(e) => setEditSiteCity(e.target.value)}
                className="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
              />
            </div>
          </div>

          {isCoord &&
            (editTaskType === 'installation' ? (
              <div className="space-y-3">
                <div className="p-3 bg-off-white/70 border border-border rounded-sm">
                  <InstallationMultiDatePicker
                    value={editScheduledDates}
                    onChange={setEditScheduledDates}
                    timeValue={editScheduledTime}
                    onTimeChange={setEditScheduledTime}
                    label={`Fechas acordadas de ${instVocab.lowerSingular}`}
                    compact
                    suggestedQuickDates={editSuggestedDates}
                    suggestedQuickLabel="Copiar sugeridas"
                  />
                </div>
                <div className="p-3 bg-off-white/70 border border-border rounded-sm">
                  <InstallationMultiDatePicker
                    value={editSuggestedDates}
                    onChange={setEditSuggestedDates}
                    label="Fechas sugeridas orientativas"
                    compact
                  />
                </div>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
                  Fecha límite / Objetivo (opcional)
                </label>
                <input
                  type="date"
                  value={editTargetDate}
                  onChange={(e) => setEditTargetDate(e.target.value)}
                  className="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
                />
                <p className="text-[11px] text-mid-grey mt-1">
                  Aparecerá en el calendario y activará los avisos de vencimiento.
                </p>
              </div>
            ))}

          <p className="text-[11px] text-mid-grey">
            Todos los cambios quedarán registrados con tu nombre y fecha en el historial
            inmutable del parte.
          </p>

          <div className="flex gap-2 justify-end pt-2">
            <Button type="button" variant="ghost" size="sm" onClick={handleRequestClose}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" size="sm" isLoading={savingEdit}>
              Guardar Cambios
            </Button>
          </div>
        </form>
      </div>
      <ConfirmModal {...discardModalProps} />
    </div>
  );
}
