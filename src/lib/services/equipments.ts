import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { normalizeSerialNumber } from '@/lib/equipment-history';
import { useAppCache } from '@/store/app-cache';
import type { Equipment, EquipmentStatus, TaskType } from '@/types/database';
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

export async function createEquipment(input: {
  serial_number: string;
  model: string;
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

  const { data, error } = await supabase
    .from('equipments')
    .insert({
      serial_number: cleanSn,
      normalized_serial: normSn,
      model: cleanModel,
      customer_id: input.customer_id || null,
      department: 'tech',
      location: input.location?.trim() || null,
      notes: input.notes?.trim() || null,
      status: input.status || 'active',
      created_by: input.created_by || null,
    })
    .select(EQUIPMENT_SELECT)
    .single();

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
      'serial_number' | 'model' | 'customer_id' | 'location' | 'notes' | 'status'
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

  const { data, error } = await supabase
    .from('equipments')
    .update(payload)
    .eq('id', equipmentId)
    .select(EQUIPMENT_SELECT)
    .single();

  if (error) {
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

export async function deleteEquipment(equipmentId: string): Promise<void> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const { error } = await supabase.from('equipments').delete().eq('id', equipmentId);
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
      .maybeSingle();

    if (selErr) return null;

    if (!existing) {
      const { data: inserted, error: insErr } = await supabase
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
