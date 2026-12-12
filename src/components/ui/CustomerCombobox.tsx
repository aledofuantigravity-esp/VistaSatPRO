'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Building2, Check, ChevronDown, Plus, Search, X } from 'lucide-react';
import { searchCustomers } from '@/lib/customer-helpers';
import { normalizeSearchText } from '@/lib/search-helpers';
import type { Customer } from '@/types/database';

export type CustomerComboboxMode = 'create-or-select' | 'select-only' | 'filter';

interface CustomerComboboxProps {
  mode: CustomerComboboxMode;
  customers: readonly Customer[];
  selectedCustomerId: string;
  onSelectCustomer: (customerId: string) => void;
  manualName?: string;
  onManualNameChange?: (name: string) => void;
  onClearSelection?: () => void;
  counts?: Record<string, { total: number; active: number }>;
  placeholder?: string;
  allLabel?: string;
  compact?: boolean;
  maxResults?: number;
  inputId?: string;
  ariaLabel?: string;
}

function formatCustomerMeta(customer: Customer): string {
  const parts: string[] = [];
  if (customer.tax_id) parts.push(`CIF: ${customer.tax_id}`);
  if (customer.city) parts.push(customer.city);
  const contact = [customer.contact_name, customer.contact_phone].filter(Boolean).join(' · ');
  if (contact) parts.push(contact);
  return parts.join(' · ');
}

function renderHighlightedName(name: string, query: string) {
  const q = query.trim();
  if (!q) return name;

  const lowerName = name.toLowerCase();
  const lowerQ = q.toLowerCase();
  let start = lowerName.indexOf(lowerQ);
  let len = q.length;

  // Respaldo sin tildes cuando la longitud carácter a carácter coincide tras NFD sencillo
  if (start < 0) {
    const firstToken = normalizeSearchText(q).split(' ')[0];
    if (firstToken && firstToken.length >= 2) {
      const strippedName = name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      if (strippedName.length === name.length) {
        start = strippedName.indexOf(firstToken);
        len = firstToken.length;
      }
    }
  }

  if (start < 0) return name;
  return (
    <>
      {name.slice(0, start)}
      <mark className="bg-magenta/15 text-navy font-bold px-0.5 rounded-[1px]">
        {name.slice(start, start + len)}
      </mark>
      {name.slice(start + len)}
    </>
  );
}

/**
 * Buscador inteligente reutilizable de clientes con soporte para:
 * - Alta manual o selección existente (`create-or-select`) en Nueva Tarea.
 * - Selección obligatoria (`select-only`) en Editar Parte.
 * - Filtro con opción global (`filter`) en Informes.
 */
