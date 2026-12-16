import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { resolveDepartment } from '@/lib/departments';
import { useAppCache, type CustomerTaskSummaryRow } from '@/store/app-cache';
import {
  normalizeTaskStatus,
  type AdminDepartmentScope,
  type Customer,
  type Profile,
  type Task,
} from '@/types/database';
import { isOnline } from './shared';

const CUSTOMERS_CACHE_TTL_MS = 45_000;
let inFlightCustomers: Promise<Customer[]> | null = null;
let inFlightCounts: Promise<Record<string, { total: number; active: number }>> | null = null;

export async function listCustomers(options?: { force?: boolean }): Promise<Customer[]> {
  const force = Boolean(options?.force);
  const cache = useAppCache.getState();
  if (
    !force &&
    cache.customersLoadedAt !== null &&
    Date.now() - cache.customersLoadedAt < CUSTOMERS_CACHE_TTL_MS
  ) {
    return cache.customers;
  }

  if (!force && inFlightCustomers) return inFlightCustomers;

  const run = (async (): Promise<Customer[]> => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return [];

    const PAGE_SIZE = 1000;
    const allCustomers: Customer[] = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await supabase
        .from('customers')
        .select('*')
        .eq('is_active', true)
        .is('deleted_at', null)
        .is('archived_at', null)
        .order('name', { ascending: true })
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (error) throw new Error(error.message);
      const batch = (data || []) as Customer[];
      allCustomers.push(...batch);
      if (batch.length < PAGE_SIZE) break;
    }

    useAppCache.getState().setCustomers(allCustomers);
    return allCustomers;
  })().finally(() => {
    if (inFlightCustomers === run) inFlightCustomers = null;
  });

  if (!force) inFlightCustomers = run;
  return run;
}

/**
 * Obtiene el número de partes totales y activos por cliente mediante una consulta ligera
 * sin descargar descripciones, adjuntos ni joins.
 */
export async function listCustomerTaskCounts(options?: {
  force?: boolean;
}): Promise<Record<string, { total: number; active: number }>> {
  const force = Boolean(options?.force);
  const cache = useAppCache.getState();
  if (
    !force &&
    cache.customerCountsLoadedAt !== null &&
    Date.now() - cache.customerCountsLoadedAt < CUSTOMERS_CACHE_TTL_MS
  ) {
    return cache.customerCounts;
  }

  if (!force && inFlightCounts) return inFlightCounts;

  const run = (async (): Promise<Record<string, { total: number; active: number }>> => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return {};

    const { data, error } = await supabase
      .from('tasks')
      .select('customer_id, status, department')
      .is('deleted_at', null);

    if (error) throw new Error(error.message);

    const counts: Record<string, { total: number; active: number }> = {};
    const summaries: CustomerTaskSummaryRow[] = [];
    for (const row of (data || []) as Array<{
      customer_id: string;
      status: string;
      department?: string | null;
    }>) {
      summaries.push({
        customer_id: row.customer_id,
        status: row.status,
        department: resolveDepartment(row.department),
      });
      const entry = counts[row.customer_id] || { total: 0, active: 0 };
      entry.total += 1;
      const st = normalizeTaskStatus(row.status);
      if (st !== 'completed' && st !== 'cancelled') {
        entry.active += 1;
      }
      counts[row.customer_id] = entry;
    }

    useAppCache.getState().setCustomerCounts(counts, summaries);
    return counts;
  })().finally(() => {
    if (inFlightCounts === run) inFlightCounts = null;
  });

  if (!force) inFlightCounts = run;
  return run;
}

/**
 * Carga bajo demanda los partes activos de un cliente concreto al abrir su ficha.
 */
export async function listTasksByCustomer(
  customerId: string,
  _viewer?: Profile
): Promise<Task[]> {
  void _viewer;
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('tasks')
    .select(
      '*, customer:customers(*), assignee:profiles!tasks_assigned_to_fkey(*), creator:profiles!tasks_created_by_fkey(*)'
    )
    .eq('customer_id', customerId)
    .is('deleted_at', null)
    .order('created_at', { ascending: false });

  if (error) throw new Error(error.message);
  return ((data || []) as Task[]).map((row) => ({
    ...row,
    status: normalizeTaskStatus(row.status),
  }));
}

