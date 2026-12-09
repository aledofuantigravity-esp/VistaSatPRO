import type { Task } from '@/types/database';

export type SlaState = 'overdue' | 'due_today' | 'upcoming';

export interface SlaInfo {
  state: SlaState;
  label: string;
  shortLabel: string;
  badgeClass: string;
  dueDateFormatted: string;
}

function getMadridDayKey(d: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const y = parts.find((p) => p.type === 'year')?.value || '1970';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const day = parts.find((p) => p.type === 'day')?.value || '01';
  return `${y}-${m}-${day}`;
}

/**
 * Calcula el estado de fecha límite / vencimiento de un parte de trabajo (solo fecha, sin hora).
 * Las instalaciones/montajes y partes cerrados o cancelados no generan alertas SLA.
 */
export function getSlaStatus(
  task: Pick<Task, 'due_date' | 'status'> & { task_type?: Task['task_type'] }
): SlaInfo | null {
  if (
    task.task_type === 'installation' ||
    !task.due_date ||
    task.status === 'completed' ||
    task.status === 'cancelled'
  ) {
    return null;
  }

  const due = new Date(task.due_date);
  if (Number.isNaN(due.getTime())) return null;

  const now = new Date();
  const formatted = due.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: '2-digit',
    timeZone: 'Europe/Madrid',
  });

  if (due.getTime() < now.getTime()) {
    return {
      state: 'overdue',
      label: `VENCIDO (${formatted})`,
      shortLabel: 'VENCIDO',
      badgeClass:
        'bg-danger/15 text-danger border border-danger/40',
      dueDateFormatted: formatted,
    };
  }

  if (getMadridDayKey(due) <= getMadridDayKey(now)) {
    return {
      state: 'due_today',
      label: 'VENCE HOY',
      shortLabel: 'HOY',
      badgeClass:
        'bg-amber-100 text-amber-800 border border-amber-300',
      dueDateFormatted: formatted,
    };
  }

  return {
    state: 'upcoming',
    label: `Límite: ${formatted}`,
    shortLabel: formatted,
    badgeClass:
      'bg-navy/10 text-navy border border-navy/20',
    dueDateFormatted: formatted,
  };
}

/** Convierte ISO string a valor compatible con input `datetime-local`. */
export function toDatetimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}
