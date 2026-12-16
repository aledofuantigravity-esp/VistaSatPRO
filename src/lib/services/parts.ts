import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { resolveDepartment } from '@/lib/departments';
import {
  buildPartUsageHistory,
  computePartsUsageCounts,
  computePartsUsageStats,
  normalizeCatalogPartKey,
  type PartUsageHistorySummary,
  type PartUsageStat,
} from '@/lib/parts-catalog-helpers';
import { useAppCache } from '@/store/app-cache';
import type {
  Department,
  InstallationProductItem,
  MaterialItem,
  PartCatalogItem,
  Profile,
  Task,
} from '@/types/database';
import { isOnline } from './shared';

export { normalizeCatalogPartKey };

export interface CatalogPartDraftInput {
  name: string;
  ref?: string | null;
  category?: string | null;
}

/**
 * Devuelve únicamente los elementos cuya clave normalizada no exista todavía
 * en `existingParts` para el departamento indicado, deduplicando el propio lote.
 */
export function findMissingCatalogParts(
  items: readonly CatalogPartDraftInput[],
  existingParts: readonly Pick<PartCatalogItem, 'name' | 'department'>[],
  department: Department
): Array<{ name: string; ref: string | null; category: string | null }> {
  const existingKeys = new Set<string>();
  for (const part of existingParts) {
    if (resolveDepartment(part.department) !== department) continue;
    const key = normalizeCatalogPartKey(part.name);
    if (key) existingKeys.add(key);
  }

  const missing: Array<{ name: string; ref: string | null; category: string | null }> = [];
  const seenInBatch = new Set<string>();

  for (const raw of items) {
    const cleanName = (raw.name ?? '').trim().replace(/\s+/g, ' ');
    if (!cleanName) continue;
    const key = normalizeCatalogPartKey(cleanName);
    if (!key || existingKeys.has(key) || seenInBatch.has(key)) continue;
    seenInBatch.add(key);
    missing.push({
      name: cleanName,
      ref: raw.ref?.trim() || null,
      category: raw.category?.trim() || null,
    });
  }

  return missing;
}

const PARTS_CACHE_TTL_MS = 60_000;
let inFlightParts: Promise<{ parts: PartCatalogItem[]; migrationPending?: boolean }> | null = null;

export async function listPartsCatalog(options?: {
  force?: boolean;
}): Promise<{
  parts: PartCatalogItem[];
  migrationPending?: boolean;
}> {
  const force = Boolean(options?.force);
  const cache = useAppCache.getState();
  if (
    !force &&
    cache.partsLoadedAt !== null &&
    Date.now() - cache.partsLoadedAt < PARTS_CACHE_TTL_MS
  ) {
    return { parts: cache.partsCatalog };
  }

  if (!force && inFlightParts) return inFlightParts;

  const run = (async (): Promise<{ parts: PartCatalogItem[]; migrationPending?: boolean }> => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return { parts: [] };

    const PAGE_SIZE = 1000;
    const allParts: PartCatalogItem[] = [];

    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await supabase
        .from('parts_catalog')
        .select('*')
        .is('deleted_at', null)
        .order('name', { ascending: true })
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);

      if (error) {
        if (error.code === '42P01' || error.code === 'PGRST205') {
          return { parts: [], migrationPending: true };
        }
        throw new Error(error.message);
      }

      const batch = (data || []) as PartCatalogItem[];
      allParts.push(...batch);
      if (batch.length < PAGE_SIZE) break;
    }

    useAppCache.getState().setPartsCatalog(allParts);
    return { parts: allParts };
  })().finally(() => {
    if (inFlightParts === run) inFlightParts = null;
  });

  if (!force) inFlightParts = run;
  return run;
}

