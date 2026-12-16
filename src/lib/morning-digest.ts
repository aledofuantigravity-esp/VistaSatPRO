import {
  DEFAULT_STALE_TASK_DAYS,
  isOpenTask,
  isTaskStale,
} from '@/lib/dashboard-helpers';
import {
  filterTasksByDepartmentScope,
  resolveDepartment,
  type AdminDepartmentScope,
} from '@/lib/departments';
import {
  getEffectiveInstallationScheduledDates,
  getEffectiveInstallationSuggestedDates,
} from '@/lib/installation-dates';
import { normalizeOptionalTime, toDateInputValue } from '@/lib/task-dates';
import {
  getInstallationVocabulary,
  isTaskTypeAllowedForDepartment,
} from '@/lib/task-type-labels';
import { resolveTaskType, type Profile, type Task } from '@/types/database';

export interface MorningDigestSummary {
  dateKey: string;
  scope: AdminDepartmentScope;
  totalOpen: number;
  installationsTodayCount: number;
  installationsTodayPreview: string[];
  suggestedTodayCount: number;
  slaDueTodayCount: number;
  slaOverdueCount: number;
  unscheduledInstallationsCount: number;
  urgentOpenCount: number;
  unassignedOpenCount: number;
  staleOpenCount: number;
  title: string;
  body: string;
  targetUrl: string;
}

/**
 * Devuelve la clave YYYY-MM-DD del día actual en zona horaria Europe/Madrid.
 */
export function getMadridDateKey(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);

  const year = parts.find((p) => p.type === 'year')?.value || '2026';
  const month = parts.find((p) => p.type === 'month')?.value || '01';
  const day = parts.find((p) => p.type === 'day')?.value || '01';
  return `${year}-${month}-${day}`;
}

/**
 * Devuelve fecha corta legible en español en zona Europe/Madrid (ej. "Mié 9 dic").
 */
