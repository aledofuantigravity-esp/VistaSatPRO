'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ExternalLink,
  History,
  RefreshCw,
} from 'lucide-react';
import { listUserRecentActivity } from '@/lib/data-service';
import {
  filterUserActivityItems,
  summarizeUserActivity,
  type UserActivityFilter,
  type UserActivityItem,
  type UserActivityTone,
} from '@/lib/user-activity';
import type { Profile } from '@/types/database';

interface UserActivityTimelineProps {
  targetUser: Pick<Profile, 'id' | 'full_name' | 'role' | 'department'>;
  viewer: Pick<Profile, 'id' | 'role' | 'department'>;
  onNavigateTask?: () => void;
  compact?: boolean;
}

const TONE_BADGE_CLASS: Record<UserActivityTone, string> = {
  navy: 'bg-navy/10 text-navy border-navy/20',
  success: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  warning: 'bg-amber-50 text-amber-800 border-amber-200',
  danger: 'bg-danger/10 text-danger border-danger/25',
  magenta: 'bg-magenta/10 text-magenta border-magenta/20',
  petrol: 'bg-petrol/10 text-petrol border-petrol/20',
};

const FILTER_OPTIONS: Array<{ id: UserActivityFilter; label: string }> = [
  { id: 'all', label: 'Todas' },
  { id: 'created', label: 'Creaciones' },
  { id: 'status', label: 'Cierres / Estados' },
  { id: 'edited', label: 'Ediciones' },
  { id: 'notes_chat', label: 'Notas / Chat / Adjuntos' },
];

