'use client';

import { useMemo, useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  History,
  Search,
  X,
} from 'lucide-react';
import {
  buildProfileNameLookup,
  filterTaskAuditEvents,
  formatTaskAuditEvent,
  type AuditCategory,
  type AuditTone,
} from '@/lib/task-audit';
import type { Profile, Task, TaskHistoryItem } from '@/types/database';

function getDotClass(tone: AuditTone): string {
  switch (tone) {
    case 'danger':
      return 'bg-danger';
    case 'success':
      return 'bg-emerald-600';
    case 'warning':
      return 'bg-amber-500';
    case 'magenta':
      return 'bg-magenta';
    case 'navy':
    default:
      return 'bg-navy';
  }
}

function getBadgeClass(tone: AuditTone): string {
  switch (tone) {
    case 'danger':
      return 'bg-danger/10 text-danger border-danger/30';
    case 'success':
      return 'bg-emerald-100 text-emerald-800 border-emerald-300';
    case 'warning':
      return 'bg-amber-100 text-amber-800 border-amber-300';
    case 'magenta':
      return 'bg-magenta/10 text-magenta border-magenta/30';
    case 'navy':
    default:
      return 'bg-navy/10 text-navy border-navy/25';
  }
}

export function TaskHistorySection({
  history,
  task,
  profiles = [],
}: {
  history: TaskHistoryItem[];
  task?: Task | null;
  profiles?: Profile[];
}) {
  const [expanded, setExpanded] = useState(false);
  const [category, setCategory] = useState<AuditCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [includeNotes, setIncludeNotes] = useState(true);

  const profileLookup = useMemo(
    () => buildProfileNameLookup(profiles, task, history),
    [profiles, task, history]
  );

  const orderedHistory = useMemo(
    () =>
      [...history].sort((a, b) =>
        (b.created_at || '').localeCompare(a.created_at || '')
      ),
    [history]
  );

  const hasTechnicalNotes = useMemo(
    () => orderedHistory.some((item) => item.event_type === 'note_added'),
    [orderedHistory]
  );

  const categoryCounts = useMemo(() => {
    const counts: Record<AuditCategory, number> = {
      all: 0,
      status_assignment: 0,
      edits: 0,
      notes_attachments: 0,
      signature_links: 0,
      trash: 0,
    };
    for (const item of orderedHistory) {
      if (!includeNotes && item.event_type === 'note_added') continue;
      counts.all += 1;
      const formatted = formatTaskAuditEvent(item, profileLookup);
      counts[formatted.category] += 1;
    }
    return counts;
  }, [orderedHistory, includeNotes, profileLookup]);

  const filteredHistory = useMemo(
    () =>
      filterTaskAuditEvents(orderedHistory, {
        category,
        search: searchQuery,
        includeNotes,
        profileLookup,
      }),
    [orderedHistory, category, searchQuery, includeNotes, profileLookup]
  );

  const latest = orderedHistory[0];
  const latestFormatted = useMemo(
    () => (latest ? formatTaskAuditEvent(latest, profileLookup) : null),
    [latest, profileLookup]
  );

  const categoryTabs: Array<{ id: AuditCategory; label: string }> = [
    { id: 'all', label: 'Todos' },
    { id: 'status_assignment', label: 'Estados y asignación' },
    { id: 'edits', label: 'Ediciones' },
    { id: 'notes_attachments', label: 'Notas y adjuntos' },
    { id: 'signature_links', label: 'Firma y enlaces' },
    { id: 'trash', label: 'Papelera' },
  ];

  return (
    <section
      aria-labelledby="task-history-heading"
      className="bg-white rounded-md shadow-card p-4 sm:p-5 border border-border/60 space-y-3"
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
      >
        <div className="min-w-0 flex-1">
          <h2
            id="task-history-heading"
            className="text-sm font-bold text-navy uppercase tracking-wider flex items-center gap-2"
          >
            <History size={16} className="text-magenta flex-shrink-0" /> Historial de Auditoría (
            {orderedHistory.length})
          </h2>
          {!expanded && latest && latestFormatted && (
            <p className="text-xs text-mid-grey mt-1 truncate">
              Último:{' '}
              <strong className="text-charcoal">
                {latest.actor?.full_name || 'Sistema'}
                {latest.actor?.role === 'admin'
                  ? ' (Admin)'
                  : latest.actor?.role === 'coordinator'
                  ? ' (Coord.)'
                  : ''}
              </strong>{' '}
              — {latestFormatted.summary} ·{' '}
              {new Date(latest.created_at).toLocaleString('es-ES', {
                dateStyle: 'short',
                timeStyle: 'short',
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
        <div className="space-y-3 pt-1">
          {orderedHistory.length === 0 ? (
            <p className="text-xs text-mid-grey italic py-2">
              Sin eventos de auditoría registrados en este parte todavía.
            </p>
          ) : (
            <>
              {/* Barra de filtros por categoría (scroll horizontal cómodo en Smartphone) */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {categoryTabs.map((tab) => {
                  const count = categoryCounts[tab.id];
                  if (tab.id !== 'all' && count === 0) return null;
                  const active = category === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setCategory(tab.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap border transition-colors cursor-pointer ${
                        active
                          ? 'bg-navy text-white border-navy'
                          : 'bg-off-white text-dark-grey border-border hover:bg-white'
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold leading-none ${
                          active ? 'bg-white text-navy' : 'bg-white text-mid-grey'
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Buscador + ocultar/mostrar notas técnicas */}
              {(orderedHistory.length > 4 || hasTechnicalNotes) && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  {orderedHistory.length > 4 ? (
                    <div className="relative flex-1 min-w-0">
                      <Search
                        size={14}
                        className="absolute left-2.5 top-1/2 -translate-y-1/2 text-mid-grey pointer-events-none"
                      />
                      <input
                        type="search"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Filtrar auditoría por usuario, campo o detalle..."
                        className="w-full pl-8 pr-7 py-1.5 bg-off-white border border-border rounded-xs text-xs text-charcoal focus:outline-none focus:border-navy focus:bg-white"
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          onClick={() => setSearchQuery('')}
                          aria-label="Limpiar filtro"
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-mid-grey hover:text-charcoal"
                        >
                          <X size={13} />
                        </button>
                      )}
                    </div>
                  ) : (
                    <div />
                  )}

                  {hasTechnicalNotes && (
                    <button
                      type="button"
                      onClick={() => setIncludeNotes((prev) => !prev)}
                      className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 border rounded-xs text-[11px] font-semibold transition-colors cursor-pointer flex-shrink-0 ${
                        includeNotes
                          ? 'bg-off-white border-border text-dark-grey hover:bg-white'
                          : 'bg-navy/10 border-navy/25 text-navy'
                      }`}
                    >
                      {includeNotes ? <EyeOff size={13} /> : <Eye size={13} />}
                      {includeNotes ? 'Ocultar notas técnicas' : 'Mostrar notas técnicas'}
                    </button>
                  )}
                </div>
              )}

              {filteredHistory.length === 0 ? (
                <div className="p-4 bg-off-white border border-border rounded-xs text-center space-y-2">
                  <p className="text-xs text-dark-grey">
                    Ningún registro coincide con los filtros aplicados.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setCategory('all');
                      setSearchQuery('');
                      setIncludeNotes(true);
                    }}
                    className="text-xs font-bold text-navy hover:text-magenta cursor-pointer"
                  >
                    Restablecer filtros
                  </button>
                </div>
              ) : (
                <div className="relative pl-5 border-l-2 border-navy/20 space-y-4 pt-1">
                  {filteredHistory.map((item) => {
                    const formatted = formatTaskAuditEvent(item, profileLookup);
                    const dotClass = getDotClass(formatted.tone);
                    const badgeClass = getBadgeClass(formatted.tone);

                    return (
                      <div key={item.id} className="relative min-w-0" data-testid="audit-history-item">
                        <span
                          className={`absolute -left-[25px] top-1 w-3 h-3 rounded-full ${dotClass} border-2 border-white`}
                        />
                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-2">
                          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                            <span className="text-xs font-bold text-charcoal">
                              {item.actor?.full_name || 'Sistema'}
                            </span>
                            {item.actor?.role === 'admin' && (
                              <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 bg-magenta/10 text-magenta border border-magenta/25 rounded-xs">
                                Admin
                              </span>
                            )}
                            {item.actor?.role === 'coordinator' && (
                              <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 bg-petrol/10 text-petrol border border-petrol/25 rounded-xs">
                                Coord.
                              </span>
                            )}
                            <span
                              className={`text-[10px] font-bold uppercase px-1.5 py-0.5 border rounded-xs ${badgeClass}`}
                            >
                              {formatted.badgeLabel}
                            </span>
                          </div>
                          <span className="text-[11px] font-medium text-mid-grey flex-shrink-0">
                            {new Date(item.created_at).toLocaleString('es-ES', {
                              dateStyle: 'short',
                              timeStyle: 'medium',
                            })}
                          </span>
                        </div>

                        <p
                          className={`text-xs mt-1 leading-relaxed break-words ${
                            formatted.isRemoval
                              ? 'text-danger font-semibold'
                              : formatted.tone === 'success'
                              ? 'text-emerald-800 font-semibold'
                              : 'text-dark-grey'
                          }`}
                        >
                          {formatted.summary}
                        </p>

                        {formatted.diff && (
                          <div className="mt-1.5 inline-flex flex-wrap items-center gap-1.5 bg-off-white border border-border/80 rounded-xs px-2 py-1 text-[11px] max-w-full">
                            <span className="text-mid-grey line-through break-all">
                              {formatted.diff.from || '—'}
                            </span>
                            <ArrowRight size={11} className="text-navy flex-shrink-0" />
                            <span className="font-bold text-navy break-all">
                              {formatted.diff.to || '—'}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
