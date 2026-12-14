import { resolveDepartment } from '@/lib/departments';
import {
  getTaskStatusLabel,
  normalizeTaskStatus,
  TASK_PRIORITY_META,
  type AttachmentKind,
  type Profile,
  type TaskPriority,
} from '@/types/database';

export type UserActivityCategory =
  | 'created'
  | 'closed'
  | 'status'
  | 'edited'
  | 'note'
  | 'comment'
  | 'attachment'
  | 'deleted'
  | 'restored';

export type UserActivityFilter =
  | 'all'
  | 'created'
  | 'status'
  | 'edited'
  | 'notes_chat';

export type UserActivityTone =
  | 'navy'
  | 'success'
  | 'warning'
  | 'danger'
  | 'magenta'
  | 'petrol';

export interface ActivityTaskJoin {
  id: string;
  code: string | null;
  deleted_at: string | null;
  customer?:
    | { name?: string | null }
    | Array<{ name?: string | null }>
    | null;
}

export interface RawHistoryActivityRow {
  id: string;
  task_id: string;
  event_type: string;
  field_name: string | null;
  old_value: string | null;
  new_value: string | null;
  created_at: string;
  task?: ActivityTaskJoin | ActivityTaskJoin[] | null;
}

export interface RawCommentActivityRow {
  id: string;
  task_id: string;
  created_at: string;
  task?: ActivityTaskJoin | ActivityTaskJoin[] | null;
}

export interface RawAttachmentActivityRow {
  id: string;
  task_id: string;
  attachment_kind: AttachmentKind | string | null;
  created_at: string;
  task?: ActivityTaskJoin | ActivityTaskJoin[] | null;
}

export interface UserActivityItem {
  id: string;
  source: 'history' | 'comment' | 'attachment';
  category: UserActivityCategory;
  actionLabel: string;
  badgeLabel: string;
  tone: UserActivityTone;
  taskId: string;
  taskCode: string;
  customerName: string;
  taskDeleted: boolean;
  createdAt: string;
}

export interface UserActivitySummary {
  total: number;
  created: number;
  closed: number;
  edited: number;
  notesChat: number;
  lastActivityAt: string | null;
}

const FIELD_UPDATED_LABELS: Record<string, string> = {
  resolution: 'Actualizó la resolución',
  technical_notes: 'Editó o eliminó una nota técnica',
  meter_bw: 'Actualizó contadores CXC',
  meter_color: 'Actualizó contadores CXC',
  equipment_sn: 'Actualizó datos CXC / Nº de Serie',
  is_external_machine: 'Actualizó datos CXC',
  crm_delivery_note: 'Actualizó nº de albarán CRM',
  scheduled_dates: 'Actualizó fechas del parte',
  suggested_dates: 'Actualizó fechas del parte',
  scheduled_date: 'Actualizó fechas del parte',
  scheduled_time: 'Actualizó horario del parte',
  due_date: 'Actualizó fecha límite del parte',
  materials_used: 'Actualizó piezas o productos',
  installation_products: 'Actualizó piezas o productos',
  merchandise_checks: 'Actualizó cotejo de mercancía',
  department: 'Cambió departamento del parte',
};

const ATTACHMENT_KIND_LABELS: Record<string, string> = {
  installation_order: 'Subió pedido de instalación',
  interest_document: 'Subió documento de interés',
  physical_work_order: 'Subió parte físico',
};

/**
 * Comprueba si `viewer` tiene permiso para consultar el histórico de actividad de `target`:
 * - Cualquier usuario ve su propia actividad.
 * - Admin ve cualquier ficha.
 * - Coordinador ve coordinadores y técnicos de su mismo departamento (nunca Admins ni el otro departamento).
 * - Técnico solo ve su propio usuario.
 */
export function canViewUserActivity(
  viewer: Pick<Profile, 'id' | 'role' | 'department'> | null | undefined,
  target: Pick<Profile, 'id' | 'role' | 'department'> | null | undefined
): boolean {
  if (!viewer || !target) return false;
  if (viewer.id === target.id) return true;
  if (viewer.role === 'admin') return true;
  if (viewer.role === 'coordinator') {
    if (target.role === 'admin') return false;
    return resolveDepartment(viewer.department) === resolveDepartment(target.department);
  }
  return false;
}