export async function createPartCatalogItem(input: {
  name: string;
  ref?: string | null;
  category?: string | null;
  unit_cost?: number | null;
  notes?: string | null;
  department?: Department;
  created_by?: string | null;
}): Promise<PartCatalogItem> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const { data, error } = await supabase
    .from('parts_catalog')
    .insert({
      name: input.name.trim(),
      ref: input.ref?.trim() || null,
      category: input.category?.trim() || null,
      unit_cost: input.unit_cost ?? null,
      notes: input.notes?.trim() || null,
      department: resolveDepartment(input.department),
      created_by: input.created_by || null,
    })
    .select()
    .single();

  if (error) {
    if (error.code === '42P01' || error.code === 'PGRST205') {
      throw new Error(
        'Falta aplicar la migración 0013 en Supabase para activar el Catálogo de Productos / Servicios.'
      );
    }
    if (error.code === '42501') {
      throw new Error(
        'No tienes permisos para crear elementos en este departamento.'
      );
    }
    throw new Error(error.message);
  }

  const created = data as PartCatalogItem;
  const current = useAppCache.getState().partsCatalog;
  useAppCache.getState().setPartsCatalog(
    [...current, created].sort((a, b) => a.name.localeCompare(b.name))
  );
  return created;
}

export async function updatePartCatalogItem(
  partId: string,
  patch: Partial<
    Pick<
      PartCatalogItem,
      'name' | 'ref' | 'category' | 'unit_cost' | 'notes' | 'department' | 'is_active'
    >
  >
): Promise<PartCatalogItem> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const { data, error } = await supabase
    .from('parts_catalog')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', partId)
    .select()
    .single();

  if (error) throw new Error(error.message);
  const updated = data as PartCatalogItem;
  const current = useAppCache.getState().partsCatalog;
  useAppCache.getState().setPartsCatalog(
    current.map((p) => (p.id === partId ? updated : p))
  );
  return updated;
}

export async function deletePartCatalogItem(
  partId: string,
  actor?: Pick<Profile, 'id'> | null,
  reason?: string
): Promise<void> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const nowIso = new Date().toISOString();
  const { error } = await supabase
    .from('parts_catalog')
    .update({
      deleted_at: nowIso,
      deleted_by: actor?.id ?? null,
      deletion_reason: reason?.trim() || null,
      is_active: false,
      updated_at: nowIso,
    })
    .eq('id', partId);
  if (error) throw new Error(error.message);
  const current = useAppCache.getState().partsCatalog;
  useAppCache.getState().setPartsCatalog(current.filter((p) => p.id !== partId));
}

export async function listPartsUsageStats(
  parts: readonly Pick<PartCatalogItem, 'id' | 'name' | 'department'>[]
): Promise<Record<string, PartUsageStat>> {
  if (parts.length === 0) return {};
  const supabase = getSupabaseBrowserClient();
  if (!supabase || !isOnline()) {
    return computePartsUsageStats(parts, useAppCache.getState().tasks);
  }

  try {
    const { data, error } = await supabase
      .from('tasks')
      .select(
        'id, department, deleted_at, materials_used, installation_products, created_at, updated_at, completed_at'
      )
      .is('deleted_at', null);

    if (error) {
      return computePartsUsageStats(parts, useAppCache.getState().tasks);
    }

    return computePartsUsageStats(
      parts,
      (data || []) as Pick<
        Task,
        | 'id'
        | 'department'
        | 'deleted_at'
        | 'materials_used'
        | 'installation_products'
        | 'created_at'
        | 'updated_at'
        | 'completed_at'
      >[]
    );
  } catch {
    return computePartsUsageStats(parts, useAppCache.getState().tasks);
  }
}

/**
 * Obtiene el historial detallado de usos (partes, fechas, cantidades, clientes, técnicos y S/N)
 * de un producto/servicio concreto bajo demanda al abrir su Ficha 360°.
 */
