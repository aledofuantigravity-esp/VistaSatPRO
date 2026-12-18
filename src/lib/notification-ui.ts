import { getMadridDateKey } from '@/lib/morning-digest';
import type { AppNotification, NotificationType } from '@/types/database';

export interface NotificationTypeVisualMeta {
  label: string;
  badgeClass: string;
  iconBgClass: string;
  iconTextClass: string;
}

export const NOTIFICATION_TYPE_META: Record<NotificationType, NotificationTypeVisualMeta> = {
  task_created: {
    label: 'Nuevo parte',
    badgeClass: 'bg-petrol/10 text-petrol border border-petrol/20',
    iconBgClass: 'bg-petrol/10',
    iconTextClass: 'text-petrol',
  },
  task_assigned: {
    label: 'Asignación',
    badgeClass: 'bg-navy/10 text-navy border border-navy/20',
    iconBgClass: 'bg-navy/10',
    iconTextClass: 'text-navy',
  },
  reassigned: {
    label: 'Reasignación',
    badgeClass: 'bg-navy/10 text-navy border border-navy/20',
    iconBgClass: 'bg-navy/10',
    iconTextClass: 'text-navy',
  },
  comment_added: {
    label: 'Comentario / Nota',
    badgeClass: 'bg-info/15 text-petrol border border-info/30',
    iconBgClass: 'bg-info/15',
    iconTextClass: 'text-petrol',
  },
  status_changed: {
    label: 'Estado',
    badgeClass: 'bg-success/10 text-success border border-success/25',
    iconBgClass: 'bg-success/10',
    iconTextClass: 'text-success',
  },
  priority_changed: {
    label: 'Prioridad',
    badgeClass: 'bg-warning/15 text-amber-800 border border-warning/35',
    iconBgClass: 'bg-warning/15',
    iconTextClass: 'text-amber-700',
  },
  task_updated: {
    label: 'Actualización',
    badgeClass: 'bg-off-white text-dark-grey border border-border',
    iconBgClass: 'bg-off-white border border-border',
    iconTextClass: 'text-navy',
  },
  sla_alert: {
    label: 'Alerta SLA',
    badgeClass: 'bg-danger/10 text-danger border border-danger/25',
    iconBgClass: 'bg-danger/10',
    iconTextClass: 'text-danger',
  },
  daily_digest: {
    label: 'Resumen matutino',
    badgeClass: 'bg-navy/10 text-navy border border-navy/25',
    iconBgClass: 'bg-navy/10',
    iconTextClass: 'text-navy',
  },
  consumable_shipped: {
    label: 'Consumible',
    badgeClass: 'bg-petrol/10 text-petrol border border-petrol/25',
    iconBgClass: 'bg-petrol/10',
    iconTextClass: 'text-petrol',
  },
};

export type NotificationCategoryFilter =
  | 'all'
  | 'unread'
  | 'mentions'
  | 'sla'
  | 'assignments'
  | 'comments'
  | 'updates';

export type NotificationTimeBucketKey = 'today' | 'yesterday' | 'this_week' | 'older';

export interface NotificationDateBucket {
  key: NotificationTimeBucketKey;
  label: string;
  items: AppNotification[];
}

export interface NotificationTaskGroup {
  groupKey: string;
  taskId: string | null;
  taskCode: string | null;
  customerName: string | null;
  latest: AppNotification;
  items: AppNotification[];
  unreadCount: number;
  hasMention: boolean;
}

export type SnoozePreset = '1h' | '4h' | 'tomorrow_8am' | 'off';

/**
 * Formatea una fecha ISO como tiempo relativo compacto en español para tarjetas de avisos.
 */
export function formatRelativeNotificationTime(isoDate: string): string {
  const ts = Date.parse(isoDate);
  if (Number.isNaN(ts)) return '';

  const diffMs = Date.now() - ts;
  if (diffMs < 60_000) return 'Ahora mismo';

  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 60) return `Hace ${diffMin} min`;

  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `Hace ${diffHours} h`;

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Ayer';
  if (diffDays < 7) return `Hace ${diffDays} días`;

  return new Date(ts).toLocaleDateString('es-ES', {
    day: 'numeric',
    month: 'short',
  });
}

/**
 * Identifica si la notificación corresponde a una mención directa con `@Nombre`.
 */
export function isMentionNotification(
  n: Pick<AppNotification, 'type' | 'title'>
): boolean {
  return n.type === 'comment_added' && /^te mencionaron/i.test(n.title.trim());
}

