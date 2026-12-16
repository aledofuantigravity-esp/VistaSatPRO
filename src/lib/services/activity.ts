import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import {
  buildUserActivityItems,
  canViewUserActivity,
  type RawAttachmentActivityRow,
  type RawCommentActivityRow,
  type RawHistoryActivityRow,
  type UserActivityItem,
} from '@/lib/user-activity';
import type { Profile } from '@/types/database';
import { isOnline } from './shared';

const ACTIVITY_CACHE_TTL_MS = 20_000;
const activityCache = new Map<
  string,
  { items: UserActivityItem[]; loadedAt: number }
>();
const inFlightActivity = new Map<string, Promise<UserActivityItem[]>>();

export function clearUserActivityCache(targetUserId?: string): void {
  if (!targetUserId) {
    activityCache.clear();
    return;
  }
  for (const key of activityCache.keys()) {
    if (key.includes(`:${targetUserId}:`)) {
      activityCache.delete(key);
    }
  }
}

/**
 * Consulta las últimas `limit` (por defecto 20) acciones realizadas por `targetUser`
 * visibles para `viewer`, combinando historial del parte, chat y adjuntos bajo demanda.
 */
export async function listUserRecentActivity(
  targetUser: Pick<Profile, 'id' | 'role' | 'department'>,
  viewer: Pick<Profile, 'id' | 'role' | 'department'>,
  options?: { limit?: number; force?: boolean }
): Promise<UserActivityItem[]> {
  if (!canViewUserActivity(viewer, targetUser)) {
    throw new Error('No tienes permisos para consultar la actividad de este usuario.');
  }

  const limit = Math.max(1, options?.limit ?? 20);
  const force = Boolean(options?.force);
  const cacheKey = `${viewer.id}:${targetUser.id}:${limit}`;

  if (!force) {
    const cached = activityCache.get(cacheKey);
    if (cached && Date.now() - cached.loadedAt < ACTIVITY_CACHE_TTL_MS) {
      return cached.items;
    }
    const pending = inFlightActivity.get(cacheKey);
    if (pending) return pending;
  }

  const run = (async (): Promise<UserActivityItem[]> => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase || !isOnline()) {
      return activityCache.get(cacheKey)?.items ?? [];
    }

    const [histRes, commRes, attRes] = await Promise.all([
      supabase
        .from('task_history')
        .select(
          'id, task_id, event_type, field_name, old_value, new_value, created_at, task:tasks!inner(id, code, deleted_at, customer:customers(name))'
        )
        .eq('actor_id', targetUser.id)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .limit(limit),
      supabase
        .from('task_comments')
        .select(
          'id, task_id, created_at, task:tasks!inner(id, code, deleted_at, customer:customers(name))'
        )
        .eq('author_id', targetUser.id)
        .order('created_at', { ascending: false })
        .limit(limit),
      supabase
        .from('attachments')
        .select(
          'id, task_id, attachment_kind, created_at, task:tasks!inner(id, code, deleted_at, customer:customers(name))'
        )
        .eq('uploaded_by', targetUser.id)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .limit(limit),
    ]);

    if (histRes.error && commRes.error && attRes.error) {
      throw new Error(histRes.error.message);
    }

    const items = buildUserActivityItems({
      historyRows: (histRes.data || []) as unknown as RawHistoryActivityRow[],
      commentRows: (commRes.data || []) as unknown as RawCommentActivityRow[],
      attachmentRows: (attRes.data || []) as unknown as RawAttachmentActivityRow[],
      limit,
    });

    activityCache.set(cacheKey, { items, loadedAt: Date.now() });
    return items;
  })().finally(() => {
    if (inFlightActivity.get(cacheKey) === run) {
      inFlightActivity.delete(cacheKey);
    }
  });

  if (!force) {
    inFlightActivity.set(cacheKey, run);
  }
  return run;
}
