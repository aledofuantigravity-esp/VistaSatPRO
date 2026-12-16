import { resolveDepartment, type Department } from '@/lib/departments';
import { normalizeOptionalTime } from '@/lib/task-dates';
import {
  getInstallationVocabulary,
  getTaskTypeShortLabel,
} from '@/lib/task-type-labels';
import { normalizeTaskStatus, resolveTaskType, type Task } from '@/types/database';

export type CalendarPreviewKind =
  | 'installation_closed'
  | 'installation_suggested'
  | 'task_suggested'
  | 'sla_due';

export interface CalendarPreviewItem {
  id: string;
  taskId: string;
  code: string;
  kind: CalendarPreviewKind;
  kindBadgeLabel: string;
  department: Department;
  status: Task['status'];
  priority: Task['priority'];
  customerName: string;
  technicianName: string;
  city: string | null;
  summaryLine: string | null;
  timeLabel?: string;
  hasConflict?: boolean;
  isOverdue?: boolean;
  isCompleted?: boolean;
}

export interface AnchorRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export interface PopoverSize {
  width: number;
  maxHeight: number;
}

export interface PopoverPosition {
  top: number;
  left: number;
  placement: 'bottom' | 'top';
  maxHeight: number;
}

/**
 * Calcula la posición óptima del popover flotante respecto a una celda del calendario,
 * evitando que se salga por los bordes laterales o quede cortado arriba/abajo.
 */
export function computePopoverPosition(
  anchor: AnchorRect,
  viewport: ViewportSize,
  popoverSize: PopoverSize = { width: 340, maxHeight: 360 },
  margin = 10
): PopoverPosition {
  const effectiveWidth = Math.min(popoverSize.width, Math.max(200, viewport.width - margin * 2));
  const idealLeft = anchor.left + anchor.width / 2 - effectiveWidth / 2;
  const maxLeft = Math.max(margin, viewport.width - effectiveWidth - margin);
  const left = Math.max(margin, Math.min(idealLeft, maxLeft));

  const gap = 6;
  const spaceBelow = viewport.height - anchor.bottom - margin - gap;
  const spaceAbove = anchor.top - margin - gap;

  const preferBottom =
    spaceBelow >= Math.min(popoverSize.maxHeight, 220) || spaceBelow >= spaceAbove;

  if (preferBottom) {
    const maxHeight = Math.min(popoverSize.maxHeight, Math.max(160, spaceBelow));
    return {
      top: anchor.bottom + gap,
      left,
      placement: 'bottom',
      maxHeight,
    };
  }

  const maxHeight = Math.min(popoverSize.maxHeight, Math.max(160, spaceAbove));
  return {
    top: Math.max(margin, anchor.top - gap - maxHeight),
    left,
    placement: 'top',
    maxHeight,
  };
}

/**
 * Formatea una clave YYYY-MM-DD como cabecera legible en español ("Miércoles, 9 de diciembre").
 */
export function formatPreviewDayHeading(dateKey: string): string {
  const formatted = new Date(`${dateKey}T12:00:00`).toLocaleDateString('es-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

/**
 * Construye un elemento normalizado de resumen breve para el popover / hoja móvil del calendario.
 */
export function buildPreviewItemFromTask(params: {
  id: string;
  task: Task;
  kind: CalendarPreviewKind;
  dayIndex?: number;
  totalDays?: number;
  timeLabel?: string;
  hasConflict?: boolean;
  isOverdue?: boolean;
  isCompleted?: boolean;
}): CalendarPreviewItem {
  const { id, task, kind, dayIndex, totalDays, timeLabel, hasConflict, isOverdue } =
    params;
  const dept = resolveDepartment(task.department);
  const vocab = getInstallationVocabulary(dept);
  const tt = resolveTaskType(task);
  const isProject = dept === 'project';
  const cleanTime =
    tt === 'installation'
      ? normalizeOptionalTime(task.scheduled_time) || normalizeOptionalTime(timeLabel) || undefined
      : undefined;

  let kindBadgeLabel = '';
  if (kind === 'installation_closed') {
    kindBadgeLabel =
      totalDays && totalDays > 1 && dayIndex
        ? `${vocab.singular} · Día ${dayIndex}/${totalDays}`
        : `${vocab.singular} ${isProject ? 'programado' : 'programada'}`;
  } else if (kind === 'installation_suggested') {
    kindBadgeLabel =
      totalDays && totalDays > 1 && dayIndex
        ? `${vocab.short} ${isProject ? 'sugerido' : 'sugerida'} · Día ${dayIndex}/${totalDays}`
        : `${vocab.singular} ${isProject ? 'sugerido' : 'sugerida'}`;
  } else if (kind === 'sla_due') {
    kindBadgeLabel = 'Fecha límite';
  } else {
    kindBadgeLabel = `${getTaskTypeShortLabel(tt, dept)} · Objetivo / Límite`;
  }

  const city = task.site_city?.trim() || task.customer?.city?.trim() || null;
  const summaryLine =
    task.equipment_ref?.trim() || task.problem_desc?.trim() || null;
  const isCompleted = normalizeTaskStatus(task.status) === 'completed';

  return {
    id,
    taskId: task.id,
    code: task.code,
    kind,
    kindBadgeLabel,
    department: dept,
    status: task.status,
    priority: task.priority,
    customerName: task.customer?.name || 'Cliente no especificado',
    technicianName: task.assignee?.full_name || 'Sin asignar',
    city,
    summaryLine,
    timeLabel: cleanTime,
    hasConflict: isCompleted ? false : hasConflict,
    isOverdue: isCompleted ? false : isOverdue,
    isCompleted,
  };
}
