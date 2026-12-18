import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { normalizeSerialNumber } from '@/lib/equipment-history';
import { useAppCache } from '@/store/app-cache';
import type {
  Equipment,
  EquipmentConsumableShipment,
  EquipmentStatus,
  EquipmentTransfer,
  EquipmentType,
  MaterialItem,
  Profile,
  TaskType,
} from '@/types/database';
import { ensurePartsCatalogItems } from './parts';
import { isOnline } from './shared';

const EQUIPMENTS_CACHE_TTL_MS = 45_000;
let inFlightEquipments: Promise<{
  equipments: Equipment[];
  migrationPending?: boolean;
}> | null = null;

const EQUIPMENT_SELECT =
  '*, customer:customers(id, name, city, contact_name, contact_phone)';

export async function listEquipments(options?: {
  force?: boolean;
}): Promise<{ equipments: Equipment[]; migrationPending?: boolean }> {
  const force = Boolean(options?.force);
  const cache = useAppCache.getState();
  if (
    !force &&
    cache.equipmentsLoadedAt !== null &&
    Date.now() - cache.equipmentsLoadedAt < EQUIPMENTS_CACHE_TTL_MS
  ) {
    return { equipments: cache.equipments };
  }

  if (!force && inFlightEquipments) return inFlightEquipments;

  const run = (async (): Promise<{
    equipments: Equipment[];
    migrationPending?: boolean;
  }> => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return { equipments: [] };

    const PAGE_SIZE = 1000;
    const allEquipments: Equipment[] = [];

    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await supabase
        .from('equipments')
        .select(EQUIPMENT_SELECT)
        .is('deleted_at', null)
        .order('model', { ascending: true })
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);

      if (error) {
        if (error.code === '42P01' || error.code === 'PGRST205') {
          return { equipments: [], migrationPending: true };
        }
        throw new Error(error.message);
      }

      const batch = (data || []) as Equipment[];
      allEquipments.push(...batch);
      if (batch.length < PAGE_SIZE) break;
    }

    useAppCache.getState().setEquipments(allEquipments);
    return { equipments: allEquipments };
  })().finally(() => {
    if (inFlightEquipments === run) inFlightEquipments = null;
  });

  if (!force) inFlightEquipments = run;
  return run;
}

function isMissingEquipmentTypeColumnError(error: { code?: string; message?: string }): boolean {
  return (
    error.code === '42703' ||
    error.code === 'PGRST204' ||
    Boolean(error.message?.includes('equipment_type'))
  );
}

export async function createEquipment(input: {
  serial_number: string;
  model: string;
  equipment_type?: EquipmentType;
  customer_id?: string | null;
  location?: string | null;
  notes?: string | null;
  status?: EquipmentStatus;
  created_by?: string | null;
}): Promise<Equipment> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const cleanSn = input.serial_number.trim();
  const normSn = normalizeSerialNumber(cleanSn);
  if (normSn.length < 3) {
    throw new Error('El Nº de Serie debe tener al menos 3 caracteres alfanuméricos.');
  }
  const cleanModel = input.model.trim();
  if (!cleanModel) {
    throw new Error('El modelo del equipo es obligatorio.');
  }

  const desiredType: EquipmentType = input.equipment_type === 'repair' ? 'repair' : 'cxc';

  const { data, error } = await supabase
    .from('equipments')
    .insert({
      serial_number: cleanSn,
      normalized_serial: normSn,
      model: cleanModel,
      equipment_type: desiredType,
      customer_id: input.customer_id || null,
      department: 'tech',
      location: input.location?.trim() || null,
      notes: input.notes?.trim() || null,
      status: input.status || 'active',
      created_by: input.created_by || null,
    })
    .select(EQUIPMENT_SELECT)
    .single();

  if (error && isMissingEquipmentTypeColumnError(error)) {
    throw new Error(
      'Falta ejecutar la migración SQL 0044 en Supabase para guardar el tipo de equipo (CXC / Reparación).'
    );
  }

  if (error) {
    if (error.code === '42P01' || error.code === 'PGRST205') {
      throw new Error(
        'Falta aplicar la migración 0033 en Supabase para activar el registro de Equipos.'
      );
    }
    if (error.code === '23505') {
      throw new Error(`Ya existe un equipo registrado con el Nº de Serie "${cleanSn}".`);
    }
    throw new Error(error.message);
  }

  const created = data as Equipment;
  const current = useAppCache.getState().equipments;
  useAppCache
    .getState()
    .setEquipments(
      [...current, created].sort((a, b) => a.model.localeCompare(b.model, 'es'))
    );
  return created;
}

