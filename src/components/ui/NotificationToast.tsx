'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { AtSign, Bell, Check, PackagePlus, X } from 'lucide-react';
import { isMentionNotification } from '@/lib/notification-ui';
import type { AppNotification } from '@/types/database';

function SingleNotificationToastCard({
  notification,
  hiddenOnMobile,
  onDismiss,
  onMarkRead,
}: {
  notification: AppNotification;
  hiddenOnMobile?: boolean;
  onDismiss: (id: string) => void;
  onMarkRead?: (id: string) => void | Promise<void>;
}) {
  useEffect(() => {
    const t = setTimeout(() => onDismiss(notification.id), 5500);
    return () => clearTimeout(t);
  }, [notification.id, onDismiss]);

  const isMention = isMentionNotification(notification);
  const isUrgent = isMention || notification.type === 'sla_alert';

  const handleOpenTarget = () => {
    void onMarkRead?.(notification.id);
    onDismiss(notification.id);
  };

  return (
    <div
      className={`${
        hiddenOnMobile ? 'hidden sm:block' : 'block'
      } toast-enter bg-navy text-white rounded-md shadow-elevated border-l-4 ${
        isMention ? 'border-magenta ring-1 ring-magenta/40' : 'border-magenta'
      } overflow-hidden`}
    >
      <div className="p-3.5 sm:p-4 flex items-start gap-3">
        <div
          className={`w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5 ${
            isUrgent
              ? 'bg-magenta text-white'
              : 'bg-magenta/20 border border-magenta/40 text-magenta'
          }`}
        >
          {isMention ? (
            <AtSign size={17} />
          ) : notification.type === 'consumable_shipped' ? (
            <PackagePlus size={18} className="notif-bell-ring" />
          ) : (
            <Bell size={18} className="notif-bell-ring" />
          )}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-magenta">
              {isMention ? 'Te mencionaron' : 'Nueva notificación'}
            </p>
            {notification.task?.code && (
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-xs bg-white/10 text-white/90">
                {notification.task.code}
              </span>
            )}
            {notification.equipment?.serial_number && (
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-xs bg-white/10 text-white/90">
                S/N {notification.equipment.serial_number}
              </span>
            )}
          </div>
          <p className="text-sm font-bold leading-tight mt-0.5 truncate">
            {notification.title}
          </p>
          <p className="text-xs text-white/80 mt-1 line-clamp-2">{notification.body}</p>

          <div className="flex flex-wrap items-center gap-3 mt-2.5">
            {notification.task_id ? (
              <Link
                href={`/tasks/${notification.task_id}`}
                onClick={handleOpenTarget}
                className="inline-block text-xs font-bold text-magenta uppercase tracking-wider hover:underline py-0.5"
              >
                Ver parte →
              </Link>
            ) : notification.equipment_id || notification.type === 'consumable_shipped' ? (
              <Link
                href={
                  notification.equipment_id
                    ? `/equipment?selected=${notification.equipment_id}`
                    : '/equipment'
                }
                onClick={handleOpenTarget}
                className="inline-block text-xs font-bold text-magenta uppercase tracking-wider hover:underline py-0.5"
              >
                Ver equipo →
              </Link>
            ) : notification.type === 'daily_digest' ? (
              <Link
                href="/calendar"
                onClick={handleOpenTarget}
                className="inline-block text-xs font-bold text-magenta uppercase tracking-wider hover:underline py-0.5"
              >
                Ver agenda de hoy →
              </Link>
            ) : null}

            {onMarkRead && (
              <button
                type="button"
                onClick={() => {
                  void onMarkRead(notification.id);
                  onDismiss(notification.id);
                }}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-white/85 hover:text-white bg-white/10 hover:bg-white/20 px-2 py-1 rounded-xs transition-colors cursor-pointer"
              >
                <Check size={12} /> Marcar leída
              </button>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => onDismiss(notification.id)}
          className="text-white/70 hover:text-white p-1.5 -mr-1 -mt-1 flex-shrink-0"
          aria-label="Cerrar notificación"
        >
          <X size={16} />
        </button>
      </div>
      <div key={notification.id} className="h-1 bg-magenta notif-toast-progress" />
    </div>
  );
}

export function NotificationToast({
  toasts,
  notification,
  onDismiss,
  onMarkRead,
}: {
  toasts?: AppNotification[];
  notification?: AppNotification | null;
  onDismiss: (id?: string) => void;
  onMarkRead?: (id: string) => void | Promise<void>;
}) {
  const stack =
    toasts && toasts.length > 0
      ? toasts.slice(0, 3)
      : notification
      ? [notification]
      : [];

  if (stack.length === 0) return null;

  return (
    <div
      className="fixed bottom-20 lg:bottom-6 right-3 left-3 sm:left-auto sm:right-4 sm:w-96 z-50 space-y-2.5 pointer-events-none"
      style={{ paddingBottom: 'var(--safe-bottom)' }}
    >
      {stack.map((item, idx) => (
        <div key={item.id} className="pointer-events-auto">
          <SingleNotificationToastCard
            notification={item}
            hiddenOnMobile={idx >= 2}
            onDismiss={(id) => onDismiss(id)}
            onMarkRead={onMarkRead}
          />
        </div>
      ))}
    </div>
  );
}
