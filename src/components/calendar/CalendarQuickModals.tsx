'use client';

import { useState } from 'react';
import { Calendar, UserCheck, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { InstallationMultiDatePicker } from '@/components/ui/InstallationMultiDatePicker';
import { addDaysToDateKey, toLocalDateKey } from '@/lib/calendar-helpers';
import {
  getEffectiveInstallationScheduledDates,
  getEffectiveInstallationSuggestedDates,
  normalizeDateKeys,
} from '@/lib/installation-dates';
import { resolveDepartment } from '@/lib/departments';
import {
  formatDateOnlyEs,
  getUnifiedTaskDateInputValue,
  normalizeOptionalTime,
} from '@/lib/task-dates';
import { getInstallationVocabulary } from '@/lib/task-type-labels';
import { resolveTaskType, type Profile, type Task } from '@/types/database';

export type CalendarScheduleSaveValue =
  | string
  | string[]
  | { dates: string[]; time: string | null }
  | null;

interface ScheduleModalProps {
  task: Task;
  initialDateKey?: string;
  saving: boolean;
  onClose: () => void;
  onSave: (task: Task, nextSchedule: CalendarScheduleSaveValue) => Promise<void>;
}

export function CalendarScheduleModal({
  task,
  initialDateKey,
  saving,
  onClose,
  onSave,
}: ScheduleModalProps) {
  const todayKey = toLocalDateKey(new Date());
  const tomorrowKey = addDaysToDateKey(todayKey, 1);
  const isInstallation = resolveTaskType(task) === 'installation';
  const instVocab = getInstallationVocabulary(resolveDepartment(task.department));

  const existingInstDates = getEffectiveInstallationScheduledDates(task);
  const suggestedInstDates = getEffectiveInstallationSuggestedDates(task);

  const [dateInput, setDateInput] = useState(
    () => initialDateKey || getUnifiedTaskDateInputValue(task) || todayKey
  );
  const [instDates, setInstDates] = useState<string[]>(() =>
    existingInstDates.length > 0
      ? existingInstDates
      : initialDateKey
      ? [initialDateKey]
      : suggestedInstDates.length > 0
      ? suggestedInstDates
      : [todayKey]
  );
  const [instTime, setInstTime] = useState(
    () => normalizeOptionalTime(task.scheduled_time) || ''
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isInstallation) {
      void onSave(task, {
        dates: normalizeDateKeys(instDates),
        time: normalizeOptionalTime(instTime),
      });
      return;
    }
    void onSave(task, dateInput.trim() || null);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-charcoal/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        className="bg-white w-full sm:max-w-md rounded-t-xl sm:rounded-lg shadow-elevated p-5 space-y-4 max-h-[90dvh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border pb-2.5">
          <div>
            <h3 className="text-base font-extrabold text-charcoal flex items-center gap-2">
              <Calendar size={17} className="text-magenta" />
              {isInstallation
                ? `Fechas Cerradas de ${instVocab.singular}`
                : 'Fecha Límite / Objetivo'}
            </h3>
            <p className="text-xs text-mid-grey mt-0.5">
              {task.code} · {task.customer?.name || 'Cliente'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-mid-grey hover:text-charcoal"
            aria-label="Cerrar selector de fecha"
          >
            <X size={18} />
          </button>
        </div>

        <p className="text-xs text-dark-grey bg-off-white border-l-4 border-petrol p-2.5">
          {isInstallation
            ? 'Fechas firmes acordadas con el cliente. Puedes asignar 1 día o varios (seguidos o salteados, sin límite) y hora opcional.'
            : 'Fecha única de seguimiento (solo día, sin hora): aparecerá en el calendario y activará los avisos de vencimiento.'}
        </p>

        {isInstallation ? (
          <InstallationMultiDatePicker
            value={instDates}
            onChange={setInstDates}
            timeValue={instTime}
            onTimeChange={setInstTime}
            label={`Días acordados de ${instVocab.lowerSingular}`}
            compact
            suggestedQuickDates={suggestedInstDates}
            suggestedQuickLabel="Copiar sugeridas"
          />
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setDateInput(todayKey)}
                className={`px-3 py-1.5 text-xs font-bold border rounded-xs ${
                  dateInput === todayKey
                    ? 'bg-navy text-white border-navy'
                    : 'bg-off-white text-charcoal border-border hover:border-navy'
                }`}
              >
                Hoy ({formatDateOnlyEs(todayKey, 'short')})
              </button>
              <button
                type="button"
                onClick={() => setDateInput(tomorrowKey)}
                className={`px-3 py-1.5 text-xs font-bold border rounded-xs ${
                  dateInput === tomorrowKey
                    ? 'bg-navy text-white border-navy'
                    : 'bg-off-white text-charcoal border-border hover:border-navy'
                }`}
              >
                Mañana ({formatDateOnlyEs(tomorrowKey, 'short')})
              </button>
              {(task.scheduled_date || task.due_date) && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void onSave(task, null)}
                  className="px-3 py-1.5 text-xs font-bold border border-danger/40 text-danger bg-danger/5 hover:bg-danger/10 rounded-xs ml-auto"
                >
                  Quitar fecha
                </button>
              )}
            </div>

            <div>
              <label
                htmlFor="cal-modal-date"
                className="block text-xs font-bold uppercase text-mid-grey mb-1"
              >
                Fecha límite / Objetivo (solo día)
              </label>
              <input
                id="cal-modal-date"
                type="date"
                value={dateInput}
                onChange={(e) => setDateInput(e.target.value)}
                className="w-full px-3 py-2.5 bg-bg-input border border-border text-sm text-charcoal"
              />
            </div>
          </>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" size="sm" isLoading={saving}>
            {isInstallation && instDates.length > 1
              ? `Guardar ${instDates.length} fechas`
              : 'Guardar fecha'}
          </Button>
        </div>
      </form>
    </div>
  );
}

