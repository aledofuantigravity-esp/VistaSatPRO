import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabaseAdminClient } from '@/lib/supabase/admin';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { checkRateLimit, getClientIp, rateLimitExceededResponse } from '@/lib/rate-limit';
import { captureMonitoringError } from '@/lib/monitoring';
import { resolveDepartment } from '@/lib/departments';
import {
  ATTACHMENT_BUCKET_NAME,
  ATTACHMENT_KIND_LABELS,
  classifyTrashCandidates,
  extractStoragePathFromUrlOrPath,
  findOrphanStoragePaths,
  formatBytesEs,
  FREE_TIER_STORAGE_LIMIT_BYTES,
  type BucketObjectEntry,
  type HeavyAttachmentCandidate,
  type StorageCleanupActionResult,
  type StorageDepartmentBreakdown,
  type StorageKindBreakdownItem,
  type StorageMonitorReport,
} from '@/lib/storage-monitor';
import type { AttachmentKind, Department } from '@/types/database';

const cleanupActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('purge_old_trash'),
    confirm: z.literal(true),
    taskIds: z.array(z.string().uuid()).min(1).max(100),
  }),
  z.object({
    action: z.literal('delete_attachments'),
    confirm: z.literal(true),
    attachmentIds: z.array(z.string().uuid()).min(1).max(100),
  }),
  z.object({
    action: z.literal('delete_orphan_files'),
    confirm: z.literal(true),
    paths: z.array(z.string().trim().min(3).max(500)).min(1).max(100),
  }),
]);

type CallerAuthorization =
  | { ok: false; response: NextResponse }
  | {
      ok: true;
      userId: string;
      isAdmin: boolean;
      departmentScope: 'all' | Department;
      supabaseAdmin: NonNullable<ReturnType<typeof getSupabaseAdminClient>>;
    };

async function authorizeCaller(request: Request, rlPrefix: string): Promise<CallerAuthorization> {
  const rl = await checkRateLimit(`${rlPrefix}:${getClientIp(request)}`, 20, 60_000);
  if (!rl.allowed) {
    return { ok: false, response: rateLimitExceededResponse(rl) };
  }

  const supabaseServer = await getSupabaseServerClient();
  const supabaseAdmin = getSupabaseAdminClient();
  if (!supabaseServer || !supabaseAdmin) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Supabase Admin no configurado en el servidor.' },
        { status: 503 }
      ),
    };
  }

  const {
    data: { user },
  } = await supabaseServer.auth.getUser();
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'No autenticado' }, { status: 401 }),
    };
  }

  const { data: callerProfile, error: profileErr } = await supabaseAdmin
    .from('profiles')
    .select('role, department, is_active')
    .eq('id', user.id)
    .single();

  if (profileErr || !callerProfile || !callerProfile.is_active) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Cuenta desactivada o sin perfil.' }, { status: 403 }),
    };
  }

  if (callerProfile.role !== 'admin' && callerProfile.role !== 'coordinator') {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Solo administradores o coordinadores pueden consultar el almacenamiento.' },
        { status: 403 }
      ),
    };
  }

  const isAdmin = callerProfile.role === 'admin';
  const departmentScope: 'all' | Department = isAdmin
    ? 'all'
    : resolveDepartment(callerProfile.department);

  return {
    ok: true,
    userId: user.id,
    isAdmin,
    departmentScope,
    supabaseAdmin,
  };
}

interface RawTaskRow {
  id: string;
  code: string;
  department: string | null;
  deleted_at: string | null;
  client_signature_url: string | null;
  customer: { name?: string | null } | Array<{ name?: string | null }> | null;
}

interface RawAttachmentRow {
  id: string;
  task_id: string;
  storage_path: string;
  file_name: string;
  file_size: number | null;
  attachment_kind: string | null;
  created_at: string;
}

function resolveCustomerName(
  customer: RawTaskRow['customer']
): string {
  if (!customer) return 'Sin cliente';
  if (Array.isArray(customer)) return customer[0]?.name || 'Sin cliente';
  return customer.name || 'Sin cliente';
}

function normalizeKind(raw: string | null | undefined): AttachmentKind {
  if (
    raw === 'installation_order' ||
    raw === 'interest_document' ||
    raw === 'physical_work_order'
  ) {
    return raw;
  }
  return 'photo';
}

