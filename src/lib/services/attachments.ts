import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import {
  compressImageFile,
  mimeTypeForKind,
  validateFileMagicBytes,
  type AllowedBinaryKind,
} from '@/lib/file-validation';
import { resolveDepartment } from '@/lib/departments';
import { captureMonitoringError } from '@/lib/monitoring';
import { enqueueOfflineAction } from '@/lib/offline-queue';
import { formatActorDisplayName } from '@/lib/task-notification-summary';
import { getInstallationVocabulary } from '@/lib/task-type-labels';
import { useAppCache } from '@/store/app-cache';
import type { Attachment, AttachmentKind, Profile, Task } from '@/types/database';
import { isOnline, triggerPushEndpoint } from './shared';

const MAX_RAW_IMAGE_INPUT_BYTES = 25 * 1024 * 1024; // 25 MB previos antes de comprimir
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB imágenes comprimidas
const MAX_ORDER_BYTES = 10 * 1024 * 1024; // 10 MB pedidos PDF/imagen
const SIGNED_URL_TTL_SECONDS = 3600;
const SIGNED_URL_CACHE_TTL_MS = 45 * 60_000; // Reutiliza URLs válidas 1h durante 45 min para ahorrar Storage requests
const MAX_SIGNED_URL_CACHE_ENTRIES = 600;

const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();

export function getCachedSignedUrl(storagePath: string | null | undefined): string | null {
  if (!storagePath) return null;
  const entry = signedUrlCache.get(storagePath);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    signedUrlCache.delete(storagePath);
    return null;
  }
  return entry.url;
}

export function setCachedSignedUrl(storagePath: string, url: string): void {
  if (!storagePath || !url) return;
  if (signedUrlCache.size >= MAX_SIGNED_URL_CACHE_ENTRIES) {
    const oldestKey = signedUrlCache.keys().next().value;
    if (oldestKey) signedUrlCache.delete(oldestKey);
  }
  signedUrlCache.set(storagePath, {
    url,
    expiresAt: Date.now() + SIGNED_URL_CACHE_TTL_MS,
  });
}

/**
 * Resuelve URLs firmadas para un conjunto de paths reutilizando la caché en memoria
 * y consultando a Supabase Storage únicamente las rutas nuevas o expiradas.
 */
export async function resolveTaskMediaSignedUrls(
  paths: readonly string[],
  options?: { force?: boolean }
): Promise<Map<string, string>> {
  const uniquePaths = Array.from(new Set(paths.filter((p): p is string => Boolean(p))));
  const resolved = new Map<string, string>();
  const missing: string[] = [];

  for (const path of uniquePaths) {
    if (!options?.force) {
      const cached = getCachedSignedUrl(path);
      if (cached) {
        resolved.set(path, cached);
        continue;
      }
    }
    missing.push(path);
  }

  if (missing.length === 0) return resolved;

  const supabase = getSupabaseBrowserClient();
  if (!supabase || !isOnline()) return resolved;

  const { data: signedList, error } = await supabase.storage
    .from('task-attachments')
    .createSignedUrls(missing, SIGNED_URL_TTL_SECONDS);

  if (error || !signedList) return resolved;

  signedList.forEach((item) => {
    if (item.path && item.signedUrl) {
      setCachedSignedUrl(item.path, item.signedUrl);
      resolved.set(item.path, item.signedUrl);
    }
  });

  return resolved;
}

function dataUrlToPngBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(',');
  const binary = atob(parts[1] || '');
  const array = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    array[i] = binary.charCodeAt(i);
  }
  return new Blob([array], { type: 'image/png' });
}

/**
 * Extrae el storage_path relativo del bucket `task-attachments` desde una URL firmada o path bruto.
 */
export function extractTaskAttachmentPath(pathOrUrl: string | null | undefined): string | null {
  if (!pathOrUrl) return null;
  if (pathOrUrl.startsWith('data:') || pathOrUrl.startsWith('blob:')) return null;
  if (!pathOrUrl.startsWith('http')) {
    return pathOrUrl;
  }
  const marker = '/storage/v1/object/sign/task-attachments/';
  const idx = pathOrUrl.indexOf(marker);
  if (idx === -1) return null;
  const rest = pathOrUrl.slice(idx + marker.length).split('?')[0];
  try {
    return decodeURIComponent(rest);
  } catch {
    return rest;
  }
}

