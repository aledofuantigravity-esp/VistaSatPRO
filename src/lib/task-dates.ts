import type { Task } from '@/types/database';

/**
 * Formatea una fecha ISO mostrando día de la semana, fecha completa y hora (24h).
 * Ej.: "Sábado, 28/11/2026 · 01:18"
 */
export function formatFullDayDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';

  const weekday = date.toLocaleDateString('es-ES', { weekday: 'long' });
  const capitalizedWeekday = weekday.charAt(0).toUpperCase() + weekday.slice(1);
  const datePart = date.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const timePart = date.toLocaleTimeString('es-ES', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${capitalizedWeekday}, ${datePart} · ${timePart}`;
}

/**
 * Convierte un ISO string a formato `YYYY-MM-DD` en fecha local para `<input type="date">`.
 */
export function toDateInputValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const TIME_HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Normaliza una hora opcional `HH:MM` (24h). Devuelve null si viene vacía o inválida.
 */
export function normalizeOptionalTime(value?: string | null): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return TIME_HHMM_REGEX.test(trimmed) ? trimmed : null;
}

/**
 * Convierte un valor `YYYY-MM-DD` de `<input type="date">` a ISO UTC al mediodía
 * para evitar desplazamientos de día por zona horaria.
 */
export function dateInputToIso(dateStr: string): string | null {
  const clean = dateStr.trim();
  if (!clean) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
  const iso = `${clean}T12:00:00.000Z`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

/**
 * Convierte un día `YYYY-MM-DD` al último segundo (23:59:59) de ese día en `Europe/Madrid`.
 * Permite que los partes con fecha límite unificada venzan durante todo el día elegido.
 */
export function dateInputToEndOfMadridDayIso(dateStr: string): string | null {
  const clean = dateStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
  const [y, m, d] = clean.split('-').map(Number);
  const check = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== m - 1 ||
    check.getUTCDate() !== d
  ) {
    return null;
  }
  const nextCal = new Date(Date.UTC(y, m - 1, d + 1, 12, 0, 0));
  const nextMidnightMs = getMadridMidnightUtcMs(
    nextCal.getUTCFullYear(),
    nextCal.getUTCMonth() + 1,
    nextCal.getUTCDate()
  );
  return new Date(nextMidnightMs - 1000).toISOString();
}

/**
 * Convierte una fecha `YYYY-MM-DD` y una hora opcional `HH:MM` en `Europe/Madrid` a ISO UTC.
 * Si no se indica hora válida, devuelve el mediodía UTC (`dateInputToIso`).
 */
export function dateAndTimeToMadridIso(
  dateKey: string,
  timeHHMM?: string | null
): string | null {
  const cleanDate = dateKey.trim();
  const cleanTime = normalizeOptionalTime(timeHHMM);
  if (!cleanTime) {
    return dateInputToIso(cleanDate);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) return null;
  const [y, m, d] = cleanDate.split('-').map(Number);
  const [hh, mm] = cleanTime.split(':').map(Number);
  const targetUtc = Date.UTC(y, m - 1, d, hh, mm, 0);
  let candidate = targetUtc;
  for (let i = 0; i < 2; i++) {
    const p = getMadridLocalParts(candidate);
    const localAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    candidate += targetUtc - localAsUtc;
  }
  return new Date(candidate).toISOString();
}

/**
 * Obtiene el valor `YYYY-MM-DD` unificado para RMA, CXC o Tarea a partir de `due_date` o `scheduled_date`.
 */
export function getUnifiedTaskDateInputValue(
  task: Pick<Task, 'scheduled_date' | 'due_date'>
): string {
  return toDateInputValue(task.due_date) || toDateInputValue(task.scheduled_date) || '';
}

/**
 * Genera el patch sincronizado (`scheduled_date` + `due_date`) a partir de un único día `YYYY-MM-DD`.
 * Si la fecha está vacía, limpia ambos campos a la vez.
 */
export function buildUnifiedTaskDatePatch(dateKey?: string | null): {
  scheduled_date: string | null;
  due_date: string | null;
} {
  const clean = typeof dateKey === 'string' ? dateKey.trim() : '';
  if (!clean) {
    return { scheduled_date: null, due_date: null };
  }
  const scheduled = dateInputToIso(clean);
  const due = dateInputToEndOfMadridDayIso(clean);
  if (!scheduled || !due) {
    return { scheduled_date: null, due_date: null };
  }
  return { scheduled_date: scheduled, due_date: due };
}

/**
 * Formatea únicamente la fecha en español (sin hora).
 */
export function formatDateOnlyEs(
  iso: string | null | undefined,
  style: 'full' | 'medium' | 'short' = 'medium'
): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('es-ES', { dateStyle: style });
}

/**
 * Obtiene la fecha efectiva de cierre del parte si está completado.
 */
export function getEffectiveClosedAt(
  task: Pick<Task, 'status' | 'completed_at' | 'updated_at'>
): string | null {
  if (task.completed_at) return task.completed_at;
  if (task.status === 'completed') return task.updated_at || null;
  return null;
}

const MADRID_WEEKDAY_PARTS_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Madrid',
  weekday: 'short',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

interface MadridLocalParts {
  weekday: string;
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function getMadridLocalParts(utcMs: number): MadridLocalParts {
  const parts = MADRID_WEEKDAY_PARTS_FORMATTER.formatToParts(new Date(utcMs));
  let weekday = '';
  let year = 1970;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;

  for (const part of parts) {
    if (part.type === 'weekday') weekday = part.value;
    else if (part.type === 'year') year = Number(part.value);
    else if (part.type === 'month') month = Number(part.value);
    else if (part.type === 'day') day = Number(part.value);
    else if (part.type === 'hour') hour = Number(part.value);
    else if (part.type === 'minute') minute = Number(part.value);
    else if (part.type === 'second') second = Number(part.value);
  }

  return { weekday, year, month, day, hour, minute, second };
}

function getMadridMidnightUtcMs(year: number, month: number, day: number): number {
  const targetUtc = Date.UTC(year, month - 1, day, 0, 0, 0);
  let candidate = targetUtc;
  // Dos pasadas ajustan con exactitud cambios CET/CEST incluso en días de transición DST
  for (let i = 0; i < 2; i++) {
    const p = getMadridLocalParts(candidate);
    const localAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    candidate += targetUtc - localAsUtc;
  }
  return candidate;
}

/**
 * Calcula los milisegundos transcurridos entre apertura y cierre (o momento actual)
 * excluyendo sábados y domingos completos en zona horaria Europe/Madrid.
 */
export function calculateBusinessDurationMs(
  startIso: string,
  endIso?: string | null,
  nowMs?: number
): number {
  const startMs = Date.parse(startIso);
  const resolvedEndMs = endIso ? Date.parse(endIso) : nowMs ?? Date.now();
  if (!Number.isFinite(startMs) || !Number.isFinite(resolvedEndMs) || resolvedEndMs <= startMs) {
    return 0;
  }

  let businessMs = 0;
  let cursor = startMs;

  while (cursor < resolvedEndMs) {
    const p = getMadridLocalParts(cursor);
    const nextCal = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
    let nextMidnight = getMadridMidnightUtcMs(
      nextCal.getUTCFullYear(),
      nextCal.getUTCMonth() + 1,
      nextCal.getUTCDate()
    );
    if (nextMidnight <= cursor) {
      nextMidnight = cursor + 24 * 3_600_000;
    }

    const segmentEnd = Math.min(resolvedEndMs, nextMidnight);
    const isWeekend = p.weekday === 'Sat' || p.weekday === 'Sun';
    if (!isWeekend) {
      businessMs += segmentEnd - cursor;
    }
    cursor = segmentEnd;
  }

  return businessMs;
}

/**
 * Devuelve las horas transcurridas excluyendo fines de semana.
 * Si el intervalo cae íntegramente en fin de semana o no es positivo, devuelve 0.
 */
export function calculateBusinessHours(
  startIso: string,
  endIso?: string | null,
  minHours = 0,
  nowMs?: number
): number {
  const businessMs = calculateBusinessDurationMs(startIso, endIso, nowMs);
  if (businessMs <= 0) {
    return 0;
  }
  return Math.max(minHours, businessMs / 3_600_000);
}

/**
 * Calcula los días y horas transcurridos entre apertura y cierre (o momento actual),
 * excluyendo los fines de semana (sábados y domingos en Europe/Madrid).
 */
export function calculateElapsedDaysAndHours(
  startIso: string,
  endIso?: string | null,
  nowMs?: number
): { days: number; hours: number; minutes: number; formatted: string } {
  const businessMs = calculateBusinessDurationMs(startIso, endIso, nowMs);
  if (businessMs <= 0) {
    return { days: 0, hours: 0, minutes: 0, formatted: '0 días, 0 horas' };
  }

  const totalMinutes = Math.floor(businessMs / 60_000);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;

  const dayLabel = days === 1 ? '1 día' : `${days} días`;
  const hourLabel = hours === 1 ? '1 hora' : `${hours} horas`;

  const formatted =
    days === 0 && hours === 0 && minutes > 0
      ? `0 días, 0 horas (${minutes} min)`
      : `${dayLabel}, ${hourLabel}`;

  return { days, hours, minutes, formatted };
}