function extractTaskMeta(
  rawTask: ActivityTaskJoin | ActivityTaskJoin[] | null | undefined,
  fallbackTaskId: string
): { taskId: string; taskCode: string; customerName: string; taskDeleted: boolean } {
  const t = Array.isArray(rawTask) ? rawTask[0] : rawTask;
  const rawCustomer = t?.customer;
  const cust = Array.isArray(rawCustomer) ? rawCustomer[0] : rawCustomer;
  return {
    taskId: t?.id || fallbackTaskId,
    taskCode: t?.code?.trim() || 'Parte',
    customerName: cust?.name?.trim() || 'Cliente sin nombre',
    taskDeleted: Boolean(t?.deleted_at),
  };
}

function describeHistoryAction(row: RawHistoryActivityRow): {
  category: UserActivityCategory;
  actionLabel: string;
  badgeLabel: string;
  tone: UserActivityTone;
} {
  if (
    row.event_type === 'deleted' ||
    (row.field_name === 'deleted_at' && Boolean(row.new_value))
  ) {
    return {
      category: 'deleted',
      actionLabel: 'Movió el parte a la papelera',
      badgeLabel: 'Papelera',
      tone: 'danger',
    };
  }

  if (row.event_type === 'restored') {
    return {
      category: 'restored',
      actionLabel: 'Restauró el parte',
      badgeLabel: 'Restaurado',
      tone: 'success',
    };
  }

  if (row.event_type === 'created') {
    return {
      category: 'created',
      actionLabel: 'Creó el parte',
      badgeLabel: 'Creación',
      tone: 'navy',
    };
  }

  if (row.event_type === 'status_changed') {
    if (row.new_value && normalizeTaskStatus(row.new_value) === 'completed') {
      return {
        category: 'closed',
        actionLabel: 'Cerró el parte',
        badgeLabel: 'Cierre',
        tone: 'success',
      };
    }
    const statusLabel = row.new_value ? getTaskStatusLabel(row.new_value) : 'actualizado';
    return {
      category: 'status',
      actionLabel: `Cambió estado a ${statusLabel}`,
      badgeLabel: 'Estado',
      tone: 'petrol',
    };
  }

  if (row.event_type === 'priority_changed') {
    const prioLabel = row.new_value
      ? TASK_PRIORITY_META[row.new_value as TaskPriority]?.label || row.new_value
      : 'actualizada';
    return {
      category: 'edited',
      actionLabel: `Cambió prioridad a ${prioLabel}`,
      badgeLabel: 'Modificación',
      tone: 'warning',
    };
  }

  if (row.event_type === 'assigned' || row.event_type === 'reassigned') {
    return {
      category: 'edited',
      actionLabel: 'Actualizó técnico asignado',
      badgeLabel: 'Modificación',
      tone: 'warning',
    };
  }

  if (row.event_type === 'note_added') {
    return {
      category: 'note',
      actionLabel: 'Añadió una nota técnica',
      badgeLabel: 'Nota',
      tone: 'navy',
    };
  }

  if (row.event_type === 'signature_captured') {
    return {
      category: 'edited',
      actionLabel: 'Recogió la firma del cliente',
      badgeLabel: 'Firma',
      tone: 'success',
    };
  }

  if (row.event_type === 'attachment_added') {
    return {
      category: 'attachment',
      actionLabel: 'Adjuntó un archivo',
      badgeLabel: 'Adjunto',
      tone: 'magenta',
    };
  }

  if (row.event_type === 'pdf_generated') {
    return {
      category: 'edited',
      actionLabel: 'Generó el parte PDF',
      badgeLabel: 'PDF',
      tone: 'navy',
    };
  }

  const fieldLabel =
    (row.field_name && FIELD_UPDATED_LABELS[row.field_name]) ||
    'Modificó datos del parte';

  return {
    category: 'edited',
    actionLabel: fieldLabel,
    badgeLabel: 'Modificación',
    tone: 'warning',
  };
}

/**
 * Unifica historial de parte, comentarios y adjuntos en las últimas `limit` (por defecto 20)
 * acciones legibles en español, ordenadas de más reciente a más antigua y deduplicadas.
 */
