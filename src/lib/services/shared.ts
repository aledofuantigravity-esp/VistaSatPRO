import { isSupabaseConfigured } from '@/lib/supabase/config';
import type { AppNotification } from '@/types/database';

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
}): void {
  if (!isSupabaseConfigured() || !isOnline()) return;
  const { actorId: _unused, ...safeBody } = body;
  void _unused;
  void fetch('/api/push/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(safeBody),
    keepalive: true,
  }).catch((err) => {
    console.warn('[Push] No se pudo contactar con /api/push/send:', err);
  });
}