export function formatShortMadridDay(now: Date = new Date()): string {
  const raw = new Intl.DateTimeFormat('es-ES', {
    timeZone: 'Europe/Madrid',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })
    .format(now)
    .replace(/\./g, '')
    .trim();
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

/**
 * Calcula los indicadores y textos del Resumen Matutino (08:00 h) para un
 * Administrador (Global), Coordinador (Tech / Project) o Técnico (su agenda asignada),
 * aislando departamentos y respetando terminología e incidencias permitidas en cada área.
 */
export function buildMorningDigestForRecipient(
  tasks: Task[],
  recipient: Pick<Profile, 'role' | 'department'> & { id?: string },
  now: Date = new Date()
): MorningDigestSummary {
  const isTechnician = recipient.role === 'technician';
  const scope: AdminDepartmentScope =
    recipient.role === 'admin' ? 'all' : resolveDepartment(recipient.department);
  const dateKey = getMadridDateKey(now);
  const shortDay = formatShortMadridDay(now);
  const vocab = getInstallationVocabulary(scope);

  const scopedOpenTasks = filterTasksByDepartmentScope(tasks, scope).filter((t) => {
    if (t.deleted_at || !isOpenTask(t)) return false;
    if (isTechnician && recipient.id && t.assigned_to !== recipient.id) {
      return false;
    }
    if (scope === 'project') {
      return isTaskTypeAllowedForDepartment(resolveTaskType(t), 'project');
    }
    return true;
  });

  const installationsToday: Task[] = [];
  let suggestedTodayCount = 0;
  let slaDueTodayCount = 0;
  let slaOverdueCount = 0;
  let unscheduledInstallationsCount = 0;
  let urgentOpenCount = 0;
  let unassignedOpenCount = 0;
  let staleOpenCount = 0;

  for (const t of scopedOpenTasks) {
    const tt = resolveTaskType(t);
    if (t.priority === 'urgent') urgentOpenCount += 1;
    if (!t.assigned_to) unassignedOpenCount += 1;
    if (isTaskStale(t, DEFAULT_STALE_TASK_DAYS, now)) staleOpenCount += 1;

    if (tt === 'installation') {
      const closedDates = getEffectiveInstallationScheduledDates(t);
      if (closedDates.length === 0) {
        unscheduledInstallationsCount += 1;
        const suggestedDates = getEffectiveInstallationSuggestedDates(t);
        if (suggestedDates.includes(dateKey)) {
          suggestedTodayCount += 1;
        }
      } else if (closedDates.includes(dateKey)) {
        installationsToday.push(t);
      }
    } else if (!t.due_date && toDateInputValue(t.scheduled_date) === dateKey) {
      suggestedTodayCount += 1;
    }

    if (tt !== 'installation' && t.due_date) {
      const dueMs = Date.parse(t.due_date);
      if (!Number.isNaN(dueMs)) {
        const dueDateKey = getMadridDateKey(new Date(dueMs));
        if (dueDateKey < dateKey || (dueDateKey === dateKey && dueMs < now.getTime())) {
          slaOverdueCount += 1;
        } else if (dueDateKey === dateKey) {
          slaDueTodayCount += 1;
        }
      }
    }
  }

  const installationsTodayPreview = installationsToday
    .slice(0, 2)
    .map((t) => {
      const optTime = normalizeOptionalTime(t.scheduled_time);
      const timeTag = optTime ? ` ${optTime}` : '';
      return `${t.code}${timeTag}${t.customer?.name ? ` (${t.customer.name})` : ''}`;
    });

  const titlePrefix = isTechnician
    ? 'Resumen Matutino · Mi Agenda'
    : scope === 'all'
      ? 'Resumen Matutino'
      : scope === 'project'
        ? 'Resumen Matutino Project'
        : 'Resumen Matutino Tech';
  const title = isTechnician
    ? `${titlePrefix} (${shortDay})`
    : scope === 'all'
      ? `${titlePrefix} · ${shortDay} (Global)`
      : `${titlePrefix} · ${shortDay}`;

  const segments: string[] = [];

  if (installationsToday.length > 0) {
    const baseLabel =
      installationsToday.length === 1
        ? `1 ${vocab.lowerSingular} hoy`
        : `${installationsToday.length} ${vocab.lowerPlural} hoy`;
    if (installationsTodayPreview.length > 0) {
      segments.push(`${baseLabel}: ${installationsTodayPreview.join(', ')}`);
    } else {
      segments.push(baseLabel);
    }
  }

  if (suggestedTodayCount > 0) {
    segments.push(
      suggestedTodayCount === 1
        ? '1 fecha sugerida hoy'
        : `${suggestedTodayCount} fechas sugeridas hoy`
    );
  }

  if (slaOverdueCount > 0) {
    segments.push(
      slaOverdueCount === 1
        ? '1 SLA vencido'
        : `${slaOverdueCount} SLA vencidos`
    );
  }

  if (slaDueTodayCount > 0) {
    segments.push(
      slaDueTodayCount === 1
        ? '1 SLA vence hoy'
        : `${slaDueTodayCount} SLA vencen hoy`
    );
  }

  if (unscheduledInstallationsCount > 0) {
    segments.push(
      unscheduledInstallationsCount === 1
        ? `1 ${vocab.lowerSingular} sin fecha`
        : `${unscheduledInstallationsCount} ${vocab.lowerPlural} sin fecha`
    );
  }

  if (urgentOpenCount > 0) {
    segments.push(
      urgentOpenCount === 1 ? '1 parte urgente' : `${urgentOpenCount} partes urgentes`
    );
  }

  if (!isTechnician && unassignedOpenCount > 0) {
    segments.push(`${unassignedOpenCount} sin asignar`);
  }

  if (staleOpenCount > 0) {
    segments.push(
      staleOpenCount === 1
        ? `1 parte sin actividad (+${DEFAULT_STALE_TASK_DAYS}d)`
        : `${staleOpenCount} partes sin actividad (+${DEFAULT_STALE_TASK_DAYS}d)`
    );
  }

  const rawBody =
    segments.length > 0
      ? segments.join(' · ')
      : isTechnician
      ? `Sin citas ni vencimientos para hoy. Partes asignados activos: ${scopedOpenTasks.length}.`
      : `Sin citas, alertas SLA ni partes urgentes para hoy. Cartera activa: ${scopedOpenTasks.length} parte(s).`;

  const body = rawBody.length > 290 ? `${rawBody.slice(0, 287)}...` : rawBody;
  const targetUrl =
    installationsToday.length > 0 || suggestedTodayCount > 0
      ? '/calendar'
      : '/dashboard';

  return {
    dateKey,
    scope,
    totalOpen: scopedOpenTasks.length,
    installationsTodayCount: installationsToday.length,
    installationsTodayPreview,
    suggestedTodayCount,
    slaDueTodayCount,
    slaOverdueCount,
    unscheduledInstallationsCount,
    urgentOpenCount,
    unassignedOpenCount,
    staleOpenCount,
    title,
    body,
    targetUrl,
  };
}
