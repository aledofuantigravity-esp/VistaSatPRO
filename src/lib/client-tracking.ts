import {
  escapeIcsText,
  formatIcsDateOnly,
  formatIcsUtcDate,
} from '@/lib/ics';
import {
  getEffectiveInstallationScheduledDates,
  getEffectiveInstallationSuggestedDates,
  groupConsecutiveDateRanges,
  shiftDateKey,
} from '@/lib/installation-dates';
import { getEffectiveInstallationProducts } from '@/lib/installation-products';
import { resolveDepartment } from '@/lib/departments';
import { dateAndTimeToMadridIso, normalizeOptionalTime } from '@/lib/task-dates';
import { getInstallationVocabulary, getTaskTypeLabel } from '@/lib/task-type-labels';
import {
  normalizeTaskStatus,
  resolveTaskType,
  type Department,
  type InstallationProductItem,
  type Task,
  type TaskStatus,
} from '@/types/database';

export const TRACKABLE_TASK_TYPES = [
  'installation',
  'rma_incident',
  'cxc_incident',
  'project_incident',
] as const;

export type TrackableTaskType = (typeof TRACKABLE_TASK_TYPES)[number];

export const DEFAULT_TRACKING_EXPIRY_DAYS = 30;

export const TRACKING_EXPIRY_OPTIONS: Array<{
  label: string;
  days: number | null;
}> = [
  { label: '7 días', days: 7 },
  { label: '15 días', days: 15 },
  { label: '30 días (recomendado)', days: 30 },
  { label: '60 días', days: 60 },
  { label: 'Sin caducidad', days: null },
];

const TRACKING_TOKEN_REGEX = /^[a-f0-9]{32,64}$/;

/**
 * Calcula la fecha ISO de caducidad a partir de un número de días (o null si no caduca).
 */
export function computeTrackingExpiresAt(
  days: number | null | undefined,
  now: Date = new Date()
): string | null {
  if (days === null || days === undefined || !Number.isFinite(days) || days <= 0) {
    return null;
  }
  const safeDays = Math.min(365, Math.max(1, Math.round(days)));
  return new Date(now.getTime() + safeDays * 86_400_000).toISOString();
}

/**
 * Comprueba si un enlace público de seguimiento ya ha superado su fecha de caducidad.
 */
export function isTrackingExpired(
  expiresAt: string | null | undefined,
  now: Date = new Date()
): boolean {
  if (!expiresAt) return false;
  const parsedMs = Date.parse(expiresAt);
  if (!Number.isFinite(parsedMs)) return false;
  return parsedMs <= now.getTime();
}

export interface PublicTrackingPayload {
  code: string;
  department: Department;
  task_type: TrackableTaskType;
  status: TaskStatus;
  customer_name: string;
  site_city: string | null;
  problem_desc: string;
  equipment_ref: string | null;
  equipment_sn: string | null;
  installation_products: InstallationProductItem[];
  scheduled_dates: string[];
  suggested_dates: string[];
  scheduled_time: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  resolution: string | null;
  is_signed: boolean;
  signer_name: string | null;
  technician_name: string | null;
  technician_phone: string | null;
  technician_email: string | null;
}

export interface RawTaskForPublicTracking {
  code: string;
  department?: string | null;
  task_type?: string | null;
  status: string;
  problem_desc?: string | null;
  equipment_ref?: string | null;
  equipment_sn?: string | null;
  installation_products?: unknown;
  scheduled_date?: string | null;
  scheduled_dates?: string[] | null;
  suggested_dates?: string[] | null;
  scheduled_time?: string | null;
  created_at: string;
  updated_at: string;
  completed_at?: string | null;
  resolution?: string | null;
  resolution_notes?: string | null;
  client_signature_url?: string | null;
  signer_name?: string | null;
  site_city?: string | null;
  tracking_enabled?: boolean | null;
  tracking_token?: string | null;
  tracking_expires_at?: string | null;
  deleted_at?: string | null;
  customer?:
    | { name?: string | null; city?: string | null }
    | Array<{ name?: string | null; city?: string | null }>
    | null;
  assignee?:
    | { full_name?: string | null; phone?: string | null; email?: string | null }
    | Array<{ full_name?: string | null; phone?: string | null; email?: string | null }>
    | null;
}

/**
 * Indica si un tipo de parte puede exponerse en el seguimiento de clientes
 * (Instalación/Montaje, RMA, CXC o Incidencia de mobiliario; excluye siempre 'task').
 */
