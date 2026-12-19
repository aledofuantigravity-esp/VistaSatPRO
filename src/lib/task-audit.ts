import { DEPARTMENT_META, resolveDepartment } from '@/lib/departments';
import { normalizeSearchText } from '@/lib/search-helpers';
import {
  getTaskStatusLabel,
  TASK_PRIORITY_META,
  TASK_TYPE_META,
  type Profile,
  type Task,
  type TaskHistoryItem,
  type TaskPriority,
  type TaskType,
} from '@/types/database';

export type AuditCategory =
  | 'all'
  | 'status_assignment'
  | 'edits'
  | 'notes_attachments'
  | 'signature_links'
  | 'trash';

export type AuditTone = 'navy' | 'success' | 'warning' | 'danger' | 'magenta';

export interface FormattedAuditEvent {
  category: Exclude<AuditCategory, 'all'>;
  badgeLabel: string;
  tone: AuditTone;
  summary: string;
  diff: { from: string | null; to: string | null } | null;
  isRemoval: boolean;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_GLOBAL_REGEX =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

const REMOVAL_NOTE_PREFIXES =
  /^(Nota técnica eliminada|Resolución eliminada|Pieza eliminada|Fotografía eliminada|Adjunto eliminado|Nº de albarán CRM eliminado|Cotejo de mercancía eliminado|Enlace público de seguimiento desactivado|Fechas? .* eliminad[ao]s?|Hora .* eliminada)/i;

/**
 * Construye un diccionario `id -> nombre completo` combinando perfiles cacheados,
 * relaciones expandidas del parte y actores presentes en el historial.
 */
export function buildProfileNameLookup(
  profiles: readonly Profile[] = [],
  task?: Task | null,
  history: readonly TaskHistoryItem[] = []
): Map<string, string> {
  const map = new Map<string, string>();
  const add = (id?: string | null, name?: string | null) => {
    if (id && name?.trim()) {
      map.set(id, name.trim());
    }
  };

  for (const p of profiles) {
    add(p.id, p.full_name);
  }
  if (task) {
    add(task.assignee?.id ?? task.assigned_to, task.assignee?.full_name);
    add(task.creator?.id ?? task.created_by, task.creator?.full_name);
    add(task.deleter?.id ?? task.deleted_by, task.deleter?.full_name);
    add(task.resolution_updater?.id ?? task.resolution_updated_by, task.resolution_updater?.full_name);
  }
  for (const item of history) {
    add(item.actor?.id ?? item.actor_id, item.actor?.full_name);
  }
  return map;
}

/**
 * Resuelve un identificador o texto de usuario en auditoría a su nombre legible,
 * evitando mostrar UUIDs crudos en pantalla o PDF.
 */
export function resolveAuditUserLabel(
  value: string | null | undefined,
  lookup?: Map<string, string>
): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const found = lookup?.get(trimmed);
  if (found) return found;
  if (UUID_REGEX.test(trimmed)) return 'Técnico anterior';
  return trimmed;
}

function replaceUuidsInText(text: string, lookup?: Map<string, string>): string {
  return text.replace(UUID_GLOBAL_REGEX, (id) => lookup?.get(id) || 'Técnico anterior');
}

/**
 * Determina si un evento de auditoría representa una eliminación, desactivación o borrado.
 */
export function isRemovalAuditEvent(item: TaskHistoryItem): boolean {
  if (item.event_type === 'deleted') return true;
  if (item.note && REMOVAL_NOTE_PREFIXES.test(item.note.trim())) return true;
  if (item.event_type !== 'field_updated') return false;
  if (
    item.field_name !== 'assigned_to' &&
    item.new_value === null &&
    item.old_value !== null
  ) {
    return true;
  }
  if (item.field_name === 'client_tracking' && item.new_value === 'disabled') {
    return true;
  }
  return false;
}

/**
 * Traduce cualquier registro de `task_history` al español legible, con categoría,
 * tono visual y comparativa opcional «Antes → Después».
 */
