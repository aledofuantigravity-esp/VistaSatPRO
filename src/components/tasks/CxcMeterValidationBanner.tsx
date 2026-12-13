'use client';

import { AlertTriangle, Info } from 'lucide-react';
import type { CxcMeterValidationResult } from '@/lib/equipment-history';

interface CxcMeterValidationBannerProps {
  validation: CxcMeterValidationResult;
  onApplySuggestion?: (field: 'bw' | 'color', value: number) => void;
}

/**
 * Muestra la última lectura CXC de referencia y avisos no bloqueantes
 * cuando una lectura introducida es menor a la anterior o presenta un salto inusual.
 */
export function CxcMeterValidationBanner({
  validation,
  onApplySuggestion,
}: CxcMeterValidationBannerProps) {
  const { warnings, latestReference } = validation;
  const hasRef = Boolean(latestReference.bw || latestReference.color);

  if (!hasRef && warnings.length === 0) return null;

  return (
    <div className="space-y-1.5">
      {hasRef && (
        <p className="text-[11px] text-navy/80 bg-navy/[0.04] border border-navy/15 px-2.5 py-1.5 rounded-xs flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
          <span className="font-bold">Última lectura registrada:</span>
          {latestReference.bw && (
            <span>
              B/N <strong>{latestReference.bw.value.toLocaleString('es-ES')}</strong>
            </span>
          )}
          {latestReference.color && (
            <span>
              Color <strong>{latestReference.color.value.toLocaleString('es-ES')}</strong>
            </span>
          )}
          <span className="text-mid-grey">
            ({latestReference.bw?.code || latestReference.color?.code})
          </span>
        </p>
      )}

      {warnings.map((w) => {
        const isLower = w.kind === 'lower_than_previous';
        return (
          <div
            key={`${w.field}-${w.kind}`}
            role="alert"
            className={`p-2.5 border-l-4 text-xs rounded-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 ${
              isLower
                ? 'bg-amber-50 border-amber-500 text-charcoal'
                : 'bg-sky-50 border-petrol text-charcoal'
            }`}
          >
            <div className="flex items-start gap-2 min-w-0">
              {isLower ? (
                <AlertTriangle
                  size={15}
                  className="text-amber-600 flex-shrink-0 mt-0.5"
                />
              ) : (
                <Info size={15} className="text-petrol flex-shrink-0 mt-0.5" />
              )}
              <span className="leading-snug">{w.message}</span>
            </div>
            {w.suggestedValue != null && onApplySuggestion && (
              <button
                type="button"
                onClick={() => onApplySuggestion(w.field, w.suggestedValue!)}
                className="self-start sm:self-center flex-shrink-0 px-2.5 py-1 bg-white border border-amber-400 text-amber-900 hover:bg-amber-100 text-[11px] font-bold rounded-xs transition-colors tabular-nums"
              >
                Usar {w.suggestedValue.toLocaleString('es-ES')}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