export function isTrackableTaskType(
  taskType?: string | null
): taskType is TrackableTaskType {
  return (
    taskType === 'installation' ||
    taskType === 'rma_incident' ||
    taskType === 'cxc_incident' ||
    taskType === 'project_incident'
  );
}

/**
 * Valida formato hexadecimal seguro (32–64 chars) para tokens de seguimiento.
 */
export function isValidTrackingToken(token?: string | null): boolean {
  if (!token || typeof token !== 'string') return false;
  return TRACKING_TOKEN_REGEX.test(token.trim());
}

function unwrapSingle<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? value[0] ?? null : value;
}

/**
 * Proyecta un registro de tarea hacia la lista blanca pública para el cliente.
 * Devuelve null si es una tarea interna, está en papelera, desactivada o sin token válido.
 */
export function projectTaskToPublicTracking(
  rawTask: RawTaskForPublicTracking | null | undefined
): PublicTrackingPayload | null {
  if (!rawTask) return null;

  const resolvedType = resolveTaskType({ task_type: rawTask.task_type as Task['task_type'] });
  if (!isTrackableTaskType(resolvedType)) return null;
  if (rawTask.deleted_at) return null;
  if (!rawTask.tracking_enabled) return null;
  if (!isValidTrackingToken(rawTask.tracking_token)) return null;
  if (isTrackingExpired(rawTask.tracking_expires_at)) return null;

  const normalizedStatus = normalizeTaskStatus(rawTask.status);
  const department = resolveDepartment(rawTask.department);
  const customerObj = unwrapSingle(rawTask.customer);
  const assigneeObj = unwrapSingle(rawTask.assignee);

  const syntheticForDates = {
    task_type: resolvedType,
    equipment_ref: rawTask.equipment_ref ?? null,
    equipment_sn: rawTask.equipment_sn ?? null,
    installation_products: Array.isArray(rawTask.installation_products)
      ? (rawTask.installation_products as InstallationProductItem[])
      : [],
    scheduled_date: rawTask.scheduled_date ?? null,
    scheduled_dates: rawTask.scheduled_dates ?? [],
    suggested_dates: rawTask.suggested_dates ?? [],
  };

  const installationProducts =
    resolvedType === 'installation' || resolvedType === 'project_incident'
      ? getEffectiveInstallationProducts(syntheticForDates).map((item) => ({
          id: item.id,
          name: item.name,
          qty: item.qty,
          serial_number:
            resolvedType === 'project_incident' ? null : item.serial_number ?? null,
        }))
      : [];

  const scheduledDates =
    resolvedType === 'installation'
      ? getEffectiveInstallationScheduledDates(syntheticForDates)
      : [];
  const suggestedDates =
    resolvedType === 'installation'
      ? getEffectiveInstallationSuggestedDates(syntheticForDates)
      : [];

  const rawResolution = (rawTask.resolution || rawTask.resolution_notes || '').trim();
  const isSigned = Boolean(rawTask.client_signature_url && rawTask.client_signature_url.trim());

  return {
    code: rawTask.code,
    department,
    task_type: resolvedType,
    status: normalizedStatus,
    customer_name: (customerObj?.name || '').trim() || 'Cliente',
    site_city: (rawTask.site_city || customerObj?.city || '').trim() || null,
    problem_desc: (rawTask.problem_desc || '').trim(),
    equipment_ref:
      resolvedType === 'installation' || resolvedType === 'project_incident'
        ? null
        : (rawTask.equipment_ref || '').trim() || null,
    equipment_sn:
      resolvedType === 'installation' || resolvedType === 'project_incident'
        ? null
        : (rawTask.equipment_sn || '').trim() || null,
    installation_products: installationProducts,
    scheduled_dates: scheduledDates,
    suggested_dates: suggestedDates,
    scheduled_time: normalizeOptionalTime(rawTask.scheduled_time),
    created_at: rawTask.created_at,
    updated_at: rawTask.updated_at,
    completed_at:
      normalizedStatus === 'completed' ? rawTask.completed_at ?? null : null,
    resolution:
      normalizedStatus === 'completed' && rawResolution ? rawResolution : null,
    is_signed: isSigned,
    signer_name: isSigned ? (rawTask.signer_name || '').trim() || null : null,
    technician_name: (assigneeObj?.full_name || '').trim() || null,
    technician_phone: (assigneeObj?.phone || '').trim() || null,
    technician_email: (assigneeObj?.email || '').trim() || null,
  };
}

/**
 * Construye la URL pública absoluta de seguimiento para el cliente.
 */
export function buildClientTrackingUrl(origin: string, token: string): string {
  const base = origin.trim().replace(/\/+$/, '');
  return `${base}/seguimiento/${encodeURIComponent(token.trim())}`;
}

