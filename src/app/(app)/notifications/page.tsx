'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  AtSign,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Layers,
  MessageSquare,
  PackagePlus,
  PlusCircle,
  RefreshCw,
  Repeat,
  RotateCcw,
  Search,
  Settings,
  ShieldAlert,
  Smartphone,
  Sunrise,
  Trash2,
  UserCheck,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { PullToRefreshIndicator } from '@/components/ui/PullToRefreshIndicator';
import { useAuth } from '@/hooks/useAuth';
import { useNotifications } from '@/hooks/useNotifications';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { savePushSubscription } from '@/lib/data-service';
import {
  DEPARTMENT_META,
  getEffectiveDepartmentScope,
  matchesDepartmentScope,
  resolveDepartment,
} from '@/lib/departments';
import { isPushSnoozed } from '@/lib/notification-preferences';
import { NOTIFICATION_READ_RETENTION_DAYS } from '@/lib/notification-retention';
import {
  filterNotificationsByCategoryAndSearch,
  formatRelativeNotificationTime,
  groupNotificationsByDate,
  groupNotificationsByTask,
  isMentionNotification,
  NOTIFICATION_TYPE_META,
  type NotificationCategoryFilter,
  type NotificationTaskGroup,
  type SnoozePreset,
} from '@/lib/notification-ui';
import {
  detectDeviceLabel,
  getCurrentDevicePushEndpoint,
  getPushSupportStatus,
  subscribeToBrowserPush,
  type PushSupportStatus,
} from '@/lib/push-client';
import { useAppCache } from '@/store/app-cache';
import {
  TASK_PRIORITY_META,
  TASK_TYPE_META,
  type AppNotification,
  type NotificationType,
} from '@/types/database';

function renderTypeIcon(type: NotificationType, isMention = false) {
  if (isMention) return <AtSign size={17} />;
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
    case 'consumable_shipped':
      return <PackagePlus size={17} />;
    case 'task_updated':
    default:
      return <Bell size={17} />;
  }
}

export default function NotificationsPage() {
  return <NotificationsContent />;
}