/**
 * Genera una URL firmada fresca (1 hora) para un archivo en el bucket privado `task-attachments`.
 */
export async function refreshSignedUrl(pathOrUrl: string | null | undefined): Promise<string | null> {
  const storagePath = extractTaskAttachmentPath(pathOrUrl);
  if (!storagePath) return null;

  const map = await resolveTaskMediaSignedUrls([storagePath], { force: true });
  return map.get(storagePath) ?? null;
}

/**
 * Refresca todas las URLs firmadas de un parte y sus adjuntos antes de generar PDFs o reintentar cargas.
 */
export async function refreshTaskMediaUrls(
  task: Task,
  attachments: Attachment[]
): Promise<{ task: Task; attachments: Attachment[] }> {
  if (!isOnline()) {
    return { task, attachments };
  }

  const sigPath = extractTaskAttachmentPath(task.client_signature_url);
  const attPaths = attachments.map((att) =>
    extractTaskAttachmentPath(att.storage_path || att.public_url)
  );
  const uniquePaths = Array.from(
    new Set([sigPath, ...attPaths].filter((p): p is string => Boolean(p)))
  );
  if (uniquePaths.length === 0) {
    return { task, attachments };
  }

  const signedMap = await resolveTaskMediaSignedUrls(uniquePaths);
  if (signedMap.size === 0) {
    return { task, attachments };
  }

  const nextTask =
    sigPath && signedMap.has(sigPath)
      ? { ...task, client_signature_url: signedMap.get(sigPath)! }
      : task;

  const nextAttachments = attachments.map((att, idx) => {
    const p = attPaths[idx];
    const freshUrl = p ? signedMap.get(p) : undefined;
    return freshUrl ? { ...att, public_url: freshUrl } : att;
  });

  return { task: nextTask, attachments: nextAttachments };
}

export async function saveTaskSignature(
  taskId: string,
  dataUrl: string,
  signerName: string,
  actor: Profile
): Promise<{ offlineQueued?: boolean }> {
  const cleanSigner = signerName.trim();

  if (!isOnline()) {
    await enqueueOfflineAction({
      taskId,
      actorId: actor.id,
      actionType: 'save_signature',
      payload: {
        signature: {
          dataUrl,
          signerName: cleanSigner,
        },
      },
    });
    useAppCache.getState().patchTaskOptimistic(taskId, {
      client_signature_url: dataUrl,
      signer_name: cleanSigner,
    });
    return { offlineQueued: true };
  }

  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const path = `${taskId}/signature-${Date.now()}.png`;
  const blob = dataUrlToPngBlob(dataUrl);
  const { error: uploadErr } = await supabase.storage
    .from('task-attachments')
    .upload(path, blob, { contentType: 'image/png', upsert: false });
  if (uploadErr) throw new Error(uploadErr.message);

  const { data: taskRow, error: updateErr } = await supabase
    .from('tasks')
    .update({ client_signature_url: path, signer_name: cleanSigner })
    .eq('id', taskId)
    .select('code')
    .single();
  if (updateErr || !taskRow) {
    throw new Error(updateErr?.message || 'Error guardando la firma en el parte');
  }

  useAppCache.getState().invalidateTaskDetail(taskId);
  useAppCache.getState().invalidateTasks();

  triggerPushEndpoint({
    taskId,
    actorId: actor.id,
    type: 'task_updated',
    title: `Firma registrada en ${taskRow.code}`,
    body: `${formatActorDisplayName(actor)} registró la firma de conformidad (${cleanSigner || 'Cliente'}).`,
  });

  return {};
}

