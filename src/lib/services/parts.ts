import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { resolveDepartment } from '@/lib/departments';
import { useAppCache } from '@/store/app-cache';
import type { Department, PartCatalogItem } from '@/types/database';
import { isOnline } from './shared';

/**
 * Normaliza el nombre de un producto o servicio para detectar duplicados
 * ignorando mayúsculas, tildes y espacios repetidos.
 */
export function normalizeCatalogPartKey(name?: string | null): string {
  return (name ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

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

    const { data, error } = await supabase
      .from('parts_catalog')
      .select('*')
      .order('name', { ascending: true });

    if (error) {
      if (error.code === '42P01' || error.code === 'PGRST205') {
        return { parts: [], migrationPending: true };
      }
      throw new Error(error.message);
    }

    const parts = (data || []) as PartCatalogItem[];
    useAppCache.getState().setPartsCatalog(parts);
    return { parts };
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

export async function deletePartCatalogItem(partId: string): Promise<void> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const { error } = await supabase.from('parts_catalog').delete().eq('id', partId);
  if (error) throw new Error(error.message);
  const current = useAppCache.getState().partsCatalog;
  useAppCache.getState().setPartsCatalog(current.filter((p) => p.id !== partId));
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
