'use client';

import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  AlertTriangle,
  Calendar,
  CalendarClock,
  CalendarDays,
  CalendarPlus,
  CalendarX2,
  CheckCircle2,
  ListFilter,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';

const InstallationsCalendarView = dynamic(
  () =>
    import('@/components/installations/InstallationsCalendarView').then(
      (m) => m.InstallationsCalendarView
    ),
  {
    ssr: false,
    loading: () => (
      <div className="h-96 bg-white rounded-md animate-pulse shadow-card" />
    ),
  }
);
import { InstallationMultiDatePicker } from '@/components/ui/InstallationMultiDatePicker';
import { TaskCard } from '@/components/ui/TaskCard';
import { useAuth } from '@/hooks/useAuth';
import { isOpenTask } from '@/lib/dashboard-helpers';
import { listTasks, updateTaskFields } from '@/lib/data-service';
import {
  filterTasksByDepartmentScope,
  getEffectiveDepartmentScope,
  resolveDepartment,
} from '@/lib/departments';
import { detectInstallationConflicts, downloadInstallationIcs } from '@/lib/ics';
import {
  formatInstallationDatesSummary,
  getEffectiveInstallationScheduledDates,
  getEffectiveInstallationSuggestedDates,
  getInstallationSortDateKey,
  normalizeDateKeys,
} from '@/lib/installation-dates';
import { buildTaskSearchHaystack, matchesAllTokens } from '@/lib/search-helpers';
import { normalizeOptionalTime } from '@/lib/task-dates';
import { getInstallationVocabulary } from '@/lib/task-type-labels';
import { useAppCache } from '@/store/app-cache';
import { resolveTaskType, type Profile, type Task } from '@/types/database';

export default function InstallationsPage() {
  return <InstallationsContent />;
}

