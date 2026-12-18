import { calculateBusinessDurationMs } from '@/lib/task-dates';
import { formatTaskAuditEvent } from '@/lib/task-audit';
import {
  resolveTaskType,
  type Task,
  type TaskHistoryItem,
} from '@/types/database';

export type PdfVariant = 'client' | 'internal';

/**
 * Limpia caracteres no soportados por la fuente Helvetica WinAnsi de jsPDF
 * (p. ej. flechas Unicode) conservando acentos, ñ, €, · y signos de puntuación en español.
 */
export function sanitizePdfText(text: string): string {
  return text
    .replace(/→/g, '->')
    .replace(/←/g, '<-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF\u20AC]/g, ' ')
    .trim();
}

/**
 * Genera el nombre de archivo descargable adaptado al tipo de parte y a la variante elegida.
 */
export function buildPdfFilename(task: Task, variant: PdfVariant): string {
  const taskType = resolveTaskType(task);
  const suffix = variant === 'client' ? 'cliente' : 'interno';
  if (taskType === 'installation') return `${task.code}_parte_instalacion_${suffix}.pdf`;
  if (taskType === 'cxc_incident') return `${task.code}_parte_CXC_${suffix}.pdf`;
  if (taskType === 'project_incident') return `${task.code}_parte_incidencia_${suffix}.pdf`;
  if (taskType === 'task') return `${task.code}_parte_tarea_${suffix}.pdf`;
  return `${task.code}_parte_SAT_${suffix}.pdf`;
}

/**
 * Calcula y formatea la duración transcurrida desde apertura hasta cierre (o momento actual),
 * excluyendo sábados y domingos.
 */
export function formatDurationLabel(startIso: string, endIso?: string | null): string {
  const businessMs = calculateBusinessDurationMs(startIso, endIso);
  if (businessMs <= 0) {
    return '0 min';
  }
  const totalMinutes = Math.max(1, Math.round(businessMs / 60_000));
  if (totalMinutes < 60) {
    return `${totalMinutes} min`;
  }
  const totalHours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  if (totalHours < 24) {
    return remMinutes > 0 ? `${totalHours} h ${remMinutes} min` : `${totalHours} h`;
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return remHours > 0 ? `${days} d ${remHours} h` : `${days} d`;
}

/**
 * Traduce un evento del historial de actuaciones a español legible y seguro para jsPDF.
 */
export function formatHistoryEventForPdf(
  item: TaskHistoryItem,
  profileLookup?: Map<string, string>
): {
  text: string;
  tone: 'navy' | 'success' | 'warning' | 'danger';
} {
  const formatted = formatTaskAuditEvent(item, profileLookup);
  const pdfTone: 'navy' | 'success' | 'warning' | 'danger' =
    formatted.tone === 'magenta' ? 'navy' : formatted.tone;

  return {
    text: sanitizePdfText(formatted.summary),
    tone: pdfTone,
  };
}

/**
 * Obtiene la fecha/hora de la última captura de firma registrada en el historial.
 */
export function getSignatureTimestamp(history: TaskHistoryItem[]): string | null {
  const sigEv = [...history]
    .filter((item) => item.event_type === 'signature_captured')
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  return sigEv?.created_at || null;
}
