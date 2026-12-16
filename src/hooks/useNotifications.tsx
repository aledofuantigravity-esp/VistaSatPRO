'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import {
  deleteAllReadNotifications as deleteAllReadNotificationsService,
  deleteNotification,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  markNotificationUnread,
  markTaskNotificationsRead,
  purgeOwnExpiredReadNotifications,
} from '@/lib/data-service';
import { isReadNotificationExpired } from '@/lib/notification-retention';
import {
  isNotificationSoundEnabled,
  playNotificationChime,
  setNotificationSoundEnabled,
} from '@/lib/notification-sound';
import { isMentionNotification } from '@/lib/notification-ui';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import type { AppNotification } from '@/types/database';

const DEFAULT_PAGE_SIZE = 50;
const MAX_TOAST_QUEUE = 3;

interface NotificationsContextValue {
  notifications: AppNotification[];
  unreadCount: number;
  isLoading: boolean;
  hasMore: boolean;
  isLoadingMore: boolean;
  toastQueue: AppNotification[];
  latestToast: AppNotification | null;
  soundEnabled: boolean;
  toggleSound: (next?: boolean) => void;
  dismissToast: (id?: string) => void;
  markRead: (id: string) => Promise<void>;
  markUnread: (id: string) => Promise<void>;
  markTaskRead: (taskId: string) => Promise<void>;
  markAllRead: () => Promise<void>;
  deleteReadNotification: (id: string) => Promise<void>;
  deleteAllReadNotifications: () => Promise<number>;
  loadMore: () => Promise<void>;
  reload: () => Promise<void>;
}

const NotificationsContext = createContext<NotificationsContextValue | null>(null);