interface ReassignModalProps {
  task: Task;
  technicians: Profile[];
  saving: boolean;
  onClose: () => void;
  onSave: (task: Task, techId: string) => Promise<void>;
}

export function CalendarReassignModal({
  task,
  technicians,
  saving,
  onClose,
  onSave,
}: ReassignModalProps) {
  const [selectedTechId, setSelectedTechId] = useState(
    task.assigned_to || technicians[0]?.id || ''
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTechId) return;
    void onSave(task, selectedTechId);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-charcoal/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        className="bg-white w-full sm:max-w-md rounded-t-xl sm:rounded-lg shadow-elevated p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border pb-2.5">
          <div>
            <h3 className="text-base font-extrabold text-charcoal flex items-center gap-2">
              <UserCheck size={17} className="text-magenta" /> Cambiar Técnico Asignado
            </h3>
            <p className="text-xs text-mid-grey mt-0.5">
              {task.code} · {task.customer?.name || 'Cliente'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-mid-grey hover:text-charcoal"
            aria-label="Cerrar reasignación"
          >
            <X size={18} />
          </button>
        </div>

        <div>
          <label
            htmlFor="cal-reassign-tech"
            className="block text-xs font-bold uppercase text-mid-grey mb-1"
          >
            Técnico responsable
          </label>
          <select
            id="cal-reassign-tech"
            value={selectedTechId}
            onChange={(e) => setSelectedTechId(e.target.value)}
            required
            className="w-full px-3 py-2.5 bg-bg-input border border-border text-sm text-charcoal"
          >
            {technicians.map((tech) => (
              <option key={tech.id} value={tech.id}>
                {tech.full_name}
                {tech.phone ? ` · ${tech.phone}` : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            type="submit"
            size="sm"
            isLoading={saving}
            disabled={!selectedTechId}
          >
            Reasignar técnico
          </Button>
        </div>
      </form>
    </div>
  );
}
