'use client';

import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Building2,
  ClipboardList,
  Clock,
  Eraser,
  FileText,
  History,
  Loader2,
  MessageSquareText,
  Package,
  PlusCircle,
  Printer,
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
  globalSearchLocalCache,
  type GlobalSearchResults,
} from '@/lib/data-service';
import {
  buildSnippetAroundMatch,
  detectTaskMatchContext,
  orderSearchGroupsByRelevance,
  scoreCustomerSearchRelevance,
  scoreEquipmentSearchRelevance,
  scorePartCatalogSearchRelevance,
  scoreProfileSearchRelevance,
  scoreTaskSearchRelevance,
  tokenizeSearchQuery,
  type GlobalSearchGroupKey,
} from '@/lib/search-helpers';
import {
  DEPARTMENT_META,
  getEffectiveDepartmentScope,
  getUserRoleDisplayLabel,
  resolveDepartment,
} from '@/lib/departments';
import { getInstallationVocabulary } from '@/lib/task-type-labels';
import { useAppCache } from '@/store/app-cache';
import {
  EQUIPMENT_STATUS_META,
  resolveTaskType,
  TASK_STATUS_META,
  TASK_TYPE_META,
  type AttachmentKind,
} from '@/types/database';

type SearchGroup = GlobalSearchGroupKey;