export function CustomerCombobox({
  mode,
  customers,
  selectedCustomerId,
  onSelectCustomer,
  manualName = '',
  onManualNameChange,
  onClearSelection,
  counts,
  placeholder,
  allLabel = 'Todos los clientes',
  compact = false,
  maxResults = 10,
  inputId,
  ariaLabel,
}: CustomerComboboxProps) {
  const generatedId = useId();
  const controlId = inputId || `customer-combobox-${generatedId}`;
  const listboxId = `${controlId}-listbox`;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const [isOpen, setIsOpen] = useState(false);
  const [queryText, setQueryText] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const selectedCustomer = useMemo(
    () =>
      selectedCustomerId && selectedCustomerId !== 'all'
        ? customers.find((c) => c.id === selectedCustomerId) || null
        : null,
    [customers, selectedCustomerId]
  );

  const activeQuery = mode === 'create-or-select' ? manualName : queryText;

  const { items, totalMatches } = useMemo(
    () =>
      searchCustomers(customers, activeQuery, {
        limit: maxResults,
        counts,
      }),
    [customers, activeQuery, maxResults, counts]
  );

  const showAllOption =
    mode === 'filter' &&
    (!activeQuery.trim() ||
      normalizeSearchText(allLabel).includes(normalizeSearchText(activeQuery)));

  const showCreateManualOption =
    mode === 'create-or-select' && manualName.trim().length > 0;

  const totalActions =
    (showAllOption ? 1 : 0) + items.length + (showCreateManualOption ? 1 : 0);

  const safeHighlightIndex =
    totalActions > 0 ? Math.min(highlightedIndex, totalActions - 1) : -1;

  // Cerrar el desplegable al pulsar fuera conservando el texto manual en `create-or-select`
  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        if (mode !== 'create-or-select') {
          setQueryText('');
        }
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, mode]);

  useEffect(() => {
    if (!isOpen || safeHighlightIndex < 0) return;
    optionRefs.current[safeHighlightIndex]?.scrollIntoView({ block: 'nearest' });
  }, [isOpen, safeHighlightIndex]);

  const closeDropdown = () => {
    setIsOpen(false);
    if (mode !== 'create-or-select') {
      setQueryText('');
    }
  };

  const handleChooseCustomer = (id: string) => {
    onSelectCustomer(id);
    setIsOpen(false);
    if (mode !== 'create-or-select') {
      setQueryText('');
    }
  };

  const handleConfirmManualCreate = () => {
    setIsOpen(false);
  };

  const handleSwitchSelectedCustomer = () => {
    if (onClearSelection) {
      onClearSelection();
    } else {
      onSelectCustomer('');
      onManualNameChange?.('');
    }
    setHighlightedIndex(0);
    setIsOpen(true);
    setTimeout(() => {
      inputRef.current?.focus();
    }, 0);
  };

  // En `create-or-select`, cuando ya hay cliente existente seleccionado, mostrar tarjeta compacta
  if (mode === 'create-or-select' && selectedCustomer) {
    const metaLine = formatCustomerMeta(selectedCustomer);
    return (
      <div
        ref={containerRef}
        className="w-full border-2 border-navy bg-navy/5 px-3 py-2.5 rounded-sm flex items-center justify-between gap-2.5"
      >
        <div className="flex items-start gap-2.5 min-w-0">
          <span className="p-2 bg-navy text-white rounded-xs flex-shrink-0 mt-0.5">
            <Building2 size={16} />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-bold text-navy truncate">
                {selectedCustomer.name}
              </span>
              <span className="px-1.5 py-0.5 bg-navy text-white text-[10px] font-bold uppercase tracking-wide rounded-xs flex-shrink-0">
                Seleccionado
              </span>
            </div>
            <p className="text-xs text-mid-grey truncate mt-0.5">
              {metaLine || 'Cliente registrado en el directorio'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleSwitchSelectedCustomer}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-xs font-bold border border-navy/40 bg-white text-navy hover:bg-navy hover:text-white rounded-xs transition-colors flex-shrink-0"
        >
          <X size={13} />
          Cambiar
        </button>
      </div>
    );
  }

  const closedDisplayValue =
    mode === 'filter'
      ? selectedCustomer
        ? selectedCustomer.name
        : allLabel
      : selectedCustomer?.name || '';

  const inputValue =
    mode === 'create-or-select'
      ? manualName
      : isOpen
      ? queryText
      : closedDisplayValue;

  const resolvedPlaceholder =
    placeholder ||
    (mode === 'create-or-select'
      ? 'Buscar cliente por nombre, CIF, ciudad o teléfono, o escribir uno nuevo...'
      : mode === 'filter'
      ? selectedCustomer
        ? selectedCustomer.name
        : `${allLabel} (escribe para buscar...)`
      : selectedCustomer
      ? selectedCustomer.name
      : 'Buscar cliente...');

  const canClearInput =
    (mode === 'create-or-select' && manualName.length > 0) ||
    (mode === 'filter' && (isOpen ? queryText.length > 0 : selectedCustomerId !== 'all')) ||
    (mode === 'select-only' && isOpen && queryText.length > 0);

  const handleClearInput = () => {
    if (mode === 'create-or-select') {
      onManualNameChange?.('');
    } else if (mode === 'filter') {
      if (isOpen && queryText.length > 0) {
        setQueryText('');
      } else {
        onSelectCustomer('all');
        setQueryText('');
      }
    } else {
      setQueryText('');
    }
    setHighlightedIndex(0);
    setIsOpen(true);
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setHighlightedIndex(0);
        return;
      }
      if (totalActions > 0) {
        setHighlightedIndex((prev) => (prev + 1) % totalActions);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setHighlightedIndex(Math.max(0, totalActions - 1));
        return;
      }
      if (totalActions > 0) {
        setHighlightedIndex((prev) => (prev - 1 + totalActions) % totalActions);
      }
      return;
    }

    if (e.key === 'Enter' && isOpen && totalActions > 0 && safeHighlightIndex >= 0) {
      e.preventDefault();
      const offset = showAllOption ? 1 : 0;
      if (showAllOption && safeHighlightIndex === 0) {
        handleChooseCustomer('all');
        return;
      }
      const customerIdx = safeHighlightIndex - offset;
      if (customerIdx >= 0 && customerIdx < items.length) {
        handleChooseCustomer(items[customerIdx].id);
        return;
      }
      if (showCreateManualOption) {
        handleConfirmManualCreate();
      }
      return;
    }

    if (e.key === 'Escape' && isOpen) {
      e.preventDefault();
      e.stopPropagation();
      closeDropdown();
    }
  };

  const inputSizingClass = compact
    ? 'pl-8 pr-12 py-2 text-xs min-h-[38px]'
    : 'pl-9 pr-14 py-2.5 text-sm min-h-[44px]';

  let optionCounter = 0;

  return (
    <div ref={containerRef} className="relative">
      <div className="relative flex items-center">
        <Search
          size={compact ? 14 : 16}
          aria-hidden="true"
          className="absolute left-3 text-mid-grey pointer-events-none"
        />
        <input
          ref={inputRef}
          id={controlId}
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-label={ariaLabel || 'Buscar cliente'}
          autoComplete="off"
          value={inputValue}
          onFocus={() => {
            if (mode !== 'create-or-select') {
              setQueryText('');
            }
            setHighlightedIndex(0);
            setIsOpen(true);
          }}
          onClick={() => {
            if (!isOpen) {
              if (mode !== 'create-or-select') {
                setQueryText('');
              }
              setHighlightedIndex(0);
              setIsOpen(true);
            }
          }}
          onChange={(e) => {
            const nextVal = e.target.value;
            if (mode === 'create-or-select') {
              if (selectedCustomerId) onSelectCustomer('');
              onManualNameChange?.(nextVal);
            } else {
              setQueryText(nextVal);
            }
            setHighlightedIndex(0);
            if (!isOpen) setIsOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder={resolvedPlaceholder}
          className={`w-full bg-bg-input border border-border text-charcoal placeholder:text-mid-grey/80 focus:outline-none focus:border-navy rounded-xs ${inputSizingClass}`}
        />

        <div className="absolute right-2 flex items-center gap-1">
          {canClearInput && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleClearInput}
              title="Limpiar"
              aria-label="Limpiar búsqueda"
              className="p-1 text-mid-grey hover:text-magenta rounded-xs transition-colors"
            >
              <X size={compact ? 13 : 15} />
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            aria-label={isOpen ? 'Cerrar lista de clientes' : 'Abrir lista de clientes'}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (isOpen) {
                closeDropdown();
              } else {
                if (mode !== 'create-or-select') {
                  setQueryText('');
                }
                setHighlightedIndex(0);
                setIsOpen(true);
                inputRef.current?.focus();
              }
            }}
            className="p-1 text-mid-grey hover:text-navy transition-colors"
          >
            <ChevronDown
              size={compact ? 14 : 16}
              className={`transition-transform ${isOpen ? 'rotate-180' : ''}`}
            />
          </button>
        </div>
      </div>

      {isOpen && (
        <div
          id={listboxId}
          role="listbox"
          className="absolute left-0 right-0 mt-1 bg-white border border-border shadow-lg rounded-xs z-30 max-h-64 overflow-y-auto divide-y divide-border/50"
        >
          {showAllOption && (() => {
            const idx = optionCounter++;
            const isHighlighted = idx === safeHighlightIndex;
            const isSelected = selectedCustomerId === 'all';
            return (
              <button
                key="__all__"
                ref={(el) => {
                  optionRefs.current[idx] = el;
                }}
                type="button"
                role="option"
                aria-selected={isSelected}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setHighlightedIndex(idx)}
                onClick={() => handleChooseCustomer('all')}
                className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-xs transition-colors ${
                  isHighlighted
                    ? 'bg-navy/10 text-navy'
                    : isSelected
                    ? 'bg-off-white text-navy font-bold'
                    : 'text-charcoal hover:bg-off-white'
                }`}
              >
                <span className="font-bold">{allLabel}</span>
                {isSelected && <Check size={14} className="text-magenta flex-shrink-0" />}
              </button>
            );
          })()}

          {items.map((customer) => {
            const idx = optionCounter++;
            const isHighlighted = idx === safeHighlightIndex;
            const isSelected = selectedCustomerId === customer.id;
            const metaLine = formatCustomerMeta(customer);
            const cCount = counts?.[customer.id];

            return (
              <button
                key={customer.id}
                ref={(el) => {
                  optionRefs.current[idx] = el;
                }}
                type="button"
                role="option"
                aria-selected={isSelected}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setHighlightedIndex(idx)}
                onClick={() => handleChooseCustomer(customer.id)}
                className={`w-full px-3 py-2.5 text-left flex items-start justify-between gap-2 transition-colors ${
                  isHighlighted
                    ? 'bg-navy/10'
                    : isSelected
                    ? 'bg-navy/5'
                    : 'hover:bg-off-white'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-charcoal leading-tight truncate">
                    {renderHighlightedName(customer.name, activeQuery)}
                  </p>
                  {metaLine && (
                    <p className="text-[11px] text-mid-grey truncate mt-0.5">
                      {metaLine}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-1.5 flex-shrink-0 mt-0.5">
                  {cCount && cCount.active > 0 && (
                    <span className="px-1.5 py-0.5 bg-off-white border border-border text-[10px] font-bold text-navy rounded-xs">
                      {cCount.active} act.
                    </span>
                  )}
                  {isSelected && <Check size={14} className="text-magenta" />}
                </div>
              </button>
            );
          })}

          {items.length === 0 && !showAllOption && (
            <div className="px-3 py-2.5 text-xs text-mid-grey">
              {activeQuery.trim()
                ? 'No hay coincidencias exactas en el directorio.'
                : 'No hay clientes registrados todavía.'}
            </div>
          )}

          {totalMatches > items.length && (
            <div className="px-3 py-1.5 bg-off-white text-[11px] text-mid-grey">
              Mostrando {items.length} de {totalMatches} coincidencias · sigue escribiendo para acotar
            </div>
          )}

          {showCreateManualOption && (() => {
            const idx = optionCounter++;
            const isHighlighted = idx === safeHighlightIndex;
            return (
              <button
                key="__create_manual__"
                ref={(el) => {
                  optionRefs.current[idx] = el;
                }}
                type="button"
                role="option"
                aria-selected={false}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setHighlightedIndex(idx)}
                onClick={handleConfirmManualCreate}
                className={`w-full px-3 py-2.5 text-left border-t border-border flex items-center gap-2 text-xs font-bold text-magenta transition-colors ${
                  isHighlighted ? 'bg-magenta/15' : 'bg-magenta/5 hover:bg-magenta/10'
                }`}
              >
                <Plus size={15} className="flex-shrink-0" />
                <span className="truncate">
                  Crear nuevo cliente «{manualName.trim()}»
                </span>
              </button>
            );
          })()}
        </div>
      )}
    </div>
  );
}