export async function createCustomer(
  input: Omit<Customer, 'id' | 'created_at' | 'updated_at' | 'is_active' | 'country'> & {
    country?: string;
  }
): Promise<Customer> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const { data, error } = await supabase
    .from('customers')
    .insert({ ...input, country: input.country || 'ES' })
    .select()
    .single();
  if (error) throw new Error(error.message);
  const created = data as Customer;
  const current = useAppCache.getState().customers;
  useAppCache.getState().setCustomers(
    [...current, created].sort((a, b) => a.name.localeCompare(b.name))
  );
  return created;
}

export async function updateCustomer(
  customerId: string,
  patch: Partial<Customer>
): Promise<Customer> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const { data, error } = await supabase
    .from('customers')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', customerId)
    .select()
    .single();
  if (error) throw new Error(error.message);
  const updated = data as Customer;
  const current = useAppCache.getState().customers;
  useAppCache.getState().setCustomers(
    current.map((c) => (c.id === customerId ? updated : c))
  );
  return updated;
}

export interface MergeCustomersResult {
  targetId: string;
  mergedCount: number;
  movedTasks: number;
  movedEquipments: number;
  movedTransfers: number;
}

export async function mergeDuplicateCustomers(
  targetCustomerId: string,
  duplicateCustomerIds: string[]
): Promise<MergeCustomersResult> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }
  if (!isOnline()) {
    throw new Error('Se requiere conexión a internet para fusionar clientes duplicados.');
  }

  const cleanDuplicates = Array.from(
    new Set(duplicateCustomerIds.filter((id) => id && id !== targetCustomerId))
  );
  if (cleanDuplicates.length === 0) {
    throw new Error('Selecciona al menos un cliente duplicado diferente del principal.');
  }

  const { data, error } = await supabase.rpc('merge_duplicate_customers', {
    p_target_id: targetCustomerId,
    p_duplicate_ids: cleanDuplicates,
  });

  if (error) {
    if (
      error.code === '42883' ||
      error.code === 'PGRST202' ||
      error.message?.includes('merge_duplicate_customers')
    ) {
      throw new Error(
        'Falta ejecutar la migración SQL 0036 en Supabase para habilitar la fusión atómica de clientes.'
      );
    }
    throw new Error(error.message);
  }

  const cache = useAppCache.getState();
  cache.invalidateCustomers();
  cache.invalidateTasks();
  cache.invalidateEquipments();

  const raw = (data || {}) as Record<string, unknown>;
  return {
    targetId: String(raw.target_id || targetCustomerId),
    mergedCount: Number(raw.merged_count || cleanDuplicates.length),
    movedTasks: Number(raw.moved_tasks || 0),
    movedEquipments: Number(raw.moved_equipments || 0),
    movedTransfers: Number(raw.moved_transfers || 0),
  };
}

export async function softDeleteCustomer(
  customerId: string,
  reason: string | undefined,
  actor: Profile,
  adminScope?: AdminDepartmentScope
): Promise<void> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  // No permitir enviar a papelera si el cliente tiene partes activos abiertos
  const { count: openCount, error: openErr } = await supabase
    .from('tasks')
    .select('id', { count: 'exact', head: true })
    .eq('customer_id', customerId)
    .is('deleted_at', null)
    .not('status', 'in', '("completed","cancelled")');

  if (openErr) throw new Error(openErr.message);
  if ((openCount ?? 0) > 0) {
    throw new Error(
      `No se puede eliminar este cliente porque tiene ${openCount} parte(s) abiertos. Ciérralos o cancélalos primero.`
    );
  }

  const deletedDepartment =
    actor.role === 'admin'
      ? adminScope === 'tech' || adminScope === 'project'
        ? adminScope
        : null
      : resolveDepartment(actor.department);

  const nowIso = new Date().toISOString();
  const { error } = await supabase
    .from('customers')
    .update({
      deleted_at: nowIso,
      deleted_by: actor.id,
      deleted_department: deletedDepartment,
      deletion_reason: reason?.trim() || null,
      is_active: false,
      updated_at: nowIso,
    })
    .eq('id', customerId);

  if (error) throw new Error(error.message);

  const cache = useAppCache.getState();
  cache.setCustomers(cache.customers.filter((c) => c.id !== customerId));
}