const BASE_GROUPS: SearchGroup[] = [
  'Partes',
  'Parque / Reparaciones',
  'Clientes',
  'Productos / Servicios',
  'Notas y Chat',
  'Documentos',
  'Usuarios',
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
  highlightAmberBadge?: boolean;
  isDeleted?: boolean;
  score: number;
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
  const isAdmin = profile?.role === 'admin';
  const isCoord = profile?.role === 'admin' || profile?.role === 'coordinator';
  const showDepartmentBadge = isAdmin && effectiveScope === 'all';
  const canSeeEquipments = isAdmin
    ? effectiveScope !== 'project'
    : resolveDepartment(profile?.department) === 'tech';
  const instVocab = getInstallationVocabulary(effectiveScope);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const requestSeqRef = useRef(0);

  const [query, setQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState<SearchGroup | 'all'>('all');
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<GlobalSearchResults>(EMPTY_GLOBAL_SEARCH_RESULTS);
  const [activeIndex, setActiveIndex] = useState(0);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => readRecentSearches());

  const availableGroups = useMemo<SearchGroup[]>(
    () =>
      BASE_GROUPS.filter((g) => {
        if (g === 'Parque / Reparaciones' && !canSeeEquipments) return false;
        if (g === 'Usuarios' && !isCoord) return false;
        return true;
      }),
    [canSeeEquipments, isCoord]
  );

  useEffect(() => {
    if (isOpen) {
      const t = setTimeout(() => {
        inputRef.current?.focus();
        setRecentSearches(readRecentSearches());
      }, 20);
      return () => clearTimeout(t);
    }
    const resetT = setTimeout(() => {
      requestSeqRef.current += 1;
      setQuery('');
      setGroupFilter('all');
      setIncludeDeleted(false);
      setResults(EMPTY_GLOBAL_SEARCH_RESULTS);
      setActiveIndex(0);
      setLoading(false);
    }, 0);
    return () => clearTimeout(resetT);
  }, [isOpen]);

  // Motor híbrido: muestra resultados locales de caché al instante (sin parpadeos)
  // y completa en segundo plano notas/chat/documentos desde Supabase con control de secuencia.
  useEffect(() => {
    if (!isOpen || !profile) return;
    const trimmed = query.trim();
    requestSeqRef.current += 1;
    const seq = requestSeqRef.current;

    if (trimmed.length < 2) {
      const t = setTimeout(() => {
        if (seq !== requestSeqRef.current) return;
        setResults(EMPTY_GLOBAL_SEARCH_RESULTS);
        setLoading(false);
        setActiveIndex(0);
      }, 0);
      return () => clearTimeout(t);
    }

    const localInstantTimer = setTimeout(() => {
      if (seq !== requestSeqRef.current) return;
      const cachedRes = globalSearchLocalCache(trimmed, profile, {
        includeDeleted,
        departmentScope: effectiveScope,
      });
      setResults((prev) => ({
        ...cachedRes,
        notes: prev.notes.length > 0 ? prev.notes : [],
        attachments: prev.attachments.length > 0 ? prev.attachments : [],
      }));
      setActiveIndex(0);
      setLoading(true);
    }, 0);

    const remoteTimer = setTimeout(() => {
      void globalSearch(trimmed, profile, {
        includeDeleted,
        departmentScope: effectiveScope,
      })
        .then((res) => {
          if (seq !== requestSeqRef.current) return;
          setResults(res);
          setActiveIndex((prev) => (prev > 0 ? 0 : prev));
        })
        .catch(() => {
          // Mantener resultados locales ya pintados si falla la red
        })
        .finally(() => {
          if (seq === requestSeqRef.current) {
            setLoading(false);
          }
        });
    }, 160);

    return () => {
      clearTimeout(localInstantTimer);
      clearTimeout(remoteTimer);
    };
  }, [query, includeDeleted, isOpen, profile, effectiveScope]);

  const { orderedGroups, orderedEntries, groupCounts } = useMemo(() => {
    const rawEntries: SearchEntry[] = [];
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
      rawEntries.push({
        key: `task-${t.id}`,
        href: `/tasks/${t.id}`,
        group: 'Partes',
        title: `${t.code} · ${t.customer?.name || 'Cliente'}`,
        subtitle: [
          t.equipment_ref,
          t.equipment_sn ? `S/N ${t.equipment_sn}` : null,
          t.site_city,
          t.problem_desc,
        ]
          .filter(Boolean)
          .join(' · '),
        contextLabel: matchCtx?.label,
        contextSnippet: matchCtx?.snippet,
        secondaryBadge: showDepartmentBadge
          ? [deptLabel, typeLabel].filter(Boolean).join(' · ')
          : typeLabel,
        badge: t.deleted_at ? 'Papelera' : TASK_STATUS_META[t.status]?.label,
        isDeleted: Boolean(t.deleted_at),
        score: scoreTaskSearchRelevance(t, trimmedQ),
      });
    }

    for (const eq of results.equipments) {
      const { score, zeroMatchLabel } = scoreEquipmentSearchRelevance(eq, trimmedQ);
      rawEntries.push({
        key: `eq-${eq.id}`,
        href: `/equipment?selected=${encodeURIComponent(eq.id)}`,
        group: 'Parque / Reparaciones',
        title: `${eq.model} · S/N ${eq.serial_number}`,
        subtitle:
          [
            eq.customer?.name || 'Sin cliente asignado',
            eq.customer?.city,
            eq.location,
            eq.notes,
          ]
            .filter(Boolean)
            .join(' · ') || 'Ficha de equipo en Parque / Reparaciones',
        secondaryBadge: zeroMatchLabel,
        highlightAmberBadge: Boolean(zeroMatchLabel),
        badge: EQUIPMENT_STATUS_META[eq.status]?.label || 'Activo',
        score,
      });
    }

    for (const c of results.customers) {
      rawEntries.push({
        key: `cust-${c.id}`,
        href: `/customers?selected=${encodeURIComponent(c.id)}`,
        group: 'Clientes',
        title: c.name,
        subtitle:
          [c.tax_id, c.city, c.address, c.contact_name, c.contact_phone]
            .filter(Boolean)
            .join(' · ') || 'Sin detalles',
        badge: c.is_active ? 'Activo' : 'Inactivo',
        score: scoreCustomerSearchRelevance(c, trimmedQ),
      });
    }

    for (const part of results.parts) {
      const priceTxt =
        part.unit_cost !== null && part.unit_cost !== undefined
          ? `${Number(part.unit_cost).toFixed(2)} €`
          : null;
      const deptLabel = DEPARTMENT_META[resolveDepartment(part.department)].label;
      rawEntries.push({
        key: `part-${part.id}`,
        href: `/parts?q=${encodeURIComponent(part.ref || part.name)}`,
        group: 'Productos / Servicios',
        title: part.name,
        subtitle:
          [part.ref ? `Ref: ${part.ref}` : null, part.category, priceTxt, part.notes]
            .filter(Boolean)
            .join(' · ') || 'Producto / servicio del catálogo',
        secondaryBadge: showDepartmentBadge ? deptLabel : undefined,
        badge: part.is_active ? 'Activo' : 'Inactivo',
        score: scorePartCatalogSearchRelevance(part, trimmedQ),
      });
    }

    for (const note of results.notes) {
      rawEntries.push({
        key: `note-${note.source}-${note.id}`,
        href: `/tasks/${note.task_id}`,
        group: 'Notas y Chat',
        title: `${note.task_code} · ${note.customer_name}`,
        subtitle: `${note.author_name}: ${buildSnippetAroundMatch(note.text, trimmedQ, 110)}`,
        badge: note.source === 'note' ? 'Nota técnica' : 'Chat interno',
        score: 210,
      });
    }

    for (const att of results.attachments) {
      rawEntries.push({
        key: `att-${att.id}`,
        href: `/tasks/${att.task_id}`,
        group: 'Documentos',
        title: att.file_name,
        subtitle: [att.task_code, att.customer_name, att.caption].filter(Boolean).join(' · '),
        badge: ATTACHMENT_KIND_LABELS[att.attachment_kind] || 'Adjunto',
        score: 190,
      });
    }

    for (const p of results.profiles) {
      rawEntries.push({
        key: `prof-${p.id}`,
        href: `/users`,
        group: 'Usuarios',
        title: p.full_name,
        subtitle: [p.email, p.phone].filter(Boolean).join(' · '),
        badge: getUserRoleDisplayLabel(p),
        score: scoreProfileSearchRelevance(p, trimmedQ),
      });
    }

    const counts: Record<SearchGroup, number> = {
      Partes: 0,
      'Parque / Reparaciones': 0,
      Clientes: 0,
      'Productos / Servicios': 0,
      'Notas y Chat': 0,
      Documentos: 0,
      Usuarios: 0,
    };
    const topScoreByGroup: Partial<Record<SearchGroup, number>> = {};

    for (const item of rawEntries) {
      counts[item.group] += 1;
      const prevMax = topScoreByGroup[item.group] ?? 0;
      if (item.score > prevMax) {
        topScoreByGroup[item.group] = item.score;
      }
    }

    const sortedGroups = orderSearchGroupsByRelevance(availableGroups, topScoreByGroup);

    // Ordenar entradas siguiendo exactamente el orden visual de los grupos por relevancia
    const byGroup = new Map<SearchGroup, SearchEntry[]>();
    for (const item of rawEntries) {
      const bucket = byGroup.get(item.group) || [];
      bucket.push(item);
      byGroup.set(item.group, bucket);
    }
    const flattened: SearchEntry[] = [];
    for (const grp of sortedGroups) {
      const list = byGroup.get(grp);
      if (list && list.length > 0) flattened.push(...list);
    }

    return {
      orderedGroups: sortedGroups,
      orderedEntries: flattened,
      groupCounts: counts,
    };
  }, [results, query, showDepartmentBadge, availableGroups]);

  const effectiveGroupFilter: SearchGroup | 'all' =
    groupFilter !== 'all' && !availableGroups.includes(groupFilter)
      ? 'all'
      : groupFilter;

  const visibleEntries = useMemo(
    () =>
      effectiveGroupFilter === 'all'
        ? orderedEntries
        : orderedEntries.filter((item) => item.group === effectiveGroupFilter),
    [orderedEntries, effectiveGroupFilter]
  );

  useEffect(() => {
    if (!isOpen || visibleEntries.length === 0) return;
    itemRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, isOpen, visibleEntries.length]);

  const highlightRegex = useMemo(() => buildHighlightRegex(query), [query]);

  if (!isOpen) return null;

  const saveRecentTerm = (term: string) => {
    const clean = term.trim();
    if (clean.length < 2) return;
    const next = [
      clean,
      ...recentSearches.filter((x) => x.toLowerCase() !== clean.toLowerCase()),
    ].slice(0, MAX_RECENT_SEARCHES);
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

  const groupsToRender =
    effectiveGroupFilter === 'all' ? orderedGroups : [effectiveGroupFilter];
  const hasQuery = query.trim().length >= 2;

  const quickShortcuts = [
    { label: 'Nueva tarea / parte', href: '/tasks/new', icon: PlusCircle },
    { label: instVocab.plural, href: '/installations', icon: Wrench },
    ...(canSeeEquipments
      ? [{ label: 'Parque / Reparaciones', href: '/equipment', icon: Printer }]
      : []),
    { label: 'Clientes', href: '/customers', icon: Building2 },
    { label: 'Productos / Servicios', href: '/parts', icon: Package },
  ];

  const getGroupIcon = (group: SearchGroup) => {
    switch (group) {
      case 'Partes':
        return ClipboardList;
      case 'Parque / Reparaciones':
        return Printer;
      case 'Productos / Servicios':
        return Package;
      case 'Clientes':
        return Building2;
      case 'Notas y Chat':
        return MessageSquareText;
      case 'Documentos':
        return FileText;
      case 'Usuarios':
        return User;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-charcoal/70 backdrop-blur-xs flex items-start justify-center p-2.5 sm:p-4 sm:pt-14"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Búsqueda global"
    >
      <div
        className="w-full max-w-2xl bg-white border border-border rounded-lg shadow-elevated overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Campo de búsqueda */}
        <div className="flex items-center gap-2.5 px-3.5 sm:px-4 py-3 border-b border-border bg-off-white/60">
          {loading ? (
            <Loader2 size={19} className="text-magenta animate-spin flex-shrink-0" />
          ) : (
            <Search size={19} className="text-navy flex-shrink-0" />
          )}
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Buscar partes, parque (S/N), clientes, albarán CRM o productos..."
            className="w-full bg-transparent text-sm text-charcoal placeholder:text-mid-grey focus:outline-none"
          />
          {query.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setActiveIndex(0);
                inputRef.current?.focus();
              }}
              className="px-2 py-1 text-[11px] font-bold text-mid-grey hover:text-navy bg-white border border-border rounded-xs flex items-center gap-1 flex-shrink-0"
              aria-label="Limpiar texto de búsqueda"
              title="Limpiar texto"
            >
              <Eraser size={12} />
              <span className="hidden sm:inline">Limpiar</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-mid-grey hover:text-charcoal flex-shrink-0"
            aria-label="Cerrar búsqueda"
          >
            <X size={18} />
          </button>
        </div>

        {/* Barra de filtros por categoría (1 fila deslizable en móvil, ordenada por relevancia) */}
        <div className="px-3 py-2 border-b border-border bg-off-white/40 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="flex flex-nowrap sm:flex-wrap items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 sm:pb-0">
            <button
              type="button"
              onClick={() => {
                setGroupFilter('all');
                setActiveIndex(0);
              }}
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap flex-shrink-0 transition-colors ${
                effectiveGroupFilter === 'all'
                  ? 'bg-navy text-white'
                  : 'bg-white text-dark-grey border border-border hover:border-navy/40'
              }`}
            >
              Todos {hasQuery ? `(${orderedEntries.length})` : ''}
            </button>
            {orderedGroups.map((grp) => {
              const count = groupCounts[grp];
              if (hasQuery && count === 0 && effectiveGroupFilter !== grp) return null;
              return (
                <button
                  key={grp}
                  type="button"
                  onClick={() => {
                    setGroupFilter(grp);
                    setActiveIndex(0);
                  }}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap flex-shrink-0 transition-colors ${
                    effectiveGroupFilter === grp
                      ? 'bg-navy text-white'
                      : 'bg-white text-dark-grey border border-border hover:border-navy/40'
                  }`}
                >
                  {grp} {hasQuery ? `(${count})` : ''}
                </button>
              );
            })}
          </div>

          <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-dark-grey cursor-pointer select-none flex-shrink-0">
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
                Escribe al menos 2 caracteres para buscar en partes, parque de equipos (modelo o S/N),
                clientes, albaranes CRM, productos / servicios, notas y documentos.
              </p>
            </div>
          ) : !loading && visibleEntries.length === 0 ? (
            <div className="p-8 text-center text-sm text-mid-grey space-y-1">
              <p>
                No hay resultados para &ldquo;{query.trim()}&rdquo;
                {effectiveGroupFilter !== 'all' ? ` en ${effectiveGroupFilter}` : ''}.
              </p>
              {!includeDeleted && (
                <p className="text-xs text-mid-grey/80">
                  Prueba con menos palabras o marca <strong>Incluir papelera</strong>.
                </p>
              )}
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
                          ref={(el) => {
                            itemRefs.current[idx] = el;
                          }}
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
                                    : item.highlightAmberBadge
                                    ? 'bg-amber-100 text-amber-900 border border-amber-300'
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

        {/* Footer */}
        <div className="px-4 py-2 bg-off-white/80 border-t border-border text-[11px] text-mid-grey flex items-center justify-between gap-2">
          <span>
            {hasQuery
              ? loading
                ? `${visibleEntries.length} resultado${visibleEntries.length === 1 ? '' : 's'} (ampliando notas y adjuntos...)`
                : `${visibleEntries.length} resultado${visibleEntries.length === 1 ? '' : 's'}`
              : '↑↓ Navegar · Enter Abrir · Esc Cerrar'}
          </span>
          <span className="hidden sm:inline font-semibold">Atajo: Ctrl+K</span>
        </div>
      </div>
    </div>
  );
}
