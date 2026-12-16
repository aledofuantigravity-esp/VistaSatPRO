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
  purgeOwnExpiredReadNotifications,
} from '@/lib/data-service';
import { isReadNotificationExpired } from '@/lib/notification-retention';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import type { AppNotification } from '@/types/database';

interface NotificationsContextValue {
  notifications: AppNotification[];
  unreadCount: number;
  isLoading: boolean;
  latestToast: AppNotification | null;
  dismissToast: () => void;
  markRead: (id: string) => Promise<void>;
  markAllRead: () => Promise<void>;
  deleteReadNotification: (id: string) => Promise<void>;
  deleteAllReadNotifications: () => Promise<number>;
  reload: () => Promise<void>;
}

const NotificationsContext = createContext<NotificationsContextValue | null>(null);

export function NotificationsProvider({ children }: { children: React.ReactNode }) {
  const { profile } = useAuth();
  const userId = profile?.id;
  const instanceId = useId();

  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [latestToast, setLatestToast] = useState<AppNotification | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const hasInitializedRef = useRef(false);
  const isRealtimeSubscribedRef = useRef(false);
  const purgedUsersRef = useRef<Set<string>>(new Set());

  const load = useCallback(async (silent = false) => {
    await Promise.resolve();
    if (!userId) {
      setNotifications([]);
      return;
    }
    if (!silent) setIsLoading(true);
    try {
      if (!purgedUsersRef.current.has(userId)) {
        purgedUsersRef.current.add(userId);
        await purgeOwnExpiredReadNotifications(userId).catch(() => 0);
      }
      const data = await listNotifications(userId);
      const activeData = data.filter((n) => !isReadNotificationExpired(n));
      setNotifications(activeData);
      if (!hasInitializedRef.current) {
        hasInitializedRef.current = true;
        activeData.forEach((n) => seenIdsRef.current.add(n.id));
      } else {
        const newestUnread = activeData.find((n) => !n.is_read && !seenIdsRef.current.has(n.id));
        activeData.forEach((n) => seenIdsRef.current.add(n.id));
        if (newestUnread) {
          setLatestToast(newestUnread);
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('vistasat:notification-received', { detail: newestUnread })
            );
          }
        }
      }
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    seenIdsRef.current.clear();
    hasInitializedRef.current = false;
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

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

  // Suscripción en tiempo real (Supabase Realtime + respaldo ligero de reconexión)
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

  const markRead = async (id: string) => {
    await markNotificationRead(id);
    setNotifications((prev) =>
      prev.map((n) =>
        n.id === id ? { ...n, is_read: true, read_at: new Date().toISOString() } : n
      )
    );
  };

  const markAllRead = async () => {
    if (!userId) return;
    await markAllNotificationsRead(userId);
    const nowIso = new Date().toISOString();
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true, read_at: nowIso })));
  };

  const deleteReadNotification = async (id: string) => {
    const target = notifications.find((n) => n.id === id);
    if (!target || !target.is_read) {
      throw new Error('Solo se pueden borrar notificaciones ya leídas.');
    }
    await deleteNotification(id);
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  };

  const deleteAllReadNotifications = async (): Promise<number> => {
    if (!userId) return 0;
    const deletedCount = await deleteAllReadNotificationsService(userId);
    setNotifications((prev) => prev.filter((n) => !n.is_read));
    void load(true);
    return deletedCount;
  };

  return (
    <NotificationsContext.Provider
      value={{
        notifications,
        unreadCount,
        isLoading,
        latestToast,
        dismissToast: () => setLatestToast(null),
        markRead,
        markAllRead,
        deleteReadNotification,
        deleteAllReadNotifications,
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
