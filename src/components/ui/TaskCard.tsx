'use client';

import { memo, useEffect, useRef } from 'react';
import Link from 'next/link';
import { Calendar, Camera, ChevronDown, Clock, MapPin, Phone, Wrench, ChevronRight } from 'lucide-react';
import { PriorityBadge, StatusBadge, TaskTypeBadge } from './Badge';
import { UserAvatar } from './UserAvatar';
import { prefetchTaskDetail } from '@/lib/data-service';
import {
  formatRelativeAge,
  getTaskInactivityDays,
  isTaskStale,
} from '@/lib/dashboard-helpers';
import { DEPARTMENT_META, resolveDepartment } from '@/lib/departments';
import {
  formatInstallationDatesSummary,
  getEffectiveInstallationScheduledDates,
  getEffectiveInstallationSuggestedDates,
} from '@/lib/installation-dates';
import {
  formatInstallationProductsSummary,
  getEffectiveInstallationProducts,
} from '@/lib/installation-products';
import { getSlaStatus } from '@/lib/sla';
import type { TaskListTab } from '@/lib/task-list-helpers';
import {
  normalizeTaskStatus,
  resolveTaskType,
  TASK_STATUS_META,
  type Task,
} from '@/types/database';

interface TaskCardProps {
  task: Task;
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: () => void;
  dateContext?: TaskListTab;
  compactMobile?: boolean;
  showDepartment?: boolean;
  onQuickStatus?: (task: Task) => void;
  footer?: React.ReactNode;
}

