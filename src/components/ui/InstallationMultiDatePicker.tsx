'use client';

import { useMemo, useState } from 'react';
import {
  Calendar,
  CalendarPlus,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  expandDateRange,
  formatInstallationDatesSummary,
  isValidDateKey,
  normalizeDateKeys,
  shiftDateKey,
} from '@/lib/installation-dates';
import { buildCalendarGridDays, toLocalDateKey } from '@/lib/calendar-helpers';

interface InstallationMultiDatePickerProps {
  value: string[];
  onChange: (nextDates: string[]) => void;
  timeValue?: string;
  onTimeChange?: (nextTime: string) => void;
  timeLabel?: string;
  label?: string;
  helperText?: string;
  disabled?: boolean;
  compact?: boolean;
  allowClear?: boolean;
  suggestedQuickDates?: string[];
  suggestedQuickLabel?: string;
}

const WEEKDAYS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

function formatChipDate(dateKey: string): string {
  if (!isValidDateKey(dateKey)) return dateKey;
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return dt.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: 'short',
    timeZone: 'UTC',
  });
}

export function InstallationMultiDatePicker({
  value,
  onChange,
  timeValue,
  onTimeChange,
  timeLabel = 'Hora (opcional)',
  label,
  helperText,
  disabled = false,
  compact = false,
  allowClear = true,
  suggestedQuickDates,
  suggestedQuickLabel = 'Usar fechas sugeridas',
}: InstallationMultiDatePickerProps) {
  const todayKey = toLocalDateKey(new Date());
  const tomorrowKey = shiftDateKey(todayKey, 1);

  const normalized = useMemo(() => normalizeDateKeys(value), [value]);
  const selectedSet = useMemo(() => new Set(normalized), [normalized]);

  const [draftSingleInput, setDraftSingleInput] = useState<string | null>(null);
  const singleInput =
    draftSingleInput !== null ? draftSingleInput : normalized[0] || '';
  const [multiExpanded, setMultiExpanded] = useState(() => normalized.length > 1);
  const [cursorDate, setCursorDate] = useState(() =>
    normalized[0] ? new Date(`${normalized[0]}T12:00:00`) : new Date()
  );
  const [rangeStart, setRangeStart] = useState(() => normalized[0] || todayKey);
  const [rangeEnd, setRangeEnd] = useState(
    () => normalized[normalized.length - 1] || tomorrowKey
  );
  const [excludeWeekends, setExcludeWeekends] = useState(false);

  const gridDays = useMemo(
    () => buildCalendarGridDays(cursorDate, 'month'),
    [cursorDate]
  );

  const commitDates = (next: string[]) => {
    const clean = normalizeDateKeys(next);
    setDraftSingleInput(null);
    onChange(clean);
  };

  const toggleDay = (dateKey: string) => {
    if (disabled || !isValidDateKey(dateKey)) return;
    if (selectedSet.has(dateKey)) {
      commitDates(normalized.filter((d) => d !== dateKey));
    } else {
      commitDates([...normalized, dateKey]);
    }
  };

  const handleQuickSingle = (dateKey: string) => {
    if (disabled) return;
    if (normalized.length <= 1) {
      commitDates([dateKey]);
    } else if (!selectedSet.has(dateKey)) {
      commitDates([...normalized, dateKey]);
    }
  };

  const handleSingleInputChange = (nextKey: string) => {
    setDraftSingleInput(nextKey);
    if (!nextKey) {
      if (normalized.length <= 1) {
        commitDates([]);
      }
      return;
    }
    if (!isValidDateKey(nextKey)) return;
    if (normalized.length <= 1) {
      commitDates([nextKey]);
    }
  };

  const handleAddSingleInputDay = () => {
    if (disabled || !singleInput || !isValidDateKey(singleInput)) return;
    commitDates([...normalized, singleInput]);
    setMultiExpanded(true);
  };

  const handleApplyRange = () => {
    if (disabled || !rangeStart || !rangeEnd) return;
    const expanded = expandDateRange(rangeStart, rangeEnd, { excludeWeekends });
    if (expanded.length === 0) return;
    commitDates([...normalized, ...expanded]);
    setMultiExpanded(true);
  };

  const moveMonth = (dir: -1 | 1) => {
    setCursorDate((prev) => {
      const next = new Date(prev);
      next.setMonth(prev.getMonth() + dir);
      return next;
    });
  };

  const cleanSuggested = useMemo(
    () => normalizeDateKeys(suggestedQuickDates),
    [suggestedQuickDates]
  );

  const monthTitle = cursorDate.toLocaleDateString('es-ES', {
    month: 'long',
    year: 'numeric',
  });

  return (
    <div className="space-y-2.5">
      {label && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="block text-xs font-bold uppercase text-mid-grey">
            {label}
          </label>
          {normalized.length > 0 && (
            <span className="px-2 py-0.5 text-[10px] font-extrabold uppercase bg-navy/10 text-navy rounded-xs">
              {normalized.length} {normalized.length === 1 ? 'día' : 'días'}
            </span>
          )}
        </div>
      )}

      {helperText && <p className="text-[11px] text-mid-grey">{helperText}</p>}

      {/* Fila de atajos rápidos */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={disabled}
          onClick={() => handleQuickSingle(todayKey)}
          className={`px-2.5 py-1 text-xs font-bold border rounded-xs transition-colors ${
            normalized.length === 1 && normalized[0] === todayKey
              ? 'bg-navy text-white border-navy'
              : 'bg-off-white text-charcoal border-border hover:border-navy'
          }`}
        >
          Hoy
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => handleQuickSingle(tomorrowKey)}
          className={`px-2.5 py-1 text-xs font-bold border rounded-xs transition-colors ${
            normalized.length === 1 && normalized[0] === tomorrowKey
              ? 'bg-navy text-white border-navy'
              : 'bg-off-white text-charcoal border-border hover:border-navy'
          }`}
        >
          Mañana
        </button>

        {cleanSuggested.length > 0 && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              commitDates(cleanSuggested);
              if (cleanSuggested.length > 1) setMultiExpanded(true);
            }}
            className="px-2.5 py-1 text-xs font-bold border border-petrol/40 bg-petrol/10 text-petrol hover:bg-petrol/15 rounded-xs"
          >
            {suggestedQuickLabel} ({cleanSuggested.length})
          </button>
        )}

        <button
          type="button"
          disabled={disabled}
          onClick={() => setMultiExpanded((prev) => !prev)}
          className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold border rounded-xs transition-colors ${
            multiExpanded
              ? 'bg-petrol text-white border-petrol'
              : 'bg-white text-petrol border-petrol/40 hover:bg-petrol/5'
          }`}
        >
          <CalendarPlus size={13} />
          {multiExpanded ? 'Ocultar varios días' : 'Varios días / Rango'}
          {multiExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        </button>

        {allowClear && normalized.length > 0 && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => commitDates([])}
            className="ml-auto inline-flex items-center gap-1 px-2 py-1 text-[11px] font-bold text-danger border border-danger/30 bg-danger/5 hover:bg-danger/10 rounded-xs"
          >
            <Trash2 size={12} /> Limpiar
          </button>
        )}
      </div>

      {/* Selector rápido de 1 fecha (sin fricción para el caso más habitual) */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="date"
          disabled={disabled}
          aria-label={label || 'Seleccionar fecha'}
          value={singleInput}
          onChange={(e) => handleSingleInputChange(e.target.value)}
          className={`flex-1 min-w-[170px] px-3 ${
            compact ? 'py-1.5 text-xs' : 'py-2 text-sm'
          } bg-bg-input border border-border text-charcoal`}
        />
        {(normalized.length >= 1 || multiExpanded) && (
          <button
            type="button"
            disabled={disabled || !singleInput || !isValidDateKey(singleInput)}
            onClick={handleAddSingleInputDay}
            className={`inline-flex items-center gap-1 px-3 ${
              compact ? 'py-1.5 text-[11px]' : 'py-2 text-xs'
            } font-bold bg-navy text-white hover:bg-navy-dark rounded-xs disabled:opacity-40`}
          >
            <Plus size={13} /> Añadir día
          </button>
        )}
      </div>

      {/* Hora opcional (si el selector padre habilita onTimeChange) */}
      {onTimeChange && (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <label className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase text-mid-grey">
            <Clock size={12} className="text-petrol" /> {timeLabel}:
          </label>
          <input
            type="time"
            disabled={disabled}
            aria-label={timeLabel}
            value={timeValue || ''}
            onChange={(e) => onTimeChange(e.target.value)}
            className={`px-2.5 ${
              compact ? 'py-1 text-xs' : 'py-1.5 text-sm'
            } bg-bg-input border border-border text-charcoal rounded-xs`}
          />
          {timeValue?.trim() ? (
            <button
              type="button"
              disabled={disabled}
              onClick={() => onTimeChange('')}
              className="text-[11px] font-bold text-mid-grey hover:text-danger underline"
            >
              Quitar hora
            </button>
          ) : (
            <span className="text-[11px] text-mid-grey">
              Déjalo vacío si solo importa el día
            </span>
          )}
        </div>
      )}

      {/* Panel multi-día sin límite: mini-calendario interactivo + generador de rango */}
      {multiExpanded && (
        <div className="p-3 bg-off-white/80 border border-border rounded-sm space-y-3">
          {/* Rango rápido */}
          <div className="space-y-2 pb-2.5 border-b border-border/70">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-navy flex items-center gap-1.5">
              <Calendar size={12} className="text-magenta" /> Añadir rango de fechas
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <span className="block text-[10px] font-bold uppercase text-mid-grey mb-0.5">
                  Desde
                </span>
                <input
                  type="date"
                  disabled={disabled}
                  value={rangeStart}
                  onChange={(e) => setRangeStart(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-white border border-border text-xs text-charcoal"
                />
              </div>
              <div>
                <span className="block text-[10px] font-bold uppercase text-mid-grey mb-0.5">
                  Hasta
                </span>
                <input
                  type="date"
                  disabled={disabled}
                  value={rangeEnd}
                  onChange={(e) => setRangeEnd(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-white border border-border text-xs text-charcoal"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-dark-grey cursor-pointer select-none">
                <input
                  type="checkbox"
                  disabled={disabled}
                  checked={excludeWeekends}
                  onChange={(e) => setExcludeWeekends(e.target.checked)}
                  className="accent-magenta"
                />
                Excluir fines de semana
              </label>
              <button
                type="button"
                disabled={disabled || !rangeStart || !rangeEnd}
                onClick={handleApplyRange}
                className="px-3 py-1.5 bg-petrol hover:bg-navy text-white text-[11px] font-bold uppercase tracking-wider rounded-xs disabled:opacity-50"
              >
                Aplicar rango
              </button>
            </div>
          </div>

          {/* Mini calendario clicable (soporta días seguidos o salteados sin límite) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <button
                type="button"
                disabled={disabled}
                onClick={() => moveMonth(-1)}
                className="p-1 bg-white border border-border hover:border-navy rounded-xs text-charcoal"
                aria-label="Mes anterior"
              >
                <ChevronLeft size={14} />
              </button>
              <span className="text-xs font-extrabold text-navy capitalize">
                {monthTitle}
              </span>
              <button
                type="button"
                disabled={disabled}
                onClick={() => moveMonth(1)}
                className="p-1 bg-white border border-border hover:border-navy rounded-xs text-charcoal"
                aria-label="Mes siguiente"
              >
                <ChevronRight size={14} />
              </button>
            </div>

            <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold text-mid-grey">
              {WEEKDAYS.map((w) => (
                <div key={w} className="py-0.5">
                  {w}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1">
              {gridDays.map((cell) => {
                const isSelected = selectedSet.has(cell.dateKey);
                const isToday = cell.dateKey === todayKey;
                return (
                  <button
                    key={cell.dateKey}
                    type="button"
                    disabled={disabled}
                    onClick={() => toggleDay(cell.dateKey)}
                    className={`h-7 text-[11px] font-bold rounded-xs border transition-colors ${
                      isSelected
                        ? 'bg-navy text-white border-navy'
                        : isToday
                        ? 'bg-magenta/10 text-magenta border-magenta/50 hover:bg-navy/10'
                        : cell.inCurrentMonth
                        ? 'bg-white text-charcoal border-border hover:border-navy'
                        : 'bg-off-white text-mid-grey/60 border-border/50 hover:border-navy/40'
                    }`}
                  >
                    {cell.date.getDate()}
                  </button>
                );
              })}
            </div>
            <p className="text-[10px] text-mid-grey">
              Haz clic en cualquier día para añadirlo o quitarlo (sin límite de jornadas).
            </p>
          </div>
        </div>
      )}

      {/* Resumen + chips de días seleccionados */}
      {normalized.length > 0 && (
        <div className="p-2.5 bg-navy/[0.04] border border-navy/20 rounded-sm space-y-2">
          <p className="text-xs font-bold text-navy">
            {formatInstallationDatesSummary(normalized, 'medium', timeValue)}
          </p>
          <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
            {normalized.map((dateKey, idx) => (
              <span
                key={dateKey}
                className="inline-flex items-center gap-1 px-2 py-0.5 bg-white border border-navy/30 text-[11px] font-bold text-navy rounded-xs"
              >
                {normalized.length > 1 && (
                  <span className="text-magenta font-extrabold">D{idx + 1}:</span>
                )}
                {formatChipDate(dateKey)}
                {!disabled && (
                  <button
                    type="button"
                    onClick={() => toggleDay(dateKey)}
                    className="text-mid-grey hover:text-danger ml-0.5"
                    aria-label={`Quitar día ${dateKey}`}
                  >
                    <X size={11} />
                  </button>
                )}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
