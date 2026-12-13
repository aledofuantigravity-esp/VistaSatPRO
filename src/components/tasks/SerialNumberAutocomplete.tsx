'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Printer } from 'lucide-react';
import {
  findSerialZeroVariationMatches,
  normalizeSerialNumber,
  suggestEquipmentsBySerial,
  type EquipmentSerialSuggestion,
} from '@/lib/equipment-history';
import { EQUIPMENT_STATUS_META, type Equipment } from '@/types/database';

interface SerialZeroVariationNoticeProps {
  equipments: readonly Equipment[];
  value: string;
  customerId?: string | null;
  onSelectEquipment: (equipment: Equipment) => void;
  disabled?: boolean;
}

/**
 * Aviso ámbar no bloqueante cuando el Nº de Serie tecleado coincide por variación de
 * `00` finales o `0` iniciales con algún equipo ya registrado en Parque / Reparaciones.
 */
export function SerialZeroVariationNotice({
  equipments,
  value,
  customerId,
  onSelectEquipment,
  disabled = false,
}: SerialZeroVariationNoticeProps) {
  const matches = useMemo(
    () =>
      disabled
        ? []
        : findSerialZeroVariationMatches(equipments, value, customerId),
    [disabled, equipments, value, customerId]
  );

  if (matches.length === 0) return null;

  return (
    <div className="mt-1.5 p-2.5 bg-amber-50 border border-amber-300 text-amber-950 rounded-xs text-xs space-y-1.5">
      <div className="flex items-start gap-1.5 font-bold">
        <AlertTriangle size={14} className="text-amber-600 flex-shrink-0 mt-0.5" />
        <span>
          ¿Te refieres a {matches.length === 1 ? 'este equipo ya registrado' : 'uno de estos equipos ya registrados'}? ({matches[0].reasonLabel})
        </span>
      </div>
      <div className="space-y-1.5">
        {matches.slice(0, 3).map(({ equipment: eq, isSameCustomer, reasonLabel }) => (
          <div
            key={eq.id}
            className="flex flex-wrap items-center justify-between gap-2 bg-white/85 border border-amber-200 px-2.5 py-1.5 rounded-xs"
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-extrabold text-navy">S/N {eq.serial_number}</span>
                <span className="px-1.5 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-900 rounded-xs">
                  {reasonLabel}
                </span>
                {isSameCustomer && (
                  <span className="px-1.5 py-0.5 text-[10px] font-bold bg-navy/10 text-navy rounded-xs">
                    Este cliente
                  </span>
                )}
              </div>
              <p className="text-[11px] text-dark-grey truncate">
                {eq.model} · {eq.customer?.name || 'Sin cliente asignado'}
              </p>
            </div>
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                onSelectEquipment(eq);
              }}
              onClick={() => onSelectEquipment(eq)}
              className="px-2.5 py-1 bg-navy text-white text-[11px] font-bold rounded-xs hover:bg-navy-dark transition-colors flex-shrink-0"
            >
              Usar S/N «{eq.serial_number}»
            </button>
          </div>
        ))}
      </div>
      <p className="text-[11px] text-amber-800/90 leading-snug">
        Si se trata de otra máquina distinta, ignora este aviso y se creará su ficha nueva al guardar.
      </p>
    </div>
  );
}

interface SerialNumberAutocompleteProps {
  value: string;
  onChange: (value: string) => void;
  equipments: readonly Equipment[];
  customerId?: string | null;
  onSelectEquipment: (equipment: Equipment) => void;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  inputId?: string;
  inputClassName?: string;
  hideVariationWarning?: boolean;
}

function renderHighlightedSerial(serial: string, query: string) {
  const normQ = normalizeSerialNumber(query);
  if (normQ.length < 2) return serial;
  const upperSerial = serial.toUpperCase();
  const idx = upperSerial.indexOf(normQ);
  if (idx < 0) return serial;
  return (
    <>
      {serial.slice(0, idx)}
      <mark className="bg-magenta/15 text-navy font-extrabold px-0.5 rounded-[1px]">
        {serial.slice(idx, idx + normQ.length)}
      </mark>
      {serial.slice(idx + normQ.length)}
    </>
  );
}

/**
 * Autocompletado inteligente de Nº de Serie conectado a Parque / Reparaciones (CXC y RMA).
 * Reconoce variaciones habituales por `00` finales y `0` iniciales, prioriza máquinas
 * del cliente actual y muestra el modelo y cliente de cada equipo sugerido.
 */