export async function updateEquipment(
  equipmentId: string,
  patch: Partial<
    Pick<
      Equipment,
      'serial_number' | 'model' | 'equipment_type' | 'customer_id' | 'location' | 'notes' | 'status'
    >
  >
): Promise<Equipment> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const payload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (patch.serial_number !== undefined) {
    const cleanSn = patch.serial_number.trim();
    const normSn = normalizeSerialNumber(cleanSn);
    if (normSn.length < 3) {
      throw new Error('El Nº de Serie debe tener al menos 3 caracteres alfanuméricos.');
    }
    payload.serial_number = cleanSn;
    payload.normalized_serial = normSn;
  }
  if (patch.model !== undefined) {
    const cleanModel = patch.model.trim();
    if (!cleanModel) throw new Error('El modelo del equipo es obligatorio.');
    payload.model = cleanModel;
  }
  if (patch.customer_id !== undefined) {
    payload.customer_id = patch.customer_id || null;
  }
  if (patch.location !== undefined) {
    payload.location = patch.location?.trim() || null;
  }
  if (patch.notes !== undefined) {
    payload.notes = patch.notes?.trim() || null;
  }
  if (patch.status !== undefined) {
    payload.status = patch.status;
  }
  if (patch.equipment_type !== undefined) {
    payload.equipment_type = patch.equipment_type === 'repair' ? 'repair' : 'cxc';
  }

  const { data, error } = await supabase
    .from('equipments')
    .update(payload)
    .eq('id', equipmentId)
    .select(EQUIPMENT_SELECT)
    .single();

  if (error) {
    if (isMissingEquipmentTypeColumnError(error)) {
      throw new Error(
        'Falta ejecutar la migración SQL 0044 en Supabase para actualizar el tipo de equipo (CXC / Reparación).'
      );
    }
    if (error.code === '23505') {
      throw new Error('Ya existe otro equipo con ese mismo Nº de Serie.');
    }
    throw new Error(error.message);
  }

  const updated = data as Equipment;
  const current = useAppCache.getState().equipments;
  useAppCache
    .getState()
    .setEquipments(current.map((e) => (e.id === equipmentId ? updated : e)));
  return updated;
}

export async function deleteEquipment(
  equipmentId: string,
  actor?: Pick<Profile, 'id'> | null,
  reason?: string
): Promise<void> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const nowIso = new Date().toISOString();
  const { error } = await supabase
    .from('equipments')
    .update({
      deleted_at: nowIso,
      deleted_by: actor?.id ?? null,
      deletion_reason: reason?.trim() || null,
      updated_at: nowIso,
    })
    .eq('id', equipmentId);
  if (error) throw new Error(error.message);

  const current = useAppCache.getState().equipments;
  useAppCache
    .getState()
    .setEquipments(current.filter((e) => e.id !== equipmentId));
}

/**
 * Registra o completa automáticamente una ficha en `public.equipments` cuando un parte
 * CXC (no máquina externa) o RMA contiene un Nº de Serie válido.
 * Descarta Tareas e Instalaciones/Montajes y nunca bloquea el guardado del parte.
 */