export function buildUserActivityItems(input: {
  historyRows: readonly RawHistoryActivityRow[];
  commentRows: readonly RawCommentActivityRow[];
  attachmentRows: readonly RawAttachmentActivityRow[];
  limit?: number;
}): UserActivityItem[] {
  const limit = Math.max(1, input.limit ?? 20);

  const attachmentItems: UserActivityItem[] = input.attachmentRows.map((row) => {
    const meta = extractTaskMeta(row.task, row.task_id);
    const kindKey = row.attachment_kind ? String(row.attachment_kind) : 'photo';
    return {
      id: `att-${row.id}`,
      source: 'attachment',
      category: 'attachment',
      actionLabel: ATTACHMENT_KIND_LABELS[kindKey] || 'Subió una fotografía',
      badgeLabel: 'Adjunto',
      tone: 'magenta',
      taskId: meta.taskId,
      taskCode: meta.taskCode,
      customerName: meta.customerName,
      taskDeleted: meta.taskDeleted,
      createdAt: row.created_at,
    };
  });

  const commentItems: UserActivityItem[] = input.commentRows.map((row) => {
    const meta = extractTaskMeta(row.task, row.task_id);
    return {
      id: `cmt-${row.id}`,
      source: 'comment',
      category: 'comment',
      actionLabel: 'Escribió en el chat',
      badgeLabel: 'Chat',
      tone: 'petrol',
      taskId: meta.taskId,
      taskCode: meta.taskCode,
      customerName: meta.customerName,
      taskDeleted: meta.taskDeleted,
      createdAt: row.created_at,
    };
  });

  const attachmentTimestampsByTask = new Map<string, number[]>();
  for (const att of attachmentItems) {
    const ms = Date.parse(att.createdAt);
    if (Number.isNaN(ms)) continue;
    const list = attachmentTimestampsByTask.get(att.taskId) || [];
    list.push(ms);
    attachmentTimestampsByTask.set(att.taskId, list);
  }

  const historyItems: UserActivityItem[] = [];
  for (const row of input.historyRows) {
    const meta = extractTaskMeta(row.task, row.task_id);
    const desc = describeHistoryAction(row);

    // Si hay un registro equivalente en `attachments` a <= 2s para el mismo parte, evitamos duplicarlo
    if (desc.category === 'attachment') {
      const histMs = Date.parse(row.created_at);
      const timestamps = attachmentTimestampsByTask.get(meta.taskId) || [];
      const hasMatchingAttachment =
        !Number.isNaN(histMs) &&
        timestamps.some((attMs) => Math.abs(attMs - histMs) <= 2_000);
      if (hasMatchingAttachment) continue;
    }

    historyItems.push({
      id: `hist-${row.id}`,
      source: 'history',
      category: desc.category,
      actionLabel: desc.actionLabel,
      badgeLabel: desc.badgeLabel,
      tone: desc.tone,
      taskId: meta.taskId,
      taskCode: meta.taskCode,
      customerName: meta.customerName,
      taskDeleted: meta.taskDeleted,
      createdAt: row.created_at,
    });
  }

  return [...historyItems, ...commentItems, ...attachmentItems]
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
    .slice(0, limit);
}

/**
 * Filtra los elementos de actividad según la pestaña seleccionada en memoria.
 */
export function filterUserActivityItems(
  items: readonly UserActivityItem[],
  filter: UserActivityFilter
): UserActivityItem[] {
  if (filter === 'all') return [...items];
  if (filter === 'created') {
    return items.filter((item) => item.category === 'created');
  }
  if (filter === 'status') {
    return items.filter(
      (item) => item.category === 'closed' || item.category === 'status'
    );
  }
  if (filter === 'edited') {
    return items.filter(
      (item) =>
        item.category === 'edited' ||
        item.category === 'deleted' ||
        item.category === 'restored'
    );
  }
  return items.filter(
    (item) =>
      item.category === 'note' ||
      item.category === 'comment' ||
      item.category === 'attachment'
  );
}

/**
 * Resume contadores por categoría para la cabecera de actividad del usuario.
 */
export function summarizeUserActivity(
  items: readonly UserActivityItem[]
): UserActivitySummary {
  let created = 0;
  let closed = 0;
  let edited = 0;
  let notesChat = 0;

  for (const item of items) {
    if (item.category === 'created') created += 1;
    else if (item.category === 'closed') closed += 1;
    else if (
      item.category === 'note' ||
      item.category === 'comment' ||
      item.category === 'attachment'
    ) {
      notesChat += 1;
    } else {
      edited += 1;
    }
  }

  return {
    total: items.length,
    created,
    closed,
    edited,
    notesChat,
    lastActivityAt: items[0]?.createdAt ?? null,
  };
}
