'use client';

import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Building2,
  ClipboardList,
  Clock,
  FileText,
  History,
  Loader2,
  MessageSquareText,
  Package,
  PlusCircle,
  Search,
  Trash2,
  User,
  Wrench,
  X,
} from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import {
  EMPTY_GLOBAL_SEARCH_RESULTS,
  globalSearch,
  type GlobalSearchResults,
} from '@/lib/data-service';
import {
  buildSnippetAroundMatch,
  detectTaskMatchContext,
  tokenizeSearchQuery,
} from '@/lib/search-helpers';
import {
  DEPARTMENT_META,
  getEffectiveDepartmentScope,
  getUserRoleDisplayLabel,
  resolveDepartment,
} from '@/lib/departments';
import { useAppCache } from '@/store/app-cache';
import {
  resolveTaskType,
  TASK_STATUS_META,
  TASK_TYPE_META,
  type AttachmentKind,
} from '@/types/database';

type SearchGroup =
  | 'Partes'
  | 'Productos / Servicios'
  | 'Clientes'
  | 'Notas y Chat'
  | 'Documentos'
  | 'Equipo';

const ALL_GROUPS: SearchGroup[] = [
  'Partes',
  'Productos / Servicios',
  'Clientes',
  'Notas y Chat',
  'Documentos',
  'Equipo',
];

const ATTACHMENT_KIND_LABELS: Record<AttachmentKind, string> = {
  photo: 'Foto',
  installation_order: 'Pedido inst.',
  physical_work_order: 'Parte físico',
  interest_document: 'Doc. interés',
};

const RECENT_SEARCHES_KEY = 'vistasat_recent_searches';
const MAX_RECENT_SEARCHES = 5;

interface SearchEntry {
  key: string;
  href: string;
  group: SearchGroup;
  title: string;
  subtitle: string;
  contextLabel?: string;
  contextSnippet?: string;
  badge?: string;
  secondaryBadge?: string;
  isDeleted?: boolean;
}

function readRecentSearches(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.trim().length >= 2)
      .slice(0, MAX_RECENT_SEARCHES);
  } catch {
    return [];
  }
}

function persistRecentSearches(items: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      RECENT_SEARCHES_KEY,
      JSON.stringify(items.slice(0, MAX_RECENT_SEARCHES))
    );
  } catch {
    // Ignorar errores de cuota en modo privado
  }
}

const ACCENT_GROUPS: Record<string, string> = {
  a: '[aáàäâ]',
  e: '[eéèëê]',
  i: '[iíìïî]',
  o: '[oóòöô]',
  u: '[uúùüû]',
  n: '[nñ]',
  c: '[cç]',
};

function buildHighlightRegex(query: string): RegExp | null {
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0) return null;
  const patterns = tokens.map((tok) =>
    tok
      .split('')
      .map((ch) => ACCENT_GROUPS[ch] || ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('')
  );
  try {
    return new RegExp(`(${patterns.join('|')})`, 'gi');
  } catch {
    return null;
  }
}

function HighlightText({
  text,
  regex,
  isSelected,
}: {
  text: string;
  regex: RegExp | null;
  isSelected: boolean;
}) {
  if (!regex || !text) return <>{text}</>;
  const parts = text.split(regex);
  if (parts.length === 1) return <>{text}</>;

  return (
    <>
      {parts.map((part, idx) =>
        idx % 2 === 1 ? (
          <mark
            key={`${idx}-${part}`}
            className={`px-0.5 rounded-xs ${
              isSelected
                ? 'bg-magenta text-white font-bold'
                : 'bg-amber-200/80 text-charcoal font-bold'
            }`}
          >
            {part}
          </mark>
        ) : (
          <Fragment key={`${idx}-${part}`}>{part}</Fragment>
        )
      )}
    </>
  );
}

