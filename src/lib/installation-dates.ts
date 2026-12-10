import { normalizeOptionalTime, toDateInputValue } from '@/lib/task-dates';
import { resolveTaskType, type Task } from '@/types/database';

export const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_EXPANDED_RANGE_DAYS = 180;

export interface ConsecutiveDateBlock {
  start: string;
  end: string;
  days: string[];
}

export interface InstallationScheduleStatus {
  isScheduled: boolean;
  totalDays: number;
  firstDateKey: string | null;
  lastDateKey: string | null;
  nextRelevantDateKey: string | null;
  activeDayIndex: number | null;
  isPast: boolean;
  isInProgressToday: boolean;
  isToday: boolean;
  isTomorrow: boolean;
  label: string;
  badgeClass: string;
}

/**
 * Valida que una cadena YYYY-MM-DD representa una fecha calendario real.
 */
export function isValidDateKey(value: string): boolean {
  const trimmed = value.trim();
  if (!DATE_KEY_REGEX.test(trimmed)) return false;
  const [y, m, d] = trimmed.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Normaliza un arreglo de fechas YYYY-MM-DD: filtra inválidas, deduplica y ordena ascendentemente.
 * No impone límite máximo de días.
 */
export function normalizeDateKeys(input?: readonly string[] | null): string[] {
  if (!Array.isArray(input) || input.length === 0) return [];
  const unique = new Set<string>();
  for (const raw of input) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    const candidate = DATE_KEY_REGEX.test(trimmed)
      ? trimmed
      : toDateInputValue(trimmed);
    if (candidate && isValidDateKey(candidate)) {
      unique.add(candidate);
    }
  }
  return Array.from(unique).sort((a, b) => a.localeCompare(b));
}

/**
 * Devuelve la clave YYYY-MM-DD del día siguiente/anterior usando UTC mediodía (sin drift DST).
 */
export function shiftDateKey(dateKey: string, deltaDays: number): string {
  if (!isValidDateKey(dateKey)) return dateKey;
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/**
 * Genera todos los días entre startKey y endKey (ambos inclusive),
 * permitiendo opcionalmente excluir sábados y domingos.
 */
export function expandDateRange(
  startKey: string,
  endKey: string,
  options: { excludeWeekends?: boolean; maxDays?: number } = {}
): string[] {
  if (!isValidDateKey(startKey) || !isValidDateKey(endKey)) return [];
  const [from, to] = startKey <= endKey ? [startKey, endKey] : [endKey, startKey];
  const excludeWeekends = Boolean(options.excludeWeekends);
  const maxDays = Math.max(1, options.maxDays ?? MAX_EXPANDED_RANGE_DAYS);

  const result: string[] = [];
  let cursor = from;
  let steps = 0;

  while (cursor <= to && steps < maxDays) {
    const [y, m, d] = cursor.split('-').map(Number);
    const weekday = new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay();
    if (!excludeWeekends || (weekday !== 0 && weekday !== 6)) {
      result.push(cursor);
    }
    cursor = shiftDateKey(cursor, 1);
    steps += 1;
  }

  return result;
}

/**
 * Devuelve las fechas firmes acordadas de una instalación (YYYY-MM-DD[] ordenadas),
 * con fallback automático a `scheduled_date` para registros legados.
 */
export function getEffectiveInstallationScheduledDates(
  task: Pick<Task, 'task_type' | 'scheduled_dates' | 'scheduled_date'>
): string[] {
  if (resolveTaskType(task) !== 'installation') return [];
  const fromArray = normalizeDateKeys(task.scheduled_dates);
  if (fromArray.length > 0) return fromArray;
  const single = toDateInputValue(task.scheduled_date);
  return single && isValidDateKey(single) ? [single] : [];
}

/**
 * Devuelve las fechas sugeridas de una instalación (YYYY-MM-DD[] ordenadas).
 */
export function getEffectiveInstallationSuggestedDates(
  task: Pick<Task, 'task_type' | 'suggested_dates'>
): string[] {
  if (resolveTaskType(task) !== 'installation') return [];
  return normalizeDateKeys(task.suggested_dates);
}

/**
 * Agrupa un conjunto ordenado de claves YYYY-MM-DD en bloques consecutivos.
 */
export function groupConsecutiveDateRanges(
  dateKeys: readonly string[]
): ConsecutiveDateBlock[] {
  const normalized = normalizeDateKeys(dateKeys);
  if (normalized.length === 0) return [];

  const blocks: ConsecutiveDateBlock[] = [];
  let current: string[] = [normalized[0]];

  for (let i = 1; i < normalized.length; i++) {
    const prev = current[current.length - 1];
    const curr = normalized[i];
    if (shiftDateKey(prev, 1) === curr) {
      current.push(curr);
    } else {
      blocks.push({ start: current[0], end: prev, days: current });
      current = [curr];
    }
  }
  blocks.push({
    start: current[0],
    end: current[current.length - 1],
    days: current,
  });

  return blocks;
}

function formatSingleDateKey(
  dateKey: string,
  style: 'short' | 'medium' | 'full'
): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  if (style === 'full') {
    return dt.toLocaleDateString('es-ES', { dateStyle: 'full', timeZone: 'UTC' });
  }
  if (style === 'medium') {
    return dt.toLocaleDateString('es-ES', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
  }
  return dt.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    timeZone: 'UTC',
  });
}

