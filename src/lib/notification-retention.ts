import type { AppNotification } from '@/types/database';

export const NOTIFICATION_READ_RETENTION_DAYS = 15;

const MS_PER_DAY = 86_400_000;

/**
 * Calcula el instante ISO límite de corte: cualquier notificación ya leída cuya fecha de
 * referencia (`read_at` o, si falta, `created_at`) sea menor o igual que `cutoffIso`
 * ha superado los 15 días naturales y debe eliminarse automáticamente.
 */
export function getReadNotificationCutoffIso(
  retentionDays: number = NOTIFICATION_READ_RETENTION_DAYS,
  nowMs: number = Date.now()
): string {
  return new Date(nowMs - retentionDays * MS_PER_DAY).toISOString();
}

/**
 * Devuelve el timestamp en ms desde el que se computa la antigüedad de una notificación leída:
 * usa `read_at` cuando existe y es válida, con respaldo a `created_at` si `read_at` es nulo.
 * Las notificaciones no leídas devuelven `null`.
 */
export function getNotificationReadReferenceMs(
  notification: Pick<AppNotification, 'is_read' | 'read_at' | 'created_at'>
): number | null {
  if (!notification.is_read) return null;

  if (notification.read_at) {
    const readMs = Date.parse(notification.read_at);
    if (!Number.isNaN(readMs)) {
      return readMs;
    }
  }

  if (notification.created_at) {
    const createdMs = Date.parse(notification.created_at);
    if (!Number.isNaN(createdMs)) {
      return createdMs;
    }
  }

  return null;
}

/**
 * Indica si una notificación leída ha alcanzado o superado el límite de retención (15 días exactos).
 * Las notificaciones no leídas (`is_read === false`) nunca caducan.
 */
export function isReadNotificationExpired(
  notification: Pick<AppNotification, 'is_read' | 'read_at' | 'created_at'>,
  nowMs: number = Date.now(),
  retentionDays: number = NOTIFICATION_READ_RETENTION_DAYS
): boolean {
  if (!notification.is_read) return false;
  const refMs = getNotificationReadReferenceMs(notification);
  if (refMs === null) return false;
  return refMs + retentionDays * MS_PER_DAY <= nowMs;
}