export async function ensureEquipmentFromTask(input: {
  taskType?: TaskType | null;
  isExternalMachine?: boolean | null;
  serialNumber?: string | null;
  model?: string | null;
  customerId?: string | null;
  createdBy?: string | null;
}): Promise<Equipment | null> {
  if (!isOnline()) return null;
  if (input.taskType !== 'cxc_incident' && input.taskType !== 'rma_incident') {
    return null;
  }
  if (input.taskType === 'cxc_incident' && Boolean(input.isExternalMachine)) {
    return null;
  }

  const cleanSn = (input.serialNumber ?? '').trim();
  const normSn = normalizeSerialNumber(cleanSn);
  if (normSn.length < 3) return null;

  const supabase = getSupabaseBrowserClient();
  if (!supabase) return null;

  try {
    const cleanModel = (input.model ?? '').trim();
    const { data: existing, error: selErr } = await supabase
      .from('equipments')
      .select(EQUIPMENT_SELECT)
      .eq('normalized_serial', normSn)
      .is('deleted_at', null)
      .maybeSingle();

    if (selErr) return null;

    if (!existing) {
      const autoType: EquipmentType = input.taskType === 'rma_incident' ? 'repair' : 'cxc';
      let { data: inserted, error: insErr } = await supabase
        .from('equipments')
        .insert({
          serial_number: cleanSn,
          normalized_serial: normSn,
          model: cleanModel || 'Equipo sin modelo',
          equipment_type: autoType,
          customer_id: input.customerId || null,
          department: 'tech',
          status: 'active',
          created_by: input.createdBy || null,
        })
        .select(EQUIPMENT_SELECT)
        .single();

      // Retrocompatibilidad si 0044 aún no se ha aplicado en Supabase
      if (insErr && isMissingEquipmentTypeColumnError(insErr)) {
        const retry = await supabase
          .from('equipments')
          .insert({
            serial_number: cleanSn,
            normalized_serial: normSn,
            model: cleanModel || 'Equipo sin modelo',
            customer_id: input.customerId || null,
            department: 'tech',
            status: 'active',
            created_by: input.createdBy || null,
          })
          .select(EQUIPMENT_SELECT)
          .single();
        inserted = retry.data;
        insErr = retry.error;
      }

      if (insErr || !inserted) return null;
      const created = inserted as Equipment;
      const current = useAppCache.getState().equipments;
      if (useAppCache.getState().equipmentsLoadedAt !== null) {
        useAppCache
          .getState()
          .setEquipments(
            [...current.filter((e) => e.id !== created.id), created].sort((a, b) =>
              a.model.localeCompare(b.model, 'es')
            )
          );
      }
      return created;
    }

    const row = existing as Equipment;
    const patch: Record<string, unknown> = {};
    if (cleanModel && row.model === 'Equipo sin modelo') {
      patch.model = cleanModel;
    }
    if (input.customerId && !row.customer_id) {
      patch.customer_id = input.customerId;
    }
    if (input.taskType === 'cxc_incident' && row.equipment_type === 'repair') {
      patch.equipment_type = 'cxc';
    }

    if (Object.keys(patch).length > 0) {
      patch.updated_at = new Date().toISOString();
      const { data: updated } = await supabase
        .from('equipments')
        .update(patch)
        .eq('id', row.id)
        .select(EQUIPMENT_SELECT)
        .single();
      if (updated) {
        const eq = updated as Equipment;
        if (useAppCache.getState().equipmentsLoadedAt !== null) {
          useAppCache
            .getState()
            .setEquipments(
              useAppCache
                .getState()
                .equipments.map((e) => (e.id === eq.id ? eq : e))
            );
        }
        return eq;
      }
    }

    return row;
  } catch (err) {
    console.warn('[Equipments] Auto-registro omitido:', err);
    return null;
  }
}

/**
 * Fusiona uno o varios equipos duplicados dentro de un equipo principal en `public.equipments`,
 * conservando notas/cliente/ubicación faltantes y reasignando opcionalmente los partes CXC/RMA.
 */