export async function listPartUsageHistory(
  part: PartCatalogItem,
  viewer?: Pick<Profile, 'id' | 'role' | 'department'>
): Promise<PartUsageHistorySummary> {
  const targetDept = resolveDepartment(part.department);
  const filterByViewer = (list: readonly Task[]) => {
    if (viewer?.role === 'technician') {
      return list.filter(
        (t) => t.assigned_to === viewer.id || t.created_by === viewer.id
      );
    }
    return [...list];
  };

  const supabase = getSupabaseBrowserClient();
  if (!supabase || !isOnline()) {
    return buildPartUsageHistory(
      part,
      filterByViewer(useAppCache.getState().tasks)
    );
  }

  try {
    let query = supabase
      .from('tasks')
      .select(
        'id, code, department, task_type, status, customer_id, equipment_ref, equipment_sn, crm_delivery_note, problem_desc, materials_used, installation_products, created_at, updated_at, completed_at, deleted_at, assigned_to, created_by, customer:customers(id, name, city), assignee:profiles!tasks_assigned_to_fkey(id, full_name)'
      )
      .eq('department', targetDept)
      .is('deleted_at', null)
      .order('created_at', { ascending: false });

    if (viewer?.role === 'technician') {
      query = query.or(`assigned_to.eq.${viewer.id},created_by.eq.${viewer.id}`);
    }

    const { data, error } = await query;
    if (error) {
      return buildPartUsageHistory(
        part,
        filterByViewer(useAppCache.getState().tasks)
      );
    }

    return buildPartUsageHistory(
      part,
      filterByViewer((data || []) as unknown as Task[])
    );
  } catch {
    return buildPartUsageHistory(
      part,
      filterByViewer(useAppCache.getState().tasks)
    );
  }
}

/**
 * Obtiene el número de partes activos en los que aparece cada elemento del catálogo.
 */
export async function listPartsUsageCounts(
  parts: readonly Pick<PartCatalogItem, 'id' | 'name' | 'department'>[]
): Promise<Record<string, number>> {
  if (parts.length === 0) return {};
  const supabase = getSupabaseBrowserClient();
  if (!supabase || !isOnline()) {
    return computePartsUsageCounts(parts, useAppCache.getState().tasks);
  }

  try {
    const { data, error } = await supabase
      .from('tasks')
      .select('id, department, deleted_at, materials_used, installation_products')
      .is('deleted_at', null);

    if (error) {
      return computePartsUsageCounts(parts, useAppCache.getState().tasks);
    }

    return computePartsUsageCounts(
      parts,
      (data || []) as Pick<
        Task,
        'id' | 'department' | 'deleted_at' | 'materials_used' | 'installation_products'
      >[]
    );
  } catch {
    return computePartsUsageCounts(parts, useAppCache.getState().tasks);
  }
}

/**
 * Fusiona uno o varios productos duplicados del mismo departamento en un producto principal,
 * actualizando opcionalmente los partes existentes antes de eliminar los duplicados.
 */
