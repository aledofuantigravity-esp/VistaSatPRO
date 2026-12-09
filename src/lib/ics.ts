import { isOpenTask } from '@/lib/dashboard-helpers';
import { resolveDepartment } from '@/lib/departments';
import {
  getEffectiveInstallationScheduledDates,
  groupConsecutiveDateRanges,
  shiftDateKey,
} from '@/lib/installation-dates';
import {
  dateAndTimeToMadridIso,
  normalizeOptionalTime,
  toDateInputValue,
} from '@/lib/task-dates';
import { getInstallationVocabulary } from '@/lib/task-type-labels';
import { resolveTaskType, type Task } from '@/types/database';

/**
 * Formatea una fecha en formato UTC estándar iCalendar (YYYYMMDDTHHMMSSZ).
 */
export function formatIcsUtcDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    date.getUTCFullYear().toString() +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    'T' +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds()) +
    'Z'
  );
}

/**
 * Formatea una clave YYYY-MM-DD como fecha pura RFC 5545 (YYYYMMDD).
 */
export function formatIcsDateOnly(dateKey: string): string {
  return dateKey.replace(/-/g, '');
}

/**
 * Escapa caracteres especiales conforme a RFC 5545 para campos TEXT en archivos .ics.
 */
export function escapeIcsText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

/**
 * Genera el contenido iCalendar (.ics) para una instalación con 1 o múltiples días acordados.
 * Agrupa automáticamente días consecutivos en bloques de día completo (VALUE=DATE) y conserva
 * compatibilidad horaria cuando la instalación tiene una única fecha con hora específica.
 */
export function generateInstallationIcs(task: Task): string {
  const instVocab = getInstallationVocabulary(resolveDepartment(task.department));
  const customerName = task.customer?.name || 'Cliente';
  const locationParts = [
    task.site_address || task.customer?.address,
    task.site_city || task.customer?.city,
  ].filter(Boolean);
  const location = locationParts.join(', ');

  const optTime = normalizeOptionalTime(task.scheduled_time);
  const descLines = [
    `Parte: ${task.code}`,
    `Cliente: ${customerName}`,
    optTime ? `Hora prevista: ${optTime}` : null,
    task.equipment_ref ? `Equipo: ${task.equipment_ref}` : null,
    task.equipment_sn ? `Nº Serie: ${task.equipment_sn}` : null,
    task.assignee?.full_name ? `Técnico asignado: ${task.assignee.full_name}` : null,
    task.site_contact_name || task.customer?.contact_name
      ? `Contacto: ${task.site_contact_name || task.customer?.contact_name}`
      : null,
    task.site_contact_phone || task.customer?.contact_phone
      ? `Teléfono: ${task.site_contact_phone || task.customer?.contact_phone}`
      : null,
    `Detalle: ${task.problem_desc}`,
  ].filter(Boolean);

  const scheduledDates = getEffectiveInstallationScheduledDates(task);
  const dtStamp = formatIcsUtcDate(new Date());
  const eventLines: string[] = [];
  const hasExplicitLegacyTimedIso =
    !optTime &&
    (!Array.isArray(task.scheduled_dates) || task.scheduled_dates.length === 0) &&
    Boolean(task.scheduled_date) &&
    !String(task.scheduled_date).endsWith('T12:00:00.000Z');

  if (scheduledDates.length > 1) {
    const blocks = groupConsecutiveDateRanges(scheduledDates);
    blocks.forEach((block, idx) => {
      const exclusiveEnd = shiftDateKey(block.end, 1);
      const suffix =
        blocks.length > 1
          ? ` (Tramo ${idx + 1}/${blocks.length} · ${scheduledDates.length} días)`
          : ` (${scheduledDates.length} días)`;
      eventLines.push(
        'BEGIN:VEVENT',
        `UID:${task.id}-seg-${idx + 1}@vistasatpro`,
        `DTSTAMP:${dtStamp}`,
        `DTSTART;VALUE=DATE:${formatIcsDateOnly(block.start)}`,
        `DTEND;VALUE=DATE:${formatIcsDateOnly(exclusiveEnd)}`,
        `SUMMARY:${escapeIcsText(`${instVocab.singular} ${task.code}${suffix} — ${customerName}`)}`,
        ...(location ? [`LOCATION:${escapeIcsText(location)}`] : []),
        `DESCRIPTION:${escapeIcsText(descLines.join('\n'))}`,
        'END:VEVENT'
      );
    });
  } else if (scheduledDates.length === 1 && optTime) {
    const startIso = dateAndTimeToMadridIso(scheduledDates[0], optTime);
    const safeStart = startIso ? new Date(startIso) : new Date();
    const durationMinutes =
      task.estimated_duration && task.estimated_duration > 0
        ? task.estimated_duration
        : 120;
    const end = new Date(safeStart.getTime() + durationMinutes * 60_000);

    eventLines.push(
      'BEGIN:VEVENT',
      `UID:${task.id}@vistasatpro`,
      `DTSTAMP:${dtStamp}`,
      `DTSTART:${formatIcsUtcDate(safeStart)}`,
      `DTEND:${formatIcsUtcDate(end)}`,
      `SUMMARY:${escapeIcsText(`${instVocab.singular} ${task.code} — ${customerName}`)}`,
      ...(location ? [`LOCATION:${escapeIcsText(location)}`] : []),
      `DESCRIPTION:${escapeIcsText(descLines.join('\n'))}`,
      'END:VEVENT'
    );
  } else if (scheduledDates.length === 1 && !hasExplicitLegacyTimedIso) {
    const exclusiveEnd = shiftDateKey(scheduledDates[0], 1);
    eventLines.push(
      'BEGIN:VEVENT',
      `UID:${task.id}@vistasatpro`,
      `DTSTAMP:${dtStamp}`,
      `DTSTART;VALUE=DATE:${formatIcsDateOnly(scheduledDates[0])}`,
      `DTEND;VALUE=DATE:${formatIcsDateOnly(exclusiveEnd)}`,
      `SUMMARY:${escapeIcsText(`${instVocab.singular} ${task.code} — ${customerName}`)}`,
      ...(location ? [`LOCATION:${escapeIcsText(location)}`] : []),
      `DESCRIPTION:${escapeIcsText(descLines.join('\n'))}`,
      'END:VEVENT'
    );
  } else {
    const start = task.scheduled_date
      ? new Date(task.scheduled_date)
      : new Date(task.created_at);
    const safeStart = Number.isNaN(start.getTime()) ? new Date() : start;
    const durationMinutes =
      task.estimated_duration && task.estimated_duration > 0
        ? task.estimated_duration
        : 120;
    const end = new Date(safeStart.getTime() + durationMinutes * 60_000);

    eventLines.push(
      'BEGIN:VEVENT',
      `UID:${task.id}@vistasatpro`,
      `DTSTAMP:${dtStamp}`,
      `DTSTART:${formatIcsUtcDate(safeStart)}`,
      `DTEND:${formatIcsUtcDate(end)}`,
      `SUMMARY:${escapeIcsText(`${instVocab.singular} ${task.code} — ${customerName}`)}`,
      ...(location ? [`LOCATION:${escapeIcsText(location)}`] : []),
      `DESCRIPTION:${escapeIcsText(descLines.join('\n'))}`,
      'END:VEVENT'
    );
  }

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//VistaSatPRO//Agenda Instalaciones//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...eventLines,
    'END:VCALENDAR',
  ];

  return lines.join('\r\n');
}

