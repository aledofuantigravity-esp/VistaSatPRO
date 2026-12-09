'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CalendarPlus, Check, ExternalLink, Inbox, X } from 'lucide-react';
import { PriorityBadge, TaskTypeBadge } from '@/components/ui/Badge';
import type { AdminDepartmentScope } from '@/lib/departments';
import { getInstallationVocabulary } from '@/lib/task-type-labels';
import {
  formatInstallationDatesSummary,
  getEffectiveInstallationSuggestedDates,
} from '@/lib/installation-dates';
import { formatDateOnlyEs } from '@/lib/task-dates';
import { type Task } from '@/types/database';

interface UnscheduledDrawerProps {
  installations: Task[];
  otherTasks: Task[];
  selectedDayKey: string;
  departmentScope?: AdminDepartmentScope;
  savingTaskId: string | null;
  onAssignToSelectedDay: (task: Task) => Promise<void>;
  onConfirmSuggested?: (task: Task, suggestedDates: string[]) => Promise<void>;
  onOpenDatePicker: (task: Task) => void;
  onClose: () => void;
}

export function UnscheduledDrawer({
  installations,
  otherTasks,
  selectedDayKey,
  departmentScope = 'all',
  savingTaskId,
  onAssignToSelectedDay,
  onConfirmSuggested,
  onOpenDatePicker,
  onClose,
}: UnscheduledDrawerProps) {
  const instVocab = getInstallationVocabulary(departmentScope);
  const [tab, setTab] = useState<'installations' | 'other'>(() =>
    installations.length > 0 ? 'installations' : 'other'
  );

  const activeList = tab === 'installations' ? installations : otherTasks;
  const totalCount = installations.length + otherTasks.length;
  const selectedDayShort = formatDateOnlyEs(selectedDayKey, 'short');

  return (
    <aside className="bg-white rounded-md shadow-card border border-border flex flex-col max-h-[78dvh] xl:max-h-[calc(100vh-210px)] overflow-hidden">
      <div className="bg-navy text-white px-4 py-3 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5">
            <Inbox size={15} className="text-magenta flex-shrink-0" />
            Pendientes sin fecha ({totalCount})
          </h3>
          <p className="text-[11px] text-white/75 mt-0.5 truncate">
            Planifica en 1 clic sobre {selectedDayShort} o elige otro día
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 text-white/80 hover:text-white rounded-xs"
          aria-label="Cerrar bandeja de pendientes sin fecha"
        >
          <X size={16} />
        </button>
      </div>

      {/* Sub-pestañas: Instalaciones vs Resto */}
      <div className="grid grid-cols-2 border-b border-border bg-off-white text-xs font-bold">
        <button
          type="button"
          onClick={() => setTab('installations')}
          className={`py-2.5 px-2 text-center border-b-2 transition-colors ${
            tab === 'installations'
              ? 'border-petrol text-petrol bg-white'
              : 'border-transparent text-mid-grey hover:text-charcoal'
          }`}
        >
          {instVocab.plural} ({installations.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('other')}
          className={`py-2.5 px-2 text-center border-b-2 transition-colors ${
            tab === 'other'
              ? 'border-magenta text-magenta bg-white'
              : 'border-transparent text-mid-grey hover:text-charcoal'
          }`}
        >
          Resto tareas ({otherTasks.length})
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {activeList.length === 0 ? (
          <p className="text-xs text-mid-grey text-center py-6">
            {tab === 'installations'
              ? departmentScope === 'project'
                ? 'Todos los montajes abiertos ya tienen fecha cerrada.'
                : departmentScope === 'tech'
                  ? 'Todas las instalaciones abiertas ya tienen fecha cerrada.'
                  : 'No hay instalaciones ni montajes abiertos sin fecha cerrada.'
              : departmentScope === 'project'
                ? 'No hay tareas pendientes sin fecha límite / objetivo.'
                : 'No hay RMA, CXC ni tareas pendientes sin fecha límite / objetivo.'}
          </p>
        ) : (
          activeList.map((task) => {
            const isSaving = savingTaskId === task.id;
            const suggestedDates =
              tab === 'installations'
                ? getEffectiveInstallationSuggestedDates(task)
                : [];
            return (
              <div
                key={task.id}
                className="p-3 bg-off-white/80 border border-border rounded-sm space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-extrabold text-navy">
                      {task.code}
                    </span>
                    <TaskTypeBadge taskType={task.task_type} department={task.department} />
                  </div>
                  <PriorityBadge priority={task.priority} />
                </div>

                <div>
                  <p className="text-xs font-bold text-charcoal truncate">
                    {task.customer?.name || 'Cliente'}
                  </p>
                  <p className="text-[11px] text-mid-grey truncate">
                    {task.equipment_ref || task.problem_desc || 'Sin detalle adicional'}
                  </p>
                  <p className="text-[11px] text-dark-grey mt-0.5 truncate">
                    Técnico: {task.assignee?.full_name || 'Sin asignar'}
                  </p>
                  {suggestedDates.length > 0 && (
                    <p className="text-[11px] font-semibold text-petrol mt-1">
                      Sugeridas:{' '}
                      {formatInstallationDatesSummary(
                        suggestedDates,
                        'short',
                        task.scheduled_time
                      )}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {suggestedDates.length > 0 && onConfirmSuggested ? (
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => void onConfirmSuggested(task, suggestedDates)}
                      className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 bg-petrol hover:bg-navy text-white text-[11px] font-bold rounded-xs disabled:opacity-50"
                    >
                      <Check size={12} /> Confirmar sugeridas
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => void onAssignToSelectedDay(task)}
                      className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 bg-navy hover:bg-navy-dark text-white text-[11px] font-bold rounded-xs disabled:opacity-50"
                    >
                      <CalendarPlus size={12} /> Fijar {selectedDayShort}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => onOpenDatePicker(task)}
                    className="px-2.5 py-1.5 bg-white border border-border hover:border-navy text-charcoal text-[11px] font-bold rounded-xs disabled:opacity-50"
                  >
                    Elegir...
                  </button>
                  <Link
                    href={`/tasks/${task.id}`}
                    className="p-1.5 bg-white border border-border hover:border-navy text-navy rounded-xs"
                    aria-label={`Abrir parte ${task.code}`}
                    title="Abrir ficha del parte"
                  >
                    <ExternalLink size={12} />
                  </Link>
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