export interface PublicStatusPresentation {
  label: string;
  description: string;
  step: 1 | 2 | 3;
  isBlocked: boolean;
  badgeClass: string;
}

/**
 * Traduce el estado técnico del parte a un mensaje claro y comprensible para el cliente.
 */
export function getPublicStatusPresentation(
  status: TaskStatus,
  taskType: TrackableTaskType,
  department: Department
): PublicStatusPresentation {
  const instVocab = getInstallationVocabulary(department);
  const subject =
    taskType === 'installation'
      ? `tu ${instVocab.lowerSingular}`
      : taskType === 'project_incident'
      ? 'tu incidencia de mobiliario'
      : taskType === 'rma_incident'
      ? 'tu incidencia técnica'
      : 'tu aviso de equipo CXC';

  switch (status) {
    case 'completed':
      return {
        label: 'Completado',
        description: `Hemos finalizado ${subject}. Puedes revisar el resumen del servicio a continuación.`,
        step: 3,
        isBlocked: false,
        badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300',
      };
    case 'in_progress':
      return {
        label: 'En curso',
        description: `Nuestro equipo está trabajando actualmente en ${subject}.`,
        step: 2,
        isBlocked: false,
        badgeClass: 'bg-sky-100 text-sky-900 border-sky-300',
      };
    case 'cancelled':
      return {
        label: 'Anulado / Cancelado',
        description: `Este parte ha quedado anulado. Si necesitas más información, contacta con nuestro equipo técnico.`,
        step: 2,
        isBlocked: true,
        badgeClass: 'bg-amber-100 text-amber-900 border-amber-300',
      };
    case 'pending':
    default:
      return {
        label: 'Recibido · Pendiente',
        description: `Hemos registrado ${subject} y nuestro equipo la planificará próximamente.`,
        step: 1,
        isBlocked: false,
        badgeClass: 'bg-indigo-100 text-navy border-indigo-200',
      };
  }
}

function formatDateKeyReadableEs(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return dt.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * Construye el enlace de WhatsApp pre-rellenado (sin email) para enviar el seguimiento al cliente.
 */
export function buildTrackingWhatsAppUrl(params: {
  trackingUrl: string;
  code: string;
  taskType: TrackableTaskType;
  department?: Department | null;
  customerName?: string | null;
  status: TaskStatus;
  scheduledDates?: readonly string[];
  scheduledTime?: string | null;
}): string {
  const dept = resolveDepartment(params.department);
  const statusInfo = getPublicStatusPresentation(
    params.status,
    params.taskType,
    dept
  );
  const typeLabel = getTaskTypeLabel(params.taskType, dept);

  const lines: string[] = [
    `Hola${params.customerName ? ` (${params.customerName})` : ''}, te compartimos el enlace para consultar en cualquier momento el estado de tu ${typeLabel.toLowerCase()} *${params.code}*:`,
    `Estado actual: *${statusInfo.label}*`,
  ];

  if (
    params.taskType === 'installation' &&
    params.scheduledDates &&
    params.scheduledDates.length > 0
  ) {
    const formattedDates = params.scheduledDates
      .map(formatDateKeyReadableEs)
      .join(', ');
    const timeSuffix = params.scheduledTime ? ` a las ${params.scheduledTime} h` : '';
    lines.push(`Fecha acordada: *${formattedDates}${timeSuffix}*`);
  }

  lines.push('', params.trackingUrl);

  return `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`;
}

/**
 * Genera el contenido .ics (RFC 5545) exclusivamente con datos públicos de una instalación confirmada.
 */
export function buildPublicInstallationIcs(
  payload: PublicTrackingPayload
): string | null {
  if (payload.task_type !== 'installation' || payload.scheduled_dates.length === 0) {
    return null;
  }

  const instVocab = getInstallationVocabulary(payload.department);
  const scheduledDates = payload.scheduled_dates;
  const optTime = normalizeOptionalTime(payload.scheduled_time);
  const dtStamp = formatIcsUtcDate(new Date());

  const descLines = [
    `Parte: ${payload.code}`,
    `Cliente: ${payload.customer_name}`,
    optTime ? `Hora prevista: ${optTime}` : null,
    payload.technician_name ? `Técnico asignado: ${payload.technician_name}` : null,
    payload.technician_phone ? `Teléfono técnico: ${payload.technician_phone}` : null,
    payload.technician_email ? `Email técnico: ${payload.technician_email}` : null,
    payload.problem_desc ? `Detalle: ${payload.problem_desc}` : null,
  ].filter(Boolean);

  const eventLines: string[] = [];

  if (scheduledDates.length === 1 && optTime) {
    const startIso = dateAndTimeToMadridIso(scheduledDates[0], optTime);
    const safeStart = startIso ? new Date(startIso) : new Date();
    const end = new Date(safeStart.getTime() + 120 * 60_000);

    eventLines.push(
      'BEGIN:VEVENT',
      `UID:vistasat-${payload.code}@vistalegre`,
      `DTSTAMP:${dtStamp}`,
      `DTSTART:${formatIcsUtcDate(safeStart)}`,
      `DTEND:${formatIcsUtcDate(end)}`,
      `SUMMARY:${escapeIcsText(`${instVocab.singular} ${payload.code} — ${payload.customer_name}`)}`,
      ...(payload.site_city ? [`LOCATION:${escapeIcsText(payload.site_city)}`] : []),
      `DESCRIPTION:${escapeIcsText(descLines.join('\n'))}`,
      'END:VEVENT'
    );
  } else {
    const blocks = groupConsecutiveDateRanges(scheduledDates);
    blocks.forEach((block, idx) => {
      const exclusiveEnd = shiftDateKey(block.end, 1);
      const suffix =
        scheduledDates.length > 1
          ? blocks.length > 1
            ? ` (Tramo ${idx + 1}/${blocks.length})`
            : ` (${scheduledDates.length} días)`
          : '';
      eventLines.push(
        'BEGIN:VEVENT',
        `UID:vistasat-${payload.code}-seg-${idx + 1}@vistalegre`,
        `DTSTAMP:${dtStamp}`,
        `DTSTART;VALUE=DATE:${formatIcsDateOnly(block.start)}`,
        `DTEND;VALUE=DATE:${formatIcsDateOnly(exclusiveEnd)}`,
        `SUMMARY:${escapeIcsText(`${instVocab.singular} ${payload.code}${suffix} — ${payload.customer_name}`)}`,
        ...(payload.site_city ? [`LOCATION:${escapeIcsText(payload.site_city)}`] : []),
        `DESCRIPTION:${escapeIcsText(descLines.join('\n'))}`,
        'END:VEVENT'
      );
    });
  }

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//VistaSatPRO//Seguimiento Cliente//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...eventLines,
    'END:VCALENDAR',
  ].join('\r\n');
}