export async function mergeEquipments(
  primaryEquipment: Equipment,
  duplicateEquipments: readonly Equipment[],
  options: { updateTasks: boolean }
): Promise<{ deletedCount: number; updatedTasksCount: number }> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const validDuplicates = duplicateEquipments.filter(
    (d) => d.id !== primaryEquipment.id
  );
  if (validDuplicates.length === 0) {
    throw new Error('Selecciona al menos un equipo duplicado para fusionar.');
  }

  const dupNormSet = new Set(
    validDuplicates
      .map((d) => d.normalized_serial || normalizeSerialNumber(d.serial_number))
      .filter(Boolean)
  );
  const dupIds = validDuplicates.map((d) => d.id);

  // Combinar metadatos útiles faltantes hacia el equipo principal
  const bestModel =
    primaryEquipment.model && primaryEquipment.model !== 'Equipo sin modelo'
      ? primaryEquipment.model
      : validDuplicates.find(
          (d) => d.model && d.model !== 'Equipo sin modelo'
        )?.model || primaryEquipment.model;

  const bestCustomerId =
    primaryEquipment.customer_id ||
    validDuplicates.find((d) => Boolean(d.customer_id))?.customer_id ||
    null;

  const bestLocation =
    primaryEquipment.location?.trim() ||
    validDuplicates.find((d) => Boolean(d.location?.trim()))?.location?.trim() ||
    null;

  const noteBlocks: string[] = [];
  const pushUniqueNote = (raw?: string | null) => {
    const clean = raw?.trim();
    if (!clean) return;
    if (!noteBlocks.some((b) => b === clean || b.includes(clean))) {
      noteBlocks.push(clean);
    }
  };
  pushUniqueNote(primaryEquipment.notes);
  for (const dup of validDuplicates) {
    pushUniqueNote(dup.notes);
  }
  const mergedNotes = noteBlocks.length > 0 ? noteBlocks.join('\n---\n') : null;

  let updatedTasksCount = 0;
  if (options.updateTasks && dupNormSet.size > 0) {
    const { data: candidateTasks, error: tasksErr } = await supabase
      .from('tasks')
      .select('id, task_type, is_external_machine, equipment_sn, equipment_ref')
      .in('task_type', ['cxc_incident', 'rma_incident'])
      .is('deleted_at', null)
      .not('equipment_sn', 'is', null);

    if (tasksErr) throw new Error(tasksErr.message);

    const nowIso = new Date().toISOString();
    for (const row of (candidateTasks || []) as Array<{
      id: string;
      task_type: string;
      is_external_machine?: boolean | null;
      equipment_sn?: string | null;
      equipment_ref?: string | null;
    }>) {
      if (row.task_type === 'cxc_incident' && Boolean(row.is_external_machine)) {
        continue;
      }
      const normSn = normalizeSerialNumber(row.equipment_sn);
      if (!dupNormSet.has(normSn)) continue;

      const taskPatch: Record<string, unknown> = {
        equipment_sn: primaryEquipment.serial_number,
        updated_at: nowIso,
      };
      if (!row.equipment_ref?.trim() && bestModel && bestModel !== 'Equipo sin modelo') {
        taskPatch.equipment_ref = bestModel;
      }

      const { error: updTaskErr } = await supabase
        .from('tasks')
        .update(taskPatch)
        .eq('id', row.id);
      if (updTaskErr) throw new Error(updTaskErr.message);
      updatedTasksCount += 1;
    }

    if (updatedTasksCount > 0) {
      useAppCache.getState().invalidateTasks();
    }
  }

  let latestPrimary = primaryEquipment;
  const primaryPatch: Record<string, unknown> = {};
  if (bestModel !== primaryEquipment.model) primaryPatch.model = bestModel;
  if (bestCustomerId !== (primaryEquipment.customer_id || null)) {
    primaryPatch.customer_id = bestCustomerId;
  }
  if (bestLocation !== (primaryEquipment.location?.trim() || null)) {
    primaryPatch.location = bestLocation;
  }
  if (mergedNotes !== (primaryEquipment.notes?.trim() || null)) {
    primaryPatch.notes = mergedNotes;
  }
  if (
    primaryEquipment.equipment_type === 'repair' &&
    validDuplicates.some((d) => d.equipment_type !== 'repair')
  ) {
    primaryPatch.equipment_type = 'cxc';
  }

  if (Object.keys(primaryPatch).length > 0) {
    primaryPatch.updated_at = new Date().toISOString();
    const { data: updatedPrimary, error: updEqErr } = await supabase
      .from('equipments')
      .update(primaryPatch)
      .eq('id', primaryEquipment.id)
      .select(EQUIPMENT_SELECT)
      .single();

    if (updEqErr) throw new Error(updEqErr.message);
    if (updatedPrimary) {
      latestPrimary = updatedPrimary as Equipment;
    }
  }

  // Reasignar traslados y envíos de consumibles hacia la ficha principal antes de borrar duplicados
  const { error: trReassignErr } = await supabase
    .from('equipment_transfers')
    .update({ equipment_id: primaryEquipment.id })
    .in('equipment_id', dupIds);
  if (trReassignErr && !isMissingTransferTableError(trReassignErr)) {
    throw new Error(trReassignErr.message);
  }

  const { error: shReassignErr } = await supabase
    .from('equipment_consumable_shipments')
    .update({ equipment_id: primaryEquipment.id })
    .in('equipment_id', dupIds);
  if (shReassignErr && !isMissingConsumableShipmentsTableError(shReassignErr)) {
    throw new Error(shReassignErr.message);
  }

  const { error: delErr } = await supabase
    .from('equipments')
    .delete()
    .in('id', dupIds);

  if (delErr) throw new Error(delErr.message);

  const dupIdSet = new Set(dupIds);
  const nextCache = useAppCache
    .getState()
    .equipments.filter((e) => !dupIdSet.has(e.id))
    .map((e) => (e.id === latestPrimary.id ? latestPrimary : e))
    .sort((a, b) => a.model.localeCompare(b.model, 'es'));

  useAppCache.getState().setEquipments(nextCache);
  return { deletedCount: dupIds.length, updatedTasksCount };
}