export async function mergeCatalogParts(
  primaryPart: PartCatalogItem,
  duplicateParts: readonly PartCatalogItem[],
  options: { updateTasks: boolean }
): Promise<{ deletedCount: number; updatedTasksCount: number }> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const targetDept = resolveDepartment(primaryPart.department);
  const validDuplicates = duplicateParts.filter(
    (d) => d.id !== primaryPart.id && resolveDepartment(d.department) === targetDept
  );
  if (validDuplicates.length === 0) {
    throw new Error('Selecciona al menos un duplicado del mismo departamento para fusionar.');
  }

  const duplicateKeys = new Set(
    validDuplicates.map((d) => normalizeCatalogPartKey(d.name)).filter(Boolean)
  );
  let updatedTasksCount = 0;

  if (options.updateTasks && duplicateKeys.size > 0) {
    const { data: deptTasks, error: tasksErr } = await supabase
      .from('tasks')
      .select('id, materials_used, installation_products')
      .eq('department', targetDept)
      .is('deleted_at', null);

    if (tasksErr) throw new Error(tasksErr.message);

    for (const row of (deptTasks || []) as Array<{
      id: string;
      materials_used?: MaterialItem[] | null;
      installation_products?: InstallationProductItem[] | null;
    }>) {
      let changed = false;

      const nextMaterials = Array.isArray(row.materials_used)
        ? row.materials_used.map((m) => {
            if (!duplicateKeys.has(normalizeCatalogPartKey(m?.name))) return m;
            changed = true;
            return {
              ...m,
              name: primaryPart.name,
              ref: m.ref?.trim() ? m.ref : primaryPart.ref || undefined,
            };
          })
        : undefined;

      const nextProducts = Array.isArray(row.installation_products)
        ? row.installation_products.map((p) => {
            if (!duplicateKeys.has(normalizeCatalogPartKey(p?.name))) return p;
            changed = true;
            return {
              ...p,
              name: primaryPart.name,
            };
          })
        : undefined;

      if (!changed) continue;

      const patch: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
      };
      if (nextMaterials) patch.materials_used = nextMaterials;
      if (nextProducts) patch.installation_products = nextProducts;

      const { error: updErr } = await supabase
        .from('tasks')
        .update(patch)
        .eq('id', row.id);
      if (updErr) throw new Error(updErr.message);
      updatedTasksCount += 1;
    }

    if (updatedTasksCount > 0) {
      useAppCache.getState().invalidateTasks();
    }
  }

  const dupIds = validDuplicates.map((d) => d.id);
  const { error: delErr } = await supabase
    .from('parts_catalog')
    .delete()
    .in('id', dupIds);
  if (delErr) throw new Error(delErr.message);

  const dupIdSet = new Set(dupIds);
  const current = useAppCache.getState().partsCatalog;
  useAppCache
    .getState()
    .setPartsCatalog(current.filter((p) => !dupIdSet.has(p.id)));

  return {
    deletedCount: validDuplicates.length,
    updatedTasksCount,
  };
}

/**
 * Registra automáticamente en `parts_catalog` los productos/servicios introducidos manualmente
 * en un parte si aún no existían en ese departamento. No bloquea el guardado del parte si falla.
 */
export async function ensurePartsCatalogItems(
  items: readonly CatalogPartDraftInput[],
  options: {
    department?: Department | string | null;
    createdBy?: string | null;
  }
): Promise<PartCatalogItem[]> {
  if (!isOnline() || items.length === 0) return [];
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return [];

  const targetDept = resolveDepartment(options.department);

  try {
    const cache = useAppCache.getState();
    let existing = cache.partsCatalog;
    if (cache.partsLoadedAt === null) {
      const loaded = await listPartsCatalog();
      if (loaded.migrationPending) return [];
      existing = loaded.parts;
    }

    const missing = findMissingCatalogParts(items, existing, targetDept);
    if (missing.length === 0) return [];

    const rows = missing.map((item) => ({
      name: item.name,
      ref: item.ref,
      category: item.category,
      department: targetDept,
      created_by: options.createdBy || null,
    }));

    const { data, error } = await supabase
      .from('parts_catalog')
      .insert(rows)
      .select();

    if (error) {
      console.warn('[PartsCatalog] Auto-registro omitido:', error.message);
      return [];
    }

    const created = (data || []) as PartCatalogItem[];
    if (created.length > 0) {
      const latest = useAppCache.getState().partsCatalog;
      const mergedMap = new Map<string, PartCatalogItem>();
      for (const p of latest) mergedMap.set(p.id, p);
      for (const p of created) mergedMap.set(p.id, p);
      useAppCache
        .getState()
        .setPartsCatalog(
          Array.from(mergedMap.values()).sort((a, b) => a.name.localeCompare(b.name))
        );
    }
    return created;
  } catch (err) {
    console.warn('[PartsCatalog] Error en auto-registro:', err);
    return [];
  }
}
