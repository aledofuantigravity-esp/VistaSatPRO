import type { AttachmentKind, Department } from '@/types/database';

export const FREE_TIER_STORAGE_LIMIT_BYTES = 1024 * 1024 * 1024; // 1 GiB (Free Tier Supabase)
export const OLD_TRASH_DAYS = 30;
export const ATTACHMENT_BUCKET_NAME = 'task-attachments';

export type StorageMonitorScope = 'all' | Department;

export interface TrashStorageCandidate {
  taskId: string;
  code: string;
  department: Department;
  customerName: string;
  deletedAt: string;
  ageDays: number;
  attachmentCount: number;
  estimatedBytes: number;
  hasSignature: boolean;
}

export interface HeavyAttachmentCandidate {
  id: string;
  taskId: string;
  taskCode: string;
  department: Department;
  customerName: string;
  fileName: string;
  attachmentKind: AttachmentKind;
  fileSize: number;
  storagePath: string;
  createdAt: string;
}

export interface OrphanStorageCandidate {
  path: string;
  fileName: string;
  taskIdFolder: string | null;
  fileSize: number;
  updatedAt: string | null;
}

export interface StorageKindBreakdownItem {
  kind: AttachmentKind | 'other';
  label: string;
  count: number;
  bytes: number;
}

export interface StorageDepartmentBreakdown {
  department: Department;
  label: string;
  count: number;
  bytes: number;
  trashedTasksCount: number;
}

export interface StorageMonitorReport {
  scope: StorageMonitorScope;
  canManageOrphans: boolean;
  generatedAt: string;
  freeTierLimitBytes: number;
  dbAttachmentCount: number;
  dbTotalBytes: number;
  bucketObjectCount: number | null;
  bucketTotalBytes: number | null;
  kindBreakdown: StorageKindBreakdownItem[];
  departmentBreakdown: StorageDepartmentBreakdown[];
  oldTrashCandidates: TrashStorageCandidate[];
  heavyAttachments: HeavyAttachmentCandidate[];
  orphanFiles: OrphanStorageCandidate[];
}

export type StorageCleanupActionRequest =
  | {
      action: 'purge_old_trash';
      confirm: true;
      taskIds: string[];
    }
  | {
      action: 'delete_attachments';
      confirm: true;
      attachmentIds: string[];
    }
  | {
      action: 'delete_orphan_files';
      confirm: true;
      paths: string[];
    };

export interface StorageCleanupActionResult {
  action: StorageCleanupActionRequest['action'];
  deletedCount: number;
  freedBytes: number;
  message: string;
}

export const ATTACHMENT_KIND_LABELS: Record<AttachmentKind | 'other', string> = {
  photo: 'Fotografías / Evidencias',
  installation_order: 'Pedidos / Hojas de instalación',
  interest_document: 'Documentos de interés',
  physical_work_order: 'Partes de trabajo físicos',
  other: 'Otros archivos',
};

/**
 * Formatea un tamaño en bytes a una cadena legible (B, KB, MB, GB).
 */