async function fetchAllTasksForStorage(
  supabaseAdmin: NonNullable<ReturnType<typeof getSupabaseAdminClient>>
): Promise<RawTaskRow[]> {
  const PAGE_SIZE = 1000;
  const rows: RawTaskRow[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabaseAdmin
      .from('tasks')
      .select('id, code, department, deleted_at, client_signature_url, customer:customers(name)')
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const batch = (data || []) as RawTaskRow[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return rows;
}

async function fetchAllAttachmentsForStorage(
  supabaseAdmin: NonNullable<ReturnType<typeof getSupabaseAdminClient>>
): Promise<RawAttachmentRow[]> {
  const PAGE_SIZE = 1000;
  const rows: RawAttachmentRow[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabaseAdmin
      .from('attachments')
      .select('id, task_id, storage_path, file_name, file_size, attachment_kind, created_at')
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const batch = (data || []) as RawAttachmentRow[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return rows;
}

async function listAllBucketObjects(
  supabaseAdmin: NonNullable<ReturnType<typeof getSupabaseAdminClient>>
): Promise<BucketObjectEntry[]> {
  const objects: BucketObjectEntry[] = [];
  const folders: string[] = [];

  for (let offset = 0; offset < 2000; offset += 1000) {
    const { data, error } = await supabaseAdmin.storage
      .from(ATTACHMENT_BUCKET_NAME)
      .list('', { limit: 1000, offset });
    if (error) throw new Error(error.message);
    const entries = data || [];
    for (const item of entries) {
      const size = Number((item.metadata as { size?: number } | null)?.size ?? 0);
      if (item.id && item.metadata) {
        objects.push({
          path: item.name,
          size,
          updatedAt: item.updated_at || item.created_at || null,
        });
      } else if (item.name) {
        folders.push(item.name);
      }
    }
    if (entries.length < 1000) break;
  }

  // Listar objetos dentro de cada carpeta de parte (<taskId>/<filename>)
  for (const folder of folders) {
    const { data: children, error: childErr } = await supabaseAdmin.storage
      .from(ATTACHMENT_BUCKET_NAME)
      .list(folder, { limit: 1000, offset: 0 });
    if (childErr) continue;
    for (const child of children || []) {
      if (!child.name || child.name === '.emptyFolderPlaceholder') continue;
      if (!child.id && !child.metadata) continue;
      const size = Number((child.metadata as { size?: number } | null)?.size ?? 0);
      objects.push({
        path: `${folder}/${child.name}`,
        size,
        updatedAt: child.updated_at || child.created_at || null,
      });
    }
  }

  return objects;
}

async function removeStoragePathsInChunks(
  supabaseAdmin: NonNullable<ReturnType<typeof getSupabaseAdminClient>>,
  rawPaths: readonly string[]
): Promise<void> {
  const unique = Array.from(
    new Set(rawPaths.map((p) => p.trim().replace(/^\/+/, '')).filter(Boolean))
  );
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const { error } = await supabaseAdmin.storage
      .from(ATTACHMENT_BUCKET_NAME)
      .remove(chunk);
    if (error) {
      throw new Error(`Error eliminando objetos en Storage: ${error.message}`);
    }
  }
}

/**
 * GET /api/admin/storage
 * Inspección manual bajo demanda (solo lectura, nunca borra nada automáticamente).
 * Admin: global (Tech + Project + archivos huérfanos del bucket).
 * Coordinador: filtrado estrictamente a su departamento.
 */
export async function GET(request: Request) {
  try {
    const auth = await authorizeCaller(request, 'admin-storage-get');
    if (!auth.ok) return auth.response;

    const [allTasks, allAttachments] = await Promise.all([
      fetchAllTasksForStorage(auth.supabaseAdmin),
      fetchAllAttachmentsForStorage(auth.supabaseAdmin),
    ]);

    const taskById = new Map<string, RawTaskRow>();
    for (const t of allTasks) taskById.set(t.id, t);

    const isInScope = (deptRaw: string | null | undefined): boolean => {
      if (auth.departmentScope === 'all') return true;
      return resolveDepartment(deptRaw) === auth.departmentScope;
    };

    const scopedTasks = allTasks.filter((t) => isInScope(t.department));
    const scopedAttachments = allAttachments.filter((att) => {
      const parent = taskById.get(att.task_id);
      return parent ? isInScope(parent.department) : auth.isAdmin;
    });

    let dbTotalBytes = 0;
    const kindMap = new Map<AttachmentKind, { count: number; bytes: number }>();
    const deptMap = new Map<Department, { count: number; bytes: number; trashedTasksCount: number }>([
      ['tech', { count: 0, bytes: 0, trashedTasksCount: 0 }],
      ['project', { count: 0, bytes: 0, trashedTasksCount: 0 }],
    ]);

    for (const t of scopedTasks) {
      if (t.deleted_at) {
        const d = resolveDepartment(t.department);
        const entry = deptMap.get(d);
        if (entry) entry.trashedTasksCount += 1;
      }
    }

    for (const att of scopedAttachments) {
      const bytes = Math.max(0, Number(att.file_size || 0));
      dbTotalBytes += bytes;

      const kind = normalizeKind(att.attachment_kind);
      const kEntry = kindMap.get(kind) || { count: 0, bytes: 0 };
      kEntry.count += 1;
      kEntry.bytes += bytes;
      kindMap.set(kind, kEntry);

      const parent = taskById.get(att.task_id);
      const dept = resolveDepartment(parent?.department);
      const dEntry = deptMap.get(dept);
      if (dEntry) {
        dEntry.count += 1;
        dEntry.bytes += bytes;
      }
    }

    const kindBreakdown: StorageKindBreakdownItem[] = (
      ['photo', 'installation_order', 'interest_document', 'physical_work_order'] as AttachmentKind[]
    )
      .map((kind) => {
        const stats = kindMap.get(kind) || { count: 0, bytes: 0 };
        return {
          kind,
          label: ATTACHMENT_KIND_LABELS[kind],
          count: stats.count,
          bytes: stats.bytes,
        };
      })
      .filter((item) => item.count > 0);

    const departmentBreakdown: StorageDepartmentBreakdown[] = (['tech', 'project'] as Department[])
      .filter((dept) => auth.departmentScope === 'all' || auth.departmentScope === dept)
      .map((dept) => {
        const stats = deptMap.get(dept) || { count: 0, bytes: 0, trashedTasksCount: 0 };
        return {
          department: dept,
          label: dept === 'tech' ? 'Tech SAT' : 'Project',
          count: stats.count,
          bytes: stats.bytes,
          trashedTasksCount: stats.trashedTasksCount,
        };
      });

    const oldTrashCandidates = classifyTrashCandidates(
      scopedTasks.map((t) => ({
        id: t.id,
        code: t.code,
        department: resolveDepartment(t.department),
        customer_name: resolveCustomerName(t.customer),
        deleted_at: t.deleted_at,
        client_signature_url: t.client_signature_url,
      })),
      scopedAttachments.map((a) => ({
        task_id: a.task_id,
        file_size: a.file_size,
      }))
    );

    const heavyAttachments: HeavyAttachmentCandidate[] = [...scopedAttachments]
      .filter((a) => (a.file_size ?? 0) > 0)
      .sort((a, b) => Number(b.file_size || 0) - Number(a.file_size || 0))
      .slice(0, 15)
      .map((att) => {
        const parent = taskById.get(att.task_id);
        return {
          id: att.id,
          taskId: att.task_id,
          taskCode: parent?.code || 'Parte',
          department: resolveDepartment(parent?.department),
          customerName: parent ? resolveCustomerName(parent.customer) : 'Sin cliente',
          fileName: att.file_name,
          attachmentKind: normalizeKind(att.attachment_kind),
          fileSize: Math.max(0, Number(att.file_size || 0)),
          storagePath: att.storage_path,
          createdAt: att.created_at,
        };
      });

    let bucketObjectCount: number | null = null;
    let bucketTotalBytes: number | null = null;
    let orphanFiles: StorageMonitorReport['orphanFiles'] = [];

    if (auth.isAdmin) {
      const bucketObjects = await listAllBucketObjects(auth.supabaseAdmin);
      bucketObjectCount = bucketObjects.length;
      bucketTotalBytes = bucketObjects.reduce(
        (acc, obj) => acc + Math.max(0, Number(obj.size || 0)),
        0
      );

      const referencedPaths = new Set<string>();
      for (const att of allAttachments) {
        const clean = extractStoragePathFromUrlOrPath(att.storage_path);
        if (clean) referencedPaths.add(clean);
      }
      for (const task of allTasks) {
        const sig = extractStoragePathFromUrlOrPath(task.client_signature_url);
        if (sig) referencedPaths.add(sig);
      }

      orphanFiles = findOrphanStoragePaths(bucketObjects, referencedPaths).slice(0, 100);
    }

    const report: StorageMonitorReport = {
      scope: auth.departmentScope,
      canManageOrphans: auth.isAdmin,
      generatedAt: new Date().toISOString(),
      freeTierLimitBytes: FREE_TIER_STORAGE_LIMIT_BYTES,
      dbAttachmentCount: scopedAttachments.length,
      dbTotalBytes,
      bucketObjectCount,
      bucketTotalBytes,
      kindBreakdown,
      departmentBreakdown,
      oldTrashCandidates,
      heavyAttachments,
      orphanFiles,
    };

    return NextResponse.json(report);
  } catch (err) {
    captureMonitoringError(err, { route: 'GET /api/admin/storage' });
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'No se pudo analizar el estado de almacenamiento.',
      },
      { status: 500 }
    );
  }
}

/**
 * POST /api/admin/storage
 * Limpieza EXCLUSIVAMENTE manual tras confirmación explícita del usuario autorizado.
 */
export async function POST(request: Request) {
  try {
    const auth = await authorizeCaller(request, 'admin-storage-post');
    if (!auth.ok) return auth.response;

    const rawBody = await request.json();
    const parsed = cleanupActionSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Solicitud de limpieza inválida.' },
        { status: 400 }
      );
    }

    const body = parsed.data;

    if (body.action === 'purge_old_trash') {
      const uniqueIds = Array.from(new Set(body.taskIds));
      const { data: taskRows, error: tasksErr } = await auth.supabaseAdmin
        .from('tasks')
        .select('id, code, department, deleted_at, client_signature_url')
        .in('id', uniqueIds)
        .not('deleted_at', 'is', null);

      if (tasksErr) throw new Error(tasksErr.message);
      const allowedTasks = ((taskRows || []) as Array<{
        id: string;
        code: string;
        department: string | null;
        deleted_at: string | null;
        client_signature_url: string | null;
      }>).filter(
        (t) =>
          auth.departmentScope === 'all' ||
          resolveDepartment(t.department) === auth.departmentScope
      );

      if (allowedTasks.length === 0) {
        return NextResponse.json(
          { error: 'Ninguno de los partes seleccionados es válido en tu papelera.' },
          { status: 403 }
        );
      }

      const allowedIds = allowedTasks.map((t) => t.id);
      const { data: attRows, error: attErr } = await auth.supabaseAdmin
        .from('attachments')
        .select('id, storage_path, file_size')
        .in('task_id', allowedIds);
      if (attErr) throw new Error(attErr.message);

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
      for (const task of allowedTasks) {
        const sig = extractStoragePathFromUrlOrPath(task.client_signature_url);
        if (sig) storagePaths.push(sig);
      }

      await removeStoragePathsInChunks(auth.supabaseAdmin, storagePaths);

      if (attList.length > 0) {
        const { error: delAttErr } = await auth.supabaseAdmin
          .from('attachments')
          .delete()
          .in('task_id', allowedIds);
        if (delAttErr) throw new Error(delAttErr.message);
      }

      const { error: delTasksErr } = await auth.supabaseAdmin
        .from('tasks')
        .delete()
        .in('id', allowedIds)
        .not('deleted_at', 'is', null);
      if (delTasksErr) throw new Error(delTasksErr.message);

      const result: StorageCleanupActionResult = {
        action: 'purge_old_trash',
        deletedCount: allowedIds.length,
        freedBytes,
        message: `Eliminados definitivamente ${allowedIds.length} parte(s) de la papelera (${formatBytesEs(freedBytes)} en adjuntos).`,
      };
      return NextResponse.json(result);
    }

    if (body.action === 'delete_attachments') {
      const uniqueIds = Array.from(new Set(body.attachmentIds));
      const { data: attRows, error: attErr } = await auth.supabaseAdmin
        .from('attachments')
        .select('id, task_id, storage_path, file_size')
        .in('id', uniqueIds);
      if (attErr) throw new Error(attErr.message);

      const candidates = (attRows || []) as Array<{
        id: string;
        task_id: string;
        storage_path: string;
        file_size: number | null;
      }>;

      if (candidates.length === 0) {
        return NextResponse.json(
          { error: 'No se encontraron los adjuntos seleccionados.' },
          { status: 404 }
        );
      }

      const taskIds = Array.from(new Set(candidates.map((c) => c.task_id)));
      const { data: taskRows, error: tasksErr } = await auth.supabaseAdmin
        .from('tasks')
        .select('id, department')
        .in('id', taskIds);
      if (tasksErr) throw new Error(tasksErr.message);

      const deptByTaskId = new Map<string, Department>();
      for (const row of (taskRows || []) as Array<{ id: string; department: string | null }>) {
        deptByTaskId.set(row.id, resolveDepartment(row.department));
      }

      const allowed = candidates.filter((att) => {
        if (auth.departmentScope === 'all') return true;
        return deptByTaskId.get(att.task_id) === auth.departmentScope;
      });

      if (allowed.length === 0) {
        return NextResponse.json(
          { error: 'No tienes permisos para eliminar adjuntos de otro departamento.' },
          { status: 403 }
        );
      }

      const allowedIds = allowed.map((a) => a.id);
      const freedBytes = allowed.reduce(
        (acc, a) => acc + Math.max(0, Number(a.file_size || 0)),
        0
      );

      const { error: delDbErr } = await auth.supabaseAdmin
        .from('attachments')
        .delete()
        .in('id', allowedIds);
      if (delDbErr) throw new Error(delDbErr.message);

      const paths = allowed
        .map((a) => extractStoragePathFromUrlOrPath(a.storage_path))
        .filter((p): p is string => Boolean(p));
      await removeStoragePathsInChunks(auth.supabaseAdmin, paths);

      const result: StorageCleanupActionResult = {
        action: 'delete_attachments',
        deletedCount: allowedIds.length,
        freedBytes,
        message: `Eliminados manualmente ${allowedIds.length} archivo(s) adjunto(s) (${formatBytesEs(freedBytes)} liberados).`,
      };
      return NextResponse.json(result);
    }

    // action === 'delete_orphan_files' -> SOLO Administrador
    if (!auth.isAdmin) {
      return NextResponse.json(
        { error: 'Solo los administradores pueden eliminar archivos huérfanos globales del Storage.' },
        { status: 403 }
      );
    }

    const [allTasks, allAttachments, bucketObjects] = await Promise.all([
      fetchAllTasksForStorage(auth.supabaseAdmin),
      fetchAllAttachmentsForStorage(auth.supabaseAdmin),
      listAllBucketObjects(auth.supabaseAdmin),
    ]);

    const referencedPaths = new Set<string>();
    for (const att of allAttachments) {
      const clean = extractStoragePathFromUrlOrPath(att.storage_path);
      if (clean) referencedPaths.add(clean);
    }
    for (const task of allTasks) {
      const sig = extractStoragePathFromUrlOrPath(task.client_signature_url);
      if (sig) referencedPaths.add(sig);
    }

    const currentOrphans = findOrphanStoragePaths(bucketObjects, referencedPaths);
    const orphanByPath = new Map(currentOrphans.map((o) => [o.path, o]));

    const requestedClean = Array.from(
      new Set(body.paths.map((p) => p.trim().replace(/^\/+/, '')).filter(Boolean))
    );
    const verifiedPaths = requestedClean.filter((p) => orphanByPath.has(p));

    if (verifiedPaths.length === 0) {
      return NextResponse.json(
        { error: 'Ninguna de las rutas seleccionadas sigue figurando como archivo huérfano.' },
        { status: 400 }
      );
    }

    const freedBytes = verifiedPaths.reduce(
      (acc, p) => acc + (orphanByPath.get(p)?.fileSize || 0),
      0
    );

    await removeStoragePathsInChunks(auth.supabaseAdmin, verifiedPaths);

    const result: StorageCleanupActionResult = {
      action: 'delete_orphan_files',
      deletedCount: verifiedPaths.length,
      freedBytes,
      message: `Eliminados manualmente ${verifiedPaths.length} archivo(s) huérfano(s) del bucket (${formatBytesEs(freedBytes)}).`,
    };
    return NextResponse.json(result);
  } catch (err) {
    captureMonitoringError(err, { route: 'POST /api/admin/storage' });
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'No se pudo completar la limpieza manual seleccionada.',
      },
      { status: 500 }
    );
  }
}