function formatCompactDayMonth(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return dt.toLocaleDateString('es-ES', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

function formatRangeBlock(
  block: ConsecutiveDateBlock,
  style: 'short' | 'medium' | 'full'
): string {
  if (block.days.length === 1) {
    return style === 'full'
      ? formatSingleDateKey(block.start, 'full')
      : formatCompactDayMonth(block.start);
  }

  const [y1, m1, d1] = block.start.split('-').map(Number);
  const [y2, m2, d2] = block.end.split('-').map(Number);
  const dt1 = new Date(Date.UTC(y1, m1 - 1, d1, 12, 0, 0));
  const dt2 = new Date(Date.UTC(y2, m2 - 1, d2, 12, 0, 0));

  if (style === 'full') {
    if (y1 === y2 && m1 === m2) {
      const monthName = dt2.toLocaleDateString('es-ES', {
        month: 'long',
        timeZone: 'UTC',
      });
      return `Del ${d1} al ${d2} de ${monthName} de ${y1}`;
    }
    return `Del ${dt1.toLocaleDateString('es-ES', {
      day: 'numeric',
      month: 'long',
      year: y1 === y2 ? undefined : 'numeric',
      timeZone: 'UTC',
    })} al ${dt2.toLocaleDateString('es-ES', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    })}`;
  }

  if (y1 === y2 && m1 === m2) {
    const mon = dt2.toLocaleDateString('es-ES', {
      month: 'short',
      timeZone: 'UTC',
    });
    return `${d1}–${d2} ${mon}${style === 'medium' ? ` ${y1}` : ''}`;
  }

  return `${formatCompactDayMonth(block.start)}–${formatCompactDayMonth(block.end)}${
    style === 'medium' ? ` ${y2}` : ''
  }`;
}

/**
 * Resume un conjunto de fechas en texto legible en español y añade la hora opcional si existe.
 */
export function formatInstallationDatesSummary(
  dateKeys: readonly string[],
  style: 'short' | 'medium' | 'full' = 'medium',
  optionalTime?: string | null
): string {
  const normalized = normalizeDateKeys(dateKeys);
  if (normalized.length === 0) return 'Pendiente de acordar';

  const cleanTime = normalizeOptionalTime(optionalTime);
  const timeSuffix = cleanTime ? ` · ${cleanTime}` : '';

  if (normalized.length === 1) {
    return `${formatSingleDateKey(normalized[0], style)}${timeSuffix}`;
  }

  const blocks = groupConsecutiveDateRanges(normalized);
  const totalLabel = `(${normalized.length} días)`;

  if (blocks.length === 1) {
    return `${formatRangeBlock(blocks[0], style)} ${totalLabel}${timeSuffix}`;
  }

  const maxShownBlocks = style === 'full' ? 4 : 3;
  const shown = blocks
    .slice(0, maxShownBlocks)
    .map((b) => formatRangeBlock(b, 'short'))
    .join(', ');
  const remainingDays = blocks
    .slice(maxShownBlocks)
    .reduce((acc, b) => acc + b.days.length, 0);

  if (remainingDays > 0) {
    return `${shown} (+${remainingDays} más · ${normalized.length} días)${timeSuffix}`;
  }

  return `${shown} ${totalLabel}${timeSuffix}`;
}

/**
 * Calcula estado, jornada actual y etiqueta visual de una instalación multi-día.
 * Una instalación solo pasa a `isPast = true` cuando ha vencido su ÚLTIMO día.
 */
export function getInstallationScheduleStatus(
  dateKeys: readonly string[],
  nowOrTodayKey: Date | string = new Date()
): InstallationScheduleStatus {
  const normalized = normalizeDateKeys(dateKeys);
  const todayKey =
    typeof nowOrTodayKey === 'string' && isValidDateKey(nowOrTodayKey)
      ? nowOrTodayKey
      : (() => {
          const d =
            typeof nowOrTodayKey === 'string'
              ? new Date(nowOrTodayKey)
              : nowOrTodayKey;
          const pad = (n: number) => String(n).padStart(2, '0');
          return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
        })();

  if (normalized.length === 0) {
    return {
      isScheduled: false,
      totalDays: 0,
      firstDateKey: null,
      lastDateKey: null,
      nextRelevantDateKey: null,
      activeDayIndex: null,
      isPast: false,
      isInProgressToday: false,
      isToday: false,
      isTomorrow: false,
      label: 'Sin fecha',
      badgeClass: 'bg-mid-grey/15 text-dark-grey',
    };
  }

  const totalDays = normalized.length;
  const firstDateKey = normalized[0];
  const lastDateKey = normalized[totalDays - 1];
  const tomorrowKey = shiftDateKey(todayKey, 1);

  const todayIdx = normalized.indexOf(todayKey);
  if (todayIdx !== -1) {
    return {
      isScheduled: true,
      totalDays,
      firstDateKey,
      lastDateKey,
      nextRelevantDateKey: todayKey,
      activeDayIndex: todayIdx + 1,
      isPast: false,
      isInProgressToday: true,
      isToday: true,
      isTomorrow: false,
      label: totalDays > 1 ? `Hoy · Día ${todayIdx + 1}/${totalDays}` : 'Hoy',
      badgeClass: 'bg-magenta/15 text-magenta',
    };
  }

  // En curso en medio de días salteados (ej. programada 12 y 14, hoy es 13)
  const nextUpcoming = normalized.find((k) => k > todayKey) || null;
  if (firstDateKey < todayKey && nextUpcoming) {
    return {
      isScheduled: true,
      totalDays,
      firstDateKey,
      lastDateKey,
      nextRelevantDateKey: nextUpcoming,
      activeDayIndex: null,
      isPast: false,
      isInProgressToday: false,
      isToday: false,
      isTomorrow: nextUpcoming === tomorrowKey,
      label:
        nextUpcoming === tomorrowKey
          ? `En curso · Mañana (${totalDays} días)`
          : `En curso (${totalDays} días)`,
      badgeClass: 'bg-petrol/15 text-petrol',
    };
  }

  if (lastDateKey < todayKey) {
    return {
      isScheduled: true,
      totalDays,
      firstDateKey,
      lastDateKey,
      nextRelevantDateKey: lastDateKey,
      activeDayIndex: null,
      isPast: true,
      isInProgressToday: false,
      isToday: false,
      isTomorrow: false,
      label: 'Fecha pasada',
      badgeClass: 'bg-danger/15 text-danger',
    };
  }

  // Futura
  if (firstDateKey === tomorrowKey) {
    return {
      isScheduled: true,
      totalDays,
      firstDateKey,
      lastDateKey,
      nextRelevantDateKey: firstDateKey,
      activeDayIndex: null,
      isPast: false,
      isInProgressToday: false,
      isToday: false,
      isTomorrow: true,
      label: totalDays > 1 ? `Mañana (${totalDays} días)` : 'Mañana',
      badgeClass: 'bg-amber-100 text-amber-800',
    };
  }

  return {
    isScheduled: true,
    totalDays,
    firstDateKey,
    lastDateKey,
    nextRelevantDateKey: firstDateKey,
    activeDayIndex: null,
    isPast: false,
    isInProgressToday: false,
    isToday: false,
    isTomorrow: false,
    label: formatInstallationDatesSummary(normalized, 'short'),
    badgeClass: 'bg-petrol/15 text-petrol',
  };
}

/**
 * Devuelve la clave YYYY-MM-DD más relevante para ordenar una instalación programada
 * (próxima jornada pendiente >= hoy, o última jornada si todas pasaron).
 */
export function getInstallationSortDateKey(
  task: Pick<Task, 'task_type' | 'scheduled_dates' | 'scheduled_date'>,
  nowOrTodayKey: Date | string = new Date()
): string {
  const dates = getEffectiveInstallationScheduledDates(task);
  if (dates.length === 0) return '';
  return getInstallationScheduleStatus(dates, nowOrTodayKey).nextRelevantDateKey || dates[0];
}

/**
 * Calcula si la pastilla de un evento multi-día debe conectarse visualmente
 * con la celda anterior o siguiente dentro de la misma fila semanal (lun=0 .. dom=6).
 */
export function getMultiDayChipContinuity(
  dateKey: string,
  allDateKeys: readonly string[],
  colIndex: number
): { connectsPrev: boolean; connectsNext: boolean } {
  const normalized = normalizeDateKeys(allDateKeys);
  if (normalized.length <= 1 || !isValidDateKey(dateKey)) {
    return { connectsPrev: false, connectsNext: false };
  }
  const set = new Set(normalized);
  if (!set.has(dateKey)) {
    return { connectsPrev: false, connectsNext: false };
  }
  const prevKey = shiftDateKey(dateKey, -1);
  const nextKey = shiftDateKey(dateKey, 1);
  return {
    connectsPrev: colIndex > 0 && set.has(prevKey),
    connectsNext: colIndex < 6 && set.has(nextKey),
  };
}
