import type { SupabaseClient } from '@supabase/supabase-js';
import {
  ATTACHMENT_BUCKET_NAME,
  extractStoragePathFromUrlOrPath,
} from '@/lib/storage-monitor';
import { getTrashCutoffIso, TRASH_RETENTION_DAYS } from '@/lib/trash-purge';
import type { Department } from '@/types/database';

const STORAGE_REMOVE_CHUNK_SIZE = 100;

export interface TrashPurgeSummary {
  purgedCount: number;
  attachmentsDeleted: number;
  storageObjectsDeleted: number;
  freedBytes: number;
  purgedCodes: string[];
}

export interface TrashPurgeResult extends TrashPurgeSummary {
  cutoffIso: string;
}

async function removeStoragePathsInChunks(
  supabaseAdmin: SupabaseClient,
  paths: string[]
): Promise<number> {
  const uniquePaths = Array.from(new Set(paths.map((p) => p.trim()).filter(Boolean)));
  if (uniquePaths.length === 0) return 0;

  let removed = 0;
  for (let i = 0; i < uniquePaths.length; i += STORAGE_REMOVE_CHUNK_SIZE) {
    const chunk = uniquePaths.slice(i, i + STORAGE_REMOVE_CHUNK_SIZE);
    const { error } = await supabaseAdmin.storage.from(ATTACHMENT_BUCKET_NAME).remove(chunk);
    if (error) {
      throw new Error(`Error al eliminar archivos de Storage: ${error.message}`);
    }
    removed += chunk.length;
  }
  return removed;
}

/**
 * Purga definitivamente un conjunto concreto de partes que estén en la papelera:
 * 1) Elimina primero sus adjuntos y firmas del bucket Storage `task-attachments`.
 * 2) Elimina los registros de `attachments`.
 * 3) Ejecuta el RPC `purge_trashed_tasks` en PostgreSQL para borrar los partes y su cascada.
 */
export async function purgeTrashedTasksByIds(
  supabaseAdmin: SupabaseClient,
  taskIds: string[]
): Promise<TrashPurgeSummary> {
  const uniqueIds = Array.from(new Set(taskIds.map((id) => id.trim()).filter(Boolean)));
  if (uniqueIds.length === 0) {
    return {
      purgedCount: 0,
      attachmentsDeleted: 0,
      storageObjectsDeleted: 0,
      freedBytes: 0,
      purgedCodes: [],
    };
  }

  const { data: trashedRows, error: tasksErr } = await supabaseAdmin
    .from('tasks')
    .select('id, code, client_signature_url')
    .in('id', uniqueIds)
    .not('deleted_at', 'is', null);

  if (tasksErr) {
    throw new Error(`Error al consultar partes en papelera: ${tasksErr.message}`);
  }

  const validTasks = (trashedRows || []) as Array<{
    id: string;
    code: string;
    client_signature_url: string | null;
  }>;

  if (validTasks.length === 0) {
    return {
      purgedCount: 0,
      attachmentsDeleted: 0,
      storageObjectsDeleted: 0,
      freedBytes: 0,
      purgedCodes: [],
    };
  }

  const validIds = validTasks.map((t) => t.id);
  const purgedCodes = validTasks.map((t) => t.code);

  const { data: attRows, error: attErr } = await supabaseAdmin
    .from('attachments')
    .select('id, storage_path, file_size')
    .in('task_id', validIds);

  if (attErr) {
    throw new Error(`Error al consultar adjuntos de la papelera: ${attErr.message}`);
  }

  const attList = (attRows || []) as Array<{
    id: string;
    storage_path: string;
    file_size: number | null;
  }>;

  const freedBytes = attList.reduce(
    (acc, row) => acc + Math.max(0, Number(row.file_size || 0)),
    0
  );

  const storagePaths: string[] = [];
  for (const att of attList) {
    const clean = extractStoragePathFromUrlOrPath(att.storage_path);
    if (clean) storagePaths.push(clean);
  }
  for (const task of validTasks) {
    const sig = extractStoragePathFromUrlOrPath(task.client_signature_url);
    if (sig) storagePaths.push(sig);
  }

  const storageObjectsDeleted = await removeStoragePathsInChunks(supabaseAdmin, storagePaths);

  if (attList.length > 0) {
    const { error: delAttErr } = await supabaseAdmin
      .from('attachments')
      .delete()
      .in('task_id', validIds);
    if (delAttErr) {
      throw new Error(`Error al eliminar registros de adjuntos: ${delAttErr.message}`);
    }
  }

  const { data: rpcDeletedCount, error: rpcErr } = await supabaseAdmin.rpc(
    'purge_trashed_tasks',
    { p_task_ids: validIds }
  );

  if (rpcErr) {
    throw new Error(`Error en RPC purge_trashed_tasks: ${rpcErr.message}`);
  }

  return {
    purgedCount: typeof rpcDeletedCount === 'number' ? rpcDeletedCount : validIds.length,
    attachmentsDeleted: attList.length,
    storageObjectsDeleted,
    freedBytes,
    purgedCodes,
  };
}

/**
 * Busca y purga automáticamente todos los partes en la papelera cuyo `deleted_at`
 * haya superado los días de retención (30 días naturales por defecto).
 */
export async function purgeExpiredTrashedTasks(
  supabaseAdmin: SupabaseClient,
  options?: {
    retentionDays?: number;
    department?: Department | 'all';
    nowMs?: number;
    limit?: number;
  }
): Promise<TrashPurgeResult> {
  const retentionDays = options?.retentionDays ?? TRASH_RETENTION_DAYS;
  const cutoffIso = getTrashCutoffIso(retentionDays, options?.nowMs);
  const limit = options?.limit ?? 500;

  let query = supabaseAdmin
    .from('tasks')
    .select('id')
    .not('deleted_at', 'is', null)
    .lte('deleted_at', cutoffIso)
    .order('deleted_at', { ascending: true })
    .limit(limit);

  if (options?.department && options.department !== 'all') {
    query = query.eq('department', options.department);
  }

  const { data: expiredRows, error: queryErr } = await query;
  if (queryErr) {
    throw new Error(`Error al buscar partes vencidos en papelera: ${queryErr.message}`);
  }

  const expiredIds = ((expiredRows || []) as Array<{ id: string }>).map((row) => row.id);
  if (expiredIds.length === 0) {
    return {
      purgedCount: 0,
      attachmentsDeleted: 0,
      storageObjectsDeleted: 0,
      freedBytes: 0,
      purgedCodes: [],
      cutoffIso,
    };
  }

  const summary = await purgeTrashedTasksByIds(supabaseAdmin, expiredIds);
  return {
    ...summary,
    cutoffIso,
  };
}
