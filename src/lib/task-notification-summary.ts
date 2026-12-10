import { DEPARTMENT_META, resolveDepartment } from '@/lib/departments';
import { getInstallationVocabulary } from '@/lib/task-type-labels';
import type { Department, NotificationType, UserRole } from '@/types/database';

/**
 * Formatea el nombre visible del actor de una acción añadiendo `(Admin)` si es Administrador.
 */
export function formatActorDisplayName(actor: {
  full_name?: string | null;
  role?: UserRole | null;
}): string {
  const name = actor.full_name?.trim() || 'Usuario';
  return actor.role === 'admin' ? `${name} (Admin)` : name;
}

/**
 * Recorta de forma segura el título o cuerpo de una notificación para respetar los límites de /api/push/send.
 */
export function truncateNotificationText(text: string, maxLen: number): string {
  const clean = text.trim();
  if (maxLen <= 3) return clean.slice(0, Math.max(0, maxLen));
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 3)}...`;
}

/**
 * Resume en español los campos modificados en `updateTaskFields` y determina el `NotificationType` adecuado.
 */
export function describeTaskFieldChanges(
  patch: Record<string, unknown>,
  options?: {
    previousDepartment?: Department | null;
    department?: Department | null;
  }
): { eventType: NotificationType; summary: string } {
  const effectiveDept = resolveDepartment(
    (patch.department as Department | null | undefined) ?? options?.department
  );
  const instVocab = getInstallationVocabulary(effectiveDept);
  const labels: string[] = [];

  if (patch.department !== undefined) {
    const destLabel = DEPARTMENT_META[effectiveDept].label;
    labels.push(`departamento a ${destLabel}`);
  }
  if (patch.assigned_to !== undefined) {
    labels.push('técnico asignado');
  }
  if (patch.priority !== undefined) {
    labels.push('prioridad');
  }
  if (patch.status !== undefined) {
    labels.push('estado');
  }
  if (patch.scheduled_dates !== undefined) {
    labels.push('fechas acordadas');
  }
  if (patch.suggested_dates !== undefined) {
    labels.push('fechas sugeridas');
  }
  if (patch.scheduled_time !== undefined) {
    const timeVal =
      typeof patch.scheduled_time === 'string' && patch.scheduled_time.trim()
        ? ` (${patch.scheduled_time.trim()})`
        : ' eliminada';
    labels.push(`hora prevista${timeVal}`);
  }
  if (patch.due_date !== undefined || (patch.scheduled_date !== undefined && patch.scheduled_dates === undefined)) {
    labels.push('fecha límite / objetivo');
  }
  if (patch.customer_id !== undefined) {
    labels.push('cliente');
  }
  if (patch.equipment_ref !== undefined) {
    labels.push('equipo');
  }
  if (patch.equipment_sn !== undefined) {
    labels.push('nº de serie');
  }
  if (patch.problem_desc !== undefined) {
    labels.push('descripción');
  }
  if (patch.resolution !== undefined) {
    labels.push('resolución');
  }
  if (patch.resolution_notes !== undefined) {
    labels.push('notas técnicas');
  }
  if (patch.materials_used !== undefined) {
    labels.push('materiales / repuestos');
  }
  if (patch.crm_delivery_note !== undefined) {
    labels.push('albarán CRM');
  }
  if (patch.installation_products !== undefined) {
    labels.push(instVocab.productsLower);
  }
  if (patch.merchandise_checks !== undefined || patch.merchandise_check_done !== undefined) {
    labels.push('cotejo de mercancía');
  }
  if (patch.meter_bw !== undefined || patch.meter_color !== undefined) {
    labels.push('contadores B/N y color');
  }
  if (patch.is_external_machine !== undefined) {
    labels.push(
      patch.is_external_machine
        ? 'máquina externa (activada)'
        : 'máquina externa (desactivada)'
    );
  }
  if (
    patch.site_contact_name !== undefined ||
    patch.site_contact_phone !== undefined ||
    patch.site_address !== undefined ||
    patch.site_city !== undefined
  ) {
    labels.push('datos de contacto / dirección');
  }
  if (patch.physical_work_order_attached !== undefined) {
    labels.push('parte de trabajo físico');
  }

  let eventType: NotificationType = 'task_updated';
  if (patch.assigned_to !== undefined) {
    eventType = 'reassigned';
  } else if (patch.priority !== undefined) {
    eventType = 'priority_changed';
  } else if (patch.status !== undefined) {
    eventType = 'status_changed';
  }

  let summary = 'datos del parte';
  if (labels.length === 1) {
    summary = labels[0];
  } else if (labels.length === 2) {
    summary = `${labels[0]} y ${labels[1]}`;
  } else if (labels.length > 2) {
    const shown = labels.slice(0, 3);
    const remaining = labels.length - shown.length;
    summary =
      remaining > 0
        ? `${shown.join(', ')} (+${remaining} más)`
        : `${shown[0]}, ${shown[1]} y ${shown[2]}`;
  }

  return { eventType, summary };
}
