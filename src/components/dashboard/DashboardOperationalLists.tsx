'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  CalendarCheck2,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Clock,
  MapPin,
  Phone,
  Wrench,
} from 'lucide-react';
import { PriorityBadge, StatusBadge, TaskTypeBadge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/ui/EmptyState';
import { TaskCard } from '@/components/ui/TaskCard';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { formatRelativeAge, getInstallationDatesTag } from '@/lib/dashboard-helpers';
import {
  formatInstallationDatesSummary,
  getEffectiveInstallationScheduledDates,
  getEffectiveInstallationSuggestedDates,
} from '@/lib/installation-dates';
import {
  DEPARTMENT_META,
  resolveDepartment,
  type AdminDepartmentScope,
} from '@/lib/departments';
import {
  deriveLegacyMerchandiseSummary,
  getEffectiveMerchandiseChecks,
} from '@/lib/merchandise-checks';
import {
  getInstallationVocabulary,
  getTaskTypeLabel,
  getVisibleTaskTypesForScope,
} from '@/lib/task-type-labels';
import {
  resolveTaskType,
  type Task,
  type TaskType,
} from '@/types/database';

interface DashboardOperationalListsProps {
  openTasks: Task[];
  scheduledInstallations: Task[];
  unscheduledInstallations: Task[];
  isCoord: boolean;
  showDepartment?: boolean;
  departmentScope?: AdminDepartmentScope;
}

type SectionViewFilter = 'all' | 'open' | 'scheduled' | 'unscheduled';

function getSectionVisibilityClass(
  showMobile: boolean,
  showDesktop: boolean
): string | null {
  if (!showMobile && !showDesktop) return null;
  if (showMobile && showDesktop) return 'space-y-3 min-w-0';
  if (showMobile && !showDesktop) return 'space-y-3 min-w-0 sm:hidden';
  return 'hidden sm:block space-y-3 min-w-0';
}

export function DashboardOperationalLists({
  openTasks,
  scheduledInstallations,
  unscheduledInstallations,
  isCoord,
  showDepartment = false,
  departmentScope = 'all',
}: DashboardOperationalListsProps) {
  const instVocab = getInstallationVocabulary(departmentScope);
  const typeFilterOptions = useMemo<Array<{ id: TaskType | 'all'; label: string }>>(
    () => [
      { id: 'all', label: 'Todos' },
      ...getVisibleTaskTypesForScope(departmentScope).map((tt) => ({
        id: tt,
        label:
          tt === 'installation'
            ? instVocab.singular
            : tt === 'rma_incident'
              ? 'RMA'
              : tt === 'cxc_incident'
                ? 'CXC'
                : tt === 'project_incident'
                  ? 'Incidencia'
                  : 'Tarea',
      })),
    ],
    [departmentScope, instVocab.singular]
  );
  const [sectionView, setSectionView] = useState<SectionViewFilter>('all');
  const [mobileSection, setMobileSection] = useState<'open' | 'scheduled' | 'unscheduled'>('open');
  const [openTypeFilter, setOpenTypeFilter] = useState<TaskType | 'all'>('all');
  const [showAllOpen, setShowAllOpen] = useState(false);
  const [showAllScheduled, setShowAllScheduled] = useState(false);
  const [showAllUnscheduled, setShowAllUnscheduled] = useState(false);

  const filteredOpenTasks = useMemo(() => {
    if (openTypeFilter === 'all') return openTasks;
    return openTasks.filter((t) => resolveTaskType(t) === openTypeFilter);
  }, [openTasks, openTypeFilter]);

  const visibleOpen = showAllOpen ? filteredOpenTasks : filteredOpenTasks.slice(0, 6);
  const visibleScheduled = showAllScheduled
    ? scheduledInstallations
    : scheduledInstallations.slice(0, 6);
  const visibleUnscheduled = showAllUnscheduled
    ? unscheduledInstallations
    : unscheduledInstallations.slice(0, 6);

  const openSectionClass = getSectionVisibilityClass(
    mobileSection === 'open',
    sectionView === 'all' || sectionView === 'open'
  );
  const scheduledSectionClass = getSectionVisibilityClass(
    mobileSection === 'scheduled',
    sectionView === 'all' || sectionView === 'scheduled'
  );
  const unscheduledSectionClass = getSectionVisibilityClass(
    mobileSection === 'unscheduled',
    sectionView === 'all' || sectionView === 'unscheduled'
  );

  return (
    <div className="space-y-4 sm:space-y-6 min-w-0">
      {/* Selector segmentado móvil en 1 sola fila fija (evita tarjetas apiladas y botones rotos en varias líneas) */}
      <div
        className="sm:hidden grid grid-cols-3 gap-1 bg-white p-1 rounded-xl border border-border shadow-card"
        role="tablist"
        aria-label="Bloques operativos en móvil"
      >
        {(
          [
            { id: 'open', label: 'Abiertos', count: openTasks.length },
            { id: 'scheduled', label: 'Con fecha', count: scheduledInstallations.length },
            { id: 'unscheduled', label: 'Sin fecha', count: unscheduledInstallations.length },
          ] as const
        ).map((tab) => {
          const active = mobileSection === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setMobileSection(tab.id)}
              className={`py-2 px-1.5 rounded-lg text-[11px] font-bold transition-colors flex items-center justify-center gap-1 min-w-0 ${
                active
                  ? 'bg-navy text-white shadow-xs'
                  : 'text-dark-grey hover:bg-off-white'
              }`}
            >
              <span className="truncate">{tab.label}</span>
              <span
                className={`px-1.5 py-0.5 text-[10px] font-extrabold rounded-full tabular-nums leading-none ${
                  active ? 'bg-white/20 text-white' : 'bg-off-white text-navy'
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Selector rápido de bloques en Escritorio (intacto) */}
      <div className="hidden sm:flex flex-wrap items-center gap-2 bg-white p-2.5 rounded-md border border-border/60 shadow-card">
        <button
          type="button"
          onClick={() => setSectionView('all')}
          className={`px-3 py-1.5 text-xs font-bold rounded-sm transition-colors ${
            sectionView === 'all'
              ? 'bg-navy text-white'
              : 'bg-off-white text-dark-grey hover:bg-navy/5'
          }`}
        >
          Todos los bloques
        </button>
        <button
          type="button"
          onClick={() => setSectionView('open')}
          className={`px-3 py-1.5 text-xs font-bold rounded-sm transition-colors ${
            sectionView === 'open'
              ? 'bg-navy text-white'
              : 'bg-off-white text-dark-grey hover:bg-navy/5'
          }`}
        >
          Partes abiertos ({openTasks.length})
        </button>
        <button
          type="button"
          onClick={() => setSectionView('scheduled')}
          className={`px-3 py-1.5 text-xs font-bold rounded-sm transition-colors ${
            sectionView === 'scheduled'
              ? 'bg-navy text-white'
              : 'bg-off-white text-dark-grey hover:bg-navy/5'
          }`}
        >
          {instVocab.short} con fecha ({scheduledInstallations.length})
        </button>
        <button
          type="button"
          onClick={() => setSectionView('unscheduled')}
          className={`px-3 py-1.5 text-xs font-bold rounded-sm transition-colors ${
            sectionView === 'unscheduled'
              ? 'bg-navy text-white'
              : 'bg-off-white text-dark-grey hover:bg-navy/5'
          }`}
        >
          {instVocab.short} sin fecha ({unscheduledInstallations.length})
        </button>
      </div>

      {/* BLOQUE 1: Partes aún no cerrados (prioridad alta→baja, fecha más antigua→nueva) */}
      {openSectionClass && (
        <section className={openSectionClass}>
          <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2 min-w-0">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <ClipboardList size={18} className="text-magenta flex-shrink-0" />
                <h2 className="text-base sm:text-lg font-bold text-charcoal">
                  {isCoord ? 'Partes Aún No Cerrados' : 'Mis Partes Aún No Cerrados'}
                </h2>
                <span className="px-2 py-0.5 text-xs font-extrabold rounded-sm bg-navy/10 text-navy tabular-nums">
                  {filteredOpenTasks.length}
                </span>
              </div>
              <p className="text-xs text-mid-grey mt-0.5">
                Ordenados por prioridad (Urgente → Baja) y fecha de apertura (más antiguos primero)
              </p>
            </div>

            <Link
              href="/tasks"
              className="text-xs font-bold text-magenta uppercase tracking-wider hover:underline inline-flex items-center gap-1 flex-shrink-0"
            >
              Ir a Tareas <ArrowRight size={13} />
            </Link>
          </div>

          {/* Mini-filtro por tipo (envuelve limpio en móvil, cero scroll horizontal) */}
          <div className="flex flex-wrap gap-1.5">
            {typeFilterOptions.map((opt) => {
              const countForType =
                opt.id === 'all'
                  ? openTasks.length
                  : openTasks.filter((t) => resolveTaskType(t) === opt.id).length;
              const active = openTypeFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setOpenTypeFilter(opt.id)}
                  className={`px-2.5 py-1 text-[11px] font-bold rounded-sm border transition-colors ${
                    active
                      ? 'bg-navy text-white border-navy'
                      : 'bg-white text-dark-grey border-border hover:border-navy'
                  }`}
                >
                  {opt.label} ({countForType})
                </button>
              );
            })}
          </div>

          {filteredOpenTasks.length === 0 ? (
            <EmptyState
              icon={<CheckCircle2 size={22} className="text-success" />}
              title={
                openTypeFilter === 'all'
                  ? 'No hay partes pendientes de cierre'
                  : `No hay partes abiertos de tipo ${getTaskTypeLabel(
                      openTypeFilter,
                      departmentScope
                    )}`
              }
              description="Cuando entren nuevos partes o cambies el filtro de tipo aparecerán aquí ordenados por prioridad."
            />
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
                {visibleOpen.map((task) => (
                  <div key={task.id} className="space-y-1 min-w-0">
                    <div className="hidden sm:flex items-center justify-between px-1 text-[11px] text-mid-grey tabular-nums">
                      <span>Abierto: {formatRelativeAge(task.created_at)}</span>
                      <span>
                        {new Date(task.created_at).toLocaleDateString('es-ES', {
                          day: '2-digit',
                          month: '2-digit',
                          year: '2-digit',
                        })}
                      </span>
                    </div>
                    <TaskCard task={task} showDepartment={showDepartment} compactMobile />
                  </div>
                ))}
              </div>
              {filteredOpenTasks.length > 6 && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    onClick={() => setShowAllOpen((prev) => !prev)}
                    className="px-4 py-2 text-xs font-bold uppercase tracking-wider border border-navy text-navy bg-white hover:bg-navy/5 rounded-xs"
                  >
                    {showAllOpen
                      ? 'Mostrar menos'
                      : `Mostrar todos (${filteredOpenTasks.length})`}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* BLOQUE 2: Instalaciones con fecha ya asignada (más próxima primero) */}
      {scheduledSectionClass && (
        <section className={scheduledSectionClass}>
          <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2 min-w-0">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <CalendarCheck2 size={18} className="text-petrol flex-shrink-0" />
                <h2 className="text-base sm:text-lg font-bold text-charcoal">
                  {isCoord
                    ? `${instVocab.plural} con Fecha Asignada`
                    : `Mis ${instVocab.plural} con Fecha Asignada`}
                </h2>
                <span className="px-2 py-0.5 text-xs font-extrabold rounded-sm bg-petrol/15 text-petrol tabular-nums">
                  {scheduledInstallations.length}
                </span>
              </div>
              <p className="text-xs text-mid-grey mt-0.5">
                Ordenadas desde la más próxima a ejecutarse
              </p>
            </div>

            <Link
              href="/installations"
              className="text-xs font-bold text-magenta uppercase tracking-wider hover:underline inline-flex items-center gap-1 flex-shrink-0"
            >
              Ver {instVocab.plural} <ArrowRight size={13} />
            </Link>
          </div>

          {scheduledInstallations.length === 0 ? (
            <EmptyState
              icon={<CalendarCheck2 size={22} className="text-petrol" />}
              title={`No hay ${instVocab.lowerPlural} con fecha programada`}
              description={`Las citas acordadas aparecerán aquí ordenadas desde la más próxima.`}
            />
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
                {visibleScheduled.map((task) => (
                  <InstallationCard
                    key={task.id}
                    task={task}
                    mode="scheduled"
                    showAssignee={isCoord}
                    showDepartment={showDepartment}
                  />
                ))}
              </div>
              {scheduledInstallations.length > 6 && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    onClick={() => setShowAllScheduled((prev) => !prev)}
                    className="px-4 py-2 text-xs font-bold uppercase tracking-wider border border-navy text-navy bg-white hover:bg-navy/5 rounded-xs"
                  >
                    {showAllScheduled
                      ? 'Mostrar menos'
                      : `Ver todas (${scheduledInstallations.length})`}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* BLOQUE 3: Instalaciones sin fecha asignada (parte más antiguo primero) */}
      {unscheduledSectionClass && (
        <section className={unscheduledSectionClass}>
          <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2 min-w-0">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <CalendarClock
                  size={18}
                  className="text-amber-600 flex-shrink-0"
                />
                <h2 className="text-base sm:text-lg font-bold text-charcoal">
                  {isCoord
                    ? `${instVocab.plural} Pendientes de Fecha`
                    : `Mis ${instVocab.plural} Sin Fecha Asignada`}
                </h2>
                <span className="px-2 py-0.5 text-xs font-extrabold rounded-sm bg-amber-100 text-amber-800 tabular-nums">
                  {unscheduledInstallations.length}
                </span>
              </div>
              <p className="text-xs text-mid-grey mt-0.5">
                Orden de apertura (más antiguos primero) según fecha del parte de{' '}
                {instVocab.lowerSingular}
              </p>
            </div>

            <Link
              href="/installations"
              className="text-xs font-bold text-magenta uppercase tracking-wider hover:underline inline-flex items-center gap-1 flex-shrink-0"
            >
              Gestionar fechas <ArrowRight size={13} />
            </Link>
          </div>

          {unscheduledInstallations.length === 0 ? (
            <EmptyState
              icon={<CheckCircle2 size={22} className="text-success" />}
              title={`No quedan ${instVocab.lowerPlural} sin fecha acordada`}
              description="Todas las órdenes activas tienen fecha fijada con el cliente."
            />
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
                {visibleUnscheduled.map((task) => (
                  <InstallationCard
                    key={task.id}
                    task={task}
                    mode="unscheduled"
                    showAssignee={isCoord}
                    showDepartment={showDepartment}
                  />
                ))}
              </div>
              {unscheduledInstallations.length > 6 && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    onClick={() => setShowAllUnscheduled((prev) => !prev)}
                    className="px-4 py-2 text-xs font-bold uppercase tracking-wider border border-navy text-navy bg-white hover:bg-navy/5 rounded-xs"
                  >
                    {showAllUnscheduled
                      ? 'Mostrar menos'
                      : `Ver todas (${unscheduledInstallations.length})`}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}

function InstallationCard({
  task,
  mode,
  showAssignee,
  showDepartment = false,
}: {
  task: Task;
  mode: 'scheduled' | 'unscheduled';
  showAssignee: boolean;
  showDepartment?: boolean;
}) {
  const deptMeta = showDepartment
    ? DEPARTMENT_META[resolveDepartment(task.department)]
    : null;
  const address = [
    task.site_address || task.customer?.address,
    task.site_city || task.customer?.city,
  ]
    .filter(Boolean)
    .join(', ');
  const phone = task.site_contact_phone || task.customer?.contact_phone;
  const mapsUrl = address
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`
    : null;

  const scheduledDates = getEffectiveInstallationScheduledDates(task);
  const suggestedDates = getEffectiveInstallationSuggestedDates(task);
  const scheduleTag =
    mode === 'scheduled' && scheduledDates.length > 0
      ? getInstallationDatesTag(task)
      : null;

  return (
    <div
      className={`bg-white rounded-md shadow-card border border-border/60 hover:border-navy/35 transition-colors overflow-hidden min-w-0 border-l-4 ${
        mode === 'scheduled'
          ? scheduleTag?.isPast
            ? 'border-l-danger'
            : 'border-l-petrol'
          : 'border-l-amber-500'
      }`}
    >
      <Link href={`/tasks/${task.id}`} className="block p-4 space-y-2">
        <div className="flex items-start justify-between gap-2 min-w-0">
          <div className="min-w-0">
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
              <TaskTypeBadge taskType="installation" department={task.department} />
              {mode === 'scheduled' && scheduleTag ? (
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-extrabold uppercase rounded-xs ${scheduleTag.badgeClass}`}
                >
                  <CalendarCheck2 size={11} /> {scheduleTag.label}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-extrabold uppercase rounded-xs bg-amber-100 text-amber-800">
                  <Clock size={11} /> {formatRelativeAge(task.created_at)}
                </span>
              )}
            </div>
            <h3 className="text-base font-bold text-charcoal leading-snug mt-1 truncate">
              {task.customer?.name || 'Cliente'}
            </h3>
          </div>
          <PriorityBadge priority={task.priority} />
        </div>

        {/* Destacado fecha programada o fecha de creación del parte */}
        {mode === 'scheduled' && scheduledDates.length > 0 ? (
          <div className="p-2 bg-petrol/10 border border-petrol/20 rounded-xs text-xs font-bold text-petrol flex items-center gap-1.5">
            <CalendarCheck2 size={14} className="flex-shrink-0" />
            <span>
              Cita: {formatInstallationDatesSummary(scheduledDates, 'medium')}
            </span>
          </div>
        ) : (
          <div className="p-2 bg-amber-50 border border-amber-300/60 rounded-xs text-xs font-semibold text-amber-900 flex items-center gap-1.5">
            <CalendarClock size={14} className="flex-shrink-0" />
            <span>
              Parte del{' '}
              {new Date(task.created_at).toLocaleDateString('es-ES', {
                day: '2-digit',
                month: 'short',
                year: 'numeric',
              })}{' '}
              {suggestedDates.length > 0
                ? `· Sugeridas: ${formatInstallationDatesSummary(suggestedDates, 'short')}`
                : '· Sin fecha acordada'}
            </span>
          </div>
        )}

        {task.equipment_ref && (
          <div className="flex items-center gap-1.5 text-xs font-semibold text-dark-grey min-w-0">
            <Wrench size={13} className="text-magenta flex-shrink-0" />
            <span className="truncate">{task.equipment_ref}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/70">
          <div className="flex items-center gap-1.5 flex-wrap">
            <StatusBadge status={task.status} />
            {(() => {
              const merch = deriveLegacyMerchandiseSummary(
                getEffectiveMerchandiseChecks(task)
              );
              return (
                <span
                  className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded-xs ${
                    merch.done === true
                      ? 'bg-success/15 text-success'
                      : merch.done === false
                      ? 'bg-danger/15 text-danger'
                      : 'bg-off-white text-mid-grey border border-border'
                  }`}
                >
                  {merch.shortBadge}
                </span>
              );
            })()}
          </div>

          <div className="flex items-center gap-2 text-xs text-mid-grey">
            {showAssignee && (
              <span className="inline-flex items-center gap-1.5 truncate max-w-[140px]">
                <UserAvatar
                  name={task.assignee?.full_name}
                  unassigned={!task.assignee}
                  size="xs"
                />
                <span className="truncate">
                  {task.assignee ? task.assignee.full_name : 'Sin asignar'}
                </span>
              </span>
            )}
            <ChevronRight size={16} className="text-navy flex-shrink-0" />
          </div>
        </div>
      </Link>

      {(mapsUrl || phone) && (
        <div className="grid grid-cols-2 border-t border-border/70 bg-off-white/70 divide-x divide-border/70">
          {mapsUrl ? (
            <a
              href={mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-bold text-navy hover:bg-navy/5 min-h-[40px]"
            >
              <MapPin size={13} className="text-magenta flex-shrink-0" />
              <span className="truncate">Maps</span>
            </a>
          ) : (
            <span />
          )}
          {phone ? (
            <a
              href={`tel:${phone.replace(/\s+/g, '')}`}
              className="flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-bold text-navy hover:bg-navy/5 min-h-[40px]"
            >
              <Phone size={13} className="text-petrol flex-shrink-0" />
              <span className="truncate">Llamar</span>
            </a>
          ) : (
            <span />
          )}
        </div>
      )}
    </div>
  );
}