function normalizeSearchToken(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Filtra notificaciones por categoría semántica y búsqueda libre (código, cliente, actor o texto).
 */
export function filterNotificationsByCategoryAndSearch(
  items: AppNotification[],
  options: {
    category: NotificationCategoryFilter;
    search: string;
  }
): AppNotification[] {
  const tokens = normalizeSearchToken(options.search)
    .split(/\s+/)
    .filter(Boolean);

  return items.filter((n) => {
    switch (options.category) {
      case 'unread':
        if (n.is_read) return false;
        break;
      case 'mentions':
        if (!isMentionNotification(n)) return false;
        break;
      case 'sla':
        if (n.type !== 'sla_alert' && n.type !== 'daily_digest') return false;
        break;
      case 'assignments':
        if (n.type !== 'task_assigned' && n.type !== 'reassigned') return false;
        break;
      case 'comments':
        if (n.type !== 'comment_added') return false;
        break;
      case 'updates':
        if (
          n.type !== 'task_created' &&
          n.type !== 'status_changed' &&
          n.type !== 'priority_changed' &&
          n.type !== 'task_updated' &&
          n.type !== 'consumable_shipped'
        ) {
          return false;
        }
        break;
      case 'all':
      default:
        break;
    }

    if (tokens.length === 0) return true;

    const haystack = normalizeSearchToken(
      [
        n.title,
        n.body,
        n.task?.code ?? '',
        n.task?.customer?.name ?? '',
        n.equipment?.serial_number ?? '',
        n.equipment?.model ?? '',
        n.equipment?.customer?.name ?? '',
        n.actor?.full_name ?? '',
      ].join(' ')
    );

    return tokens.every((tok) => haystack.includes(tok));
  });
}

function shiftDateKeyDays(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const utc = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  utc.setUTCDate(utc.getUTCDate() + deltaDays);
  const yy = utc.getUTCFullYear();
  const mm = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(utc.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Agrupa notificaciones cronológicamente en Hoy / Ayer / Esta semana / Anteriores
 * utilizando el calendario de `Europe/Madrid`.
 */
export function groupNotificationsByDate(
  items: AppNotification[],
  now: Date = new Date()
): NotificationDateBucket[] {
  const todayKey = getMadridDateKey(now);
  const yesterdayKey = shiftDateKeyDays(todayKey, -1);
  const weekStartKey = shiftDateKeyDays(todayKey, -6);

  const buckets: Record<NotificationTimeBucketKey, AppNotification[]> = {
    today: [],
    yesterday: [],
    this_week: [],
    older: [],
  };

  for (const item of items) {
    const ms = Date.parse(item.created_at);
    if (Number.isNaN(ms)) {
      buckets.older.push(item);
      continue;
    }
    const itemKey = getMadridDateKey(new Date(ms));
    if (itemKey >= todayKey) {
      buckets.today.push(item);
    } else if (itemKey === yesterdayKey) {
      buckets.yesterday.push(item);
    } else if (itemKey >= weekStartKey) {
      buckets.this_week.push(item);
    } else {
      buckets.older.push(item);
    }
  }

  const orderedDefs: Array<{ key: NotificationTimeBucketKey; label: string }> = [
    { key: 'today', label: 'Hoy' },
    { key: 'yesterday', label: 'Ayer' },
    { key: 'this_week', label: 'Últimos 7 días' },
    { key: 'older', label: 'Anteriores' },
  ];

  return orderedDefs
    .filter((def) => buckets[def.key].length > 0)
    .map((def) => ({
      key: def.key,
      label: def.label,
      items: buckets[def.key],
    }));
}

/**
 * Consolida múltiples notificaciones que pertenecen al mismo parte (`task_id`)
 * preservando el orden por la notificación más reciente de cada grupo.
 */
export function groupNotificationsByTask(
  items: AppNotification[]
): NotificationTaskGroup[] {
  const groups = new Map<string, NotificationTaskGroup>();

  for (const item of items) {
    const key = item.task_id ? `task:${item.task_id}` : `single:${item.id}`;
    const existing = groups.get(key);
    const mention = isMentionNotification(item);

    if (!existing) {
      groups.set(key, {
        groupKey: key,
        taskId: item.task_id,
        taskCode: item.task?.code ?? null,
        customerName: item.task?.customer?.name ?? null,
        latest: item,
        items: [item],
        unreadCount: item.is_read ? 0 : 1,
        hasMention: mention,
      });
    } else {
      existing.items.push(item);
      if (!item.is_read) existing.unreadCount += 1;
      if (mention) existing.hasMention = true;
      if (!existing.taskCode && item.task?.code) existing.taskCode = item.task.code;
      if (!existing.customerName && item.task?.customer?.name) {
        existing.customerName = item.task.customer.name;
      }
      if (Date.parse(item.created_at) > Date.parse(existing.latest.created_at)) {
        existing.latest = item;
      }
    }
  }

  return Array.from(groups.values()).sort(
    (a, b) => Date.parse(b.latest.created_at) - Date.parse(a.latest.created_at)
  );
}

/**
 * Calcula la marca temporal ISO hasta la que se pausan los avisos Push («No molestar»).
 * Para `tomorrow_8am`, calcula exactamente las 08:00 del día siguiente en `Europe/Madrid`.
 */
export function computeSnoozeUntilIso(
  preset: Exclude<SnoozePreset, 'off'>,
  now: Date = new Date()
): string {
  if (preset === '1h') {
    return new Date(now.getTime() + 3_600_000).toISOString();
  }
  if (preset === '4h') {
    return new Date(now.getTime() + 4 * 3_600_000).toISOString();
  }

  const tomorrowKey = shiftDateKeyDays(getMadridDateKey(now), 1);
  // Aproximación inicial 07:00 UTC (08:00 CET) corregida a la hora exacta de Europe/Madrid
  const approx = new Date(`${tomorrowKey}T07:00:00.000Z`);
  const madridTimeStr = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Madrid',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(approx);
  const [hh, mm] = madridTimeStr.split(':').map(Number);
  const actualMinutes = (Number.isFinite(hh) ? hh : 8) * 60 + (Number.isFinite(mm) ? mm : 0);
  const deltaMinutes = 8 * 60 - actualMinutes;
  approx.setUTCMinutes(approx.getUTCMinutes() + deltaMinutes);
  return approx.toISOString();
}