export function NotificationsProvider({ children }: { children: React.ReactNode }) {
  const { profile } = useAuth();
  const userId = profile?.id;
  const instanceId = useId();

  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [toastQueue, setToastQueue] = useState<AppNotification[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadedLimit, setLoadedLimit] = useState(DEFAULT_PAGE_SIZE);
  const [soundEnabled, setSoundEnabled] = useState(false);

  const seenIdsRef = useRef<Set<string>>(new Set());
  const hasInitializedRef = useRef(false);
  const isRealtimeSubscribedRef = useRef(false);
  const purgedUsersRef = useRef<Set<string>>(new Set());
  const soundEnabledRef = useRef(false);

  useEffect(() => {
    const t = setTimeout(() => {
      const initial = isNotificationSoundEnabled();
      soundEnabledRef.current = initial;
      setSoundEnabled(initial);
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const toggleSound = useCallback((next?: boolean) => {
    setSoundEnabled((prev) => {
      const value = typeof next === 'boolean' ? next : !prev;
      soundEnabledRef.current = value;
      setNotificationSoundEnabled(value);
      if (value) {
        playNotificationChime('default');
      }
      return value;
    });
  }, []);

  const load = useCallback(
    async (silent = false, limitOverride?: number) => {
      await Promise.resolve();
      if (!userId) {
        setNotifications([]);
        setHasMore(false);
        return;
      }
      if (!silent) setIsLoading(true);
      const effectiveLimit = limitOverride ?? loadedLimit;
      try {
        if (!purgedUsersRef.current.has(userId)) {
          purgedUsersRef.current.add(userId);
          await purgeOwnExpiredReadNotifications(userId).catch(() => 0);
        }
        const data = await listNotifications(userId, { limit: effectiveLimit, offset: 0 });
        setHasMore(data.length >= effectiveLimit);

        const activeData = data.filter((n) => !isReadNotificationExpired(n));
        setNotifications(activeData);

        if (!hasInitializedRef.current) {
          hasInitializedRef.current = true;
          activeData.forEach((n) => seenIdsRef.current.add(n.id));
        } else {
          const freshUnread = activeData.filter(
            (n) => !n.is_read && !seenIdsRef.current.has(n.id)
          );
          activeData.forEach((n) => seenIdsRef.current.add(n.id));
          if (freshUnread.length > 0) {
            setToastQueue((prev) => {
              const existingIds = new Set(prev.map((p) => p.id));
              const appended = [...freshUnread.filter((n) => !existingIds.has(n.id)), ...prev];
              return appended.slice(0, MAX_TOAST_QUEUE);
            });

            const newest = freshUnread[0];
            if (soundEnabledRef.current) {
              const isUrgentTone =
                isMentionNotification(newest) ||
                newest.type === 'sla_alert' ||
                newest.task?.priority === 'urgent';
              playNotificationChime(isUrgentTone ? 'urgent' : 'default');
            }
            if (typeof window !== 'undefined') {
              window.dispatchEvent(
                new CustomEvent('vistasat:notification-received', { detail: newest })
              );
            }
          }
        }
      } finally {
        if (!silent) setIsLoading(false);
      }
    },
    [userId, loadedLimit]
  );

  const loadMore = useCallback(async () => {
    if (!userId || isLoadingMore) return;
    setIsLoadingMore(true);
    try {
      const currentLength = notifications.length;
      const batch = await listNotifications(userId, {
        limit: DEFAULT_PAGE_SIZE,
        offset: currentLength,
      });
      setHasMore(batch.length >= DEFAULT_PAGE_SIZE);
      setLoadedLimit((prev) => Math.max(prev, currentLength + DEFAULT_PAGE_SIZE));

      const activeBatch = batch.filter((n) => !isReadNotificationExpired(n));
      activeBatch.forEach((n) => seenIdsRef.current.add(n.id));

      setNotifications((prev) => {
        const existingIds = new Set(prev.map((p) => p.id));
        return [...prev, ...activeBatch.filter((n) => !existingIds.has(n.id))];
      });
    } finally {
      setIsLoadingMore(false);
    }
  }, [userId, isLoadingMore, notifications.length]);

  useEffect(() => {
    seenIdsRef.current.clear();
    hasInitializedRef.current = false;
    const t = setTimeout(() => {
      setToastQueue([]);
      setLoadedLimit(DEFAULT_PAGE_SIZE);
      void load(false, DEFAULT_PAGE_SIZE);
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  // Escuchar eventos PUSH_RECEIVED del Service Worker + refresco al volver a la app
  useEffect(() => {
    if (!userId || typeof window === 'undefined') return;

    const handleVisibleOrFocus = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void load(true);
      }
    };

    const handleSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'PUSH_RECEIVED') {
        void load(true);
      }
    };

    document.addEventListener('visibilitychange', handleVisibleOrFocus);
    window.addEventListener('focus', handleVisibleOrFocus);
    window.addEventListener('online', handleVisibleOrFocus);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
    }

    return () => {
      document.removeEventListener('visibilitychange', handleVisibleOrFocus);
      window.removeEventListener('focus', handleVisibleOrFocus);
      window.removeEventListener('online', handleVisibleOrFocus);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      }
    };
  }, [userId, load]);

  // Suscripción en tiempo real completa (INSERT, UPDATE, DELETE) + respaldo ligero
  useEffect(() => {
    if (!userId) return;

    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    isRealtimeSubscribedRef.current = false;
    const channelName = `notifications:${userId}:${instanceId}`;
    const channel = supabase
      .channel(channelName)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: `recipient_id=eq.${userId}`,
        },
        () => {
          void load(true);
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'notifications',
          filter: `recipient_id=eq.${userId}`,
        },
        (payload) => {
          const updated = payload.new as Partial<AppNotification> | null;
          if (!updated?.id) return;
          setNotifications((prev) =>
            prev.map((n) =>
              n.id === updated.id
                ? {
                    ...n,
                    is_read:
                      typeof updated.is_read === 'boolean' ? updated.is_read : n.is_read,
                    read_at: updated.read_at !== undefined ? updated.read_at : n.read_at,
                  }
                : n
            )
          );
          if (updated.is_read) {
            setToastQueue((prev) => prev.filter((t) => t.id !== updated.id));
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'notifications',
          filter: `recipient_id=eq.${userId}`,
        },
        (payload) => {
          const deletedId = (payload.old as { id?: string } | null)?.id;
          if (!deletedId) {
            void load(true);
            return;
          }
          setNotifications((prev) => prev.filter((n) => n.id !== deletedId));
          setToastQueue((prev) => prev.filter((t) => t.id !== deletedId));
        }
      )
      .subscribe((status) => {
        isRealtimeSubscribedRef.current = status === 'SUBSCRIBED';
      });

    // Respaldo adaptativo: 30s si Realtime está desconectado o 90s como red de seguridad silenciosa
    let lastFallbackAt = Date.now();
    const fallbackInterval = setInterval(() => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      const elapsed = Date.now() - lastFallbackAt;
      const minInterval = isRealtimeSubscribedRef.current ? 90_000 : 30_000;
      if (elapsed >= minInterval) {
        lastFallbackAt = Date.now();
        void load(true);
      }
    }, 30_000);

    return () => {
      isRealtimeSubscribedRef.current = false;
      clearInterval(fallbackInterval);
      void supabase.removeChannel(channel);
    };
  }, [userId, instanceId, load]);

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  // Badge nativo en icono PWA + prefijo numérico en la pestaña del navegador
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const cleanTitle = document.title.replace(/^\(\d+\+?\)\s*/, '');
    document.title =
      unreadCount > 0 ? `(${unreadCount > 99 ? '99+' : unreadCount}) ${cleanTitle}` : cleanTitle;

    const nav = navigator as Navigator & {
      setAppBadge?: (count?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    if (typeof nav.setAppBadge === 'function') {
      if (unreadCount > 0) {
        void nav.setAppBadge(unreadCount).catch(() => undefined);
      } else if (typeof nav.clearAppBadge === 'function') {
        void nav.clearAppBadge().catch(() => undefined);
      }
    }

    if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage({
        type: 'BADGE_UPDATE',
        count: unreadCount,
      });
    }
  }, [unreadCount]);

  const dismissToast = useCallback((id?: string) => {
    if (!id) {
      setToastQueue([]);
      return;
    }
    setToastQueue((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const markRead = useCallback(async (id: string) => {
    const nowIso = new Date().toISOString();
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, is_read: true, read_at: nowIso } : n))
    );
    setToastQueue((prev) => prev.filter((t) => t.id !== id));
    await markNotificationRead(id);
  }, []);

  const markUnread = useCallback(async (id: string) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, is_read: false, read_at: null } : n))
    );
    await markNotificationUnread(id);
  }, []);

  const markTaskRead = useCallback(
    async (taskId: string) => {
      if (!userId || !taskId) return;
      const hasUnreadForTask = notifications.some(
        (n) => n.task_id === taskId && !n.is_read
      );
      if (!hasUnreadForTask) return;

      const nowIso = new Date().toISOString();
      setNotifications((prev) =>
        prev.map((n) =>
          n.task_id === taskId && !n.is_read
            ? { ...n, is_read: true, read_at: nowIso }
            : n
        )
      );
      setToastQueue((prev) => prev.filter((t) => t.task_id !== taskId));
      await markTaskNotificationsRead(userId, taskId);
    },
    [userId, notifications]
  );

  const markAllRead = useCallback(async () => {
    if (!userId) return;
    const nowIso = new Date().toISOString();
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true, read_at: nowIso })));
    setToastQueue([]);
    await markAllNotificationsRead(userId);
  }, [userId]);

  const deleteReadNotification = useCallback(
    async (id: string) => {
      const target = notifications.find((n) => n.id === id);
      if (!target || !target.is_read) {
        throw new Error('Solo se pueden borrar notificaciones ya leídas.');
      }
      await deleteNotification(id);
      setNotifications((prev) => prev.filter((n) => n.id !== id));
    },
    [notifications]
  );

  const deleteAllReadNotifications = useCallback(async (): Promise<number> => {
    if (!userId) return 0;
    const deletedCount = await deleteAllReadNotificationsService(userId);
    setNotifications((prev) => prev.filter((n) => !n.is_read));
    void load(true);
    return deletedCount;
  }, [userId, load]);

  return (
    <NotificationsContext.Provider
      value={{
        notifications,
        unreadCount,
        isLoading,
        hasMore,
        isLoadingMore,
        toastQueue,
        latestToast: toastQueue[0] ?? null,
        soundEnabled,
        toggleSound,
        dismissToast,
        markRead,
        markUnread,
        markTaskRead,
        markAllRead,
        deleteReadNotification,
        deleteAllReadNotifications,
        loadMore,
        reload: load,
      }}
    >
      {children}
    </NotificationsContext.Provider>
  );
}

export function useNotifications(): NotificationsContextValue {
  const ctx = useContext(NotificationsContext);
  if (!ctx) {
    throw new Error('useNotifications debe usarse dentro de NotificationsProvider');
  }
  return ctx;
}