function NotificationsContent() {
  const { profile, refreshProfile } = useAuth();
  const router = useRouter();
  const adminDepartmentScope = useAppCache((s) => s.adminDepartmentScope);
  const effectiveScope = getEffectiveDepartmentScope(profile, adminDepartmentScope);
  const showDepartmentBadge = profile?.role === 'admin' && effectiveScope === 'all';
  const {
    notifications,
    unreadCount,
    isLoading,
    hasMore,
    isLoadingMore,
    soundEnabled,
    toggleSound,
    markRead,
    markUnread,
    markTaskRead,
    markAllRead,
    deleteReadNotification,
    deleteAllReadNotifications,
    loadMore,
    reload,
  } = useNotifications();

  const [category, setCategory] = useState<NotificationCategoryFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [groupByTask, setGroupByTask] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());

  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteAllRead, setConfirmDeleteAllRead] = useState(false);
  const [deletingAllRead, setDeletingAllRead] = useState(false);
  const [deleteFeedback, setDeleteFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [digestLoading, setDigestLoading] = useState(false);
  const [digestFeedback, setDigestFeedback] = useState<string | null>(null);

  const [snoozeMenuOpen, setSnoozeMenuOpen] = useState(false);
  const [snoozeLoading, setSnoozeLoading] = useState(false);
  const [localSnoozedUntil, setLocalSnoozedUntil] = useState<string | null | undefined>(
    undefined
  );

  // Diagnóstico Push en dispositivo actual
  const [pushBannerState, setPushBannerState] = useState<
    'checking' | 'ready' | 'needs_activation' | 'blocked' | 'ios_pwa' | 'unsupported'
  >('checking');
  const [activatingPush, setActivatingPush] = useState(false);

  const profileId = profile?.id;

  useEffect(() => {
    if (!profileId || typeof window === 'undefined') return;
    let cancelled = false;

    const checkDevicePush = async () => {
      const support: PushSupportStatus = getPushSupportStatus();
      if (support === 'ios_requires_install') {
        if (!cancelled) setPushBannerState('ios_pwa');
        return;
      }
      if (support === 'unsupported') {
        if (!cancelled) setPushBannerState('unsupported');
        return;
      }
      if (typeof Notification !== 'undefined' && Notification.permission === 'denied') {
        if (!cancelled) setPushBannerState('blocked');
        return;
      }
      const endpoint = await getCurrentDevicePushEndpoint();
      if (!cancelled) {
        setPushBannerState(endpoint ? 'ready' : 'needs_activation');
      }
    };

    void checkDevicePush();
    return () => {
      cancelled = true;
    };
  }, [profileId]);

  const effectiveSnoozedUntil =
    localSnoozedUntil !== undefined
      ? localSnoozedUntil
      : profile?.notification_preferences?.push_snoozed_until ?? null;
  const snoozeActive = isPushSnoozed(effectiveSnoozedUntil);

  const scopedNotifications = useMemo(
    () =>
      notifications.filter((n) => {
        if (n.task?.department) {
          return matchesDepartmentScope(n.task.department, effectiveScope);
        }
        if (n.type === 'consumable_shipped') {
          return matchesDepartmentScope('tech', effectiveScope);
        }
        return true;
      }),
    [notifications, effectiveScope]
  );

  const scopedUnreadCount = useMemo(
    () => scopedNotifications.filter((n) => !n.is_read).length,
    [scopedNotifications]
  );
  const mentionCount = useMemo(
    () => scopedNotifications.filter((n) => isMentionNotification(n)).length,
    [scopedNotifications]
  );
  const unreadMentionCount = useMemo(
    () =>
      scopedNotifications.filter((n) => !n.is_read && isMentionNotification(n)).length,
    [scopedNotifications]
  );
  const slaCount = useMemo(
    () =>
      scopedNotifications.filter(
        (n) => n.type === 'sla_alert' || n.type === 'daily_digest'
      ).length,
    [scopedNotifications]
  );
  const readCount = useMemo(
    () => notifications.filter((n) => n.is_read).length,
    [notifications]
  );
  const pullRefresh = usePullToRefresh(() => reload());

  const visibleNotifications = useMemo(
    () =>
      filterNotificationsByCategoryAndSearch(scopedNotifications, {
        category,
        search: searchQuery,
      }),
    [scopedNotifications, category, searchQuery]
  );

  const dateBuckets = useMemo(
    () => groupNotificationsByDate(visibleNotifications),
    [visibleNotifications]
  );

  const taskGroups = useMemo(
    () => (groupByTask ? groupNotificationsByTask(visibleNotifications) : []),
    [groupByTask, visibleNotifications]
  );

  if (!profile) return null;

  const handleActivateDevicePush = async () => {
    setActionError(null);
    setActivatingPush(true);
    try {
      const sub = await subscribeToBrowserPush({ forceResubscribe: false });
      await savePushSubscription(profile.id, sub, detectDeviceLabel());
      setPushBannerState('ready');
      setDeleteFeedback('Notificaciones Push activadas correctamente en este dispositivo.');
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'No se pudo activar Web Push en este dispositivo.'
      );
      if (typeof Notification !== 'undefined' && Notification.permission === 'denied') {
        setPushBannerState('blocked');
      }
    } finally {
      setActivatingPush(false);
    }
  };

  const handleApplySnooze = async (preset: SnoozePreset) => {
    setSnoozeLoading(true);
    setSnoozeMenuOpen(false);
    setActionError(null);
    setDeleteFeedback(null);
    try {
      const res = await fetch('/api/notifications/snooze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preset }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        pushSnoozedUntil?: string | null;
      };
      if (!res.ok) {
        throw new Error(json.error || 'No se pudo actualizar la pausa de notificaciones.');
      }
      setLocalSnoozedUntil(json.pushSnoozedUntil ?? null);
      await refreshProfile();
      setDeleteFeedback(
        json.pushSnoozedUntil
          ? `Avisos Push pausados hasta las ${new Date(
              json.pushSnoozedUntil
            ).toLocaleTimeString('es-ES', {
              hour: '2-digit',
              minute: '2-digit',
              timeZone: 'Europe/Madrid',
            })} h.`
          : 'Avisos Push reanudados correctamente.'
      );
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Error configurando modo No molestar.'
      );
    } finally {
      setSnoozeLoading(false);
    }
  };

  const handleOpenNotification = async (
    id: string,
    taskId: string | null,
    type?: NotificationType,
    equipmentId?: string | null
  ) => {
    setActionError(null);
    await markRead(id);
    if (taskId) {
      router.push(`/tasks/${taskId}`);
    } else if (equipmentId || type === 'consumable_shipped') {
      router.push(equipmentId ? `/equipment?selected=${equipmentId}` : '/equipment');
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

  const handleMarkOneUnread = async (id: string) => {
    setActionError(null);
    try {
      await markUnread(id);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'No se pudo marcar como pendiente.'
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
        err instanceof Error
          ? err.message
          : 'No se pudieron borrar las notificaciones leídas.'
      );
    } finally {
      setDeletingAllRead(false);
    }
  };

  const toggleGroupExpanded = (groupKey: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  };

  const categoryTabs: Array<{
    id: NotificationCategoryFilter;
    label: string;
    count?: number;
    accent?: boolean;
  }> = [
    { id: 'all', label: 'Todas', count: scopedNotifications.length },
    { id: 'unread', label: 'Sin leer', count: scopedUnreadCount, accent: true },
    {
      id: 'mentions',
      label: 'Menciones @',
      count: unreadMentionCount > 0 ? unreadMentionCount : mentionCount,
      accent: unreadMentionCount > 0,
    },
    { id: 'sla', label: 'Alertas SLA', count: slaCount || undefined },
    { id: 'assignments', label: 'Asignaciones' },
    { id: 'comments', label: 'Chat' },
    { id: 'updates', label: 'Estados' },
  ];

  const renderSingleCard = (n: AppNotification) => {
    const meta = NOTIFICATION_TYPE_META[n.type] || NOTIFICATION_TYPE_META.task_updated;
    const isMention = isMentionNotification(n);
    const relative = formatRelativeNotificationTime(n.created_at);
    const taskPriorityMeta =
      n.task?.priority && (n.task.priority === 'urgent' || n.task.priority === 'high')
        ? TASK_PRIORITY_META[n.task.priority]
        : null;
    const taskTypeMeta = n.task?.task_type ? TASK_TYPE_META[n.task.task_type] : null;

    return (
      <div
        key={n.id}
        className={`w-full rounded-md shadow-card p-3.5 sm:p-4 border-l-4 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
          n.is_read
            ? 'bg-white border-border'
            : isMention
            ? 'bg-magenta/[0.06] border-magenta ring-1 ring-magenta/35'
            : 'bg-magenta/[0.03] border-magenta ring-1 ring-magenta/20'
        }`}
      >
        <button
          type="button"
          onClick={() => void handleOpenNotification(n.id, n.task_id, n.type, n.equipment_id)}
          className="min-w-0 flex-1 flex items-start gap-3 text-left cursor-pointer group"
        >
          <div
            className={`w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5 ${
              isMention
                ? 'bg-magenta text-white'
                : `${meta.iconBgClass} ${meta.iconTextClass}`
            }`}
          >
            {renderTypeIcon(n.type, isMention)}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {isMention ? (
                <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded-xs bg-magenta text-white">
                  <AtSign size={10} /> Te han mencionado
                </span>
              ) : (
                <span
                  className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded-xs ${meta.badgeClass}`}
                >
                  {meta.label}
                </span>
              )}

              {n.task?.code && (
                <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded-xs bg-navy/10 text-navy border border-navy/20">
                  {n.task.code}
                </span>
              )}

              {n.equipment?.serial_number && (
                <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded-xs bg-navy/10 text-navy border border-navy/20">
                  S/N {n.equipment.serial_number}
                </span>
              )}

              {taskTypeMeta && (
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-xs bg-off-white text-dark-grey border border-border">
                  {taskTypeMeta.shortLabel}
                </span>
              )}

              {taskPriorityMeta && (
                <span
                  className={`text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded-xs ${taskPriorityMeta.bgClass} ${taskPriorityMeta.textClass}`}
                >
                  {taskPriorityMeta.label}
                </span>
              )}

              {showDepartmentBadge && (n.task?.department || n.type === 'consumable_shipped') && (
                <span
                  className={`text-[10px] font-extrabold uppercase px-1.5 py-0.5 border rounded-xs ${
                    DEPARTMENT_META[
                      n.task?.department ? resolveDepartment(n.task.department) : 'tech'
                    ].badgeClass
                  }`}
                >
                  {
                    DEPARTMENT_META[
                      n.task?.department ? resolveDepartment(n.task.department) : 'tech'
                    ].label
                  }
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

            <h3 className="text-sm font-bold text-charcoal mt-1 group-hover:text-navy transition-colors line-clamp-2 sm:truncate">
              {n.title}
            </h3>
            <p className="text-xs text-dark-grey mt-1 leading-relaxed">{n.body}</p>
            <p className="text-[11px] text-mid-grey mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              {(n.task?.customer?.name || n.equipment?.customer?.name) && (
                <span className="font-semibold text-charcoal">
                  {n.task?.customer?.name || n.equipment?.customer?.name} ·
                </span>
              )}
              <span>{new Date(n.created_at).toLocaleString('es-ES')}</span>
              {n.actor ? <span>· Por {n.actor.full_name}</span> : null}
            </p>
          </div>

          {(n.task_id || n.equipment_id) && (
            <ChevronRight
              size={18}
              className="text-navy flex-shrink-0 self-center hidden sm:block"
            />
          )}
        </button>

        <div className="flex items-center justify-end gap-2 flex-shrink-0 border-t sm:border-t-0 pt-2 sm:pt-0 sm:border-l border-border/60 sm:pl-3">
          {!n.is_read ? (
            <button
              type="button"
              onClick={() => void handleMarkOneRead(n.id)}
              aria-label="Marcar como leída"
              className="inline-flex items-center justify-center gap-1 px-3 py-2 sm:px-2.5 sm:py-1.5 border border-navy/30 bg-navy/5 text-navy hover:bg-navy hover:text-white text-xs font-bold rounded-xs transition-colors cursor-pointer"
            >
              <Check size={14} /> Marcar leída
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void handleMarkOneUnread(n.id)}
                title="Marcar como pendiente / no leída"
                aria-label="Marcar como no leída"
                className="inline-flex items-center justify-center gap-1 px-2.5 py-2 sm:py-1.5 border border-border bg-off-white text-dark-grey hover:bg-navy hover:text-white text-xs font-semibold rounded-xs transition-colors cursor-pointer"
              >
                <RotateCcw size={13} /> <span className="sm:hidden lg:inline">No leída</span>
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteNotification(n.id)}
                disabled={deletingId === n.id}
                aria-label="Borrar notificación"
                className="inline-flex items-center justify-center gap-1 px-3 py-2 sm:px-2.5 sm:py-1.5 border border-danger/30 bg-danger/5 text-danger hover:bg-danger hover:text-white text-xs font-bold rounded-xs transition-colors disabled:opacity-50 cursor-pointer"
              >
                <Trash2 size={14} />{' '}
                {deletingId === n.id ? 'Borrando...' : 'Borrar'}
              </button>
            </>
          )}
        </div>
      </div>
    );
  };

  const renderTaskGroupCard = (group: NotificationTaskGroup) => {
    if (!group.taskId || group.items.length === 1) {
      return renderSingleCard(group.latest);
    }

    const isExpanded = expandedGroups.has(group.groupKey);
    const relative = formatRelativeNotificationTime(group.latest.created_at);
    const latestMeta =
      NOTIFICATION_TYPE_META[group.latest.type] || NOTIFICATION_TYPE_META.task_updated;

    return (
      <div
        key={group.groupKey}
        className={`rounded-md shadow-card border-l-4 overflow-hidden transition-all ${
          group.unreadCount > 0
            ? 'bg-magenta/[0.03] border-magenta ring-1 ring-magenta/25'
            : 'bg-white border-border'
        }`}
      >
        <div className="p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => toggleGroupExpanded(group.groupKey)}
            className="min-w-0 flex-1 text-left flex items-start gap-3 cursor-pointer"
          >
            <div className="w-9 h-9 rounded-full bg-navy/10 text-navy flex items-center justify-center flex-shrink-0 font-extrabold text-xs">
              {group.items.length}×
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                {group.taskCode && (
                  <span className="text-[11px] font-extrabold px-2 py-0.5 rounded-xs bg-navy text-white">
                    {group.taskCode}
                  </span>
                )}
                {group.hasMention && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded-xs bg-magenta text-white">
                    <AtSign size={10} /> Mención
                  </span>
                )}
                {group.unreadCount > 0 && (
                  <span className="text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded-xs bg-magenta/15 text-magenta border border-magenta/30">
                    {group.unreadCount} sin leer
                  </span>
                )}
                <span className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded-xs ${latestMeta.badgeClass}`}>
                  Último: {latestMeta.label}
                </span>
                {relative && (
                  <span className="text-[11px] font-semibold text-navy ml-auto">
                    {relative}
                  </span>
                )}
              </div>
              <p className="text-sm font-bold text-charcoal mt-1">
                {group.customerName || group.latest.title}
              </p>
              <p className="text-xs text-dark-grey mt-0.5 line-clamp-1">
                {group.latest.title} — {group.latest.body}
              </p>
            </div>
          </button>

          <div className="flex flex-wrap items-center justify-end gap-2 flex-shrink-0 border-t sm:border-t-0 pt-2 sm:pt-0">
            {group.unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void markTaskRead(group.taskId!)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-navy/30 bg-navy/5 text-navy hover:bg-navy hover:text-white text-xs font-bold rounded-xs transition-colors cursor-pointer"
              >
                <CheckCheck size={13} /> Leer grupo
              </button>
            )}
            <Link
              href={`/tasks/${group.taskId}`}
              onClick={() => void markTaskRead(group.taskId!)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-navy text-white hover:bg-navy-dark text-xs font-bold rounded-xs transition-colors"
            >
              Abrir parte <ChevronRight size={13} />
            </Link>
            <button
              type="button"
              onClick={() => toggleGroupExpanded(group.groupKey)}
              className="inline-flex items-center gap-1 px-2 py-1.5 border border-border bg-off-white text-charcoal text-xs font-semibold rounded-xs cursor-pointer"
              aria-expanded={isExpanded}
            >
              {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              {isExpanded ? 'Ocultar' : `Ver ${group.items.length}`}
            </button>
          </div>
        </div>

        {isExpanded && (
          <div className="border-t border-border/70 bg-off-white/70 p-2.5 sm:p-3 space-y-2">
            {group.items.map((item) => renderSingleCard(item))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="p-3.5 sm:p-6 max-w-4xl mx-auto space-y-4">
      <PullToRefreshIndicator
        pullDistance={pullRefresh.pullDistance}
        refreshing={pullRefresh.refreshing}
        readyToRelease={pullRefresh.readyToRelease}
      />

      {/* Cabecera corporativa */}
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
              <h1 className="text-lg sm:text-xl font-bold text-white leading-tight">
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
              {snoozeActive && effectiveSnoozedUntil && (
                <span className="inline-flex items-center gap-1 bg-amber-400 text-charcoal text-[11px] font-extrabold px-2 py-0.5 rounded-full">
                  <BellOff size={11} /> Push pausado hasta{' '}
                  {new Date(effectiveSnoozedUntil).toLocaleTimeString('es-ES', {
                    hour: '2-digit',
                    minute: '2-digit',
                    timeZone: 'Europe/Madrid',
                  })}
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

        <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
          <Button
            type="button"
            variant="onDark"
            size="sm"
            isLoading={digestLoading}
            onClick={handleRequestMorningDigest}
          >
            <Sunrise size={15} /> Resumen hoy
          </Button>

          {/* Pausa rápida «No molestar» */}
          <div className="relative">
            {snoozeActive ? (
              <Button
                type="button"
                variant="onDark"
                size="sm"
                isLoading={snoozeLoading}
                onClick={() => void handleApplySnooze('off')}
              >
                <BellOff size={15} className="text-amber-300" /> Reanudar Push
              </Button>
            ) : (
              <Button
                type="button"
                variant="onDark"
                size="sm"
                isLoading={snoozeLoading}
                onClick={() => setSnoozeMenuOpen((prev) => !prev)}
              >
                <BellOff size={15} /> No molestar
              </Button>
            )}

            {snoozeMenuOpen && !snoozeActive && (
              <div className="absolute left-0 sm:left-auto sm:right-0 mt-1.5 w-52 bg-white text-charcoal rounded-md shadow-elevated border border-border py-1 z-30">
                <p className="px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-wider text-mid-grey border-b border-border/60">
                  Pausar avisos Push
                </p>
                <button
                  type="button"
                  onClick={() => void handleApplySnooze('1h')}
                  className="w-full text-left px-3 py-2 text-xs font-semibold hover:bg-off-white cursor-pointer"
                >
                  Durante 1 hora
                </button>
                <button
                  type="button"
                  onClick={() => void handleApplySnooze('4h')}
                  className="w-full text-left px-3 py-2 text-xs font-semibold hover:bg-off-white cursor-pointer"
                >
                  Durante 4 horas
                </button>
                <button
                  type="button"
                  onClick={() => void handleApplySnooze('tomorrow_8am')}
                  className="w-full text-left px-3 py-2 text-xs font-semibold hover:bg-off-white cursor-pointer"
                >
                  Hasta mañana 08:00 h
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => toggleSound()}
            title={
              soundEnabled
                ? 'Silenciar sonido en esta pestaña'
                : 'Activar sonido discreto al llegar avisos'
            }
            aria-label="Sonido de notificaciones"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-sm border transition-colors cursor-pointer ${
              soundEnabled
                ? 'bg-magenta text-white border-magenta'
                : 'bg-white/10 text-white border-white/25 hover:bg-white/20'
            }`}
          >
            {soundEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
            <span className="hidden sm:inline">{soundEnabled ? 'Sonido ON' : 'Sonido'}</span>
          </button>

          {unreadCount > 0 && (
            <Button variant="accent" size="sm" onClick={markAllRead}>
              <CheckCheck size={15} /> Marcar todas
            </Button>
          )}

          <Link href="/profile">
            <Button variant="onDark" size="sm">
              <Settings size={15} /> <span className="hidden sm:inline">Ajustes Push</span>
            </Button>
          </Link>
        </div>
      </div>

      {/* Banner diagnóstico Web Push en este dispositivo */}
      {pushBannerState === 'needs_activation' && (
        <div className="bg-amber-50 border border-amber-300 border-l-4 border-l-amber-500 rounded-md p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Smartphone size={18} className="text-amber-700 flex-shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-bold text-amber-950">
                Este dispositivo aún no recibe notificaciones Push en segundo plano
              </p>
              <p className="text-[11px] text-amber-900/90 mt-0.5">
                Actívalas en un clic para recibir avisos aunque tengas el móvil bloqueado o la app cerrada.
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="accent"
            size="sm"
            isLoading={activatingPush}
            onClick={() => void handleActivateDevicePush()}
          >
            Activar Push aquí
          </Button>
        </div>
      )}

      {pushBannerState === 'ios_pwa' && (
        <div className="bg-navy/5 border border-navy/20 border-l-4 border-l-navy rounded-md p-3 text-xs text-dark-grey flex items-start gap-2.5">
          <Smartphone size={17} className="text-navy flex-shrink-0 mt-0.5" />
          <span>
            En iPhone/iPad, abre <strong>VistaSatPRO</strong> desde el icono instalado en la
            pantalla de inicio para activar las notificaciones Push en segundo plano.
          </span>
        </div>
      )}

      {pushBannerState === 'blocked' && (
        <div className="bg-danger/10 border border-danger/25 border-l-4 border-l-danger rounded-md p-3 text-xs text-danger flex items-start gap-2.5">
          <BellOff size={17} className="flex-shrink-0 mt-0.5" />
          <span>
            El navegador tiene bloqueadas las notificaciones para VistaSatPRO. Habilítalas en
            los ajustes del navegador/sistema para recibir avisos Push.
          </span>
        </div>
      )}

      {/* Chips de categoría (scroll horizontal cómodo en smartphone) */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {categoryTabs.map((tab) => {
          const active = category === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCategory(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap border transition-colors cursor-pointer ${
                active
                  ? tab.accent
                    ? 'bg-magenta text-white border-magenta'
                    : 'bg-navy text-white border-navy'
                  : 'bg-white text-dark-grey border-border hover:bg-off-white'
              }`}
            >
              <span>{tab.label}</span>
              {typeof tab.count === 'number' && tab.count > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold leading-none ${
                    active
                      ? 'bg-white text-navy'
                      : tab.accent
                      ? 'bg-magenta text-white'
                      : 'bg-off-white text-mid-grey'
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Buscador + Agrupación por parte + Borrar todas las leídas */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="relative flex-1 min-w-0">
          <Search
            size={15}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-mid-grey pointer-events-none"
          />
          <input
            type="search"
            enterKeyHint="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar por parte (VS-...), cliente, técnico o texto..."
            className="w-full pl-9 pr-8 py-2 bg-white border border-border rounded-xs text-xs text-charcoal focus:outline-none focus:border-navy"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Limpiar búsqueda"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-mid-grey hover:text-charcoal"
            >
              <X size={14} />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
          <button
            type="button"
            onClick={() => setGroupByTask((prev) => !prev)}
            aria-pressed={groupByTask}
            className={`inline-flex items-center gap-1.5 px-3 py-2 sm:py-1.5 border rounded-xs text-xs font-bold transition-colors cursor-pointer ${
              groupByTask
                ? 'bg-navy text-white border-navy'
                : 'bg-white text-charcoal border-border hover:bg-off-white'
            }`}
          >
            <Layers size={14} /> Agrupar por parte
          </button>

          {readCount > 0 && (
            <button
              type="button"
              onClick={() => setConfirmDeleteAllRead(true)}
              disabled={deletingAllRead}
              className="inline-flex items-center gap-1.5 px-3 py-2 sm:py-1.5 border border-danger/30 bg-danger/5 text-danger hover:bg-danger hover:text-white text-xs font-bold rounded-xs transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Trash2 size={14} /> Borrar todas las leídas ({readCount})
            </button>
          )}
        </div>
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
            {category === 'unread'
              ? 'No tienes notificaciones sin leer'
              : searchQuery.trim()
              ? 'Sin coincidencias para tu búsqueda'
              : 'Sin notificaciones en esta vista'}
          </p>
          <p className="text-sm text-mid-grey">
            {category === 'unread'
              ? 'Ya has revisado todos tus avisos pendientes.'
              : 'Prueba cambiando el filtro o limpiando la búsqueda.'}
          </p>
          {(category !== 'all' || searchQuery.trim()) && (
            <div className="pt-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setCategory('all');
                  setSearchQuery('');
                }}
              >
                Ver todas ({scopedNotifications.length})
              </Button>
            </div>
          )}
        </div>
      ) : groupByTask ? (
        <div className="space-y-2.5">
          {taskGroups.map((group) => renderTaskGroupCard(group))}
        </div>
      ) : (
        <div className="space-y-5">
          {dateBuckets.map((bucket) => (
            <section key={bucket.key} className="space-y-2.5">
              <div className="flex items-center gap-2">
                <h2 className="text-[11px] font-extrabold uppercase tracking-wider text-navy">
                  {bucket.label}
                </h2>
                <span className="text-[11px] font-bold text-mid-grey">
                  ({bucket.items.length})
                </span>
                <div className="h-px bg-border flex-1" />
              </div>
              <div className="space-y-2.5">
                {bucket.items.map((n) => renderSingleCard(n))}
              </div>
            </section>
          ))}
        </div>
      )}

      {hasMore && (
        <div className="pt-2 flex justify-center">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            isLoading={isLoadingMore}
            onClick={() => void loadMore()}
          >
            Cargar notificaciones anteriores
          </Button>
        </div>
      )}

      <ConfirmModal
        open={confirmDeleteAllRead}
        title="Borrar todas las notificaciones leídas"
        subtitle={`${readCount} ${
          readCount === 1 ? 'notificación leída' : 'notificaciones leídas'
        }`}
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