export function formatTaskAuditEvent(
  item: TaskHistoryItem,
  profileLookup?: Map<string, string>
): FormattedAuditEvent {
  const isRemoval = isRemovalAuditEvent(item);
  const rawNote = item.note?.trim() ? replaceUuidsInText(item.note.trim(), profileLookup) : '';

  if (item.event_type === 'created') {
    return {
      category: 'status_assignment',
      badgeLabel: 'Creado',
      tone: 'navy',
      summary: rawNote || 'Parte de trabajo abierto',
      diff: null,
      isRemoval: false,
    };
  }

  if (item.event_type === 'deleted') {
    return {
      category: 'trash',
      badgeLabel: 'Eliminado',
      tone: 'danger',
      summary: rawNote || 'Parte enviado a la papelera',
      diff: null,
      isRemoval: true,
    };
  }

  if (item.event_type === 'restored') {
    return {
      category: 'trash',
      badgeLabel: 'Restaurado',
      tone: 'success',
      summary: rawNote || 'Elemento restaurado desde la papelera',
      diff: null,
      isRemoval: false,
    };
  }

  if (item.event_type === 'status_changed') {
    const fromLabel = item.old_value ? getTaskStatusLabel(item.old_value) : '—';
    const toLabel = item.new_value ? getTaskStatusLabel(item.new_value) : '—';
    return {
      category: 'status_assignment',
      badgeLabel: 'Estado',
      tone: item.new_value === 'completed' ? 'success' : item.new_value === 'cancelled' ? 'danger' : 'navy',
      summary: rawNote || `Estado: ${fromLabel} → ${toLabel}`,
      diff: { from: fromLabel, to: toLabel },
      isRemoval: false,
    };
  }

  if (item.event_type === 'priority_changed') {
    const fromLabel = item.old_value
      ? TASK_PRIORITY_META[item.old_value as TaskPriority]?.label || item.old_value
      : '—';
    const toLabel = item.new_value
      ? TASK_PRIORITY_META[item.new_value as TaskPriority]?.label || item.new_value
      : '—';
    return {
      category: 'status_assignment',
      badgeLabel: 'Prioridad',
      tone: item.new_value === 'urgent' ? 'danger' : 'warning',
      summary: rawNote || `Prioridad: ${fromLabel} → ${toLabel}`,
      diff: { from: fromLabel, to: toLabel },
      isRemoval: false,
    };
  }

  if (item.event_type === 'assigned' || item.event_type === 'reassigned') {
    const oldName = resolveAuditUserLabel(item.old_value, profileLookup);
    const newName = resolveAuditUserLabel(item.new_value, profileLookup);

    let summary = rawNote;
    if (!summary) {
      if (oldName && newName) {
        summary = `Reasignado: ${oldName} → ${newName}`;
      } else if (newName) {
        summary = `Asignado a ${newName}`;
      } else if (oldName) {
        summary = `Técnico desasignado (antes: ${oldName})`;
      } else {
        summary = 'Asignación actualizada';
      }
    }

    return {
      category: 'status_assignment',
      badgeLabel: 'Asignación',
      tone: 'navy',
      summary,
      diff: oldName || newName ? { from: oldName || 'Sin asignar', to: newName || 'Sin asignar' } : null,
      isRemoval: false,
    };
  }

  if (item.event_type === 'note_added') {
    return {
      category: 'notes_attachments',
      badgeLabel: 'Nota técnica',
      tone: 'navy',
      summary: rawNote || 'Nota técnica registrada',
      diff: null,
      isRemoval: false,
    };
  }

  if (item.event_type === 'attachment_added') {
    return {
      category: 'notes_attachments',
      badgeLabel: 'Adjunto',
      tone: 'navy',
      summary: rawNote || `Adjunto añadido: ${item.new_value || 'archivo'}`,
      diff: null,
      isRemoval: false,
    };
  }

  if (item.event_type === 'signature_captured') {
    return {
      category: 'signature_links',
      badgeLabel: 'Firma cliente',
      tone: 'success',
      summary: rawNote || `Firma digital recogida (${item.new_value || 'Cliente'})`,
      diff: null,
      isRemoval: false,
    };
  }

  if (item.event_type === 'pdf_generated') {
    return {
      category: 'signature_links',
      badgeLabel: 'Documento PDF',
      tone: 'navy',
      summary: rawNote || 'Documento PDF generado',
      diff: null,
      isRemoval: false,
    };
  }

  // field_updated (y cualquier respaldo)
  const field = item.field_name || '';

  if (field === 'client_tracking') {
    return {
      category: 'signature_links',
      badgeLabel: 'Enlace cliente',
      tone: isRemoval ? 'danger' : 'magenta',
      summary: rawNote || 'Configuración de enlace de cliente actualizada',
      diff: null,
      isRemoval,
    };
  }

  if (field === 'task_type') {
    const fromType = item.old_value
      ? TASK_TYPE_META[item.old_value as TaskType]?.label ?? item.old_value
      : '—';
    const toType = item.new_value
      ? TASK_TYPE_META[item.new_value as TaskType]?.label ?? item.new_value
      : '—';
    return {
      category: 'edits',
      badgeLabel: 'Tipo de parte',
      tone: 'magenta',
      summary: rawNote || 'Tipo de parte modificado',
      diff: item.old_value || item.new_value ? { from: fromType, to: toType } : null,
      isRemoval: false,
    };
  }

  if (field === 'department') {
    const fromDept = item.old_value
      ? DEPARTMENT_META[resolveDepartment(item.old_value)].label
      : '—';
    const toDept = item.new_value
      ? DEPARTMENT_META[resolveDepartment(item.new_value)].label
      : '—';
    return {
      category: 'status_assignment',
      badgeLabel: 'Departamento',
      tone: 'magenta',
      summary: rawNote || `Departamento trasladado: ${fromDept} → ${toDept}`,
      diff: { from: fromDept, to: toDept },
      isRemoval: false,
    };
  }

  if (field === 'is_external_machine') {
    const fromVal = item.old_value === 'true' ? 'Máquina externa' : 'Parque propio / cliente';
    const toVal = item.new_value === 'true' ? 'Máquina externa' : 'Parque propio / cliente';
    return {
      category: 'edits',
      badgeLabel: 'Parque CXC',
      tone: 'warning',
      summary: rawNote || `Tipo de máquina CXC: ${fromVal} → ${toVal}`,
      diff: item.old_value || item.new_value ? { from: fromVal, to: toVal } : null,
      isRemoval: false,
    };
  }

  if (
    field === 'scheduled_dates' ||
    field === 'suggested_dates' ||
    field === 'scheduled_time' ||
    field === 'scheduled_date' ||
    field === 'due_date'
  ) {
    return {
      category: isRemoval ? 'trash' : 'edits',
      badgeLabel: isRemoval ? 'Eliminado' : 'Planificación',
      tone: isRemoval ? 'danger' : 'warning',
      summary: rawNote || 'Planificación actualizada',
      diff: null,
      isRemoval,
    };
  }

  if (field === 'meters') {
    return {
      category: 'edits',
      badgeLabel: 'Contadores',
      tone: 'warning',
      summary: rawNote || 'Contadores CXC actualizados',
      diff:
        item.old_value || item.new_value
          ? { from: item.old_value || '—', to: item.new_value || '—' }
          : null,
      isRemoval: false,
    };
  }

  if (field === 'merchandise_checks' || field === 'merchandise_check_done') {
    return {
      category: isRemoval ? 'trash' : 'edits',
      badgeLabel: isRemoval ? 'Eliminado' : 'Cotejo',
      tone: isRemoval ? 'danger' : 'warning',
      summary: rawNote || 'Cotejo de mercancía actualizado',
      diff: null,
      isRemoval,
    };
  }

  if (field === 'resolution') {
    return {
      category: isRemoval ? 'trash' : 'edits',
      badgeLabel: isRemoval ? 'Eliminado' : 'Resolución',
      tone: isRemoval ? 'danger' : 'success',
      summary: rawNote || (isRemoval ? 'Resolución eliminada' : 'Resolución actualizada'),
      diff: null,
      isRemoval,
    };
  }

  if (field === 'attachments' || field === 'technical_notes') {
    const label = field === 'attachments' ? 'Adjunto' : 'Nota técnica';
    return {
      category: isRemoval ? 'trash' : 'notes_attachments',
      badgeLabel: isRemoval ? 'Eliminado' : label,
      tone: isRemoval ? 'danger' : 'warning',
      summary: rawNote || `${label} actualizado`,
      diff: null,
      isRemoval,
    };
  }

  if (field === 'equipment_ref' || field === 'equipment_sn') {
    return {
      category: 'edits',
      badgeLabel: 'Equipo',
      tone: 'warning',
      summary: rawNote || 'Datos del equipo actualizados',
      diff:
        item.old_value || item.new_value
          ? { from: item.old_value || '—', to: item.new_value || '—' }
          : null,
      isRemoval,
    };
  }

  if (field === 'customer_id') {
    return {
      category: 'edits',
      badgeLabel: 'Cliente',
      tone: 'warning',
      summary: rawNote || 'Cliente del parte actualizado',
      diff:
        item.old_value || item.new_value
          ? { from: item.old_value || '—', to: item.new_value || '—' }
          : null,
      isRemoval: false,
    };
  }

  return {
    category: isRemoval ? 'trash' : 'edits',
    badgeLabel: isRemoval ? 'Eliminado' : 'Modificado',
    tone: isRemoval ? 'danger' : 'warning',
    summary:
      rawNote ||
      (item.old_value || item.new_value
        ? `${field || item.event_type}: ${item.old_value ?? '—'} → ${item.new_value ?? '—'}`
        : `Campo actualizado (${field || item.event_type})`),
    diff: null,
    isRemoval,
  };
}

/**
 * Filtra eventos de auditoría por categoría, visibilidad de notas técnicas y texto libre.
 */
export function filterTaskAuditEvents(
  items: readonly TaskHistoryItem[],
  options: {
    category: AuditCategory;
    search: string;
    includeNotes: boolean;
    profileLookup?: Map<string, string>;
  }
): TaskHistoryItem[] {
  const normSearch = normalizeSearchText(options.search);
  const tokens = normSearch.split(/\s+/).filter(Boolean);

  return items.filter((item) => {
    if (!options.includeNotes && item.event_type === 'note_added') {
      return false;
    }
    const formatted = formatTaskAuditEvent(item, options.profileLookup);

    if (options.category !== 'all' && formatted.category !== options.category) {
      return false;
    }

    if (tokens.length === 0) return true;

    const haystack = normalizeSearchText(
      [
        formatted.badgeLabel,
        formatted.summary,
        formatted.diff?.from ?? '',
        formatted.diff?.to ?? '',
        item.actor?.full_name ?? 'Sistema',
        item.note ?? '',
      ].join(' ')
    );

    return tokens.every((tok) => haystack.includes(tok));
  });
}