/**
 * Descarga un archivo .ics listo para importar en Google Calendar, Apple Calendar u Outlook.
 */
export function downloadInstallationIcs(task: Task): void {
  const instVocab = getInstallationVocabulary(resolveDepartment(task.department));
  const icsContent = generateInstallationIcs(task);
  const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${task.code}_${instVocab.fileSlug}.ics`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

/**
 * Detecta solapamientos entre instalaciones abiertas asignadas al mismo técnico.
 * - Si ambas instalaciones son de 1 único día con hora explícita en el mismo día, compara sus ventanas horarias.
 * - Si alguna abarca múltiples días (o no tiene hora diferenciada), detecta conflicto en cualquier día compartido.
 */
export function detectInstallationConflicts(tasks: Task[]): Map<string, Task[]> {
  const conflicts = new Map<string, Task[]>();

  const candidates = tasks.filter(
    (t) =>
      isOpenTask(t) &&
      resolveTaskType(t) === 'installation' &&
      Boolean(t.assigned_to) &&
      getEffectiveInstallationScheduledDates(t).length > 0
  );

  interface TechScheduleEntry {
    task: Task;
    dateKeys: string[];
    dateKeySet: Set<string>;
    singleTimedRange: { dateKey: string; startMs: number; endMs: number } | null;
  }

  const byTech = new Map<string, TechScheduleEntry[]>();

  for (const t of candidates) {
    const dateKeys = getEffectiveInstallationScheduledDates(t);
    let singleTimedRange: TechScheduleEntry['singleTimedRange'] = null;
    const optTime = normalizeOptionalTime(t.scheduled_time);

    if (dateKeys.length === 1 && optTime) {
      const iso = dateAndTimeToMadridIso(dateKeys[0], optTime);
      const startMs = iso ? Date.parse(iso) : NaN;
      if (Number.isFinite(startMs)) {
        const durMin =
          t.estimated_duration && t.estimated_duration > 0 ? t.estimated_duration : 120;
        singleTimedRange = {
          dateKey: dateKeys[0],
          startMs,
          endMs: startMs + durMin * 60_000,
        };
      }
    } else if (
      dateKeys.length === 1 &&
      (!Array.isArray(t.scheduled_dates) || t.scheduled_dates.length === 0) &&
      t.scheduled_date &&
      !t.scheduled_date.endsWith('T12:00:00.000Z')
    ) {
      const startMs = new Date(t.scheduled_date).getTime();
      if (!Number.isNaN(startMs)) {
        const durMin =
          t.estimated_duration && t.estimated_duration > 0 ? t.estimated_duration : 120;
        singleTimedRange = {
          dateKey: toDateInputValue(t.scheduled_date) || dateKeys[0],
          startMs,
          endMs: startMs + durMin * 60_000,
        };
      }
    }

    const list = byTech.get(t.assigned_to!) || [];
    list.push({
      task: t,
      dateKeys,
      dateKeySet: new Set(dateKeys),
      singleTimedRange,
    });
    byTech.set(t.assigned_to!, list);
  }

  for (const items of byTech.values()) {
    if (items.length < 2) continue;
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i];
        const b = items[j];
        const sharesAnyDay = a.dateKeys.some((d) => b.dateKeySet.has(d));
        if (!sharesAnyDay) continue;

        let overlaps = true;
        if (
          a.singleTimedRange &&
          b.singleTimedRange &&
          a.singleTimedRange.dateKey === b.singleTimedRange.dateKey
        ) {
          overlaps =
            a.singleTimedRange.startMs < b.singleTimedRange.endMs &&
            b.singleTimedRange.startMs < a.singleTimedRange.endMs;
        }

        if (overlaps) {
          const prevA = conflicts.get(a.task.id) || [];
          prevA.push(b.task);
          conflicts.set(a.task.id, prevA);

          const prevB = conflicts.get(b.task.id) || [];
          prevB.push(a.task);
          conflicts.set(b.task.id, prevB);
        }
      }
    }
  }

  return conflicts;
}