export const TaskCard = memo(function TaskCard({
  task,
  selectable = false,
  selected = false,
  onToggleSelect,
  dateContext = 'open',
  compactMobile = false,
  showDepartment = false,
  onQuickStatus,
  footer,
}: TaskCardProps) {
  const prefetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (prefetchTimerRef.current) {
        clearTimeout(prefetchTimerRef.current);
      }
    };
  }, []);

  const schedulePrefetch = () => {
    if (prefetchTimerRef.current) clearTimeout(prefetchTimerRef.current);
    prefetchTimerRef.current = setTimeout(() => {
      prefetchTaskDetail(task.id);
    }, 260);
  };

  const triggerImmediatePrefetch = () => {
    cancelPrefetch();
    prefetchTaskDetail(task.id);
  };

  const cancelPrefetch = () => {
    if (prefetchTimerRef.current) {
      clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = null;
    }
  };

  const statusColor = TASK_STATUS_META[normalizeTaskStatus(task.status)]?.borderHex || '#002169';
  const address = [task.site_address || task.customer?.address, task.site_city || task.customer?.city]
    .filter(Boolean)
    .join(', ');
  const phone = task.site_contact_phone || task.customer?.contact_phone;
  const mapsUrl = address
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`
    : null;
  const sla = getSlaStatus(task);
  const staleTask = dateContext === 'open' && isTaskStale(task);
  const inactivityDays = staleTask ? getTaskInactivityDays(task) : 0;
  const taskType = resolveTaskType(task);
  const deptMeta = showDepartment
    ? DEPARTMENT_META[resolveDepartment(task.department)]
    : null;

  const formatShortDate = (iso?: string | null) => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit' });
  };

  const contextDateBadge =
    dateContext === 'closed'
      ? `Cerrado ${formatShortDate(task.completed_at || task.updated_at || task.created_at)}`
      : dateContext === 'cancelled'
      ? `Cancelado ${formatShortDate(task.updated_at || task.created_at)}`
      : dateContext === 'trash'
      ? `Eliminado ${formatShortDate(task.deleted_at || task.updated_at || task.created_at)}`
      : `${formatRelativeAge(task.created_at)} · ${formatShortDate(task.created_at)}`;

  return (
    <div
      data-testid="task-card"
      onMouseEnter={schedulePrefetch}
      onMouseLeave={cancelPrefetch}
      onFocus={schedulePrefetch}
      onPointerDown={triggerImmediatePrefetch}
      onTouchStart={triggerImmediatePrefetch}
      className={`bg-white shadow-card border overflow-hidden transition-all active:scale-[0.99] ${
        compactMobile ? 'rounded-md sm:rounded-[6px]' : 'rounded-[6px]'
      } ${
        selected ? 'border-magenta ring-2 ring-magenta/40' : 'border-border hover:border-navy/40'
      }`}
      style={{ borderLeftWidth: '5px', borderLeftColor: statusColor }}
    >
      <div className={compactMobile ? 'p-3 sm:p-4' : 'p-4'}>
        <div className="flex items-start justify-between gap-2 mb-2.5">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            {selectable && (
              <label
                className="inline-flex items-center justify-center w-6 h-6 mt-0.5 flex-shrink-0 bg-off-white border border-border rounded-xs cursor-pointer hover:border-navy"
                title={`Seleccionar ${task.code}`}
              >
                <input
                  type="checkbox"
                  checked={selected}
                  onChange={() => onToggleSelect?.()}
                  aria-label={`Seleccionar parte ${task.code}`}
                  className="accent-magenta w-4 h-4 cursor-pointer"
                />
              </label>
            )}

            <Link href={`/tasks/${task.id}`} className="min-w-0 flex-1 block">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-extrabold tracking-wider text-navy uppercase tabular-nums">
                  {task.code}
                </span>
                {deptMeta && (
                  <span
                    className={`px-1.5 py-0.5 text-[10px] font-extrabold uppercase border rounded-xs ${deptMeta.badgeClass}`}
                  >
                    {deptMeta.label}
                  </span>
                )}
                <TaskTypeBadge taskType={taskType} department={task.department} />
                {sla && (
                  <span
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-extrabold uppercase rounded-xs tabular-nums ${sla.badgeClass}`}
                  >
                    <Clock size={10} /> {sla.shortLabel}
                  </span>
                )}
                {(task.attachment_count ?? 0) > 0 && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold bg-off-white text-mid-grey border border-border rounded-xs tabular-nums">
                    <Camera size={10} /> {task.attachment_count}
                  </span>
                )}
              </div>
              <h3 className="text-base font-semibold text-navy-dark leading-snug mt-1 break-words">
                {task.customer?.name || 'Cliente'}
              </h3>
            </Link>
          </div>

          <Link
            href={`/tasks/${task.id}`}
            className="flex-shrink-0"
            data-testid="task-card-priority"
          >
            <PriorityBadge priority={task.priority} />
          </Link>
        </div>

        <Link href={`/tasks/${task.id}`} className="block">
          {taskType === 'installation' &&
            (() => {
              const schedDates = getEffectiveInstallationScheduledDates(task);
              const suggDates = getEffectiveInstallationSuggestedDates(task);
              if (schedDates.length > 0) {
                return (
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-petrol mb-1">
                    <Calendar size={13} className="flex-shrink-0" />
                    <span>
                      Acordada:{' '}
                      {formatInstallationDatesSummary(
                        schedDates,
                        'short',
                        task.scheduled_time
                      )}
                    </span>
                  </div>
                );
              }
              if (suggDates.length > 0) {
                return (
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-navy/80 mb-1">
                    <Calendar size={13} className="flex-shrink-0 text-magenta" />
                    <span>
                      Sugerida:{' '}
                      {formatInstallationDatesSummary(
                        suggDates,
                        'short',
                        task.scheduled_time
                      )}
                    </span>
                  </div>
                );
              }
              return null;
            })()}

          {(() => {
            if (taskType === 'installation' || taskType === 'project_incident') {
              const instSummary = formatInstallationProductsSummary(
                getEffectiveInstallationProducts(task)
              );
              if (!instSummary) return null;
              return (
                <div className="flex items-center gap-1.5 text-xs font-semibold text-petrol mb-1.5">
                  <Wrench size={13} className="flex-shrink-0" />
                  <span className="truncate">{instSummary}</span>
                </div>
              );
            }
            if (!task.equipment_ref) return null;
            return (
              <div className="flex items-center gap-1.5 text-xs font-semibold text-petrol mb-1.5">
                <Wrench size={13} className="flex-shrink-0" />
                <span className="truncate">
                  {task.equipment_ref}
                  {taskType === 'cxc_incident' && task.equipment_sn
                    ? ` · S/N ${task.equipment_sn}`
                    : ''}
                </span>
              </div>
            );
          })()}

          {task.problem_desc?.trim() && (
            <p
              className={`${
                compactMobile ? 'hidden sm:block ' : ''
              }text-sm text-dark-grey line-clamp-2 mb-3 leading-snug`}
            >
              {task.problem_desc}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-border">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              {onQuickStatus && dateContext !== 'trash' ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onQuickStatus(task);
                  }}
                  title="Cambiar estado rápidamente"
                  aria-label={`Cambiar estado del parte ${task.code}`}
                  className="inline-flex items-center gap-1 rounded-sm hover:ring-2 hover:ring-navy/20 active:scale-95 transition-all cursor-pointer"
                >
                  <StatusBadge status={task.status} />
                  <ChevronDown size={12} className="text-navy -ml-0.5" />
                </button>
              ) : (
                <StatusBadge status={task.status} />
              )}
              <span className="text-[11px] font-semibold text-mid-grey truncate tabular-nums">
                {contextDateBadge}
              </span>
              {staleTask && (
                <span
                  title={`Sin actividad registrada desde hace ${inactivityDays} días laborables (L–V)`}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold bg-amber-50 border border-amber-300 text-amber-800 rounded-xs tabular-nums"
                >
                  <Clock size={10} /> Sin mov. · {inactivityDays}d
                </span>
              )}
            </div>

            <div
              className={`${
                compactMobile ? 'hidden sm:flex' : 'flex'
              } items-center gap-2.5 text-xs text-mid-grey`}
            >
              <span className="inline-flex items-center gap-1.5">
                <UserAvatar
                  name={task.assignee?.full_name}
                  unassigned={!task.assignee}
                  size="xs"
                />
                <span className="truncate max-w-[140px]">
                  {task.assignee ? task.assignee.full_name : 'Sin asignar'}
                </span>
              </span>
              <ChevronRight size={16} className="text-navy" />
            </div>
          </div>
        </Link>

        {compactMobile && (mapsUrl || phone) && (
          <div className="sm:hidden flex items-center justify-between gap-2 mt-2 pt-1.5 border-t border-border/40 text-[11px] text-mid-grey">
            <span className="inline-flex items-center gap-1.5 truncate">
              <UserAvatar
                name={task.assignee?.full_name}
                unassigned={!task.assignee}
                size="xs"
              />
              <span className="truncate">
                {task.assignee ? task.assignee.full_name : 'Sin asignar'}
              </span>
            </span>
            <div className="flex items-center gap-1.5 flex-shrink-0">
              {mapsUrl && (
                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Abrir Maps"
                  title="Abrir Maps"
                  className="w-8 h-8 rounded-full bg-off-white border border-border text-magenta flex items-center justify-center hover:bg-navy/5"
                >
                  <MapPin size={14} />
                </a>
              )}
              {phone && (
                <a
                  href={`tel:${phone.replace(/\s+/g, '')}`}
                  aria-label="Llamar por teléfono"
                  title="Llamar por teléfono"
                  className="w-8 h-8 rounded-full bg-off-white border border-border text-petrol flex items-center justify-center hover:bg-navy/5"
                >
                  <Phone size={14} />
                </a>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Acciones rápidas en campo (1 toque) */}
      {(mapsUrl || phone) && (
        <div
          className={`${
            compactMobile ? 'hidden sm:grid' : 'grid'
          } grid-cols-2 border-t border-border/70 bg-off-white/70 divide-x divide-border/70`}
        >
          {mapsUrl ? (
            <a
              href={mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-1.5 py-2.5 px-3 text-xs font-bold text-navy hover:bg-navy/5 min-h-[44px]"
            >
              <MapPin size={14} className="text-magenta" />
              <span className="truncate">Abrir Maps</span>
            </a>
          ) : (
            <span />
          )}
          {phone ? (
            <a
              href={`tel:${phone.replace(/\s+/g, '')}`}
              className="flex items-center justify-center gap-1.5 py-2.5 px-3 text-xs font-bold text-navy hover:bg-navy/5 min-h-[44px]"
            >
              <Phone size={14} className="text-petrol" />
              <span className="truncate">Llamar</span>
            </a>
          ) : (
            <span />
          )}
        </div>
      )}

      {footer}
    </div>
  );
});