/**
 * Construye una tarea sintética estrictamente con datos públicos para generar la Copia Cliente PDF
 * desde el portal público sin exponer notas internas, chat, costes ni IDs privados.
 */
export function buildSyntheticTaskForClientPdf(
  payload: PublicTrackingPayload
): Task {
  return {
    id: `public-${payload.code}`,
    code: payload.code,
    department: payload.department,
    task_type: payload.task_type,
    customer_id: 'public-customer',
    site_contact_name: null,
    site_contact_phone: null,
    site_address: null,
    site_city: payload.site_city,
    equipment_ref: payload.equipment_ref,
    equipment_sn: payload.equipment_sn,
    problem_desc: payload.problem_desc,
    priority: 'medium',
    status: payload.status,
    assigned_to: null,
    assigned_at: null,
    resolution_notes: payload.resolution,
    resolution: payload.resolution,
    materials_used: [],
    installation_products: payload.installation_products,
    client_signature_url: null,
    signer_name: payload.signer_name,
    pdf_url: null,
    completed_at: payload.completed_at,
    estimated_duration: null,
    scheduled_date: payload.scheduled_dates[0] ?? null,
    scheduled_time: payload.scheduled_time,
    scheduled_dates: payload.scheduled_dates,
    suggested_dates: payload.suggested_dates,
    created_by: null,
    created_at: payload.created_at,
    updated_at: payload.updated_at,
    customer: {
      id: 'public-customer',
      name: payload.customer_name,
      tax_id: null,
      address: null,
      city: payload.site_city,
      postal_code: null,
      country: 'España',
      contact_name: null,
      contact_phone: null,
      contact_email: null,
      notes: null,
      is_active: true,
      created_by: null,
      created_at: payload.created_at,
      updated_at: payload.updated_at,
    },
    assignee:
      payload.technician_name || payload.technician_phone || payload.technician_email
        ? {
            id: 'public-tech',
            email: payload.technician_email || '',
            full_name: payload.technician_name || 'Técnico asignado',
            phone: payload.technician_phone,
          avatar_url: null,
          role: 'technician',
          department: payload.department,
          notification_level: 'all',
          is_active: true,
          created_at: payload.created_at,
          updated_at: payload.updated_at,
        }
      : null,
  };
}
