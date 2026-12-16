import type { SupabaseClient } from '@supabase/supabase-js';
import {
  getReadNotificationCutoffIso,
  NOTIFICATION_READ_RETENTION_DAYS,
} from '@/lib/notification-retention';

export interface PurgeReadNotificationsResult {
  purgedCount: number;
  cutoffIso: string;
  retentionDays: number;
}

/**
 * Purga físicamente de `public.notifications` todas las notificaciones ya leídas
 * de todos los usuarios cuya lectura (`read_at`) o creación (`created_at` si `read_at` es nulo)
 * supere los `retentionDays` días naturales (por defecto, 15 días).
 * Las notificaciones no leídas (`is_read = false`) nunca se eliminan.
 */
export async function purgeExpiredReadNotifications(
  supabaseAdmin: SupabaseClient,
  options?: {
    retentionDays?: number;
    nowMs?: number;
  }
): Promise<PurgeReadNotificationsResult> {
  const retentionDays = options?.retentionDays ?? NOTIFICATION_READ_RETENTION_DAYS;
  const cutoffIso = getReadNotificationCutoffIso(retentionDays, options?.nowMs ?? Date.now());

  const { data: byReadAt, error: errReadAt } = await supabaseAdmin
    .from('notifications')
    .delete()
    .eq('is_read', true)
    .lte('read_at', cutoffIso)
    .select('id');

  if (errReadAt) {
    throw new Error(errReadAt.message);
  }

  const { data: byFallbackCreatedAt, error: errFallback } = await supabaseAdmin
    .from('notifications')
    .delete()
    .eq('is_read', true)
    .is('read_at', null)
    .lte('created_at', cutoffIso)
    .select('id');

  if (errFallback) {
    throw new Error(errFallback.message);
  }

  const purgedCount = (byReadAt?.length || 0) + (byFallbackCreatedAt?.length || 0);

  return {
    purgedCount,
    cutoffIso,
    retentionDays,
  };
}