function isMissingTransferTableError(error: { code?: string; message?: string }): boolean {
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    Boolean(error.message?.includes('equipment_transfers'))
  );
}

export async function listEquipmentTransfers(equipmentId: string): Promise<{
  transfers: EquipmentTransfer[];
  migrationPending?: boolean;
}> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return { transfers: [] };

  const { data, error } = await supabase
    .from('equipment_transfers')
    .select('*')
    .eq('equipment_id', equipmentId)
    .order('transferred_at', { ascending: false });

  if (error) {
    if (isMissingTransferTableError(error)) {
      return { transfers: [], migrationPending: true };
    }
    throw new Error(error.message);
  }

  return { transfers: (data || []) as EquipmentTransfer[] };
}

export interface TransferEquipmentInput {
  equipment: Equipment;
  toCustomerId: string | null;
  toCustomerName: string | null;
  toLocation?: string | null;
  meterBw?: number | null;
  meterColor?: number | null;
  reason?: string | null;
  actorId: string;
  actorName: string;
}

export async function transferEquipmentToCustomer(
  input: TransferEquipmentInput
): Promise<{ equipment: Equipment; transfer: EquipmentTransfer }> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }
  if (!isOnline()) {
    throw new Error('Se requiere conexión a internet para transferir un equipo entre clientes.');
  }

  const fromCustomerId = input.equipment.customer_id ?? null;
  const toCustomerId = input.toCustomerId || null;

  if (fromCustomerId === toCustomerId) {
    throw new Error('Selecciona un cliente destino distinto al actual.');
  }

  const cleanLocation = input.toLocation?.trim() || null;
  const cleanReason = input.reason?.trim() || null;
  const nowIso = new Date().toISOString();

  // 1. Insertar registro histórico de trazabilidad
  const { data: transferData, error: transferErr } = await supabase
    .from('equipment_transfers')
    .insert({
      equipment_id: input.equipment.id,
      from_customer_id: fromCustomerId,
      from_customer_name: input.equipment.customer?.name || null,
      to_customer_id: toCustomerId,
      to_customer_name: input.toCustomerName || null,
      from_location: input.equipment.location || null,
      to_location: cleanLocation,
      meter_bw: input.meterBw ?? null,
      meter_color: input.meterColor ?? null,
      reason: cleanReason,
      transferred_by: input.actorId,
      transferred_by_name: input.actorName,
      transferred_at: nowIso,
    })
    .select('*')
    .single();

  if (transferErr) {
    if (isMissingTransferTableError(transferErr)) {
      throw new Error(
        'Falta ejecutar la migración SQL 0036 en Supabase para habilitar el historial de traslados.'
      );
    }
    throw new Error(transferErr.message);
  }

  // 2. Actualizar el cliente y ubicación actuales en la ficha del equipo
  //    (las incidencias históricas conservan su customer_id original)
  const { data: updatedEq, error: updateErr } = await supabase
    .from('equipments')
    .update({
      customer_id: toCustomerId,
      location: cleanLocation,
      updated_at: nowIso,
    })
    .eq('id', input.equipment.id)
    .select(EQUIPMENT_SELECT)
    .single();

  if (updateErr || !updatedEq) {
    // Revertir el registro de traslado para no dejar incoherencia si falla el UPDATE
    await supabase.from('equipment_transfers').delete().eq('id', (transferData as EquipmentTransfer).id);
    throw new Error(updateErr?.message || 'No se pudo actualizar el cliente del equipo.');
  }

  const nextEquipment = updatedEq as Equipment;
  const currentList = useAppCache.getState().equipments;
  const updatedList = currentList.map((e) =>
    e.id === nextEquipment.id ? nextEquipment : e
  );
  useAppCache.getState().setEquipments(updatedList);

  return {
    equipment: nextEquipment,
    transfer: transferData as EquipmentTransfer,
  };
}

