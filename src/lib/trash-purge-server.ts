import type { SupabaseClient } from '@supabase/supabase-js';
import { getUserRoleDisplayLabel, resolveDepartment } from '@/lib/departments';
import {
  ATTACHMENT_BUCKET_NAME,
  extractStoragePathFromUrlOrPath,
  formatBytesEs,
} from '@/lib/storage-monitor';
import {
  canViewerSeeTrashItem,
  getTrashCutoffIso,
  isTaskExpiredInTrash,
  TRASH_RETENTION_DAYS,
  type TrashEntityType,
  type UnifiedTrashItem,
} from '@/lib/trash-purge';
import {
  resolveTaskType,
  type AdminDepartmentScope,
  type Department,
  type TaskType,
  type UserRole,
} from '@/types/database';

const STORAGE_REMOVE_CHUNK_SIZE = 100;

export class TrashServiceError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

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

export interface UnifiedTrashPurgeResult {
  purgedCount: number;
  archivedCustomers: number;
  storageObjectsDeleted: number;
  freedBytes: number;
  cutoffIso: string;
  byType: Record<TrashEntityType, number>;
}

function isMissingColumnError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === '42703' || err.code === '42P01' || err.code === 'PGRST205') return true;
  const msg = (err.message || '').toLowerCase();
  return msg.includes('deleted_at') && (msg.includes('does not exist') || msg.includes('column'));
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
      throw new TrashServiceError(`Error al eliminar archivos de Storage: ${error.message}`, 500);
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
    throw new TrashServiceError(`Error al consultar partes en papelera: ${tasksErr.message}`, 500);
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
    throw new TrashServiceError(`Error al consultar adjuntos de la papelera: ${attErr.message}`, 500);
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
      throw new TrashServiceError(`Error al eliminar registros de adjuntos: ${delAttErr.message}`, 500);
    }
  }

  const { data: rpcDeletedCount, error: rpcErr } = await supabaseAdmin.rpc(
    'purge_trashed_tasks',
    { p_task_ids: validIds }
  );

  if (rpcErr) {
    throw new TrashServiceError(`Error en RPC purge_trashed_tasks: ${rpcErr.message}`, 500);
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
    throw new TrashServiceError(`Error al buscar partes vencidos en papelera: ${queryErr.message}`, 500);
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

/**
 * Lista todos los elementos presentes en la Papelera General filtrados estrictamente
 * según el rol y ámbito del usuario autenticado.
 */
export async function listUnifiedTrashForViewer(
  supabaseAdmin: SupabaseClient,
  viewer: { id: string; role: UserRole; department?: Department | null },
  options?: { adminScope?: AdminDepartmentScope }
): Promise<{
  items: UnifiedTrashItem[];
  countsByType: Record<TrashEntityType, number>;
  expiredCount: number;
  migrationPending: boolean;
}> {
  let migrationPending = false;

  const [
    profilesRes,
    tasksRes,
    customersRes,
    equipmentsRes,
    shipmentsRes,
    partsRes,
    deletedProfilesRes,
    attachmentsRes,
    notesRes,
  ] = await Promise.all([
    supabaseAdmin.from('profiles').select('id, full_name'),
    supabaseAdmin
      .from('tasks')
      .select(
        'id, code, task_type, department, equipment_ref, problem_desc, deleted_at, deleted_by, deletion_reason, customer:customers(name)'
      )
      .not('deleted_at', 'is', null)
      .order('deleted_at', { ascending: false })
      .limit(400),
    supabaseAdmin
      .from('customers')
      .select(
        'id, name, city, tax_id, contact_name, contact_phone, deleted_at, deleted_by, deleted_department, deletion_reason'
      )
      .not('deleted_at', 'is', null)
      .order('deleted_at', { ascending: false })
      .limit(300),
    supabaseAdmin
      .from('equipments')
      .select(
        'id, serial_number, model, department, deleted_at, deleted_by, deletion_reason, customer:customers(name)'
      )
      .not('deleted_at', 'is', null)
      .order('deleted_at', { ascending: false })
      .limit(300),
    supabaseAdmin
      .from('equipment_consumable_shipments')
      .select(
        'id, equipment_id, customer_name, items, delivery_note, meter_bw, meter_color, shipped_at, deleted_at, deleted_by, deletion_reason, equipment:equipments(id, model, serial_number, department, deleted_at)'
      )
      .not('deleted_at', 'is', null)
      .order('deleted_at', { ascending: false })
      .limit(300),
    supabaseAdmin
      .from('parts_catalog')
      .select('id, name, ref, category, unit_cost, department, deleted_at, deleted_by, deletion_reason')
      .not('deleted_at', 'is', null)
      .order('deleted_at', { ascending: false })
      .limit(300),
    supabaseAdmin
      .from('profiles')
      .select('id, full_name, email, role, department, deleted_at, deleted_by, deletion_reason')
      .not('deleted_at', 'is', null)
      .order('deleted_at', { ascending: false })
      .limit(200),
    supabaseAdmin
      .from('attachments')
      .select(
        'id, task_id, file_name, file_size, attachment_kind, deleted_at, deleted_by, deletion_reason'
      )
      .not('deleted_at', 'is', null)
      .order('deleted_at', { ascending: false })
      .limit(300),
    supabaseAdmin
      .from('task_history')
      .select('id, task_id, note, deleted_at, deleted_by, deletion_reason')
      .eq('event_type', 'note_added')
      .not('deleted_at', 'is', null)
      .order('deleted_at', { ascending: false })
      .limit(300),
  ]);

  const profileNameMap = new Map<string, string>();
  for (const p of (profilesRes.data || []) as Array<{ id: string; full_name: string }>) {
    profileNameMap.set(p.id, p.full_name);
  }

  for (const res of [
    customersRes,
    equipmentsRes,
    shipmentsRes,
    partsRes,
    deletedProfilesRes,
    attachmentsRes,
    notesRes,
  ]) {
    if (isMissingColumnError(res.error)) {
      migrationPending = true;
    }
  }

  const rawAttachments = isMissingColumnError(attachmentsRes.error)
    ? []
    : ((attachmentsRes.data || []) as Array<{
        id: string;
        task_id: string;
        file_name: string;
        file_size: number | null;
        attachment_kind?: string | null;
        deleted_at: string;
        deleted_by: string | null;
        deletion_reason: string | null;
      }>);

  const rawNotes = isMissingColumnError(notesRes.error)
    ? []
    : ((notesRes.data || []) as Array<{
        id: string;
        task_id: string;
        note: string | null;
        deleted_at: string;
        deleted_by: string | null;
        deletion_reason: string | null;
      }>);

  // Resolver códigos/departamentos de partes padre para adjuntos y notas
  const parentTaskIds = Array.from(
    new Set([...rawAttachments.map((a) => a.task_id), ...rawNotes.map((n) => n.task_id)].filter(Boolean))
  );
  const parentTaskMap = new Map<string, { code: string; department: Department; deleted_at: string | null }>();
  if (parentTaskIds.length > 0) {
    const { data: parentTasks } = await supabaseAdmin
      .from('tasks')
      .select('id, code, department, deleted_at')
      .in('id', parentTaskIds);
    for (const pt of (parentTasks || []) as Array<{
      id: string;
      code: string;
      department?: string | null;
      deleted_at: string | null;
    }>) {
      parentTaskMap.set(pt.id, {
        code: pt.code,
        department: resolveDepartment(pt.department),
        deleted_at: pt.deleted_at,
      });
    }
  }

  // Comprobar qué clientes en papelera tienen partes históricos asociados
  const rawCustomers = isMissingColumnError(customersRes.error)
    ? []
    : ((customersRes.data || []) as Array<{
        id: string;
        name: string;
        city: string | null;
        tax_id: string | null;
        contact_name: string | null;
        contact_phone: string | null;
        deleted_at: string;
        deleted_by: string | null;
        deleted_department: Department | null;
        deletion_reason: string | null;
      }>);

  const customerHasTasksSet = new Set<string>();
  if (rawCustomers.length > 0) {
    const custIds = rawCustomers.map((c) => c.id);
    const { data: linkedTasks } = await supabaseAdmin
      .from('tasks')
      .select('customer_id')
      .in('customer_id', custIds);
    for (const row of (linkedTasks || []) as Array<{ customer_id: string }>) {
      customerHasTasksSet.add(row.customer_id);
    }
  }

  const allItems: UnifiedTrashItem[] = [];
  const getDeleterName = (uid: string | null | undefined) =>
    (uid ? profileNameMap.get(uid) : null) || 'Usuario';

  for (const t of (tasksRes.data || []) as Array<{
    id: string;
    code: string;
    task_type?: TaskType | null;
    department?: string | null;
    equipment_ref: string | null;
    problem_desc: string;
    deleted_at: string;
    deleted_by: string | null;
    deletion_reason: string | null;
    customer?: { name?: string | null } | Array<{ name?: string | null }> | null;
  }>) {
    const custObj = Array.isArray(t.customer) ? t.customer[0] : t.customer;
    allItems.push({
      id: t.id,
      entityType: 'task',
      title: t.code,
      subtitle: custObj?.name || null,
      meta: t.equipment_ref || t.problem_desc?.slice(0, 80) || null,
      department: resolveDepartment(t.department),
      taskType: resolveTaskType({ task_type: t.task_type ?? undefined }),
      deletedAt: t.deleted_at,
      deletedBy: t.deleted_by,
      deletedByName: getDeleterName(t.deleted_by),
      deletionReason: t.deletion_reason,
    });
  }

  for (const c of rawCustomers) {
    allItems.push({
      id: c.id,
      entityType: 'customer',
      title: c.name,
      subtitle: [c.city, c.tax_id].filter(Boolean).join(' · ') || null,
      meta: [c.contact_name, c.contact_phone].filter(Boolean).join(' · ') || null,
      department: c.deleted_department ?? null,
      deletedAt: c.deleted_at,
      deletedBy: c.deleted_by,
      deletedByName: getDeleterName(c.deleted_by),
      deletionReason: c.deletion_reason,
      hasHistoricalTasks: customerHasTasksSet.has(c.id),
    });
  }

  if (!isMissingColumnError(equipmentsRes.error)) {
    for (const eq of (equipmentsRes.data || []) as Array<{
      id: string;
      serial_number: string;
      model: string;
      department?: string | null;
      deleted_at: string;
      deleted_by: string | null;
      deletion_reason: string | null;
      customer?: { name?: string | null } | Array<{ name?: string | null }> | null;
    }>) {
      const custObj = Array.isArray(eq.customer) ? eq.customer[0] : eq.customer;
      allItems.push({
        id: eq.id,
        entityType: 'equipment',
        title: eq.model,
        subtitle: `S/N ${eq.serial_number}`,
        meta: custObj?.name ? `Cliente: ${custObj.name}` : null,
        department: resolveDepartment(eq.department || 'tech'),
        deletedAt: eq.deleted_at,
        deletedBy: eq.deleted_by,
        deletedByName: getDeleterName(eq.deleted_by),
        deletionReason: eq.deletion_reason,
      });
    }
  }

  if (!isMissingColumnError(shipmentsRes.error)) {
    for (const sh of (shipmentsRes.data || []) as Array<{
      id: string;
      equipment_id: string;
      customer_name: string | null;
      items: Array<{ name?: string; qty?: number }> | null;
      delivery_note: string | null;
      meter_bw: number | null;
      meter_color: number | null;
      shipped_at: string;
      deleted_at: string;
      deleted_by: string | null;
      deletion_reason: string | null;
      equipment?:
        | {
            id?: string;
            model?: string | null;
            serial_number?: string | null;
            department?: string | null;
            deleted_at?: string | null;
          }
        | Array<{
            id?: string;
            model?: string | null;
            serial_number?: string | null;
            department?: string | null;
            deleted_at?: string | null;
          }>
        | null;
    }>) {
      const eqObj = Array.isArray(sh.equipment) ? sh.equipment[0] : sh.equipment;
      const itemsList = Array.isArray(sh.items) ? sh.items : [];
      const firstItem = itemsList[0];
      const extraCount = Math.max(0, itemsList.length - 1);
      const title = firstItem?.name?.trim()
        ? `${firstItem.name.trim()} ×${Math.max(1, Number(firstItem.qty) || 1)}${
            extraCount > 0 ? ` (+${extraCount} más)` : ''
          }`
        : 'Envío de consumibles';
      const eqLabel = eqObj
        ? `${eqObj.model || 'Equipo'}${eqObj.serial_number ? ` (S/N ${eqObj.serial_number})` : ''}`
        : null;
      const subtitle = [eqLabel, sh.customer_name].filter(Boolean).join(' · ') || null;
      const metaParts = [
        sh.delivery_note?.trim() ? `Alb. ${sh.delivery_note.trim()}` : null,
        typeof sh.meter_bw === 'number' ? `B/N ${sh.meter_bw.toLocaleString('es-ES')}` : null,
        typeof sh.meter_color === 'number'
          ? `Col ${sh.meter_color.toLocaleString('es-ES')}`
          : null,
      ].filter(Boolean);

      allItems.push({
        id: sh.id,
        entityType: 'shipment',
        title,
        subtitle,
        meta: metaParts.length > 0 ? metaParts.join(' · ') : null,
        department: resolveDepartment(eqObj?.department || 'tech'),
        deletedAt: sh.deleted_at,
        deletedBy: sh.deleted_by,
        deletedByName: getDeleterName(sh.deleted_by),
        deletionReason: sh.deletion_reason,
        parentEquipmentId: sh.equipment_id,
      });
    }
  }

  if (!isMissingColumnError(partsRes.error)) {
    for (const p of (partsRes.data || []) as Array<{
      id: string;
      name: string;
      ref: string | null;
      category: string | null;
      unit_cost: number | null;
      department?: string | null;
      deleted_at: string;
      deleted_by: string | null;
      deletion_reason: string | null;
    }>) {
      allItems.push({
        id: p.id,
        entityType: 'part',
        title: p.name,
        subtitle: [p.ref ? `Ref: ${p.ref}` : null, p.category].filter(Boolean).join(' · ') || null,
        meta: typeof p.unit_cost === 'number' ? `Coste ref.: ${p.unit_cost.toFixed(2)} €` : null,
        department: resolveDepartment(p.department),
        deletedAt: p.deleted_at,
        deletedBy: p.deleted_by,
        deletedByName: getDeleterName(p.deleted_by),
        deletionReason: p.deletion_reason,
      });
    }
  }

  if (!isMissingColumnError(deletedProfilesRes.error)) {
    for (const u of (deletedProfilesRes.data || []) as Array<{
      id: string;
      full_name: string;
      email: string;
      role: UserRole;
      department: Department | null;
      deleted_at: string;
      deleted_by: string | null;
      deletion_reason: string | null;
    }>) {
      const roleLabel = getUserRoleDisplayLabel({ role: u.role, department: u.department });
      allItems.push({
        id: u.id,
        entityType: 'user',
        title: u.full_name,
        subtitle: u.email,
        meta: roleLabel,
        department: u.role === 'admin' ? null : resolveDepartment(u.department),
        deletedAt: u.deleted_at,
        deletedBy: u.deleted_by,
        deletedByName: getDeleterName(u.deleted_by),
        deletionReason: u.deletion_reason,
      });
    }
  }

  for (const att of rawAttachments) {
    const parent = parentTaskMap.get(att.task_id);
    // Si el parte padre está en papelera, su adjunto se gestiona junto con el parte
    if (parent?.deleted_at) continue;
    allItems.push({
      id: att.id,
      entityType: 'attachment',
      title: att.file_name,
      subtitle: parent ? `Parte ${parent.code}` : 'Parte no disponible',
      meta: att.file_size ? formatBytesEs(att.file_size) : null,
      department: parent ? parent.department : null,
      deletedAt: att.deleted_at,
      deletedBy: att.deleted_by,
      deletedByName: getDeleterName(att.deleted_by),
      deletionReason: att.deletion_reason,
      parentTaskId: att.task_id,
      parentTaskCode: parent?.code ?? null,
      fileSize: att.file_size,
    });
  }

  for (const note of rawNotes) {
    const parent = parentTaskMap.get(note.task_id);
    if (parent?.deleted_at) continue;
    const rawText = (note.note || '').trim();
    allItems.push({
      id: note.id,
      entityType: 'note',
      title: rawText.length > 100 ? `${rawText.slice(0, 97)}...` : rawText || 'Nota técnica',
      subtitle: parent ? `Nota en parte ${parent.code}` : 'Parte no disponible',
      meta: null,
      department: parent ? parent.department : null,
      deletedAt: note.deleted_at,
      deletedBy: note.deleted_by,
      deletedByName: getDeleterName(note.deleted_by),
      deletionReason: note.deletion_reason,
      parentTaskId: note.task_id,
      parentTaskCode: parent?.code ?? null,
    });
  }

  const scope = viewer.role === 'admin' ? (options?.adminScope ?? 'all') : 'all';
  const visibleItems = allItems
    .filter((item) => canViewerSeeTrashItem(viewer, item, scope))
    .sort((a, b) => (Date.parse(b.deletedAt) || 0) - (Date.parse(a.deletedAt) || 0));

  const countsByType: Record<TrashEntityType, number> = {
    task: 0,
    customer: 0,
    equipment: 0,
    shipment: 0,
    part: 0,
    user: 0,
    attachment: 0,
    note: 0,
  };
  let expiredCount = 0;

  for (const item of visibleItems) {
    countsByType[item.entityType] += 1;
    if (isTaskExpiredInTrash(item.deletedAt)) {
      expiredCount += 1;
    }
  }

  return {
    items: visibleItems,
    countsByType,
    expiredCount,
    migrationPending,
  };
}

/**
 * Restaura cualquier entidad desde la Papelera General verificando permisos estrictos
 * e integridad antes de volver a dejarla activa.
 */
export async function restoreUnifiedTrashItem(
  supabaseAdmin: SupabaseClient,
  viewer: { id: string; role: UserRole; department?: Department | null },
  entityType: TrashEntityType,
  id: string
): Promise<{ label: string }> {
  const denyIfUnauthorized = (
    department: Department | null,
    deletedBy: string | null | undefined
  ) => {
    if (
      !canViewerSeeTrashItem(viewer, {
        entityType,
        department,
        deletedBy: deletedBy ?? null,
      })
    ) {
      throw new TrashServiceError('No tienes permiso para restaurar este elemento.', 403);
    }
  };

  if (entityType === 'task') {
    const { data: row, error } = await supabaseAdmin
      .from('tasks')
      .select('id, code, department, deleted_at, deleted_by')
      .eq('id', id)
      .single();
    if (error || !row || !row.deleted_at) {
      throw new TrashServiceError('El parte no se encuentra en la papelera.', 404);
    }
    denyIfUnauthorized(resolveDepartment(row.department), row.deleted_by);
    const { error: updErr } = await supabaseAdmin
      .from('tasks')
      .update({ deleted_at: null, deleted_by: null, deletion_reason: null })
      .eq('id', id);
    if (updErr) throw new TrashServiceError(updErr.message, 500);
    return { label: `Parte ${row.code}` };
  }

  if (entityType === 'customer') {
    const { data: row, error } = await supabaseAdmin
      .from('customers')
      .select('id, name, deleted_at, deleted_by, deleted_department')
      .eq('id', id)
      .single();
    if (error || !row || !row.deleted_at) {
      throw new TrashServiceError('El cliente no se encuentra en la papelera.', 404);
    }
    denyIfUnauthorized((row.deleted_department as Department | null) ?? null, row.deleted_by);
    const { error: updErr } = await supabaseAdmin
      .from('customers')
      .update({
        deleted_at: null,
        deleted_by: null,
        deleted_department: null,
        deletion_reason: null,
        archived_at: null,
        is_active: true,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id);
    if (updErr) throw new TrashServiceError(updErr.message, 500);
    return { label: `Cliente ${row.name}` };
  }

  if (entityType === 'equipment') {
    const { data: row, error } = await supabaseAdmin
      .from('equipments')
      .select('id, model, serial_number, normalized_serial, department, deleted_at, deleted_by')
      .eq('id', id)
      .single();
    if (error || !row || !row.deleted_at) {
      throw new TrashServiceError('El equipo no se encuentra en la papelera.', 404);
    }
    denyIfUnauthorized(resolveDepartment(row.department || 'tech'), row.deleted_by);

    const { data: conflict } = await supabaseAdmin
      .from('equipments')
      .select('id')
      .eq('normalized_serial', row.normalized_serial)
      .is('deleted_at', null)
      .neq('id', id)
      .maybeSingle();

    if (conflict) {
      throw new TrashServiceError(
        `Ya existe otro equipo activo con el Nº de Serie ${row.serial_number}.`,
        409
      );
    }

    const { error: updErr } = await supabaseAdmin
      .from('equipments')
      .update({
        deleted_at: null,
        deleted_by: null,
        deletion_reason: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id);
    if (updErr) throw new TrashServiceError(updErr.message, 500);
    return { label: `Equipo ${row.model} (S/N ${row.serial_number})` };
  }

  if (entityType === 'shipment') {
    const { data: row, error } = await supabaseAdmin
      .from('equipment_consumable_shipments')
      .select('id, equipment_id, delivery_note, deleted_at, deleted_by')
      .eq('id', id)
      .single();
    if (error || !row || !row.deleted_at) {
      throw new TrashServiceError('El envío de consumibles no se encuentra en la papelera.', 404);
    }

    const { data: parentEq } = await supabaseAdmin
      .from('equipments')
      .select('id, model, serial_number, department, deleted_at')
      .eq('id', row.equipment_id)
      .maybeSingle();

    if (!parentEq) {
      throw new TrashServiceError('El equipo asociado ya no existe en la base de datos.', 409);
    }
    if (parentEq.deleted_at) {
      throw new TrashServiceError(
        `El equipo ${parentEq.model} (S/N ${parentEq.serial_number}) también está en la papelera. Restaura primero el equipo.`,
        409
      );
    }

    denyIfUnauthorized(resolveDepartment(parentEq.department || 'tech'), row.deleted_by);

    const { error: updErr } = await supabaseAdmin
      .from('equipment_consumable_shipments')
      .update({
        deleted_at: null,
        deleted_by: null,
        deletion_reason: null,
      })
      .eq('id', id);
    if (updErr) throw new TrashServiceError(updErr.message, 500);
    return {
      label: `Envío de consumibles (${parentEq.model} · S/N ${parentEq.serial_number})`,
    };
  }

  if (entityType === 'part') {
    const { data: row, error } = await supabaseAdmin
      .from('parts_catalog')
      .select('id, name, department, deleted_at, deleted_by')
      .eq('id', id)
      .single();
    if (error || !row || !row.deleted_at) {
      throw new TrashServiceError('El producto/servicio no se encuentra en la papelera.', 404);
    }
    denyIfUnauthorized(resolveDepartment(row.department), row.deleted_by);

    const { error: updErr } = await supabaseAdmin
      .from('parts_catalog')
      .update({
        deleted_at: null,
        deleted_by: null,
        deletion_reason: null,
        is_active: true,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id);
    if (updErr) throw new TrashServiceError(updErr.message, 500);
    return { label: row.name };
  }

  if (entityType === 'user') {
    const { data: row, error } = await supabaseAdmin
      .from('profiles')
      .select('id, full_name, role, department, deleted_at, deleted_by')
      .eq('id', id)
      .single();
    if (error || !row || !row.deleted_at) {
      throw new TrashServiceError('El usuario no se encuentra en la papelera.', 404);
    }
    denyIfUnauthorized(
      row.role === 'admin' ? null : resolveDepartment(row.department),
      row.deleted_by
    );

    const { error: unbanErr } = await supabaseAdmin.auth.admin.updateUserById(id, {
      ban_duration: 'none',
    });
    if (unbanErr) {
      throw new TrashServiceError(
        `No se pudo reactivar el acceso Auth del usuario: ${unbanErr.message}`,
        500
      );
    }

    const { error: updErr } = await supabaseAdmin
      .from('profiles')
      .update({
        deleted_at: null,
        deleted_by: null,
        deletion_reason: null,
        is_active: true,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id);
    if (updErr) throw new TrashServiceError(updErr.message, 500);
    return { label: `Usuario ${row.full_name}` };
  }

  if (entityType === 'attachment') {
    const { data: row, error } = await supabaseAdmin
      .from('attachments')
      .select('id, task_id, file_name, deleted_at, deleted_by')
      .eq('id', id)
      .single();
    if (error || !row || !row.deleted_at) {
      throw new TrashServiceError('El archivo adjunto no se encuentra en la papelera.', 404);
    }
    const { data: parentTask } = await supabaseAdmin
      .from('tasks')
      .select('id, code, department, deleted_at')
      .eq('id', row.task_id)
      .maybeSingle();

    if (!parentTask) {
      throw new TrashServiceError('El parte padre ya no existe en la base de datos.', 409);
    }
    if (parentTask.deleted_at) {
      throw new TrashServiceError(
        `El parte ${parentTask.code} también está en la papelera. Restaura primero el parte.`,
        409
      );
    }
    denyIfUnauthorized(resolveDepartment(parentTask.department), row.deleted_by);

    const { error: updErr } = await supabaseAdmin
      .from('attachments')
      .update({ deleted_at: null, deleted_by: null, deletion_reason: null })
      .eq('id', id);
    if (updErr) throw new TrashServiceError(updErr.message, 500);

    try {
      await supabaseAdmin.from('task_history').insert({
        task_id: row.task_id,
        actor_id: viewer.id,
        event_type: 'restored',
        field_name: 'attachments',
        new_value: row.file_name,
        note: `Adjunto restaurado desde la papelera: ${row.file_name}`,
      });
    } catch {
      // No bloquear restauración si fallase el apunte secundario
    }

    return { label: `Adjunto ${row.file_name}` };
  }

  if (entityType === 'note') {
    const { data: row, error } = await supabaseAdmin
      .from('task_history')
      .select('id, task_id, event_type, note, deleted_at, deleted_by')
      .eq('id', id)
      .eq('event_type', 'note_added')
      .single();
    if (error || !row || !row.deleted_at) {
      throw new TrashServiceError('La nota técnica no se encuentra en la papelera.', 404);
    }
    const { data: parentTask } = await supabaseAdmin
      .from('tasks')
      .select('id, code, department, deleted_at')
      .eq('id', row.task_id)
      .maybeSingle();

    if (!parentTask) {
      throw new TrashServiceError('El parte padre ya no existe en la base de datos.', 409);
    }
    if (parentTask.deleted_at) {
      throw new TrashServiceError(
        `El parte ${parentTask.code} también está en la papelera. Restaura primero el parte.`,
        409
      );
    }
    denyIfUnauthorized(resolveDepartment(parentTask.department), row.deleted_by);

    const { error: updErr } = await supabaseAdmin
      .from('task_history')
      .update({ deleted_at: null, deleted_by: null, deletion_reason: null })
      .eq('id', id);
    if (updErr) throw new TrashServiceError(updErr.message, 500);

    try {
      const noteSnippet = row.note?.trim()
        ? row.note.trim().slice(0, 120)
        : 'Nota técnica';
      await supabaseAdmin.from('task_history').insert({
        task_id: row.task_id,
        actor_id: viewer.id,
        event_type: 'restored',
        field_name: 'technical_notes',
        note: `Nota técnica restaurada desde la papelera: "${noteSnippet}"`,
      });
    } catch {
      // No bloquear restauración si fallase el apunte secundario
    }

    return { label: `Nota del parte ${parentTask.code}` };
  }

  throw new TrashServiceError('Tipo de elemento no soportado.', 400);
}

async function purgeUserRecordDefinitively(
  supabaseAdmin: SupabaseClient,
  targetUserId: string,
  actorId: string | null
): Promise<void> {
  const { error: prepErr } = await supabaseAdmin.rpc('prepare_delete_user', {
    p_target_id: targetUserId,
    p_actor_id: actorId,
    p_reassign_to: null,
  });
  if (prepErr) {
    throw new TrashServiceError(
      `No se pudo desvincular el historial del usuario: ${prepErr.message}`,
      500
    );
  }

  const { error: authErr } = await supabaseAdmin.auth.admin.deleteUser(targetUserId);
  if (authErr && !/not\s*found/i.test(authErr.message || '')) {
    throw new TrashServiceError(
      `No se pudo eliminar la cuenta en Supabase Auth: ${authErr.message}`,
      500
    );
  }
}

/**
 * Purga definitivamente un único elemento elegido manualmente por el Administrador.
 */
export async function purgeSingleTrashedEntity(
  supabaseAdmin: SupabaseClient,
  actorId: string,
  entityType: TrashEntityType,
  id: string
): Promise<{ purgedCount: number; archivedInstead: boolean; freedBytes: number; message: string }> {
  if (entityType === 'task') {
    const res = await purgeTrashedTasksByIds(supabaseAdmin, [id]);
    if (res.purgedCount === 0) {
      throw new TrashServiceError('El parte no se encuentra en la papelera.', 404);
    }
    return {
      purgedCount: res.purgedCount,
      archivedInstead: false,
      freedBytes: res.freedBytes,
      message: `Parte ${res.purgedCodes[0] || ''} eliminado definitivamente (${formatBytesEs(res.freedBytes)} liberados).`,
    };
  }

  if (entityType === 'attachment') {
    const { data: att, error } = await supabaseAdmin
      .from('attachments')
      .select('id, storage_path, file_size, file_name, deleted_at')
      .eq('id', id)
      .single();
    if (error || !att || !att.deleted_at) {
      throw new TrashServiceError('El adjunto no se encuentra en la papelera.', 404);
    }
    const cleanPath = extractStoragePathFromUrlOrPath(att.storage_path);
    if (cleanPath) {
      await removeStoragePathsInChunks(supabaseAdmin, [cleanPath]);
    }
    const { error: delErr } = await supabaseAdmin.from('attachments').delete().eq('id', id);
    if (delErr) throw new TrashServiceError(delErr.message, 500);
    const bytes = Math.max(0, Number(att.file_size || 0));
    return {
      purgedCount: 1,
      archivedInstead: false,
      freedBytes: bytes,
      message: `Adjunto "${att.file_name}" eliminado definitivamente (${formatBytesEs(bytes)} liberados).`,
    };
  }

  if (entityType === 'note') {
    const { data: count, error: rpcErr } = await supabaseAdmin.rpc(
      'purge_trashed_history_notes',
      { p_note_ids: [id] }
    );
    if (rpcErr) throw new TrashServiceError(rpcErr.message, 500);
    if (!count) {
      throw new TrashServiceError('La nota técnica no se encuentra en la papelera.', 404);
    }
    return {
      purgedCount: 1,
      archivedInstead: false,
      freedBytes: 0,
      message: 'Nota técnica eliminada definitivamente.',
    };
  }

  if (entityType === 'equipment') {
    const { data: eq, error: fetchErr } = await supabaseAdmin
      .from('equipments')
      .select('id, serial_number, deleted_at')
      .eq('id', id)
      .single();
    if (fetchErr || !eq || !eq.deleted_at) {
      throw new TrashServiceError('El equipo no se encuentra en la papelera.', 404);
    }
    const { error: delErr } = await supabaseAdmin
      .from('equipments')
      .delete()
      .eq('id', id)
      .not('deleted_at', 'is', null);
    if (delErr) throw new TrashServiceError(delErr.message, 500);
    return {
      purgedCount: 1,
      archivedInstead: false,
      freedBytes: 0,
      message: `Equipo S/N ${eq.serial_number} eliminado definitivamente.`,
    };
  }

  if (entityType === 'shipment') {
    const { data: sh, error: fetchErr } = await supabaseAdmin
      .from('equipment_consumable_shipments')
      .select('id, delivery_note, deleted_at')
      .eq('id', id)
      .single();
    if (fetchErr || !sh || !sh.deleted_at) {
      throw new TrashServiceError('El envío de consumibles no se encuentra en la papelera.', 404);
    }
    const { error: delErr } = await supabaseAdmin
      .from('equipment_consumable_shipments')
      .delete()
      .eq('id', id)
      .not('deleted_at', 'is', null);
    if (delErr) throw new TrashServiceError(delErr.message, 500);
    return {
      purgedCount: 1,
      archivedInstead: false,
      freedBytes: 0,
      message: sh.delivery_note?.trim()
        ? `Envío de consumibles (Alb. ${sh.delivery_note.trim()}) eliminado definitivamente.`
        : 'Envío de consumibles eliminado definitivamente.',
    };
  }

  if (entityType === 'part') {
    const { data: part, error: fetchErr } = await supabaseAdmin
      .from('parts_catalog')
      .select('id, name, deleted_at')
      .eq('id', id)
      .single();
    if (fetchErr || !part || !part.deleted_at) {
      throw new TrashServiceError('El producto no se encuentra en la papelera.', 404);
    }
    const { error: delErr } = await supabaseAdmin
      .from('parts_catalog')
      .delete()
      .eq('id', id)
      .not('deleted_at', 'is', null);
    if (delErr) throw new TrashServiceError(delErr.message, 500);
    return {
      purgedCount: 1,
      archivedInstead: false,
      freedBytes: 0,
      message: `Producto "${part.name}" eliminado definitivamente.`,
    };
  }

  if (entityType === 'customer') {
    const { data: cust, error: fetchErr } = await supabaseAdmin
      .from('customers')
      .select('id, name, deleted_at')
      .eq('id', id)
      .single();
    if (fetchErr || !cust || !cust.deleted_at) {
      throw new TrashServiceError('El cliente no se encuentra en la papelera.', 404);
    }
    const { count: linkedTasksCount, error: countErr } = await supabaseAdmin
      .from('tasks')
      .select('id', { count: 'exact', head: true })
      .eq('customer_id', id);
    if (countErr) throw new TrashServiceError(countErr.message, 500);

    if ((linkedTasksCount ?? 0) > 0) {
      const { error: archErr } = await supabaseAdmin
        .from('customers')
        .update({
          deleted_at: null,
          deleted_by: null,
          deleted_department: null,
          deletion_reason: null,
          is_active: false,
          archived_at: new Date().toISOString(),
        })
        .eq('id', id);
      if (archErr) throw new TrashServiceError(archErr.message, 500);
      return {
        purgedCount: 0,
        archivedInstead: true,
        freedBytes: 0,
        message: `Cliente "${cust.name}" archivado de forma permanente porque conserva ${linkedTasksCount} parte(s) históricos vinculados.`,
      };
    }

    const { error: delErr } = await supabaseAdmin
      .from('customers')
      .delete()
      .eq('id', id)
      .not('deleted_at', 'is', null);
    if (delErr) throw new TrashServiceError(delErr.message, 500);
    return {
      purgedCount: 1,
      archivedInstead: false,
      freedBytes: 0,
      message: `Cliente "${cust.name}" eliminado definitivamente.`,
    };
  }

  if (entityType === 'user') {
    if (id === actorId) {
      throw new TrashServiceError('No puedes purgar tu propia cuenta de Administrador.', 400);
    }
    const { data: prof, error: fetchErr } = await supabaseAdmin
      .from('profiles')
      .select('id, full_name, deleted_at')
      .eq('id', id)
      .single();
    if (fetchErr || !prof || !prof.deleted_at) {
      throw new TrashServiceError('El usuario no se encuentra en la papelera.', 404);
    }
    await purgeUserRecordDefinitively(supabaseAdmin, id, actorId);
    return {
      purgedCount: 1,
      archivedInstead: false,
      freedBytes: 0,
      message: `Usuario "${prof.full_name}" eliminado definitivamente de Auth y base de datos.`,
    };
  }

  throw new TrashServiceError('Tipo de elemento no soportado.', 400);
}

/**
 * Purga automáticamente todos los elementos de la Papelera General que hayan superado
 * los 30 días naturales (`deleted_at <= cutoffIso`), respetando dependencias FK:
 * 1) Partes -> 2) Adjuntos sueltos -> 3) Notas técnicas -> 4) Parque -> 5) Productos
 * -> 6) Clientes (borra si 0 partes; archiva si conserva partes históricos) -> 7) Usuarios.
 */
export async function purgeAllExpiredTrash(
  supabaseAdmin: SupabaseClient,
  options?: {
    retentionDays?: number;
    department?: Department | 'all';
    nowMs?: number;
    actorId?: string | null;
  }
): Promise<UnifiedTrashPurgeResult> {
  const retentionDays = options?.retentionDays ?? TRASH_RETENTION_DAYS;
  const cutoffIso = getTrashCutoffIso(retentionDays, options?.nowMs);
  const dept = options?.department ?? 'all';

  const byType: Record<TrashEntityType, number> = {
    task: 0,
    customer: 0,
    equipment: 0,
    shipment: 0,
    part: 0,
    user: 0,
    attachment: 0,
    note: 0,
  };
  let storageObjectsDeleted = 0;
  let freedBytes = 0;
  let archivedCustomers = 0;

  // 1. Partes vencidos (borra antes Storage y attachments asociados)
  const taskRes = await purgeExpiredTrashedTasks(supabaseAdmin, {
    retentionDays,
    department: dept,
    nowMs: options?.nowMs,
  });
  byType.task = taskRes.purgedCount;
  storageObjectsDeleted += taskRes.storageObjectsDeleted;
  freedBytes += taskRes.freedBytes;

  // 2. Adjuntos sueltos vencidos
  const { data: expiredAtts, error: attErr } = await supabaseAdmin
    .from('attachments')
    .select('id, task_id, storage_path, file_size')
    .not('deleted_at', 'is', null)
    .lte('deleted_at', cutoffIso)
    .limit(500);

  if (!isMissingColumnError(attErr) && !attErr && expiredAtts && expiredAtts.length > 0) {
    let attsToPurge = expiredAtts as Array<{
      id: string;
      task_id: string;
      storage_path: string;
      file_size: number | null;
    }>;

    if (dept !== 'all') {
      const taskIds = Array.from(new Set(attsToPurge.map((a) => a.task_id)));
      const { data: ptRows } = await supabaseAdmin
        .from('tasks')
        .select('id, department')
        .in('id', taskIds);
      const allowedSet = new Set(
        ((ptRows || []) as Array<{ id: string; department?: string | null }>)
          .filter((t) => resolveDepartment(t.department) === dept)
          .map((t) => t.id)
      );
      attsToPurge = attsToPurge.filter((a) => allowedSet.has(a.task_id));
    }

    if (attsToPurge.length > 0) {
      const paths = attsToPurge
        .map((a) => extractStoragePathFromUrlOrPath(a.storage_path))
        .filter((p): p is string => Boolean(p));
      storageObjectsDeleted += await removeStoragePathsInChunks(supabaseAdmin, paths);
      freedBytes += attsToPurge.reduce((sum, a) => sum + Math.max(0, Number(a.file_size || 0)), 0);

      const attIds = attsToPurge.map((a) => a.id);
      const { error: delAttErr } = await supabaseAdmin
        .from('attachments')
        .delete()
        .in('id', attIds);
      if (delAttErr) throw new TrashServiceError(delAttErr.message, 500);
      byType.attachment = attIds.length;
    }
  }

  // 3. Notas técnicas vencidas
  const { data: expiredNotes, error: notesErr } = await supabaseAdmin
    .from('task_history')
    .select('id, task_id')
    .eq('event_type', 'note_added')
    .not('deleted_at', 'is', null)
    .lte('deleted_at', cutoffIso)
    .limit(500);

  if (!isMissingColumnError(notesErr) && !notesErr && expiredNotes && expiredNotes.length > 0) {
    let notesToPurge = expiredNotes as Array<{ id: string; task_id: string }>;
    if (dept !== 'all') {
      const taskIds = Array.from(new Set(notesToPurge.map((n) => n.task_id)));
      const { data: ptRows } = await supabaseAdmin
        .from('tasks')
        .select('id, department')
        .in('id', taskIds);
      const allowedSet = new Set(
        ((ptRows || []) as Array<{ id: string; department?: string | null }>)
          .filter((t) => resolveDepartment(t.department) === dept)
          .map((t) => t.id)
      );
      notesToPurge = notesToPurge.filter((n) => allowedSet.has(n.task_id));
    }

    if (notesToPurge.length > 0) {
      const noteIds = notesToPurge.map((n) => n.id);
      const { data: purgedNotes, error: rpcErr } = await supabaseAdmin.rpc(
        'purge_trashed_history_notes',
        { p_note_ids: noteIds }
      );
      if (!rpcErr) {
        byType.note = typeof purgedNotes === 'number' ? purgedNotes : noteIds.length;
      }
    }
  }

  // 3b. Envíos directos de consumibles vencidos (siempre departamento tech)
  if (dept === 'all' || dept === 'tech') {
    const { data: expiredShipments, error: shErr } = await supabaseAdmin
      .from('equipment_consumable_shipments')
      .select('id')
      .not('deleted_at', 'is', null)
      .lte('deleted_at', cutoffIso)
      .limit(500);

    if (
      !isMissingColumnError(shErr) &&
      !shErr &&
      expiredShipments &&
      expiredShipments.length > 0
    ) {
      const shIds = (expiredShipments as Array<{ id: string }>).map((s) => s.id);
      const { error: delShErr } = await supabaseAdmin
        .from('equipment_consumable_shipments')
        .delete()
        .in('id', shIds);
      if (delShErr) throw new TrashServiceError(delShErr.message, 500);
      byType.shipment = shIds.length;
    }
  }

  // 4. Parque de equipos vencidos (siempre departamento tech)
  if (dept === 'all' || dept === 'tech') {
    const { data: expiredEq, error: eqErr } = await supabaseAdmin
      .from('equipments')
      .select('id')
      .not('deleted_at', 'is', null)
      .lte('deleted_at', cutoffIso)
      .limit(500);

    if (!isMissingColumnError(eqErr) && !eqErr && expiredEq && expiredEq.length > 0) {
      const eqIds = (expiredEq as Array<{ id: string }>).map((e) => e.id);
      const { error: delEqErr } = await supabaseAdmin
        .from('equipments')
        .delete()
        .in('id', eqIds);
      if (delEqErr) throw new TrashServiceError(delEqErr.message, 500);
      byType.equipment = eqIds.length;
    }
  }

  // 5. Productos / Servicios vencidos
  let partsQuery = supabaseAdmin
    .from('parts_catalog')
    .select('id')
    .not('deleted_at', 'is', null)
    .lte('deleted_at', cutoffIso)
    .limit(500);
  if (dept !== 'all') {
    partsQuery = partsQuery.eq('department', dept);
  }
  const { data: expiredParts, error: partsErr } = await partsQuery;
  if (!isMissingColumnError(partsErr) && !partsErr && expiredParts && expiredParts.length > 0) {
    const partIds = (expiredParts as Array<{ id: string }>).map((p) => p.id);
    const { error: delPartsErr } = await supabaseAdmin
      .from('parts_catalog')
      .delete()
      .in('id', partIds);
    if (delPartsErr) throw new TrashServiceError(delPartsErr.message, 500);
    byType.part = partIds.length;
  }

  // 6. Clientes vencidos (si tienen partes históricos -> archivar; si 0 partes -> borrar)
  let custQuery = supabaseAdmin
    .from('customers')
    .select('id')
    .not('deleted_at', 'is', null)
    .lte('deleted_at', cutoffIso)
    .limit(500);
  if (dept !== 'all') {
    custQuery = custQuery.eq('deleted_department', dept);
  }
  const { data: expiredCusts, error: custErr } = await custQuery;
  if (!isMissingColumnError(custErr) && !custErr && expiredCusts && expiredCusts.length > 0) {
    const custIds = (expiredCusts as Array<{ id: string }>).map((c) => c.id);
    const { data: linkedTasks } = await supabaseAdmin
      .from('tasks')
      .select('customer_id')
      .in('customer_id', custIds);
    const hasHistorySet = new Set(
      ((linkedTasks || []) as Array<{ customer_id: string }>).map((r) => r.customer_id)
    );

    const toDeleteIds = custIds.filter((cid) => !hasHistorySet.has(cid));
    const toArchiveIds = custIds.filter((cid) => hasHistorySet.has(cid));

    if (toDeleteIds.length > 0) {
      const { error: delCustErr } = await supabaseAdmin
        .from('customers')
        .delete()
        .in('id', toDeleteIds);
      if (delCustErr) throw new TrashServiceError(delCustErr.message, 500);
      byType.customer = toDeleteIds.length;
    }

    if (toArchiveIds.length > 0) {
      const { error: archErr } = await supabaseAdmin
        .from('customers')
        .update({
          deleted_at: null,
          deleted_by: null,
          deleted_department: null,
          deletion_reason: null,
          is_active: false,
          archived_at: new Date().toISOString(),
        })
        .in('id', toArchiveIds);
      if (archErr) throw new TrashServiceError(archErr.message, 500);
      archivedCustomers = toArchiveIds.length;
    }
  }

  // 7. Usuarios vencidos (solo cuando dept === 'all' o filtro coincida)
  let userQuery = supabaseAdmin
    .from('profiles')
    .select('id')
    .not('deleted_at', 'is', null)
    .lte('deleted_at', cutoffIso)
    .limit(100);
  if (dept !== 'all') {
    userQuery = userQuery.eq('department', dept);
  }
  const { data: expiredUsers, error: userErr } = await userQuery;
  if (!isMissingColumnError(userErr) && !userErr && expiredUsers && expiredUsers.length > 0) {
    for (const u of expiredUsers as Array<{ id: string }>) {
      if (options?.actorId && u.id === options.actorId) continue;
      await purgeUserRecordDefinitively(supabaseAdmin, u.id, options?.actorId ?? null);
      byType.user += 1;
    }
  }

  const purgedCount = Object.values(byType).reduce((sum, n) => sum + n, 0);

  return {
    purgedCount,
    archivedCustomers,
    storageObjectsDeleted,
    freedBytes,
    cutoffIso,
    byType,
  };
}
