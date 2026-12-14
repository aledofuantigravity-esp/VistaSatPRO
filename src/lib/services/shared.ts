import { isSupabaseConfigured } from '@/lib/supabase/config';
import { truncateNotificationText } from '@/lib/task-notification-summary';
import type { AppNotification, Department } from '@/types/database';

export function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

/**
 * Dispara /api/push/send en segundo plano sin bloquear la respuesta visual de la interfaz.
 */
export function triggerPushEndpoint(body: {
  taskId: string;
  actorId: string;
  type: AppNotification['type'];
  title: string;
  body: string;
  isNewTask?: boolean;
  previousDepartment?: Department;
  mentionedUserIds?: string[];
}): void {
  if (!isSupabaseConfigured() || !isOnline()) return;
  const { actorId: _unused, title, body: msgBody, ...restBody } = body;
  void _unused;
  const payload = {
    ...restBody,
    title: truncateNotificationText(title, 120),
    body: truncateNotificationText(msgBody, 300),
  };
  void fetch('/api/push/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    keepalive: true,
  })
    .then(async (res) => {
      if (!res.ok) {
        console.warn(`[Push] /api/push/send devolvió HTTP ${res.status}`);
      }
    })
    .catch((err) => {
      console.warn('[Push] No se pudo contactar con /api/push/send:', err);
    });
}