export function SerialNumberAutocomplete({
  value,
  onChange,
  equipments,
  customerId,
  onSelectEquipment,
  placeholder = 'Ej. 08000404100',
  disabled = false,
  required = false,
  inputId,
  inputClassName = 'w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal disabled:opacity-60',
  hideVariationWarning = false,
}: SerialNumberAutocompleteProps) {
  const generatedId = useId();
  const controlId = inputId || `sn-autocomplete-${generatedId}`;
  const listboxId = `${controlId}-listbox`;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);

  const suggestions = useMemo(
    () =>
      disabled
        ? []
        : suggestEquipmentsBySerial(equipments, value, {
            preferredCustomerId: customerId,
            limit: 8,
          }),
    [disabled, equipments, value, customerId]
  );

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handlePick = (item: EquipmentSerialSuggestion) => {
    onSelectEquipment(item.equipment);
    setIsOpen(false);
    setHighlightedIndex(-1);
  };

  const showDropdown = isOpen && !disabled && suggestions.length > 0;
  const activeOptionId =
    showDropdown && highlightedIndex >= 0 && highlightedIndex < suggestions.length
      ? `${listboxId}-opt-${highlightedIndex}`
      : undefined;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!showDropdown) {
      if (e.key === 'ArrowDown' && suggestions.length > 0) {
        setIsOpen(true);
        setHighlightedIndex(0);
        e.preventDefault();
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        prev <= 0 ? suggestions.length - 1 : prev - 1
      );
    } else if (e.key === 'Enter' && highlightedIndex >= 0 && suggestions[highlightedIndex]) {
      e.preventDefault();
      handlePick(suggestions[highlightedIndex]);
    } else if (e.key === 'Escape') {
      setIsOpen(false);
      setHighlightedIndex(-1);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <input
        id={controlId}
        type="text"
        role="combobox"
        aria-expanded={showDropdown}
        aria-controls={showDropdown ? listboxId : undefined}
        aria-activedescendant={activeOptionId}
        aria-autocomplete="list"
        autoComplete="off"
        disabled={disabled}
        required={required}
        value={value}
        onFocus={() => {
          if (!disabled) setIsOpen(true);
        }}
        onBlur={() => {
          setTimeout(() => setIsOpen(false), 140);
        }}
        onChange={(e) => {
          onChange(e.target.value);
          setIsOpen(true);
          setHighlightedIndex(-1);
        }}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        className={inputClassName}
      />

      {showDropdown && (
        <ul
          id={listboxId}
          role="listbox"
          className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-navy/35 rounded-xs shadow-elevated max-h-64 overflow-y-auto divide-y divide-border/60"
        >
          {suggestions.map((item, idx) => {
            const eq = item.equipment;
            const isHighlighted = idx === highlightedIndex;
            const isExact =
              normalizeSerialNumber(value) ===
              normalizeSerialNumber(eq.serial_number);
            const isZeroVar =
              item.reason === 'trailing_zeros' ||
              item.reason === 'leading_zeros' ||
              item.reason === 'zeros_variation';
            return (
              <li
                key={eq.id}
                id={`${listboxId}-opt-${idx}`}
                role="option"
                aria-selected={isHighlighted}
              >
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handlePick(item);
                  }}
                  className={`w-full text-left px-3 py-2 flex items-start justify-between gap-2 transition-colors ${
                    isHighlighted ? 'bg-navy/10' : 'hover:bg-navy/[0.04]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Printer size={13} className="text-magenta flex-shrink-0" />
                      <span className="text-xs font-extrabold text-navy">
                        {renderHighlightedSerial(eq.serial_number, value)}
                      </span>
                      {isZeroVar && (
                        <span className="px-1.5 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-900 rounded-xs">
                          {item.reasonLabel}
                        </span>
                      )}
                      {item.isSameCustomer && (
                        <span className="px-1.5 py-0.5 text-[10px] font-bold bg-navy/10 text-navy rounded-xs">
                          Este cliente
                        </span>
                      )}
                      {eq.status !== 'active' && (
                        <span className="px-1.5 py-0.5 text-[10px] font-bold bg-off-white border border-border text-mid-grey rounded-xs">
                          {EQUIPMENT_STATUS_META[eq.status].label}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] font-semibold text-charcoal truncate mt-0.5">
                      {eq.model}
                    </p>
                    <p className="text-[11px] text-mid-grey truncate">
                      {eq.customer?.name || 'Sin cliente asignado'}
                      {eq.customer?.city ? ` · ${eq.customer.city}` : ''}
                    </p>
                  </div>
                  {isExact && (
                    <Check size={14} className="text-success flex-shrink-0 mt-0.5" />
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {!hideVariationWarning && (
        <SerialZeroVariationNotice
          equipments={equipments}
          value={value}
          customerId={customerId}
          onSelectEquipment={(eq) => {
            onSelectEquipment(eq);
            setIsOpen(false);
          }}
          disabled={disabled}
        />
      )}
    </div>
  );
}