export function formatBytesEs(rawBytes: number | null | undefined): string {
  const bytes = Number.isFinite(rawBytes) ? Math.max(0, Number(rawBytes)) : 0;
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1).replace('.', ',')} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 1).replace('.', ',')} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2).replace('.', ',')} GB`;
}

/**
 * Extrae el path relativo dentro del bucket `task-attachments` a partir de una ruta o URL firmada.
 */
export function extractStoragePathFromUrlOrPath(
  pathOrUrl: string | null | undefined
): string | null {
  if (!pathOrUrl) return null;
  const trimmed = pathOrUrl.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return null;
  }
  if (!trimmed.startsWith('http')) {
    return trimmed.replace(/^\/+/, '');
  }
  const marker = `/storage/v1/object/sign/${ATTACHMENT_BUCKET_NAME}/`;
  const idx = trimmed.indexOf(marker);
  if (idx === -1) return null;
  const rest = trimmed.slice(idx + marker.length).split('?')[0];
  try {
    return decodeURIComponent(rest).replace(/^\/+/, '');
  } catch {
    return rest.replace(/^\/+/, '');
  }
}

export interface RawTaskForTrashMonitor {
  id: string;
  code: string;
  department: Department;
  customer_name?: string | null;
  deleted_at: string | null;
  client_signature_url?: string | null;
}

export interface RawAttachmentForMonitor {
  task_id: string;
  file_size: number | null;
}

/**
 * Identifica partes en papelera cuya antigüedad de borrado supera `minAgeDays` (por defecto 30 días)
 * y calcula cuántos adjuntos y bytes podrían liberarse manualmente.
 */
export function classifyTrashCandidates(
  tasks: readonly RawTaskForTrashMonitor[],
  attachments: readonly RawAttachmentForMonitor[],
  nowMs: number = Date.now(),
  minAgeDays: number = OLD_TRASH_DAYS
): TrashStorageCandidate[] {
  const byTask = new Map<string, { count: number; bytes: number }>();
  for (const att of attachments) {
    const prev = byTask.get(att.task_id) || { count: 0, bytes: 0 };
    prev.count += 1;
    prev.bytes += Math.max(0, Number(att.file_size || 0));
    byTask.set(att.task_id, prev);
  }

  const msPerDay = 86_400_000;
  const candidates: TrashStorageCandidate[] = [];

  for (const task of tasks) {
    if (!task.deleted_at) continue;
    const deletedMs = new Date(task.deleted_at).getTime();
    if (Number.isNaN(deletedMs)) continue;
    const ageDays = Math.floor((nowMs - deletedMs) / msPerDay);
    if (ageDays < minAgeDays) continue;

    const stats = byTask.get(task.id) || { count: 0, bytes: 0 };
    candidates.push({
      taskId: task.id,
      code: task.code,
      department: task.department,
      customerName: task.customer_name || 'Sin cliente',
      deletedAt: task.deleted_at,
      ageDays,
      attachmentCount: stats.count,
      estimatedBytes: stats.bytes,
      hasSignature: Boolean(extractStoragePathFromUrlOrPath(task.client_signature_url)),
    });
  }

  return candidates.sort((a, b) => {
    if (b.estimatedBytes !== a.estimatedBytes) {
      return b.estimatedBytes - a.estimatedBytes;
    }
    return b.ageDays - a.ageDays;
  });
}

export interface BucketObjectEntry {
  path: string;
  size?: number | null;
  updatedAt?: string | null;
}

/**
 * Compara la lista real de objetos en el bucket contra las rutas referenciadas en BD
 * (`attachments.storage_path` + firmas en `tasks.client_signature_url`) para detectar huérfanos.
 */
export function findOrphanStoragePaths(
  bucketObjects: readonly BucketObjectEntry[],
  referencedPaths: Iterable<string>
): OrphanStorageCandidate[] {
  const refSet = new Set<string>();
  for (const p of referencedPaths) {
    const norm = p.trim().replace(/^\/+/, '');
    if (norm) refSet.add(norm);
  }

  const orphans: OrphanStorageCandidate[] = [];
  for (const obj of bucketObjects) {
    const cleanPath = obj.path.trim().replace(/^\/+/, '');
    if (!cleanPath || refSet.has(cleanPath)) continue;
    const parts = cleanPath.split('/');
    const fileName = parts[parts.length - 1] || cleanPath;
    const taskIdFolder = parts.length > 1 ? parts[0] : null;
    orphans.push({
      path: cleanPath,
      fileName,
      taskIdFolder,
      fileSize: Math.max(0, Number(obj.size || 0)),
      updatedAt: obj.updatedAt || null,
    });
  }

  return orphans.sort((a, b) => b.fileSize - a.fileSize);
}