export function UserActivityTimeline({
  targetUser,
  viewer,
  onNavigateTask,
  compact = false,
}: UserActivityTimelineProps) {
  const [items, setItems] = useState<UserActivityItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<UserActivityFilter>('all');

  const fetchActivity = useCallback(
    async (force = false) => {
      if (force) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await listUserRecentActivity(targetUser, viewer, {
          limit: 20,
          force,
        });
        setItems(res);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'No se pudo cargar el histórico de actividad.'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [targetUser, viewer]
  );

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) void fetchActivity(false);
    });
    return () => {
      cancelled = true;
    };
  }, [fetchActivity]);

  const summary = useMemo(() => summarizeUserActivity(items), [items]);
  const visibleItems = useMemo(
    () => filterUserActivityItems(items, filter),
    [items, filter]
  );

  if (loading) {
    return (
      <div className="space-y-2.5 py-2">
        {[1, 2, 3, 4].map((n) => (
          <div
            key={n}
            className="h-14 bg-off-white border border-border rounded-xs animate-pulse"
          />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-3 bg-danger/10 border-l-4 border-danger text-xs text-danger flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 font-semibold">
          <AlertTriangle size={14} className="flex-shrink-0" />
          {error}
        </span>
        <button
          type="button"
          onClick={() => void fetchActivity(true)}
          className="px-2.5 py-1 bg-white border border-danger/30 text-danger font-bold rounded-xs hover:bg-danger/5 flex-shrink-0"
        >
          Reintentar
        </button>
      </div>
    );
  }

  return (
    <div className={compact ? 'space-y-3' : 'space-y-3.5'}>
      {/* Cabecera resumen + botón actualizar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-border">
        <div className="min-w-0">
          <p className="text-xs font-extrabold uppercase tracking-wider text-navy flex items-center gap-1.5">
            <History size={14} className="text-magenta flex-shrink-0" />
            Últimas {summary.total} {summary.total === 1 ? 'acción' : 'acciones'} (máx. 20)
          </p>
          {summary.total > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] font-bold">
              {summary.created > 0 && (
                <span className="px-1.5 py-0.5 bg-navy/10 text-navy rounded-xs tabular-nums">
                  {summary.created} creación{summary.created === 1 ? '' : 'es'}
                </span>
              )}
              {summary.closed > 0 && (
                <span className="px-1.5 py-0.5 bg-emerald-50 text-emerald-800 rounded-xs tabular-nums">
                  {summary.closed} cierre{summary.closed === 1 ? '' : 's'}
                </span>
              )}
              {summary.edited > 0 && (
                <span className="px-1.5 py-0.5 bg-amber-50 text-amber-800 rounded-xs tabular-nums">
                  {summary.edited} edición{summary.edited === 1 ? '' : 'es'}
                </span>
              )}
              {summary.notesChat > 0 && (
                <span className="px-1.5 py-0.5 bg-petrol/10 text-petrol rounded-xs tabular-nums">
                  {summary.notesChat} nota{summary.notesChat === 1 ? '' : 's'}/chat/adj.
                </span>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => void fetchActivity(true)}
          disabled={refreshing}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold text-navy bg-off-white border border-border hover:border-navy rounded-xs transition-colors disabled:opacity-60"
        >
          <RefreshCw size={12} className={refreshing ? 'animate-spin' : ''} />
          Actualizar
        </button>
      </div>

      {/* Filtros rápidos en memoria */}
      {items.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {FILTER_OPTIONS.map((opt) => {
            const active = filter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                className={`px-2.5 py-1 text-[11px] font-bold rounded-xs border transition-colors ${
                  active
                    ? 'bg-navy text-white border-navy'
                    : 'bg-off-white text-dark-grey border-border hover:border-navy/50'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Listado */}
      {visibleItems.length === 0 ? (
        <div className="p-4 bg-off-white border border-border rounded-xs text-center text-xs text-mid-grey">
          {items.length === 0
            ? 'Este usuario aún no tiene acciones registradas visibles en tu ámbito.'
            : 'No hay acciones dentro de este filtro.'}
        </div>
      ) : (
        <ul className="divide-y divide-border/70 border border-border rounded-xs bg-white overflow-hidden">
          {visibleItems.map((item) => {
            const canNavigate = !(item.taskDeleted && viewer.role === 'technician');
            const badgeClass =
              TONE_BADGE_CLASS[item.tone] || TONE_BADGE_CLASS.navy;
            const dateStr = new Date(item.createdAt).toLocaleString('es-ES', {
              day: '2-digit',
              month: '2-digit',
              year: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
            });

            const innerContent = (
              <div className="flex items-start justify-between gap-2.5">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`px-1.5 py-0.5 text-[10px] font-extrabold uppercase border rounded-xs ${badgeClass}`}
                    >
                      {item.badgeLabel}
                    </span>
                    <span className="text-xs font-bold text-charcoal">
                      {item.actionLabel}
                    </span>
                  </div>
                  <p className="text-[11px] text-mid-grey truncate flex items-center gap-1.5">
                    <span className="font-extrabold text-navy">{item.taskCode}</span>
                    <span>·</span>
                    <span className="truncate font-medium text-dark-grey">
                      {item.customerName}
                    </span>
                    {item.taskDeleted && (
                      <span className="px-1 py-0.5 text-[9px] font-bold uppercase bg-danger/10 text-danger rounded-xs flex-shrink-0">
                        Papelera
                      </span>
                    )}
                  </p>
                </div>

                <div className="flex items-center gap-1.5 flex-shrink-0 text-right pt-0.5">
                  <span className="text-[11px] font-medium text-mid-grey tabular-nums">
                    {dateStr}
                  </span>
                  {canNavigate && (
                    <ExternalLink
                      size={13}
                      className="text-navy/60 group-hover:text-magenta transition-colors"
                    />
                  )}
                </div>
              </div>
            );

            return (
              <li key={item.id}>
                {canNavigate ? (
                  <Link
                    href={`/tasks/${item.taskId}`}
                    onClick={onNavigateTask}
                    className="group block px-3 py-2.5 hover:bg-off-white/80 transition-colors"
                  >
                    {innerContent}
                  </Link>
                ) : (
                  <div className="px-3 py-2.5 opacity-70 cursor-not-allowed">
                    {innerContent}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
