'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Bell,
  Check,
  CheckCheck,
  ChevronRight,
  MessageSquare,
  PlusCircle,
  RefreshCw,
  Repeat,
  Settings,
  ShieldAlert,
  Sunrise,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { useAuth } from '@/hooks/useAuth';
import { useNotifications } from '@/hooks/useNotifications';
import { NOTIFICATION_READ_RETENTION_DAYS } from '@/lib/notification-retention';
import {
  DEPARTMENT_META,
  getEffectiveDepartmentScope,
  matchesDepartmentScope,
  resolveDepartment,
} from '@/lib/departments';
import {
  formatRelativeNotificationTime,
  NOTIFICATION_TYPE_META,
} from '@/lib/notification-ui';
import { useAppCache } from '@/store/app-cache';
import type { NotificationType } from '@/types/database';

function renderTypeIcon(type: NotificationType) {
  switch (type) {
    case 'task_created':
      return <PlusCircle size={17} />;
    case 'task_assigned':
      return <UserCheck size={17} />;
    case 'reassigned':
      return <Repeat size={17} />;
    case 'comment_added':
      return <MessageSquare size={17} />;
    case 'status_changed':
      return <RefreshCw size={17} />;
    case 'priority_changed':
      return <AlertTriangle size={17} />;
    case 'sla_alert':
      return <ShieldAlert size={17} />;
    case 'daily_digest':
      return <Sunrise size={17} />;
    case 'task_updated':
    default:
      return <Bell size={17} />;
  }
}

export default function NotificationsPage() {
  return <NotificationsContent />;
}

