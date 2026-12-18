'use client';

import { Suspense, useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowUpDown,
  Building2,
  ClipboardList,
  Clock,
  ExternalLink,
  FileText,
  Package,
  PackagePlus,
  Paperclip,
  Printer,
  RotateCcw,
  Search,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { TaskTypeBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/hooks/useAuth';
import { DEPARTMENT_META } from '@/lib/departments';
import { listProfiles } from '@/lib/data-service';
import {
  filterAndSortUnifiedTrash,
  getTrashExpirationInfo,
  TRASH_ENTITY_META,
  TRASH_RETENTION_DAYS,
  type TrashEntityType,
  type UnifiedTrashItem,
} from '@/lib/trash-purge';
import { useAppCache } from '@/store/app-cache';

const ALL_ENTITY_TYPES: TrashEntityType[] = [
  'task',
  'customer',
  'equipment',
  'shipment',
  'part',
  'user',
  'attachment',
  'note',
];

function EntityIcon({ type, size = 14 }: { type: TrashEntityType; size?: number }) {
  switch (type) {
    case 'task':
      return <ClipboardList size={size} />;
    case 'customer':
      return <Building2 size={size} />;
    case 'equipment':
      return <Printer size={size} />;
    case 'shipment':
      return <PackagePlus size={size} />;
    case 'part':
      return <Package size={size} />;
    case 'user':
      return <User size={size} />;
    case 'attachment':
      return <Paperclip size={size} />;
    case 'note':
      return <FileText size={size} />;
  }
}

export default function UnifiedTrashPage() {
  return (
    <Suspense
      fallback={
        <div className="p-4 sm:p-6">
          <div className="h-32 bg-white rounded-md animate-pulse shadow-card" />
        </div>
      }
    >
      <UnifiedTrashContent />
    </Suspense>
  );
}

function UnifiedTrashContent() {
  const { profile } = useAuth();
  const searchParams = useSearchParams();
  const adminDepartmentScope = useAppCache((s) => s.adminDepartmentScope);

  const initialTypeParam = searchParams.get('type');
  const initialTypeFilter: TrashEntityType | 'all' =
    initialTypeParam === 'tasks' || initialTypeParam === 'task'
      ? 'task'
      : ALL_ENTITY_TYPES.includes(initialTypeParam as TrashEntityType)
      ? (initialTypeParam as TrashEntityType)
      : 'all';

  const [items, setItems] = useState<UnifiedTrashItem[]>([]);
  const [countsByType, setCountsByType] = useState<Record<TrashEntityType, number>>({
    task: 0,
    customer: 0,
    equipment: 0,
    shipment: 0,
    part: 0,
    user: 0,
    attachment: 0,
    note: 0,
  });
  const [expiredCount, setExpiredCount] = useState(0);
  const [migrationPending, setMigrationPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);

  const [typeFilter, setTypeFilter] = useState<TrashEntityType | 'all'>(initialTypeFilter);
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [sortOption, setSortOption] = useState<'newest_deleted' | 'expiring_soon'>('newest_deleted');

  const [restoringKey, setRestoringKey] = useState<string | null>(null);
  const [purgingExpired, setPurgingExpired] = useState(false);
  const [confirmPurgeExpiredOpen, setConfirmPurgeExpiredOpen] = useState(false);
  const [singlePurgeTarget, setSinglePurgeTarget] = useState<UnifiedTrashItem | null>(null);
  const [purgingSingle, setPurgingSingle] = useState(false);

  const isAdmin = profile?.role === 'admin';
  const isCoord = profile?.role === 'admin' || profile?.role === 'coordinator';

  const visibleFilterTypes = useMemo(() => {
    return ALL_ENTITY_TYPES.filter((type) => {
      if (type === 'user' && !isAdmin) return false;
      if (
        (type === 'equipment' || type === 'shipment') &&
        profile?.role !== 'admin' &&
        profile?.department === 'project'
      ) {
        return false;
      }
      return true;
    });
  }, [isAdmin, profile?.department, profile?.role]);

  const loadTrash = useCallback(
    async (silent = false) => {
      if (!profile) return;
      if (!silent) setLoading(true);
      setErrorMsg(null);
      try {
        const query = isAdmin ? `?scope=${encodeURIComponent(adminDepartmentScope)}` : '';
        const res = await fetch(`/api/trash${query}`, { cache: 'no-store' });
        const data = (await res.json()) as {
          items?: UnifiedTrashItem[];
          countsByType?: Record<TrashEntityType, number>;
          expiredCount?: number;
          migrationPending?: boolean;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'No se pudo cargar la papelera.');
        }
        setItems(data.items || []);
        if (data.countsByType) setCountsByType(data.countsByType);
        setExpiredCount(data.expiredCount || 0);
        setMigrationPending(Boolean(data.migrationPending));
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : 'Error al cargar la Papelera General.'
        );
      } finally {
        setLoading(false);
      }
    },
    [adminDepartmentScope, isAdmin, profile]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadTrash(false);
    }, 0);
    return () => clearTimeout(timer);
  }, [loadTrash]);

  const invalidateEntityCache = async (
    entityType: TrashEntityType,
    parentTaskId?: string | null
  ) => {
    const cache = useAppCache.getState();
    switch (entityType) {
      case 'task':
        cache.invalidateTasks();
        break;
      case 'customer':
        cache.invalidateCustomers();
        cache.invalidateTasks();
        break;
      case 'equipment':
      case 'shipment':
        cache.invalidateEquipments();
        break;
      case 'part':
        cache.invalidatePartsCatalog();
        break;
      case 'user':
        await listProfiles({ force: true }).catch(() => undefined);
        break;
      case 'attachment':
      case 'note':
        if (parentTaskId) cache.invalidateTaskDetail(parentTaskId);
        cache.invalidateTasks();
        break;
    }
  };

  const handleRestore = async (item: UnifiedTrashItem) => {
    const key = `${item.entityType}:${item.id}`;
    setRestoringKey(key);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/trash/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entityType: item.entityType, id: item.id }),
      });
      const data = (await res.json()) as { label?: string; error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo restaurar el elemento.');
      }

      await invalidateEntityCache(item.entityType, item.parentTaskId);
      setFeedbackBanner(
        `${data.label || item.title} restaurado correctamente y disponible de nuevo en su sección.`
      );
      setTimeout(() => setFeedbackBanner(null), 5000);
      await loadTrash(true);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo restaurar el elemento.'
      );
    } finally {
      setRestoringKey(null);
    }
  };

  const handlePurgeExpired = async () => {
    setPurgingExpired(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/admin/trash/purge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          department:
            adminDepartmentScope === 'tech' || adminDepartmentScope === 'project'
              ? adminDepartmentScope
              : 'all',
        }),
      });
      const data = (await res.json()) as {
        purgedCount?: number;
        archivedCustomers?: number;
        freedFormatted?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo completar la purga.');
      }
      setConfirmPurgeExpiredOpen(false);
      const purged = data.purgedCount ?? 0;
      const archived = data.archivedCustomers ?? 0;
      const parts: string[] = [];
      if (purged > 0) parts.push(`${purged} elemento(s) eliminados definitivamente`);
      if (archived > 0) {
        parts.push(`${archived} cliente(s) archivados para conservar partes históricos`);
      }
      setFeedbackBanner(
        parts.length > 0
          ? `${parts.join(' · ')} (${data.freedFormatted || '0 B'} liberados en Storage).`
          : `No había elementos con más de ${TRASH_RETENTION_DAYS} días pendientes de purga.`
      );
      setTimeout(() => setFeedbackBanner(null), 6000);
      await loadTrash(true);
    } catch (err) {
      setConfirmPurgeExpiredOpen(false);
      setErrorMsg(err instanceof Error ? err.message : 'Error al purgar la papelera.');
    } finally {
      setPurgingExpired(false);
    }
  };

  const handlePurgeSingle = async () => {
    if (!singlePurgeTarget) return;
    setPurgingSingle(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/admin/trash/purge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'single',
          entityType: singlePurgeTarget.entityType,
          id: singlePurgeTarget.id,
        }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo eliminar definitivamente el elemento.');
      }
      setSinglePurgeTarget(null);
      setFeedbackBanner(data.message || 'Elemento eliminado definitivamente.');
      setTimeout(() => setFeedbackBanner(null), 5000);
      await loadTrash(true);
    } catch (err) {
      setSinglePurgeTarget(null);
      setErrorMsg(err instanceof Error ? err.message : 'Error al purgar el elemento.');
    } finally {
      setPurgingSingle(false);
    }
  };

  const filteredItems = useMemo(
    () =>
      filterAndSortUnifiedTrash(items, {
        typeFilter,
        search: deferredSearch,
        sort: sortOption,
      }),
    [items, typeFilter, deferredSearch, sortOption]
  );

  if (!profile) return null;

  const scopeDescription =
    profile.role === 'admin'
      ? 'Como Administrador ves todos los elementos borrados de la aplicación (partes, clientes, parque, envíos de consumibles, productos, usuarios, adjuntos y notas).'
      : profile.role === 'coordinator'
      ? `Como Coordinador de ${DEPARTMENT_META[profile.department === 'project' ? 'project' : 'tech'].shortLabel} ves únicamente los elementos eliminados de tu departamento.`
      : 'Ves únicamente los elementos que has eliminado tú mismo y puedes recuperarlos durante 30 días.';

  return (
    <div className="p-4 sm:p-6 space-y-4">
      {feedbackBanner && (
        <div
          role="status"
          className="p-3 bg-navy text-white text-xs font-bold border-l-4 border-magenta shadow-card flex items-center justify-between gap-3"
        >
          <span>{feedbackBanner}</span>
          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            className="text-white/80 hover:text-white cursor-pointer"
            aria-label="Cerrar aviso"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="p-3 bg-danger/10 border-l-4 border-danger text-xs text-danger font-semibold flex items-center justify-between gap-3"
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-danger/80 hover:text-danger cursor-pointer"
            aria-label="Cerrar error"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {migrationPending && (
        <div className="p-3 bg-amber-50 border-l-4 border-amber-500 text-xs text-amber-950">
          Falta ejecutar la migración SQL <strong>0039_unified_trash_system.sql</strong> en
          Supabase para habilitar la papelera en clientes, parque, catálogo, usuarios, adjuntos y
          notas. Por ahora se muestran únicamente los partes eliminados.
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-charcoal flex items-center gap-2">
            <Trash2 size={22} className="text-danger" /> Papelera General
          </h1>
          <p className="text-xs text-mid-grey mt-0.5 tabular-nums">
            {filteredItems.length} de {items.length} elementos en papelera · Retención automática de{' '}
            {TRASH_RETENTION_DAYS} días
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void loadTrash(false)}
            disabled={loading}
          >
            <RotateCcw size={14} className={loading ? 'animate-spin' : ''} /> Actualizar
          </Button>
          {isAdmin && expiredCount > 0 && (
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={() => setConfirmPurgeExpiredOpen(true)}
            >
              <Trash2 size={14} /> Purgar vencidos ({expiredCount})
            </Button>
          )}
        </div>
      </div>

      {/* Banner informativo de retención y alcance por rol */}
      <div className="p-3.5 bg-danger/5 border border-danger/25 border-l-4 border-l-danger text-xs text-charcoal flex items-start gap-2.5">
        <AlertTriangle size={16} className="text-danger flex-shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p>
            <strong>Retención de {TRASH_RETENTION_DAYS} días naturales:</strong> Todos los
            elementos eliminados permanecen recuperables aquí durante un mes. Pasado ese plazo, se
            eliminan automáticamente de forma definitiva junto con sus adjuntos y firmas de Storage
            (los clientes con historial de partes se archivan de forma segura para no perder sus
            partes antiguos).
          </p>
          <p className="text-[11px] text-dark-grey">{scopeDescription}</p>
        </div>
      </div>

      {/* Filtros por categoría + buscador + orden */}
      <div className="bg-white rounded-md shadow-card border border-border/60 p-3 space-y-3">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setTypeFilter('all')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-sm text-xs font-bold border whitespace-nowrap transition-colors cursor-pointer ${
              typeFilter === 'all'
                ? 'bg-navy text-white border-navy'
                : 'bg-off-white text-dark-grey border-border hover:border-navy'
            }`}
          >
            <span>Todos</span>
            <span className="tabular-nums opacity-85">({items.length})</span>
          </button>
          {visibleFilterTypes.map((type) => {
            const meta = TRASH_ENTITY_META[type];
            const count = countsByType[type] || 0;
            const active = typeFilter === type;
            return (
              <button
                key={type}
                type="button"
                onClick={() => setTypeFilter(type)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-sm text-xs font-bold border whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-magenta text-white border-magenta'
                    : 'bg-off-white text-dark-grey border-border hover:border-navy'
                }`}
              >
                <EntityIcon type={type} size={13} />
                <span>{meta.pluralLabel}</span>
                <span className="tabular-nums opacity-85">({count})</span>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div className="relative sm:col-span-2">
            <Search
              size={16}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-mid-grey"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por nombre, código de parte, S/N, motivo o usuario..."
              className="w-full pl-9 pr-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
            />
          </div>
          <div className="relative">
            <ArrowUpDown
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-mid-grey pointer-events-none"
            />
            <select
              value={sortOption}
              onChange={(e) =>
                setSortOption(e.target.value as 'newest_deleted' | 'expiring_soon')
              }
              aria-label="Ordenar elementos de la papelera"
              className="w-full pl-8 pr-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
            >
              <option value="newest_deleted">Eliminación más reciente</option>
              <option value="expiring_soon">Caducan antes primero</option>
            </select>
          </div>
        </div>
      </div>

      {/* Lista de elementos */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-36 bg-white rounded-md animate-pulse shadow-card" />
          ))}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="bg-white rounded-md p-10 text-center shadow-card border border-border/60">
          <Trash2 size={32} className="mx-auto text-mid-grey mb-2 opacity-60" />
          <p className="font-bold text-charcoal text-sm">La papelera está vacía</p>
          <p className="text-xs text-mid-grey mt-1">
            {search.trim() || typeFilter !== 'all'
              ? 'No hay elementos eliminados que coincidan con los filtros actuales.'
              : 'Aquí aparecerán durante 30 días los elementos eliminados para que puedas restaurarlos.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
          {filteredItems.map((item) => {
            const meta = TRASH_ENTITY_META[item.entityType];
            const exp = getTrashExpirationInfo(item.deletedAt);
            const itemKey = `${item.entityType}:${item.id}`;
            const isRestoring = restoringKey === itemKey;
            const deptMeta = item.department ? DEPARTMENT_META[item.department] : null;

            return (
              <div
                key={itemKey}
                className="bg-white rounded-md shadow-card border border-border/70 flex flex-col justify-between overflow-hidden"
              >
                <div className="p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-xs text-[10px] font-bold uppercase tracking-wide border ${meta.badgeClass}`}
                      >
                        <EntityIcon type={item.entityType} size={11} />
                        {meta.label}
                      </span>
                      {item.entityType === 'task' && item.taskType && (
                        <TaskTypeBadge
                          taskType={item.taskType}
                          department={item.department ?? undefined}
                        />
                      )}
                      {isCoord && deptMeta && (
                        <span
                          className={`px-1.5 py-0.5 rounded-xs text-[10px] font-bold uppercase ${deptMeta.badgeClass}`}
                        >
                          {deptMeta.shortLabel}
                        </span>
                      )}
                      {item.entityType === 'customer' && item.hasHistoricalTasks && (
                        <span className="px-1.5 py-0.5 rounded-xs text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                          Con partes históricos
                        </span>
                      )}
                    </div>

                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-xs text-[10px] font-bold border ${
                        exp.isExpired
                          ? 'bg-danger/10 text-danger border-danger/30'
                          : exp.isUrgent
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-off-white text-dark-grey border-border'
                      }`}
                    >
                      <Clock size={10} />
                      {exp.label}
                    </span>
                  </div>

                  <div>
                    <h2 className="text-sm font-bold text-charcoal break-words">{item.title}</h2>
                    {item.subtitle && (
                      <p className="text-xs text-dark-grey font-medium mt-0.5 break-words">
                        {item.subtitle}
                      </p>
                    )}
                    {item.meta && (
                      <p className="text-xs text-mid-grey mt-0.5 line-clamp-2 break-words">
                        {item.meta}
                      </p>
                    )}
                  </div>

                  {item.entityType === 'task' && (
                    <div className="pt-0.5">
                      <Link
                        href={`/tasks/${item.id}`}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-navy hover:underline"
                      >
                        Ver ficha e historial del parte <ExternalLink size={11} />
                      </Link>
                    </div>
                  )}
                </div>

                <div className="bg-danger/[0.06] border-t border-danger/20 px-4 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold text-danger tabular-nums">
                      Eliminado por {item.deletedByName} ·{' '}
                      {new Date(item.deletedAt).toLocaleString('es-ES')}
                    </p>
                    {item.deletionReason && (
                      <p className="text-[11px] text-dark-grey italic truncate mt-0.5">
                        Motivo: {item.deletionReason}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      isLoading={isRestoring}
                      onClick={() => void handleRestore(item)}
                      className="flex-1 sm:flex-initial"
                    >
                      <RotateCcw size={13} /> Restaurar
                    </Button>
                    {isAdmin && (
                      <Button
                        type="button"
                        size="sm"
                        variant="danger"
                        onClick={() => setSinglePurgeTarget(item)}
                        title="Eliminar definitivamente ahora"
                      >
                        <Trash2 size={13} />
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal confirmar purga masiva (>30 días) */}
      {confirmPurgeExpiredOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-charcoal/50 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => {
            if (!purgingExpired) setConfirmPurgeExpiredOpen(false);
          }}
        >
          <div
            className="w-full max-w-md bg-white border border-border shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-navy text-white px-5 py-3.5 flex items-center justify-between border-b-2 border-magenta">
              <div className="flex items-center gap-2">
                <Trash2 size={18} className="text-magenta" />
                <h2 className="text-sm font-bold tracking-wide uppercase">
                  Purgar vencidos (&gt;{TRASH_RETENTION_DAYS} días)
                </h2>
              </div>
              <button
                type="button"
                disabled={purgingExpired}
                onClick={() => setConfirmPurgeExpiredOpen(false)}
                className="text-white/80 hover:text-white p-1 disabled:opacity-50 cursor-pointer"
                aria-label="Cerrar"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-5 space-y-3 text-sm text-charcoal">
              <div className="p-3 bg-danger/5 border border-danger/25 border-l-4 border-l-danger text-xs flex items-start gap-2.5">
                <AlertTriangle size={16} className="text-danger flex-shrink-0 mt-0.5" />
                <div>
                  Se van a purgar <strong>{expiredCount} elemento(s)</strong> que llevan más de{' '}
                  {TRASH_RETENTION_DAYS} días naturales en la papelera.
                </div>
              </div>
              <p className="text-xs text-dark-grey leading-relaxed">
                Los partes, adjuntos, firmas en Storage, equipos, productos, notas y cuentas de
                usuario vencidas se eliminarán de forma definitiva. Los clientes con partes
                históricos pasarán a archivo oculto para conservar la integridad de sus partes.
              </p>
            </div>
            <div className="px-5 py-3.5 bg-off-white border-t border-border flex items-center justify-end gap-2.5">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={purgingExpired}
                onClick={() => setConfirmPurgeExpiredOpen(false)}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                isLoading={purgingExpired}
                onClick={() => void handlePurgeExpired()}
              >
                <Trash2 size={14} /> Purgar definitivamente
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Modal confirmar purga individual (solo Admin) */}
      {singlePurgeTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-charcoal/50 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => {
            if (!purgingSingle) setSinglePurgeTarget(null);
          }}
        >
          <div
            className="w-full max-w-md bg-white border border-border shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-navy text-white px-5 py-3.5 flex items-center justify-between border-b-2 border-magenta">
              <div className="flex items-center gap-2">
                <Trash2 size={18} className="text-magenta" />
                <h2 className="text-sm font-bold tracking-wide uppercase">
                  Eliminar definitivamente
                </h2>
              </div>
              <button
                type="button"
                disabled={purgingSingle}
                onClick={() => setSinglePurgeTarget(null)}
                className="text-white/80 hover:text-white p-1 disabled:opacity-50 cursor-pointer"
                aria-label="Cerrar"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-5 space-y-3 text-sm text-charcoal">
              <div className="p-3 bg-danger/5 border border-danger/25 border-l-4 border-l-danger text-xs flex items-start gap-2.5">
                <AlertTriangle size={16} className="text-danger flex-shrink-0 mt-0.5" />
                <div>
                  ¿Eliminar de forma irreversible{' '}
                  <strong>
                    {TRASH_ENTITY_META[singlePurgeTarget.entityType].label}:{' '}
                    {singlePurgeTarget.title}
                  </strong>
                  ?
                </div>
              </div>
              {singlePurgeTarget.entityType === 'customer' &&
              singlePurgeTarget.hasHistoricalTasks ? (
                <p className="text-xs text-dark-grey leading-relaxed">
                  Este cliente tiene partes históricos asociados, por lo que se archivará de forma
                  permanente fuera de la papelera para no romper los partes antiguos.
                </p>
              ) : (
                <p className="text-xs text-dark-grey leading-relaxed">
                  Esta acción no se puede deshacer y eliminará también los archivos de Storage
                  asociados si existen.
                </p>
              )}
            </div>
            <div className="px-5 py-3.5 bg-off-white border-t border-border flex items-center justify-end gap-2.5">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={purgingSingle}
                onClick={() => setSinglePurgeTarget(null)}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                isLoading={purgingSingle}
                onClick={() => void handlePurgeSingle()}
              >
                <Trash2 size={14} /> Confirmar borrado
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
