import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import {
  getReadNotificationCutoffIso,
  NOTIFICATION_READ_RETENTION_DAYS,
} from '@/lib/notification-retention';
import type { AppNotification, PushSubscriptionRecord } from '@/types/database';

export interface ListNotificationsOptions {
  limit?: number;
  offset?: number;
}

export async function listNotifications(
  userId: string,
  options?: ListNotificationsOptions
): Promise<AppNotification[]> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return [];

  const limit = options?.limit ?? 50;
  const offset = options?.offset ?? 0;

  const { data, error } = await supabase
    .from('notifications')
    .select(
      '*, actor:profiles!notifications_actor_id_fkey(*), task:tasks!notifications_task_id_fkey(id, code, department, priority, task_type, status, customer:customers(name)), equipment:equipments(id, serial_number, model, customer:customers(name))'
    )
    .eq('recipient_id', userId)
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);

  if (error) {
    const fallback = await supabase
      .from('notifications')
      .select(
        '*, actor:profiles!notifications_actor_id_fkey(*), task:tasks!notifications_task_id_fkey(id, code, department, priority, task_type, status, customer:customers(name))'
      )
      .eq('recipient_id', userId)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);
    if (!fallback.error) {
      return (fallback.data || []) as AppNotification[];
    }
    const bareFallback = await supabase
      .from('notifications')
      .select('*, actor:profiles!notifications_actor_id_fkey(*)')
      .eq('recipient_id', userId)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);
    if (bareFallback.error) throw new Error(bareFallback.error.message);
    return (bareFallback.data || []) as AppNotification[];
  }
  return (data || []) as AppNotification[];
}

export async function markNotificationRead(id: string): Promise<void> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return;
  await supabase
    .from('notifications')
    .update({ is_read: true, read_at: new Date().toISOString() })
    .eq('id', id);
}

export async function markNotificationUnread(id: string): Promise<void> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return;
  await supabase
    .from('notifications')
    .update({ is_read: false, read_at: null })
    .eq('id', id);
}

export async function markTaskNotificationsRead(
  userId: string,
  taskId: string
): Promise<number> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return 0;
  const { data, error } = await supabase
    .from('notifications')
    .update({ is_read: true, read_at: new Date().toISOString() })
    .eq('recipient_id', userId)
    .eq('task_id', taskId)
    .eq('is_read', false)
    .select('id');
  if (error) return 0;
  return data?.length ?? 0;
}

export async function markAllNotificationsRead(userId: string): Promise<void> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return;
  await supabase
    .from('notifications')
    .update({ is_read: true, read_at: new Date().toISOString() })
    .eq('recipient_id', userId)
    .eq('is_read', false);
}

export async function deleteNotification(id: string): Promise<void> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }
  const { data, error } = await supabase
    .from('notifications')
    .delete()
    .eq('id', id)
    .eq('is_read', true)
    .select('id');
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) {
    throw new Error(
      'No se pudo borrar la notificación. Comprueba si falta ejecutar la migración SQL 0017 en Supabase.'
    );
  }
}

export async function deleteAllReadNotifications(userId: string): Promise<number> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }
  const { data, error } = await supabase
    .from('notifications')
    .delete()
    .eq('recipient_id', userId)
    .eq('is_read', true)
    .select('id');
  if (error) throw new Error(error.message);
  return data?.length ?? 0;
}

/**
 * Limpieza oportunista en segundo plano para el usuario autenticado: elimina en Supabase
 * (amparado por la política RLS `notifications_delete_own`) sus notificaciones ya leídas
 * cuya lectura supere los `retentionDays` días naturales. No falla si la red/RLS rechaza.
 */
export async function purgeOwnExpiredReadNotifications(
  userId: string,
  retentionDays: number = NOTIFICATION_READ_RETENTION_DAYS
): Promise<number> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return 0;

  const cutoffIso = getReadNotificationCutoffIso(retentionDays);
  let deletedTotal = 0;

  try {
    const { data: byReadAt, error: errReadAt } = await supabase
      .from('notifications')
      .delete()
      .eq('recipient_id', userId)
      .eq('is_read', true)
      .lte('read_at', cutoffIso)
      .select('id');

    if (!errReadAt && byReadAt) {
      deletedTotal += byReadAt.length;
    }

    const { data: byCreatedFallback, error: errFallback } = await supabase
      .from('notifications')
      .delete()
      .eq('recipient_id', userId)
      .eq('is_read', true)
      .is('read_at', null)
      .lte('created_at', cutoffIso)
      .select('id');

    if (!errFallback && byCreatedFallback) {
      deletedTotal += byCreatedFallback.length;
    }
  } catch {
    return deletedTotal;
  }

  return deletedTotal;
}

export async function listPushSubscriptions(userId: string): Promise<PushSubscriptionRecord[]> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return [];
  const { data } = await supabase
    .from('push_subscriptions')
    .select('*')
    .eq('user_id', userId)
    .eq('is_active', true);
  return (data || []) as PushSubscriptionRecord[];
}

export async function savePushSubscription(
  userId: string,
  sub: { endpoint: string; p256dh: string; auth: string },
  deviceLabel: string
): Promise<PushSubscriptionRecord> {
  const supabase = getSupabaseBrowserClient();
  const nowIso = new Date().toISOString();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const { data, error } = await supabase
    .from('push_subscriptions')
    .upsert(
      {
        user_id: userId,
        endpoint: sub.endpoint,
        p256dh: sub.p256dh,
        auth: sub.auth,
        user_agent: typeof navigator !== 'undefined' ? navigator.userAgent : null,
        device_label: deviceLabel,
        is_active: true,
        last_used_at: nowIso,
      },
      { onConflict: 'user_id,endpoint' }
    )
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data as PushSubscriptionRecord;
}

export async function removePushSubscription(subId: string): Promise<void> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }
  await supabase.from('push_subscriptions').delete().eq('id', subId);
}

export async function sendServerTestPush(_userId?: string): Promise<number> {
  void _userId;
  if (!isSupabaseConfigured()) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const res = await fetch('/api/push/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ testSelf: true }),
  });
  const json = (await res.json()) as { pushCount?: number };
  return json.pushCount || 0;
}