// ─── ENVÍOS DIRECTOS DE CONSUMIBLES Y PIEZAS (SOLO MÁQUINAS CXC) ─────────────

function isMissingConsumableShipmentsTableError(error: {
  code?: string;
  message?: string;
}): boolean {
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    Boolean(error.message?.includes('equipment_consumable_shipments'))
  );
}

function isMissingConsumableDeletedAtColumnError(
  error: { code?: string; message?: string } | null
): boolean {
  if (!error) return false;
  if (error.code === '42703') return true;
  return Boolean(error.message?.toLowerCase().includes('deleted_at'));
}

function normalizeShipmentItems(items: readonly MaterialItem[]): MaterialItem[] {
  return items
    .map((item, idx) => {
      const name = (item?.name || '').trim();
      const ref = (item?.ref || '').trim();
      return {
        id: (item?.id || '').trim() || `cons-${Date.now()}-${idx}`,
        name,
        ...(ref ? { ref } : {}),
        qty: Math.max(1, Math.floor(Number(item?.qty) || 1)),
      };
    })
    .filter((item) => item.name.length > 0);
}

function normalizeShipmentRow(raw: EquipmentConsumableShipment): EquipmentConsumableShipment {
  return {
    ...raw,
    items: Array.isArray(raw.items) ? normalizeShipmentItems(raw.items) : [],
  };
}

export async function listAllEquipmentConsumableShipments(): Promise<{
  shipments: EquipmentConsumableShipment[];
  migrationPending?: boolean;
}> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return { shipments: [] };

  const PAGE_SIZE = 1000;
  const all: EquipmentConsumableShipment[] = [];

  let supportSoftDeleteFilter = true;
  for (let from = 0; ; from += PAGE_SIZE) {
    let query = supabase
      .from('equipment_consumable_shipments')
      .select('*')
      .order('shipped_at', { ascending: false })
      .order('created_at', { ascending: false })
      .range(from, from + PAGE_SIZE - 1);

    if (supportSoftDeleteFilter) {
      query = query.is('deleted_at', null);
    }

    let { data, error } = await query;

    if (error && supportSoftDeleteFilter && isMissingConsumableDeletedAtColumnError(error)) {
      supportSoftDeleteFilter = false;
      const retry = await supabase
        .from('equipment_consumable_shipments')
        .select('*')
        .order('shipped_at', { ascending: false })
        .order('created_at', { ascending: false })
        .range(from, from + PAGE_SIZE - 1);
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      if (isMissingConsumableShipmentsTableError(error)) {
        return { shipments: [], migrationPending: true };
      }
      throw new Error(error.message);
    }

    const batch = ((data || []) as EquipmentConsumableShipment[]).map(normalizeShipmentRow);
    all.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }

  return { shipments: all };
}

export async function listEquipmentConsumableShipments(equipmentId: string): Promise<{
  shipments: EquipmentConsumableShipment[];
  migrationPending?: boolean;
}> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return { shipments: [] };

  let { data, error } = await supabase
    .from('equipment_consumable_shipments')
    .select('*')
    .eq('equipment_id', equipmentId)
    .is('deleted_at', null)
    .order('shipped_at', { ascending: false })
    .order('created_at', { ascending: false });

  if (error && isMissingConsumableDeletedAtColumnError(error)) {
    const retry = await supabase
      .from('equipment_consumable_shipments')
      .select('*')
      .eq('equipment_id', equipmentId)
      .order('shipped_at', { ascending: false })
      .order('created_at', { ascending: false });
    data = retry.data;
    error = retry.error;
  }

  if (error) {
    if (isMissingConsumableShipmentsTableError(error)) {
      return { shipments: [], migrationPending: true };
    }
    throw new Error(error.message);
  }

  return {
    shipments: ((data || []) as EquipmentConsumableShipment[]).map(normalizeShipmentRow),
  };
}

export interface CreateConsumableShipmentInput {
  equipmentId: string;
  customerId?: string | null;
  customerName?: string | null;
  items: readonly MaterialItem[];
  deliveryNote?: string | null;
  meterBw?: number | null;
  meterColor?: number | null;
  notes?: string | null;
  shippedAt?: string;
  createdBy: string;
  createdByName: string;
}