function InstallationsContent() {
  const { profile } = useAuth();
  const cachedTasks = useAppCache((s) => s.tasks);
  const tasksLoadedAt = useAppCache((s) => s.tasksLoadedAt);
  const adminDepartmentScope = useAppCache((s) => s.adminDepartmentScope);
  const effectiveScope = getEffectiveDepartmentScope(profile, adminDepartmentScope);
  const showDepartmentBadge = profile?.role === 'admin' && effectiveScope === 'all';
  const instVocab = getInstallationVocabulary(effectiveScope);

  const [allTasks, setAllTasks] = useState<Task[]>(cachedTasks);
  const [loading, setLoading] = useState(!tasksLoadedAt);
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list');
  const [filterMode, setFilterMode] = useState<'all' | 'pending_date' | 'scheduled' | 'completed'>(
    'all'
  );
  const [feedback, setFeedback] = useState<string | null>(null);

  // Modal rápido para asignar fecha(s) acordada(s) y hora opcional
  const [schedulingTask, setSchedulingTask] = useState<Task | null>(null);
  const [scheduleDates, setScheduleDates] = useState<string[]>([]);
  const [scheduleTime, setScheduleTime] = useState('');
  const [savingDate, setSavingDate] = useState(false);

  const profileId = profile?.id;
  const profileRole = profile?.role;
  const profileDepartment = profile?.department ?? null;

  const load = useCallback(
    async (silent = false) => {
      if (!profileId || !profileRole) return;
      await Promise.resolve();
      const hasCached = useAppCache.getState().tasksLoadedAt !== null;
      if (!silent && !hasCached) setLoading(true);
      try {
        const viewer = {
          id: profileId,
          role: profileRole,
          department: profileDepartment,
        } as Profile;
        const all = await listTasks(viewer, { force: silent });
        setAllTasks(all);
      } finally {
        setLoading(false);
      }
    },
    [profileId, profileRole, profileDepartment]
  );

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const tasks = useMemo(
    () =>
      filterTasksByDepartmentScope(allTasks, effectiveScope).filter(
        (t) => resolveTaskType(t) === 'installation'
      ),
    [allTasks, effectiveScope]
  );

  const searched = useMemo(() => {
    if (!deferredSearch.trim()) return tasks;
    return tasks.filter((t) => matchesAllTokens(buildTaskSearchHaystack(t), deferredSearch));
  }, [tasks, deferredSearch]);

  const pendingDateList = useMemo(
    () =>
      searched.filter(
        (t) =>
          getEffectiveInstallationScheduledDates(t).length === 0 &&
          t.status !== 'completed' &&
          t.status !== 'cancelled'
      ),
    [searched]
  );

  const scheduledList = useMemo(
    () =>
      searched
        .filter(
          (t) =>
            getEffectiveInstallationScheduledDates(t).length > 0 &&
            t.status !== 'completed' &&
            t.status !== 'cancelled'
        )
        .sort((a, b) =>
          getInstallationSortDateKey(a).localeCompare(getInstallationSortDateKey(b))
        ),
    [searched]
  );

  const completedList = useMemo(
    () => searched.filter((t) => t.status === 'completed'),
    [searched]
  );

  const allOpenTasks = useMemo(() => allTasks.filter(isOpenTask), [allTasks]);

  const conflicts = useMemo(() => detectInstallationConflicts(tasks), [tasks]);

  if (!profile) return null;

  const openScheduleModal = (task: Task) => {
    setSchedulingTask(task);
    const existing = getEffectiveInstallationScheduledDates(task);
    const suggested = getEffectiveInstallationSuggestedDates(task);
    setScheduleDates(existing.length > 0 ? existing : suggested);
    setScheduleTime(normalizeOptionalTime(task.scheduled_time) || '');
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!schedulingTask) return;
    setSavingDate(true);
    try {
      const cleanDates = normalizeDateKeys(scheduleDates);
      const cleanTime = normalizeOptionalTime(scheduleTime);
      await updateTaskFields(
        schedulingTask.id,
        { scheduled_dates: cleanDates, scheduled_time: cleanTime },
        profile
      );
      setSchedulingTask(null);
      setFeedback(
        cleanDates.length > 0
          ? `Planificación de ${cleanDates.length} ${
              cleanDates.length === 1 ? 'día' : 'días'
            }${cleanTime ? ` (${cleanTime})` : ''} asignada a ${schedulingTask.code}.`
          : `Fechas acordadas eliminadas en ${schedulingTask.code}.`
      );
      setTimeout(() => setFeedback(null), 3500);
      await load(true);
    } finally {
      setSavingDate(false);
    }
  };

  const showPendingDate = filterMode === 'all' || filterMode === 'pending_date';
  const showScheduled = filterMode === 'all' || filterMode === 'scheduled';
  const showCompleted = filterMode === 'completed' || (filterMode === 'all' && completedList.length > 0);

  return (
    <div className="p-4 sm:p-6 space-y-5">
      {feedback && (
        <div className="p-3 bg-navy text-white text-xs font-bold border-l-4 border-magenta shadow-card">
          {feedback}
        </div>
      )}

      {/* Cabecera */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-charcoal flex items-center gap-2">
            <CalendarClock size={22} className="text-navy" /> {instVocab.plural}
          </h1>
          <p className="text-xs text-mid-grey mt-0.5">
            Control de {instVocab.lowerPlural} pendientes de fecha y calendario de fechas acordadas
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex bg-white border border-border rounded-xs overflow-hidden">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold ${
                viewMode === 'list' ? 'bg-navy text-white' : 'text-mid-grey hover:text-charcoal'
              }`}
            >
              <ListFilter size={14} /> Lista
            </button>
            <button
              type="button"
              onClick={() => setViewMode('calendar')}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold ${
                viewMode === 'calendar' ? 'bg-navy text-white' : 'text-mid-grey hover:text-charcoal'
              }`}
            >
              <CalendarDays size={14} /> Calendario
            </button>
          </div>

          <Link href="/tasks/new?type=installation">
            <Button variant="accent" size="sm">
              <Plus size={16} /> {instVocab.newAction}
            </Button>
          </Link>
        </div>
      </div>

      {/* Aviso de solapamientos de horario del mismo técnico */}
      {conflicts.size > 0 && (
        <div className="p-3 bg-danger/10 border-l-4 border-danger rounded-sm flex items-start gap-2.5 text-xs text-charcoal">
          <AlertTriangle size={17} className="text-danger flex-shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-danger">
              Detectados {conflicts.size} parte(s) con solapamiento de horario para el mismo técnico
            </p>
            <p className="text-dark-grey mt-0.5">
              Revisa la vista Calendario o ajusta la hora acordada para evitar dos citas simultáneas.
            </p>
          </div>
        </div>
      )}

      {/* Filtros compactos horizontales en Smartphone */}
      <div
        className="sm:hidden flex overflow-x-auto no-scrollbar gap-1.5 pb-0.5"
        aria-label="Filtros rápidos de estado"
      >
        <button
          type="button"
          onClick={() => setFilterMode('all')}
          className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap flex-shrink-0 border transition-colors ${
            filterMode === 'all'
              ? 'bg-navy text-white border-navy'
              : 'bg-white text-charcoal border-border'
          }`}
        >
          Todas ({tasks.length})
        </button>
        <button
          type="button"
          onClick={() => setFilterMode('pending_date')}
          className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap flex-shrink-0 border transition-colors ${
            filterMode === 'pending_date'
              ? 'bg-magenta text-white border-magenta'
              : 'bg-white text-magenta border-border'
          }`}
        >
          Sin fecha ({pendingDateList.length})
        </button>
        <button
          type="button"
          onClick={() => setFilterMode('scheduled')}
          className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap flex-shrink-0 border transition-colors ${
            filterMode === 'scheduled'
              ? 'bg-petrol text-white border-petrol'
              : 'bg-white text-petrol border-border'
          }`}
        >
          Con fecha ({scheduledList.length})
        </button>
        <button
          type="button"
          onClick={() => setFilterMode('completed')}
          className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap flex-shrink-0 border transition-colors ${
            filterMode === 'completed'
              ? 'bg-success text-white border-success'
              : 'bg-white text-success border-border'
          }`}
        >
          Cerradas ({completedList.length})
        </button>
      </div>

      {/* Filtros / Contadores KPI (Escritorio intacto) */}
      <div className="hidden sm:grid sm:grid-cols-4 gap-2.5">
        <button
          type="button"
          onClick={() => setFilterMode('all')}
          className={`p-3 rounded-md text-left border transition-colors ${
            filterMode === 'all'
              ? 'bg-navy text-white border-navy shadow-card'
              : 'bg-white text-charcoal border-border'
          }`}
        >
          <p className="text-lg font-bold leading-none">{tasks.length}</p>
          <p className={`text-[11px] font-bold uppercase mt-1 ${filterMode === 'all' ? 'text-white/80' : 'text-mid-grey'}`}>
            Todas
          </p>
        </button>

        <button
          type="button"
          onClick={() => setFilterMode('pending_date')}
          className={`p-3 rounded-md text-left border transition-colors ${
            filterMode === 'pending_date'
              ? 'bg-magenta text-white border-magenta shadow-card'
              : 'bg-white text-charcoal border-border'
          }`}
        >
          <p className="text-lg font-bold leading-none">{pendingDateList.length}</p>
          <p
            className={`text-[11px] font-bold uppercase mt-1 ${
              filterMode === 'pending_date' ? 'text-white/85' : 'text-magenta'
            }`}
          >
            Pendientes de fecha
          </p>
        </button>

        <button
          type="button"
          onClick={() => setFilterMode('scheduled')}
          className={`p-3 rounded-md text-left border transition-colors ${
            filterMode === 'scheduled'
              ? 'bg-petrol text-white border-petrol shadow-card'
              : 'bg-white text-charcoal border-border'
          }`}
        >
          <p className="text-lg font-bold leading-none">{scheduledList.length}</p>
          <p
            className={`text-[11px] font-bold uppercase mt-1 ${
              filterMode === 'scheduled' ? 'text-white/85' : 'text-petrol'
            }`}
          >
            Con fecha asignada
          </p>
        </button>

        <button
          type="button"
          onClick={() => setFilterMode('completed')}
          className={`p-3 rounded-md text-left border transition-colors ${
            filterMode === 'completed'
              ? 'bg-success text-white border-success shadow-card'
              : 'bg-white text-charcoal border-border'
          }`}
        >
          <p className="text-lg font-bold leading-none">{completedList.length}</p>
          <p
            className={`text-[11px] font-bold uppercase mt-1 ${
              filterMode === 'completed' ? 'text-white/85' : 'text-success'
            }`}
          >
            Completadas
          </p>
        </button>
      </div>

      {/* Buscador */}
      <div className="relative">
        <Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-mid-grey" />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={`Buscar ${instVocab.lowerSingular} por código, cliente, equipo o ciudad...`}
          className="w-full pl-10 pr-3 py-2.5 bg-white border border-border text-charcoal"
        />
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2].map((i) => (
            <div key={i} className="h-44 bg-white rounded-md animate-pulse shadow-card" />
          ))}
        </div>
      ) : viewMode === 'calendar' ? (
        <InstallationsCalendarView
          scheduledInstallations={scheduledList}
          suggestedInstallations={pendingDateList}
          completedInstallations={completedList}
          allOpenTasks={allOpenTasks}
          conflicts={conflicts}
          departmentScope={effectiveScope}
          onChangeSchedule={openScheduleModal}
        />
      ) : (
        <div className="space-y-6">
          {/* Bloque 1: Instalaciones pendientes de asignar fecha */}
          {showPendingDate && (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                <h2 className="text-sm font-extrabold uppercase tracking-wider text-magenta flex items-center gap-2">
                  <CalendarX2 size={16} /> Pendientes de asignar fecha de {instVocab.lowerSingular} (
                  {pendingDateList.length})
                </h2>
              </div>

              {pendingDateList.length === 0 ? (
                <div className="bg-white rounded-md p-6 text-center shadow-card border border-border/60">
                  <p className="text-sm font-bold text-charcoal">
                    No hay {instVocab.lowerPlural} pendientes de fecha
                  </p>
                  <p className="text-xs text-mid-grey mt-1">
                    Todos los registros activos ya tienen una fecha acordada asignada.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {pendingDateList.map((t) => {
                    const suggDates = getEffectiveInstallationSuggestedDates(t);
                    return (
                      <TaskCard
                        key={t.id}
                        task={t}
                        showDepartment={showDepartmentBadge}
                        footer={
                          <div className="bg-magenta/[0.08] border-t border-magenta/20 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-bold text-magenta">
                              {suggDates.length > 0
                                ? `Sugeridas: ${formatInstallationDatesSummary(
                                    suggDates,
                                    'short'
                                  )}`
                                : `Sin fecha de ${instVocab.lowerSingular} acordada`}
                            </span>
                            <button
                              type="button"
                              onClick={() => openScheduleModal(t)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-navy text-white text-xs font-bold hover:bg-navy-dark cursor-pointer"
                            >
                              <Calendar size={13} />{' '}
                              {suggDates.length > 0 ? 'Confirmar / Elegir' : 'Asignar fechas'}
                            </button>
                          </div>
                        }
                      />
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* Bloque 2: Instalaciones con fecha de instalación */}
          {showScheduled && (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                <h2 className="text-sm font-extrabold uppercase tracking-wider text-navy flex items-center gap-2">
                  <Calendar size={16} className="text-petrol" /> {instVocab.plural} con
                  fecha acordada ({scheduledList.length})
                </h2>
              </div>

              {scheduledList.length === 0 ? (
                <div className="bg-white rounded-md p-6 text-center shadow-card border border-border/60">
                  <p className="text-sm font-bold text-charcoal">
                    No hay {instVocab.lowerPlural} con fecha programada
                  </p>
                  <p className="text-xs text-mid-grey mt-1">
                    Asigna una fecha futura desde la lista superior o al crear {instVocab.articleLower}.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {scheduledList.map((t) => {
                    const hasConflict = conflicts.has(t.id);
                    return (
                      <TaskCard
                        key={t.id}
                        task={t}
                        showDepartment={showDepartmentBadge}
                        footer={
                          <div
                            className={`border-t px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 ${
                              hasConflict
                                ? 'bg-danger/10 border-danger/25'
                                : 'bg-petrol/[0.08] border-petrol/20'
                            }`}
                          >
                            <span
                              className={`text-xs font-bold flex items-center gap-1 ${
                                hasConflict ? 'text-danger' : 'text-petrol'
                              }`}
                            >
                              {hasConflict && <AlertTriangle size={13} />}
                              Programada:{' '}
                              {formatInstallationDatesSummary(
                                getEffectiveInstallationScheduledDates(t),
                                'medium'
                              )}
                            </span>
                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                onClick={() => downloadInstallationIcs(t)}
                                className="inline-flex items-center gap-1 text-xs font-bold text-magenta hover:underline cursor-pointer"
                              >
                                <CalendarPlus size={13} /> .ics
                              </button>
                              <button
                                type="button"
                                onClick={() => openScheduleModal(t)}
                                className="text-xs font-bold text-navy hover:underline cursor-pointer"
                              >
                                Cambiar fecha
                              </button>
                            </div>
                          </div>
                        }
                      />
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* Bloque 3: Instalaciones completadas */}
          {showCompleted && (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                <h2 className="text-sm font-extrabold uppercase tracking-wider text-success flex items-center gap-2">
                  <CheckCircle2 size={16} /> {instVocab.closedNounPlural} ({completedList.length})
                </h2>
              </div>

              {completedList.length === 0 ? (
                <div className="bg-white rounded-md p-6 text-center shadow-card">
                  <p className="text-sm text-mid-grey">No hay registros completados aún.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {completedList.map((t) => (
                    <TaskCard key={t.id} task={t} showDepartment={showDepartmentBadge} />
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* Modal rápido asignar fecha acordada */}
      {schedulingTask && (
        <div
          className="fixed inset-0 z-50 bg-charcoal/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setSchedulingTask(null)}
        >
          <div
            className="bg-white w-full sm:max-w-md rounded-t-lg sm:rounded-lg p-5 space-y-4 shadow-elevated"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2 border-b border-border">
              <div>
                <h3 className="text-base font-bold text-charcoal">
                  Fecha de {getInstallationVocabulary(resolveDepartment(schedulingTask.department)).singular} · {schedulingTask.code}
                </h3>
                <p className="text-xs text-mid-grey">{schedulingTask.customer?.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setSchedulingTask(null)}
                className="p-1 text-mid-grey"
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSaveSchedule} className="space-y-4">
              <InstallationMultiDatePicker
                value={scheduleDates}
                onChange={setScheduleDates}
                timeValue={scheduleTime}
                onTimeChange={setScheduleTime}
                label="Fechas acordadas (1 o varios días)"
                compact
                suggestedQuickDates={getEffectiveInstallationSuggestedDates(
                  schedulingTask
                )}
                suggestedQuickLabel="Usar sugeridas"
              />

              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setSchedulingTask(null)}
                >
                  Cancelar
                </Button>
                <Button type="submit" variant="accent" size="sm" isLoading={savingDate}>
                  {scheduleDates.length > 1
                    ? `Guardar ${scheduleDates.length} fechas`
                    : 'Guardar fecha'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
