import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { resolveDepartment } from '@/lib/departments';
import { useAppCache } from '@/store/app-cache';
import type { Department, PartCatalogItem } from '@/types/database';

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