export async function createEquipmentConsumableShipment(
  input: CreateConsumableShipmentInput
): Promise<{
  shipment: EquipmentConsumableShipment;
  createdCatalogCount: number;
}> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }
  if (!isOnline()) {
    throw new Error('Se requiere conexión a internet para registrar envíos de consumibles.');
  }

  const cleanItems = normalizeShipmentItems(input.items);
  if (cleanItems.length === 0) {
    throw new Error('Añade al menos un consumible o pieza al envío.');
  }

  const { data, error } = await supabase
    .from('equipment_consumable_shipments')
    .insert({
      equipment_id: input.equipmentId,
      customer_id: input.customerId || null,
      customer_name: input.customerName?.trim() || null,
      items: cleanItems,
      delivery_note: input.deliveryNote?.trim() || null,
      meter_bw: input.meterBw ?? null,
      meter_color: input.meterColor ?? null,
      notes: input.notes?.trim() || null,
      shipped_at: input.shippedAt || new Date().toISOString(),
      created_by: input.createdBy,
      created_by_name: input.createdByName.trim() || 'Usuario Tech',
    })
    .select('*')
    .single();

  if (error) {
    if (isMissingConsumableShipmentsTableError(error)) {
      throw new Error(
        'Falta ejecutar la migración SQL 0044 en Supabase para registrar envíos de consumibles.'
      );
    }
    throw new Error(error.message);
  }

  const createdCatalog = await ensurePartsCatalogItems(
    cleanItems.map((i) => ({ name: i.name, ref: i.ref })),
    { department: 'tech', createdBy: input.createdBy }
  );

  const createdShipment = normalizeShipmentRow(data as EquipmentConsumableShipment);

  if (typeof window !== 'undefined') {
    void fetch('/api/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'consumable_shipped',
        equipmentId: input.equipmentId,
        shipmentId: createdShipment.id,
      }),
    }).catch(() => undefined);
  }

  return {
    shipment: createdShipment,
    createdCatalogCount: createdCatalog.length,
  };
}

export async function updateEquipmentConsumableShipment(
  shipmentId: string,
  input: {
    items: readonly MaterialItem[];
    deliveryNote?: string | null;
    meterBw?: number | null;
    meterColor?: number | null;
    notes?: string | null;
    shippedAt?: string;
    actorId?: string | null;
  }
): Promise<{
  shipment: EquipmentConsumableShipment;
  createdCatalogCount: number;
}> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }
  if (!isOnline()) {
    throw new Error('Se requiere conexión a internet para actualizar el envío.');
  }

  const cleanItems = normalizeShipmentItems(input.items);
  if (cleanItems.length === 0) {
    throw new Error('Añade al menos un consumible o pieza al envío.');
  }

  const patch: Record<string, unknown> = {
    items: cleanItems,
    delivery_note: input.deliveryNote?.trim() || null,
    meter_bw: input.meterBw ?? null,
    meter_color: input.meterColor ?? null,
    notes: input.notes?.trim() || null,
  };
  if (input.shippedAt) {
    patch.shipped_at = input.shippedAt;
  }

  const { data, error } = await supabase
    .from('equipment_consumable_shipments')
    .update(patch)
    .eq('id', shipmentId)
    .select('*')
    .single();

  if (error) {
    throw new Error(error.message);
  }

  const createdCatalog = await ensurePartsCatalogItems(
    cleanItems.map((i) => ({ name: i.name, ref: i.ref })),
    { department: 'tech', createdBy: input.actorId || null }
  );

  return {
    shipment: normalizeShipmentRow(data as EquipmentConsumableShipment),
    createdCatalogCount: createdCatalog.length,
  };
}

export async function deleteEquipmentConsumableShipment(
  shipmentId: string,
  actor?: Pick<Profile, 'id'> | null,
  reason?: string
): Promise<void> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }
  if (!isOnline()) {
    throw new Error('Se requiere conexión a internet para eliminar el envío.');
  }

  const { error } = await supabase
    .from('equipment_consumable_shipments')
    .update({
      deleted_at: new Date().toISOString(),
      deleted_by: actor?.id ?? null,
      deletion_reason: reason?.trim() || null,
    })
    .eq('id', shipmentId)
    .is('deleted_at', null);

  if (error) {
    if (isMissingConsumableDeletedAtColumnError(error)) {
      throw new Error(
        'Ejecuta primero la migración SQL 0046_consumable_shipments_trash.sql en Supabase para enviar envíos de consumibles a la Papelera General.'
      );
    }
    throw new Error(error.message);
  }
}