export function GlobalSearch({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const { profile } = useAuth();
  const router = useRouter();
  const adminDepartmentScope = useAppCache((s) => s.adminDepartmentScope);
  const effectiveScope = getEffectiveDepartmentScope(profile, adminDepartmentScope);
  const showDepartmentBadge = profile?.role === 'admin' && effectiveScope === 'all';
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [query, setQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState<SearchGroup | 'all'>('all');
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<GlobalSearchResults>(EMPTY_GLOBAL_SEARCH_RESULTS);
  const [activeIndex, setActiveIndex] = useState(0);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => readRecentSearches());

  useEffect(() => {
    if (isOpen) {
      const t = setTimeout(() => {
        inputRef.current?.focus();
        setRecentSearches(readRecentSearches());
      }, 20);
      return () => clearTimeout(t);
    }
    const resetT = setTimeout(() => {
      setQuery('');
      setGroupFilter('all');
      setIncludeDeleted(false);
      setResults(EMPTY_GLOBAL_SEARCH_RESULTS);
      setActiveIndex(0);
    }, 0);
    return () => clearTimeout(resetT);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !profile) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      const t = setTimeout(() => {
        setResults(EMPTY_GLOBAL_SEARCH_RESULTS);
        setLoading(false);
      }, 0);
      return () => clearTimeout(t);
    }

    let cancelled = false;
    const startT = setTimeout(() => {
      setLoading(true);
      void globalSearch(trimmed, profile, {
        includeDeleted,
        departmentScope: effectiveScope,
      })
        .then((res) => {
          if (!cancelled) {
            setResults(res);
            setActiveIndex(0);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setResults(EMPTY_GLOBAL_SEARCH_RESULTS);
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(startT);
    };
  }, [query, includeDeleted, isOpen, profile, effectiveScope]);

  const entries = useMemo<SearchEntry[]>(() => {
    const list: SearchEntry[] = [];
    const trimmedQ = query.trim();

    for (const t of results.tasks) {
      const tType = resolveTaskType(t);
      const matchCtx = detectTaskMatchContext(t, trimmedQ);
      const dept = resolveDepartment(t.department);
      const deptLabel = DEPARTMENT_META[dept].label;
      const typeLabel =
        tType === 'installation' && dept === 'project'
          ? 'Montaje'
          : TASK_TYPE_META[tType]?.shortLabel;
      list.push({
        key: `task-${t.id}`,
        href: `/tasks/${t.id}`,
        group: 'Partes',
        title: `${t.code} · ${t.customer?.name || 'Cliente'}`,
        subtitle: [t.equipment_ref, t.site_city, t.problem_desc].filter(Boolean).join(' · '),
        contextLabel: matchCtx?.label,
        contextSnippet: matchCtx?.snippet,
        secondaryBadge: showDepartmentBadge
          ? [deptLabel, typeLabel].filter(Boolean).join(' · ')
          : typeLabel,
        badge: t.deleted_at ? 'Papelera' : TASK_STATUS_META[t.status]?.label,
        isDeleted: Boolean(t.deleted_at),
      });
    }

    for (const part of results.parts) {
      const priceTxt =
        part.unit_cost !== null && part.unit_cost !== undefined
          ? `${Number(part.unit_cost).toFixed(2)} €`
          : null;
      const deptLabel = DEPARTMENT_META[resolveDepartment(part.department)].label;
      list.push({
        key: `part-${part.id}`,
        href: `/parts?q=${encodeURIComponent(part.ref || part.name)}`,
        group: 'Productos / Servicios',
        title: part.name,
        subtitle: [part.ref ? `Ref: ${part.ref}` : null, part.category, priceTxt, part.notes]
          .filter(Boolean)
          .join(' · ') || 'Producto / servicio del catálogo',
        secondaryBadge: showDepartmentBadge ? deptLabel : undefined,
        badge: part.is_active ? 'Activo' : 'Inactivo',
      });
    }

    for (const c of results.customers) {
      list.push({
        key: `cust-${c.id}`,
        href: `/customers?selected=${encodeURIComponent(c.id)}`,
        group: 'Clientes',
        title: c.name,
        subtitle:
          [c.tax_id, c.city, c.address, c.contact_name, c.contact_phone]
            .filter(Boolean)
            .join(' · ') || 'Sin detalles',
        badge: c.is_active ? 'Activo' : 'Inactivo',
      });
    }

    for (const note of results.notes) {
      list.push({
        key: `note-${note.source}-${note.id}`,
        href: `/tasks/${note.task_id}`,
        group: 'Notas y Chat',
        title: `${note.task_code} · ${note.customer_name}`,
        subtitle: `${note.author_name}: ${buildSnippetAroundMatch(note.text, trimmedQ, 110)}`,
        badge: note.source === 'note' ? 'Nota técnica' : 'Chat interno',
      });
    }

    for (const att of results.attachments) {
      list.push({
        key: `att-${att.id}`,
        href: `/tasks/${att.task_id}`,
        group: 'Documentos',
        title: att.file_name,
        subtitle: [att.task_code, att.customer_name, att.caption].filter(Boolean).join(' · '),
        badge: ATTACHMENT_KIND_LABELS[att.attachment_kind] || 'Adjunto',
      });
    }

    for (const p of results.profiles) {
      list.push({
        key: `prof-${p.id}`,
        href: `/users`,
        group: 'Equipo',
        title: p.full_name,
        subtitle: [p.email, p.phone].filter(Boolean).join(' · '),
        badge: getUserRoleDisplayLabel(p),
      });
    }

    return list;
  }, [results, query, showDepartmentBadge]);

  const groupCounts = useMemo(() => {
    const counts: Record<SearchGroup, number> = {
      Partes: 0,
      'Productos / Servicios': 0,
      Clientes: 0,
      'Notas y Chat': 0,
      Documentos: 0,
      Equipo: 0,
    };
    for (const item of entries) {
      counts[item.group] += 1;
    }
    return counts;
  }, [entries]);

  const visibleEntries = useMemo(
    () =>
      groupFilter === 'all' ? entries : entries.filter((item) => item.group === groupFilter),
    [entries, groupFilter]
  );

  const highlightRegex = useMemo(() => buildHighlightRegex(query), [query]);

  if (!isOpen) return null;

  const saveRecentTerm = (term: string) => {
    const clean = term.trim();
    if (clean.length < 2) return;
    const next = [clean, ...recentSearches.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(
      0,
      MAX_RECENT_SEARCHES
    );
    setRecentSearches(next);
    persistRecentSearches(next);
  };

  const clearRecentTerms = () => {
    setRecentSearches([]);
    persistRecentSearches([]);
  };

  const navigateTo = (href: string, termToSave?: string) => {
    if (termToSave) saveRecentTerm(termToSave);
    onClose();
    router.push(href);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (visibleEntries.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % visibleEntries.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + visibleEntries.length) % visibleEntries.length);
    } else if (e.key === 'Enter' && visibleEntries[activeIndex]) {
      e.preventDefault();
      navigateTo(visibleEntries[activeIndex].href, query);
    }
  };

  const groupsToRender = groupFilter === 'all' ? ALL_GROUPS : [groupFilter];
  const hasQuery = query.trim().length >= 2;

  const quickShortcuts = [
    { label: 'Nueva tarea / parte', href: '/tasks/new', icon: PlusCircle },
    { label: 'Instalaciones', href: '/installations', icon: Wrench },
    { label: 'Productos / Servicios', href: '/parts', icon: Package },
    { label: 'Clientes', href: '/customers', icon: Building2 },
  ];

  const getGroupIcon = (group: SearchGroup) => {
    switch (group) {
      case 'Partes':
        return ClipboardList;
      case 'Productos / Servicios':
        return Package;
      case 'Clientes':
        return Building2;
      case 'Notas y Chat':
        return MessageSquareText;
      case 'Documentos':
        return FileText;
      case 'Equipo':
        return User;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-charcoal/70 backdrop-blur-xs flex items-start justify-center p-3 sm:pt-14"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Búsqueda global"
    >
      <div
        className="w-full max-w-2xl bg-white border border-border rounded-lg shadow-elevated overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Input */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-border bg-off-white/60">
          {loading ? (
            <Loader2 size={19} className="text-magenta animate-spin flex-shrink-0" />
          ) : (
            <Search size={19} className="text-navy flex-shrink-0" />
          )}
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Buscar partes, clientes, albarán CRM, S/N, productos / servicios, notas o documentos..."
            className="w-full bg-transparent text-sm text-charcoal placeholder:text-mid-grey focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-mid-grey hover:text-charcoal"
            aria-label="Cerrar búsqueda"
          >
            <X size={18} />
          </button>
        </div>

        {/* Barra de filtros por categoría e inclusión de papelera */}
        <div className="px-3 py-2 border-b border-border bg-off-white/40 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setGroupFilter('all');
                setActiveIndex(0);
              }}
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-colors ${
                groupFilter === 'all'
                  ? 'bg-navy text-white'
                  : 'bg-white text-dark-grey border border-border hover:border-navy/40'
              }`}
            >
              Todos {hasQuery ? `(${entries.length})` : ''}
            </button>
            {ALL_GROUPS.map((grp) => {
              const count = groupCounts[grp];
              if (hasQuery && count === 0 && groupFilter !== grp) return null;
              return (
                <button
                  key={grp}
                  type="button"
                  onClick={() => {
                    setGroupFilter(grp);
                    setActiveIndex(0);
                  }}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-colors ${
                    groupFilter === grp
                      ? 'bg-navy text-white'
                      : 'bg-white text-dark-grey border border-border hover:border-navy/40'
                  }`}
                >
                  {grp} {hasQuery ? `(${count})` : ''}
                </button>
              );
            })}
          </div>

          <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-dark-grey cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeDeleted}
              onChange={(e) => setIncludeDeleted(e.target.checked)}
              className="accent-magenta w-3.5 h-3.5"
            />
            <Trash2 size={12} className="text-mid-grey" />
            Incluir papelera
          </label>
        </div>

        {/* Resultados o Estado Inicial */}
        <div className="max-h-[62dvh] overflow-y-auto divide-y divide-border/60">
          {!hasQuery ? (
            <div className="p-4 space-y-4">
              {recentSearches.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-mid-grey flex items-center gap-1.5">
                      <History size={12} className="text-magenta" /> Búsquedas recientes
                    </span>
                    <button
                      type="button"
                      onClick={clearRecentTerms}
                      className="text-[11px] font-semibold text-mid-grey hover:text-danger"
                    >
                      Limpiar
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {recentSearches.map((term) => (
                      <button
                        key={term}
                        type="button"
                        onClick={() => {
                          setQuery(term);
                          inputRef.current?.focus();
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-off-white hover:bg-navy/10 border border-border rounded-full text-xs font-semibold text-charcoal"
                      >
                        <Clock size={11} className="text-mid-grey" />
                        {term}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-mid-grey">
                  Accesos rápidos
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {quickShortcuts.map((item) => {
                    const ShortcutIcon = item.icon;
                    return (
                      <button
                        key={item.href}
                        type="button"
                        onClick={() => navigateTo(item.href)}
                        className="flex items-center gap-2.5 px-3 py-2 text-left bg-off-white/80 hover:bg-navy hover:text-white border border-border rounded-sm text-xs font-bold text-charcoal transition-colors"
                      >
                        <ShortcutIcon size={15} className="text-magenta flex-shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <p className="text-center text-[11px] text-mid-grey pt-1">
                Escribe al menos 2 caracteres para buscar en partes, albaranes CRM, productos / servicios,
                notas técnicas, chat, documentos y clientes.
              </p>
            </div>
          ) : !loading && visibleEntries.length === 0 ? (
            <div className="p-8 text-center text-sm text-mid-grey">
              No hay resultados para &ldquo;{query.trim()}&rdquo;
              {groupFilter !== 'all' ? ` en ${groupFilter}` : ''}.
            </div>
          ) : (
            groupsToRender.map((group) => {
              const groupItems = visibleEntries.filter((e) => e.group === group);
              if (groupItems.length === 0) return null;
              const Icon = getGroupIcon(group);
              return (
                <div key={group} className="p-2">
                  <div className="px-3 py-1.5 text-[11px] font-extrabold uppercase tracking-wider text-mid-grey flex items-center gap-1.5">
                    <Icon size={13} className="text-magenta" /> {group} ({groupItems.length})
                  </div>
                  <div className="space-y-1">
                    {groupItems.map((item) => {
                      const idx = visibleEntries.findIndex((e) => e.key === item.key);
                      const isSelected = idx === activeIndex;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => navigateTo(item.href, query)}
                          className={`w-full text-left px-3 py-2.5 rounded-sm flex items-center justify-between gap-3 transition-colors ${
                            isSelected
                              ? 'bg-navy text-white'
                              : 'hover:bg-off-white text-charcoal'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-bold truncate">
                              <HighlightText
                                text={item.title}
                                regex={highlightRegex}
                                isSelected={isSelected}
                              />
                            </p>
                            {item.subtitle && (
                              <p
                                className={`text-xs truncate mt-0.5 ${
                                  isSelected ? 'text-white/80' : 'text-mid-grey'
                                }`}
                              >
                                <HighlightText
                                  text={item.subtitle}
                                  regex={highlightRegex}
                                  isSelected={isSelected}
                                />
                              </p>
                            )}
                            {item.contextLabel && item.contextSnippet && (
                              <p
                                className={`text-[11px] truncate mt-0.5 ${
                                  isSelected ? 'text-amber-200' : 'text-navy font-medium'
                                }`}
                              >
                                <span className="font-bold">{item.contextLabel}:</span>{' '}
                                <HighlightText
                                  text={item.contextSnippet}
                                  regex={highlightRegex}
                                  isSelected={isSelected}
                                />
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 flex-shrink-0">
                            {item.secondaryBadge && (
                              <span
                                className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded-sm ${
                                  isSelected
                                    ? 'bg-white/15 text-white'
                                    : 'bg-navy/10 text-navy'
                                }`}
                              >
                                {item.secondaryBadge}
                              </span>
                            )}
                            {item.badge && (
                              <span
                                className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-sm ${
                                  item.isDeleted && !isSelected
                                    ? 'bg-danger/10 text-danger border border-danger/30'
                                    : isSelected
                                    ? 'bg-white/20 text-white'
                                    : 'bg-off-white text-dark-grey border border-border'
                                }`}
                              >
                                {item.badge}
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer atajos */}
        <div className="px-4 py-2 bg-off-white/80 border-t border-border text-[11px] text-mid-grey flex items-center justify-between">
          <span>↑↓ Navegar · Enter Abrir · Esc Cerrar</span>
          <span className="hidden sm:inline font-semibold">Atajo: Ctrl+K</span>
        </div>
      </div>
    </div>
  );
}