function NotificationsContent() {
  const { profile } = useAuth();
  const router = useRouter();
  const adminDepartmentScope = useAppCache((s) => s.adminDepartmentScope);
  const effectiveScope = getEffectiveDepartmentScope(profile, adminDepartmentScope);
  const showDepartmentBadge = profile?.role === 'admin' && effectiveScope === 'all';
  const {
    notifications,
    unreadCount,
    isLoading,
    markRead,
    markAllRead,
    deleteReadNotification,
    deleteAllReadNotifications,
    reload,
  } = useNotifications();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteAllRead, setConfirmDeleteAllRead] = useState(false);
  const [deletingAllRead, setDeletingAllRead] = useState(false);
  const [deleteFeedback, setDeleteFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [digestLoading, setDigestLoading] = useState(false);
  const [digestFeedback, setDigestFeedback] = useState<string | null>(null);

  if (!profile) return null;

  const isManager = profile.role === 'admin' || profile.role === 'coordinator';
  const readCount = notifications.filter((n) => n.is_read).length;

  const scopedNotifications = notifications.filter((n) =>
    n.task?.department ? matchesDepartmentScope(n.task.department, effectiveScope) : true
  );
  const scopedUnreadCount = scopedNotifications.filter((n) => !n.is_read).length;

  const handleOpenNotification = async (
    id: string,
    taskId: string | null,
    type?: NotificationType
  ) => {
    setActionError(null);
    await markRead(id);
    if (taskId) {
      router.push(`/tasks/${taskId}`);
    } else if (type === 'daily_digest') {
      router.push('/calendar');
    }
  };

  const handleRequestMorningDigest = async () => {
    setDigestLoading(true);
    setActionError(null);
    setDigestFeedback(null);
    try {
      const res = await fetch('/api/digest/morning', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sendSelf: true }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        pushCount?: number;
        summary?: { title?: string; body?: string };
      };
      if (!res.ok) {
        throw new Error(json.error || 'No se pudo generar el resumen matutino.');
      }
      await reload();
      const pushNote =
        json.pushCount && json.pushCount > 0
          ? ` (Push enviado a ${json.pushCount} dispositivo/s)`
          : '';
      setDigestFeedback(
        `Resumen de hoy generado${pushNote}: ${json.summary?.body || ''}`
      );
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Error generando resumen matutino.'
      );
    } finally {
      setDigestLoading(false);
    }
  };

  const handleMarkOneRead = async (id: string) => {
    setActionError(null);
    try {
      await markRead(id);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'No se pudo marcar como leída.'
      );
    }
  };

  const handleDeleteNotification = async (id: string) => {
    setActionError(null);
    setDeleteFeedback(null);
    setDeletingId(id);
    try {
      await deleteReadNotification(id);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'No se pudo borrar la notificación.'
      );
    } finally {
      setDeletingId(null);
    }
  };

  const handleConfirmDeleteAllRead = async () => {
    setActionError(null);
    setDeleteFeedback(null);
    setDeletingAllRead(true);
    try {
      const deleted = await deleteAllReadNotifications();
      setConfirmDeleteAllRead(false);
      setDeleteFeedback(
        deleted === 1
          ? 'Se ha eliminado 1 notificación leída.'
          : `Se han eliminado ${deleted} notificaciones leídas.`
      );
    } catch (err) {
      setConfirmDeleteAllRead(false);
      setActionError(
        err instanceof Error ? err.message : 'No se pudieron borrar las notificaciones leídas.'
      );
    } finally {
      setDeletingAllRead(false);
    }
  };

  const visibleNotifications =
    filter === 'unread'
      ? scopedNotifications.filter((n) => !n.is_read)
      : scopedNotifications;

  return (
    <div className="p-4 sm:p-6 max-w-4xl mx-auto space-y-4">
      <div className="bg-gradient-to-r from-navy to-petrol text-white rounded-md shadow-card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div
            className={`relative w-11 h-11 rounded-full flex items-center justify-center flex-shrink-0 ${
              unreadCount > 0 ? 'bg-magenta text-white' : 'bg-white/15 text-white'
            }`}
          >
            {unreadCount > 0 && (
              <span
                aria-hidden="true"
                className="absolute inset-0 rounded-full bg-magenta opacity-65 animate-ping pointer-events-none"
              />
            )}
            <Bell
              size={22}
              className={`relative ${unreadCount > 0 ? 'notif-bell-ring' : ''}`}
            />
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold text-white leading-tight">
                Centro de Notificaciones
              </h1>
              {scopedUnreadCount > 0 ? (
                <span className="bg-magenta text-white text-xs font-extrabold px-2.5 py-0.5 rounded-full notif-badge-glow">
                  {scopedUnreadCount} sin leer
                </span>
              ) : (
                <span className="bg-white/15 text-white/90 text-xs font-bold px-2.5 py-0.5 rounded-full">
                  Al día
                </span>
              )}
            </div>
            <p className="text-xs text-white/80 mt-1">
              {scopedUnreadCount > 0
                ? `Tienes ${scopedUnreadCount} ${
                    scopedUnreadCount === 1
                      ? 'notificación pendiente'
                      : 'notificaciones pendientes'
                  } de revisar`
                : unreadCount > 0
                ? 'Sin avisos pendientes en el departamento filtrado'
                : 'Estás al día — sin avisos pendientes'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 flex-shrink-0">
          {isManager && (
            <Button
              type="button"
              variant="onDark"
              size="sm"
              isLoading={digestLoading}
              onClick={handleRequestMorningDigest}
            >
              <Sunrise size={15} /> Resumen hoy
            </Button>
          )}
          {unreadCount > 0 && (
            <Button variant="accent" size="sm" onClick={markAllRead}>
              <CheckCheck size={15} /> Marcar todas leídas
            </Button>
          )}
          <Link href="/profile">
            <Button variant="onDark" size="sm">
              <Settings size={15} /> Ajustes Push
            </Button>
          </Link>
        </div>
      </div>

      {/* Filtros locales visuales */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex bg-white border border-border rounded-sm p-1 gap-1 shadow-xs">
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`px-3 py-1.5 text-xs font-bold rounded-xs transition-colors ${
              filter === 'all'
                ? 'bg-navy text-white'
                : 'text-dark-grey hover:bg-off-white'
            }`}
          >
            Todas ({notifications.length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('unread')}
            className={`px-3 py-1.5 text-xs font-bold rounded-xs transition-colors flex items-center gap-1.5 ${
              filter === 'unread'
                ? 'bg-magenta text-white'
                : 'text-dark-grey hover:bg-off-white'
            }`}
          >
            <span>Sin leer</span>
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${
                filter === 'unread'
                  ? 'bg-white text-magenta'
                  : unreadCount > 0
                  ? 'bg-magenta text-white'
                  : 'bg-off-white text-mid-grey'
              }`}
            >
              {unreadCount}
            </span>
          </button>
        </div>

        {readCount > 0 && (
          <button
            type="button"
            onClick={() => setConfirmDeleteAllRead(true)}
            disabled={deletingAllRead}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-danger/30 bg-danger/5 text-danger hover:bg-danger hover:text-white text-xs font-bold rounded-xs transition-colors disabled:opacity-50 cursor-pointer"
          >
            <Trash2 size={14} /> Borrar todas las leídas ({readCount})
          </button>
        )}
      </div>

      {/* Nota informativa */}
      <div className="p-3 bg-navy/5 border-l-4 border-navy text-xs text-dark-grey">
        Solo recibes avisos de nuevas asignaciones o cambios realizados por{' '}
        <strong>otros usuarios</strong>. Las notificaciones leídas se eliminan
        automáticamente pasados <strong>{NOTIFICATION_READ_RETENTION_DAYS} días</strong>{' '}
        desde su lectura si no las borras antes; las notificaciones sin leer se conservan
        hasta que las revises.
      </div>

      {deleteFeedback && (
        <p className="text-xs font-semibold text-success bg-success/10 p-3 border-l-4 border-success">
          {deleteFeedback}
        </p>
      )}

      {digestFeedback && (
        <p className="text-xs font-semibold text-success bg-success/10 p-3 border-l-4 border-success">
          {digestFeedback}
        </p>
      )}

      {actionError && (
        <p
          role="alert"
          className="text-xs font-semibold text-danger bg-danger/10 p-3 border-l-4 border-danger"
        >
          {actionError}
        </p>
      )}

      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-20 bg-white rounded-md animate-pulse shadow-card" />
          ))}
        </div>
      ) : visibleNotifications.length === 0 ? (
        <div className="bg-white rounded-md p-10 text-center shadow-card space-y-2">
          <Bell size={36} className="text-light-grey mx-auto mb-2" />
          <p className="font-bold text-charcoal">
            {filter === 'unread'
              ? 'No tienes notificaciones sin leer'
              : 'Sin notificaciones todavía'}
          </p>
          <p className="text-sm text-mid-grey">
            {filter === 'unread'
              ? 'Ya has revisado todos tus avisos pendientes.'
              : 'Aquí aparecerán las asignaciones y actualizaciones de tus partes.'}
          </p>
          {filter === 'unread' && notifications.length > 0 && (
            <div className="pt-2">
              <Button variant="secondary" size="sm" onClick={() => setFilter('all')}>
                Ver todas ({notifications.length})
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {visibleNotifications.map((n) => {
            const meta =
              NOTIFICATION_TYPE_META[n.type] || NOTIFICATION_TYPE_META.task_updated;
            const relative = formatRelativeNotificationTime(n.created_at);

            return (
              <div
                key={n.id}
                className={`w-full rounded-md shadow-card p-3.5 sm:p-4 border-l-4 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  n.is_read
                    ? 'bg-white border-border'
                    : 'bg-magenta/[0.03] border-magenta ring-1 ring-magenta/20'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleOpenNotification(n.id, n.task_id, n.type)}
                  className="min-w-0 flex-1 flex items-start gap-3 text-left cursor-pointer group"
                >
                  <div
                    className={`w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5 ${meta.iconBgClass} ${meta.iconTextClass}`}
                  >
                    {renderTypeIcon(n.type)}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded-xs ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                      {showDepartmentBadge && n.task?.department && (
                        <span
                          className={`text-[10px] font-extrabold uppercase px-1.5 py-0.5 border rounded-xs ${
                            DEPARTMENT_META[resolveDepartment(n.task.department)].badgeClass
                          }`}
                        >
                          {DEPARTMENT_META[resolveDepartment(n.task.department)].label}
                        </span>
                      )}
                      {!n.is_read && (
                        <span className="inline-flex items-center gap-1 bg-magenta text-white text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded-xs">
                          Nueva
                        </span>
                      )}
                      {relative && (
                        <span className="text-[11px] font-semibold text-navy ml-auto">
                          {relative}
                        </span>
                      )}
                    </div>
                    <h3 className="text-sm font-bold text-charcoal truncate mt-1 group-hover:text-navy transition-colors">
                      {n.title}
                    </h3>
                    <p className="text-xs text-dark-grey mt-1 leading-relaxed">{n.body}</p>
                    <p className="text-[11px] text-mid-grey mt-2">
                      {new Date(n.created_at).toLocaleString('es-ES')}
                      {n.actor ? ` · Por ${n.actor.full_name}` : ''}
                    </p>
                  </div>

                  {n.task_id && (
                    <ChevronRight
                      size={18}
                      className="text-navy flex-shrink-0 self-center hidden sm:block"
                    />
                  )}
                </button>

                <div className="flex items-center justify-end gap-2 flex-shrink-0 sm:border-l sm:border-border/60 sm:pl-3">
                  {!n.is_read ? (
                    <button
                      type="button"
                      onClick={() => void handleMarkOneRead(n.id)}
                      aria-label="Marcar como leída"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-navy/30 bg-navy/5 text-navy hover:bg-navy hover:text-white text-xs font-bold rounded-xs transition-colors cursor-pointer"
                    >
                      <Check size={14} /> Marcar leída
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleDeleteNotification(n.id)}
                      disabled={deletingId === n.id}
                      aria-label="Borrar notificación"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-danger/30 bg-danger/5 text-danger hover:bg-danger hover:text-white text-xs font-bold rounded-xs transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <Trash2 size={14} />{' '}
                      {deletingId === n.id ? 'Borrando...' : 'Borrar'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmModal
        open={confirmDeleteAllRead}
        title="Borrar todas las notificaciones leídas"
        subtitle={`${readCount} ${readCount === 1 ? 'notificación leída' : 'notificaciones leídas'}`}
        description="¿Seguro que deseas eliminar todas las notificaciones que ya has leído de tu historial?"
        warningNote="Solo se eliminarán las notificaciones marcadas como leídas. Las notificaciones sin leer permanecerán intactas."
        confirmLabel="Sí, borrar leídas"
        cancelLabel="Cancelar"
        tone="danger"
        isLoading={deletingAllRead}
        onCancel={() => setConfirmDeleteAllRead(false)}
        onConfirm={handleConfirmDeleteAllRead}
      />
    </div>
  );
}