export async function uploadTaskAttachment(
  taskId: string,
  file: File,
  caption: string | undefined,
  actor: Profile,
  options?: { kind?: AttachmentKind; skipOfflineQueue?: boolean }
): Promise<Attachment & { offlineQueued?: boolean }> {
  const kind: AttachmentKind = options?.kind || 'photo';
  const isDocKind = kind === 'installation_order' || kind === 'interest_document';
  const allowedBinaryKinds: AllowedBinaryKind[] = isDocKind
    ? ['jpeg', 'png', 'webp', 'pdf']
    : ['jpeg', 'png', 'webp'];
  const rawLimit = isDocKind ? MAX_ORDER_BYTES : MAX_RAW_IMAGE_INPUT_BYTES;

  if (file.size > rawLimit) {
    throw new Error(
      `El archivo supera el tamaño máximo permitido (${isDocKind ? '10 MB' : '25 MB antes de comprimir'}).`
    );
  }

  // Validar contenido binario real (magic bytes), no solo la extensión/MIME declarado
  const magicCheck = await validateFileMagicBytes(file, allowedBinaryKinds);
  if (!magicCheck.valid || !magicCheck.detectedKind) {
    throw new Error(magicCheck.error || 'Archivo no válido.');
  }

  const detectedKind = magicCheck.detectedKind;
  let processedFile: File = file;
  let effectiveMime = mimeTypeForKind(detectedKind);

  // Comprimir y redimensionar automáticamente fotografías en cliente antes de subir
  if (detectedKind !== 'pdf') {
    const compressed = await compressImageFile(file, {
      maxDimension: kind === 'physical_work_order' ? 2000 : 1600,
      quality: kind === 'physical_work_order' ? 0.88 : 0.82,
    });
    processedFile = compressed;
    const afterCheck = await validateFileMagicBytes(processedFile, ['jpeg', 'png', 'webp']);
    if (afterCheck.valid && afterCheck.detectedKind) {
      effectiveMime = mimeTypeForKind(afterCheck.detectedKind);
    }
  }

  const finalLimit = isDocKind ? MAX_ORDER_BYTES : MAX_UPLOAD_BYTES;
  if (processedFile.size > finalLimit) {
    throw new Error(
      `El archivo sigue superando el límite (${isDocKind ? '10 MB' : '5 MB'}) tras optimizarse.`
    );
  }

  // Modo sin conexión real: guardar el Blob comprimido en IndexedDB para subir al reconectar
  if (!isOnline() && !options?.skipOfflineQueue) {
    await enqueueOfflineAction({
      taskId,
      actorId: actor.id,
      actionType: 'upload_photo',
      payload: {
        photo: {
          blob: processedFile,
          fileName: processedFile.name,
          mimeType: effectiveMime,
          caption: caption?.trim() || undefined,
          kind,
        },
      },
    });

    const previewUrl =
      typeof URL !== 'undefined' ? URL.createObjectURL(processedFile) : '';

    return {
      id: `offline-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      task_id: taskId,
      uploaded_by: actor.id,
      storage_path: '',
      public_url: previewUrl,
      file_name: processedFile.name,
      file_size: processedFile.size,
      mime_type: effectiveMime,
      caption: caption?.trim() || null,
      attachment_kind: kind,
      created_at: new Date().toISOString(),
      offlineQueued: true,
    };
  }

  const supabase = getSupabaseBrowserClient();

  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const ext =
    effectiveMime === 'application/pdf'
      ? 'pdf'
      : effectiveMime === 'image/png'
      ? 'png'
      : effectiveMime === 'image/webp'
      ? 'webp'
      : 'jpg';
  const prefix =
    kind === 'installation_order'
      ? 'pedido'
      : kind === 'interest_document'
      ? 'doc-interes'
      : kind === 'physical_work_order'
      ? 'parte-fisico'
      : 'foto';
  const path = `${taskId}/${prefix}-${Date.now()}.${ext}`;

  const { error: uploadError } = await supabase.storage
    .from('task-attachments')
    .upload(path, processedFile, { contentType: effectiveMime, upsert: false });
  if (uploadError) throw new Error(uploadError.message);

  const { data: signedData } = await supabase.storage
    .from('task-attachments')
    .createSignedUrl(path, 3600);

  const baseInsertPayload = {
    task_id: taskId,
    uploaded_by: actor.id,
    storage_path: path,
    public_url: path,
    file_name: processedFile.name,
    file_size: processedFile.size,
    mime_type: effectiveMime,
    caption: caption || null,
    attachment_kind: kind,
  };

  let { data: attData, error: dbError } = await supabase
    .from('attachments')
    .insert(baseInsertPayload)
    .select()
    .single();

  // Compatibilidad si la migración 0015 (attachment_kind = 'interest_document') aún no se ejecutó en Supabase
  const isKindConstraintError =
    Boolean(dbError) &&
    kind === 'interest_document' &&
    (dbError?.code === '23514' ||
      dbError?.message?.includes('attachments_kind_check') ||
      dbError?.message?.toLowerCase().includes('attachment_kind'));

  if (isKindConstraintError) {
    const cleanCaption = caption?.trim();
    const fallbackCaption = cleanCaption
      ? cleanCaption.startsWith('[DOC_INTERES]')
        ? cleanCaption
        : `[DOC_INTERES] ${cleanCaption}`
      : `[DOC_INTERES] ${processedFile.name}`;

    const retryResult = await supabase
      .from('attachments')
      .insert({
        ...baseInsertPayload,
        caption: fallbackCaption,
        attachment_kind: 'installation_order',
      })
      .select()
      .single();

    attData = retryResult.data;
    dbError = retryResult.error;
  }

  if (dbError) {
    // Limpiar el binario subido si falló el registro en BD
    await supabase.storage.from('task-attachments').remove([path]).catch(() => undefined);
    throw new Error(dbError.message);
  }

  const { data: taskRow } = await supabase
    .from('tasks')
    .select('code, department')
    .eq('id', taskId)
    .maybeSingle();

  const instVocab = getInstallationVocabulary(resolveDepartment(taskRow?.department));
  const taskCode = taskRow?.code || 'parte';

  await supabase.from('task_history').insert({
    task_id: taskId,
    actor_id: actor.id,
    event_type: 'attachment_added',
    new_value: processedFile.name,
    note:
      kind === 'installation_order'
        ? `${instVocab.orderDoc} adjunto: ${processedFile.name}`
        : kind === 'interest_document'
        ? `Documento de interés adjunto: ${processedFile.name}`
        : kind === 'physical_work_order'
        ? `Parte de trabajo físico adjunto: ${processedFile.name}`
        : caption || `Adjunto: ${processedFile.name}`,
  });

  useAppCache.getState().invalidateTaskDetail(taskId);
  useAppCache.getState().invalidateTasks();

  triggerPushEndpoint({
    taskId,
    actorId: actor.id,
    type: 'task_updated',
    title:
      kind === 'installation_order'
        ? `${instVocab.orderDoc} en ${taskCode}`
        : kind === 'interest_document'
        ? `Documento de interés en ${taskCode}`
        : kind === 'physical_work_order'
        ? `Parte físico adjunto en ${taskCode}`
        : `Nueva fotografía en ${taskCode}`,
    body: `${formatActorDisplayName(actor)} adjuntó ${processedFile.name}.`,
  });

  const att = attData as Attachment;
  if (signedData?.signedUrl) {
    att.public_url = signedData.signedUrl;
  }
  return att;
}

export async function deleteTaskAttachment(
  taskId: string,
  attachment: Attachment,
  actor: Profile
): Promise<void> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  // Verificar primero borrado del registro en BD para respetar RLS antes de borrar el objeto
  const { error: dbError } = await supabase
    .from('attachments')
    .delete()
    .eq('id', attachment.id);

  if (dbError) {
    captureMonitoringError(dbError, { scope: 'deleteTaskAttachment.db', taskId });
    throw new Error(dbError.message);
  }

  if (attachment.storage_path) {
    const { error: storageError } = await supabase.storage
      .from('task-attachments')
      .remove([attachment.storage_path]);
    if (storageError) {
      captureMonitoringError(storageError, {
        scope: 'deleteTaskAttachment.storage',
        taskId,
        storagePath: attachment.storage_path,
      });
    }
  }

  const { data: taskRow } = await supabase
    .from('tasks')
    .select('code, department')
    .eq('id', taskId)
    .maybeSingle();

  const instVocab = getInstallationVocabulary(resolveDepartment(taskRow?.department));
  const taskCode = taskRow?.code || 'parte';

  const deleteLabel =
    attachment.attachment_kind === 'installation_order'
      ? `${instVocab.orderDoc} eliminado (${attachment.file_name})`
      : attachment.attachment_kind === 'interest_document'
      ? `Documento de interés eliminado (${attachment.file_name})`
      : attachment.attachment_kind === 'physical_work_order'
      ? `Parte de trabajo físico eliminado (${attachment.file_name})`
      : `Fotografía eliminada (${attachment.file_name})`;

  await supabase.from('task_history').insert({
    task_id: taskId,
    actor_id: actor.id,
    event_type: 'field_updated',
    field_name: 'attachments',
    old_value: attachment.file_name,
    note: deleteLabel,
  });

  useAppCache.getState().invalidateTaskDetail(taskId);
  useAppCache.getState().invalidateTasks();

  triggerPushEndpoint({
    taskId,
    actorId: actor.id,
    type: 'task_updated',
    title: `Adjunto eliminado en ${taskCode}`,
    body: `${formatActorDisplayName(actor)}: ${deleteLabel}.`,
  });
}
