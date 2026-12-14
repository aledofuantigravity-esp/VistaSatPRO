'use client';

import { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, History } from 'lucide-react';
import {
  getTaskStatusLabel,
  TASK_PRIORITY_META,
  type TaskHistoryItem,
  type TaskPriority,
} from '@/types/database';

function isRemovalAuditEvent(item: TaskHistoryItem): boolean {
  if (item.event_type === 'deleted') return true;
  if (item.event_type !== 'field_updated') return false;
  if (item.new_value === null && item.old_value !== null) return true;
  return /^(Nota técnica eliminada|Resolución eliminada|Pieza eliminada|Fotografía eliminada|Nº de albarán CRM eliminado|Cotejo de mercancía eliminado)/i.test(
    item.note || ''
  );
}

export function TaskHistorySection({ history }: { history: TaskHistoryItem[] }) {
  const [expanded, setExpanded] = useState(false);

  const orderedHistory = useMemo(
    () =>
      [...history].sort((a, b) =>
        (b.created_at || '').localeCompare(a.created_at || '')
      ),
    [history]
  );

  const latest = orderedHistory[0];

  return (
    <section
      aria-labelledby="task-history-heading"
      className="bg-white rounded-md shadow-card p-5 border border-border/60 space-y-3"
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="w-full flex items-center justify-between gap-3 text-left"
      >
        <div className="min-w-0">
          <h2
            id="task-history-heading"
            className="text-sm font-bold text-navy uppercase tracking-wider flex items-center gap-2"
          >
            <History size={16} className="text-magenta flex-shrink-0" /> Historial de Auditoría (
            {orderedHistory.length})
          </h2>
          {!expanded && latest && (
            <p className="text-xs text-mid-grey mt-1 truncate">
              Último registro:{' '}
              <strong className="text-charcoal">
                {latest.actor?.full_name || 'Sistema'}
                {latest.actor?.role === 'admin' ? ' (Admin)' : ''}
              </strong>{' '}
              ·{' '}
              {new Date(latest.created_at).toLocaleString('es-ES', {
                dateStyle: 'short',
                timeStyle: 'medium',
              })}
            </p>
          )}
        </div>
        <span className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-navy bg-off-white border border-border rounded-xs flex-shrink-0">
          {expanded ? (
            <>
              Ocultar <ChevronUp size={14} />
            </>
          ) : (
            <>
              Ver detalle <ChevronDown size={14} />
            </>
          )}
        </span>
      </button>

      {expanded && (
        <div className="relative pl-5 border-l-2 border-navy/20 space-y-4 pt-2">
          {orderedHistory.map((item) => {
            const isDeletedEv = isRemovalAuditEvent(item);
            const isRestoredEv = item.event_type === 'restored';
            const isCreatedEv = item.event_type === 'created';
            const isFieldEv = !isDeletedEv && item.event_type === 'field_updated';
            const dotClass = isDeletedEv
              ? 'bg-danger'
              : isRestoredEv
              ? 'bg-emerald-600'
              : isFieldEv
              ? 'bg-amber-500'
              : 'bg-navy';

            return (
              <div key={item.id} className="relative" data-testid="audit-history-item">
                <span
                  className={`absolute -left-[25px] top-1 w-3 h-3 rounded-full ${dotClass} border-2 border-white`}
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-bold text-charcoal">
                      {item.actor?.full_name || 'Sistema'}
                    </span>
                    {item.actor?.role === 'admin' && (
                      <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 bg-magenta/10 text-magenta border border-magenta/25 rounded-xs">
                        Admin
                      </span>
                    )}
                    {isDeletedEv && (
                      <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 bg-danger/10 text-danger border border-danger/30">
                        Eliminado
                      </span>
                    )}
                    {isRestoredEv && (
                      <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 bg-emerald-100 text-emerald-800 border border-emerald-300">
                        Restaurado
                      </span>
                    )}
                    {isFieldEv && (
                      <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 bg-amber-100 text-amber-800 border border-amber-300">
                        Modificado
                      </span>
                    )}
                    {isCreatedEv && (
                      <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 bg-navy/10 text-navy border border-navy/25">
                        Creado
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] font-medium text-mid-grey">
                    {new Date(item.created_at).toLocaleString('es-ES', {
                      dateStyle: 'short',
                      timeStyle: 'medium',
                    })}
                  </span>
                </div>
                <p
                  className={`text-xs mt-0.5 leading-relaxed break-words ${
                    isDeletedEv
                      ? 'text-danger font-semibold'
                      : isRestoredEv
                      ? 'text-emerald-800 font-semibold'
                      : 'text-dark-grey'
                  }`}
                >
                  {item.note ? (
                    item.note
                  ) : item.event_type === 'status_changed' ? (
                    <>
                      Estado: <strong>{getTaskStatusLabel(item.old_value)}</strong> →{' '}
                      <strong className="text-navy">
                        {getTaskStatusLabel(item.new_value)}
                      </strong>
                    </>
                  ) : item.event_type === 'priority_changed' ? (
                    <>
                      Prioridad:{' '}
                      <strong>
                        {TASK_PRIORITY_META[item.old_value as TaskPriority]?.label ||
                          item.old_value}
                      </strong>{' '}
                      →{' '}
                      <strong className="text-navy">
                        {TASK_PRIORITY_META[item.new_value as TaskPriority]?.label ||
                          item.new_value}
                      </strong>
                    </>
                  ) : (
                    `${item.event_type}: ${item.old_value ? `${item.old_value} → ` : ''}${
                      item.new_value || ''
                    }`
                  )}
                </p>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
