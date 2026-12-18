'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AtSign,
  Bell,
  Check,
  CheckCheck,
  ChevronRight,
  ExternalLink,
  X,
} from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useNotifications } from '@/hooks/useNotifications';
import {
  getEffectiveDepartmentScope,
  matchesDepartmentScope,
} from '@/lib/departments';
import {
  formatRelativeNotificationTime,
  isMentionNotification,
  NOTIFICATION_TYPE_META,
} from '@/lib/notification-ui';
import { useAppCache } from '@/store/app-cache';
import type { AppNotification } from '@/types/database';

interface NotificationsPopoverProps {
  open: boolean;
  onClose: () => void;
  anchorRefs?: Array<React.RefObject<HTMLElement | null>>;
}

/**
 * Panel rápido de notificaciones adaptado por viewport:
 * - Smartphone (`< lg`): Bottom Sheet táctil desde la parte inferior.
 * - Escritorio (`>= lg`): Popover flotante anclado bajo la campana superior derecha.
 */
export function NotificationsPopover({
  open,
  onClose,
  anchorRefs = [],
}: NotificationsPopoverProps) {
  const { profile } = useAuth();
  const router = useRouter();
  const adminDepartmentScope = useAppCache((s) => s.adminDepartmentScope);
  const { notifications, markRead, markAllRead } = useNotifications();
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (anchorRefs.some((ref) => ref.current?.contains(target))) return;
      onClose();
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
    };
  }, [open, onClose, anchorRefs]);

  if (!open || !profile) return null;

  const effectiveScope = getEffectiveDepartmentScope(profile, adminDepartmentScope);
  const scoped = notifications.filter((n) => {
    if (n.task?.department) {
      return matchesDepartmentScope(n.task.department, effectiveScope);
    }
    if (n.type === 'consumable_shipped') {
      return matchesDepartmentScope('tech', effectiveScope);
    }
    return true;
  });
  const unreadItems = scoped.filter((n) => !n.is_read);
  const previewItems: AppNotification[] =
    unreadItems.length > 0 ? unreadItems.slice(0, 6) : scoped.slice(0, 5);

  const handleOpenItem = async (item: AppNotification) => {
    if (!item.is_read) {
      await markRead(item.id);
    }
    onClose();
    if (item.task_id) {
      router.push(`/tasks/${item.task_id}`);
    } else if (item.equipment_id || item.type === 'consumable_shipped') {
      router.push(
        item.equipment_id ? `/equipment?selected=${item.equipment_id}` : '/equipment'
      );
    } else if (item.type === 'daily_digest') {
      router.push('/calendar');
    } else {
      router.push('/notifications');
    }
  };

  return (
    <>
      {/* Backdrop móvil para Bottom Sheet (en escritorio transparente por click-outside) */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 z-40 bg-charcoal/50 backdrop-blur-[1px] lg:hidden"
      />

      <div
        ref={panelRef}
        role="dialog"
        aria-label="Notificaciones rápidas"
        className="fixed inset-x-0 bottom-0 z-50 max-h-[82dvh] rounded-t-xl bg-white shadow-elevated border-t border-border flex flex-col overflow-hidden pb-[var(--safe-bottom)] lg:pb-0 lg:inset-auto lg:top-16 lg:right-6 lg:w-[400px] lg:max-h-[520px] lg:rounded-md lg:border lg:border-border"
      >
        {/* Handle visual solo en smartphone */}
        <div className="flex justify-center pt-2 pb-1 lg:hidden bg-navy">
          <span className="w-10 h-1 rounded-full bg-white/30" />
        </div>

        {/* Cabecera */}
        <div className="bg-navy text-white px-4 py-3 border-b-4 border-magenta flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Bell size={17} className="text-magenta flex-shrink-0" />
            <span className="text-sm font-bold truncate">Notificaciones</span>
            {unreadItems.length > 0 ? (
              <span className="bg-magenta text-white text-[10px] font-extrabold px-2 py-0.5 rounded-full">
                {unreadItems.length} sin leer
              </span>
            ) : (
              <span className="bg-white/15 text-white/85 text-[10px] font-bold px-2 py-0.5 rounded-full">
                Al día
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-shrink-0">
            {unreadItems.length > 0 && (
              <button
                type="button"
                onClick={() => void markAllRead()}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-bold rounded-xs bg-white/15 hover:bg-white/25 text-white transition-colors cursor-pointer"
              >
                <CheckCheck size={13} /> Marcar todas
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar panel de notificaciones"
              className="p-1 text-white/75 hover:text-white cursor-pointer"
            >
              <X size={17} />
            </button>
          </div>
        </div>

        {/* Listado rápido */}
        <div className="flex-1 overflow-y-auto divide-y divide-border/70">
          {previewItems.length === 0 ? (
            <div className="p-8 text-center space-y-1.5">
              <Bell size={28} className="text-light-grey mx-auto" />
              <p className="text-sm font-bold text-charcoal">
                No tienes notificaciones recientes
              </p>
              <p className="text-xs text-mid-grey">
                Aquí aparecerán tus asignaciones, menciones `@` y alertas SLA.
              </p>
            </div>
          ) : (
            previewItems.map((n) => {
              const meta =
                NOTIFICATION_TYPE_META[n.type] || NOTIFICATION_TYPE_META.task_updated;
              const isMention = isMentionNotification(n);
              const relative = formatRelativeNotificationTime(n.created_at);

              return (
                <div
                  key={n.id}
                  className={`p-3 flex items-start gap-2.5 transition-colors ${
                    n.is_read ? 'bg-white' : 'bg-magenta/[0.04]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void handleOpenItem(n)}
                    className="min-w-0 flex-1 text-left group cursor-pointer"
                  >
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {isMention ? (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded-xs bg-magenta text-white">
                          <AtSign size={10} /> Mención
                        </span>
                      ) : (
                        <span
                          className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded-xs ${meta.badgeClass}`}
                        >
                          {meta.label}
                        </span>
                      )}
                      {n.task?.code && (
                        <span className="text-[10px] font-bold text-navy bg-navy/5 px-1.5 py-0.5 rounded-xs border border-navy/15">
                          {n.task.code}
                        </span>
                      )}
                      {n.equipment?.serial_number && (
                        <span className="text-[10px] font-bold text-navy bg-navy/5 px-1.5 py-0.5 rounded-xs border border-navy/15">
                          S/N {n.equipment.serial_number}
                        </span>
                      )}
                      {relative && (
                        <span className="text-[10px] text-mid-grey ml-auto">
                          {relative}
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-bold text-charcoal mt-1 line-clamp-1 group-hover:text-navy">
                      {n.title}
                    </p>
                    <p className="text-[11px] text-dark-grey mt-0.5 line-clamp-2">
                      {n.body}
                    </p>
                    {(n.task?.customer?.name || n.equipment?.customer?.name) && (
                      <p className="text-[10px] font-semibold text-mid-grey mt-1 truncate">
                        {n.task?.customer?.name || n.equipment?.customer?.name}
                      </p>
                    )}
                  </button>

                  <div className="flex flex-col items-end gap-1.5 flex-shrink-0 pt-0.5">
                    {!n.is_read ? (
                      <button
                        type="button"
                        onClick={() => void markRead(n.id)}
                        title="Marcar como leída"
                        aria-label="Marcar como leída"
                        className="p-2 sm:p-1.5 rounded-xs border border-navy/25 bg-navy/5 text-navy hover:bg-navy hover:text-white transition-colors cursor-pointer"
                      >
                        <Check size={13} />
                      </button>
                    ) : (
                      <ChevronRight size={15} className="text-mid-grey mt-1" />
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Pie fijo */}
        <div className="border-t border-border bg-off-white px-4 py-2.5 flex items-center justify-between gap-2">
          <span className="text-[11px] text-mid-grey">
            {unreadItems.length > previewItems.length
              ? `Mostrando ${previewItems.length} de ${unreadItems.length} sin leer`
              : unreadItems.length > 0
              ? 'Pulsa un aviso para abrir su parte'
              : 'Mostrando actividad reciente'}
          </span>
          <Link
            href="/notifications"
            onClick={onClose}
            className="inline-flex items-center gap-1 text-xs font-bold text-navy hover:text-magenta transition-colors py-1"
          >
            Abrir Centro <ExternalLink size={13} />
          </Link>
        </div>
      </div>
    </>
  );
}
