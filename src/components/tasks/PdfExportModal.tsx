'use client';

import { useState } from 'react';
import { Building2, FileDown, ShieldCheck, SlidersHorizontal, X } from 'lucide-react';
import type { PdfExportPreferences } from '@/lib/pdf-generator';
import type { PdfVariant } from '@/lib/pdf-helpers';
import type { TaskType } from '@/types/database';

interface PdfExportModalProps {
  taskCode: string;
  taskType?: TaskType;
  photoCount?: number;
  commentCount?: number;
  hasCrmDeliveryNote?: boolean;
  generatingVariant: PdfVariant | null;
  onClose: () => void;
  onSelectVariant: (
    variant: PdfVariant,
    preferences: PdfExportPreferences
  ) => Promise<void>;
}

export function PdfExportModal({
  taskCode,
  taskType = 'rma_incident',
  photoCount = 0,
  commentCount = 0,
  hasCrmDeliveryNote = false,
  generatingVariant,
  onClose,
  onSelectVariant,
}: PdfExportModalProps) {
  const isBusy = Boolean(generatingVariant);
  const [includePhotos, setIncludePhotos] = useState(true);
  const [includeComments, setIncludeComments] = useState(true);
  const [includeAuditTrail, setIncludeAuditTrail] = useState(true);
  const [includeCrmDeliveryNote, setIncludeCrmDeliveryNote] = useState(false);

  const buildPreferences = (): PdfExportPreferences => ({
    includePhotos,
    includeComments,
    includeAuditTrail,
    includeCrmDeliveryNote,
  });

  return (
    <div
      className="fixed inset-0 z-50 bg-charcoal/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => {
        if (!isBusy) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="pdf-export-title"
    >
      <div
        className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-lg shadow-elevated overflow-hidden max-h-[92dvh] flex flex-col mobile-sheet-enter"
        style={{ paddingBottom: 'var(--safe-bottom)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-navy text-white px-5 py-3.5 border-b-4 border-magenta flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <FileDown size={18} className="text-magenta flex-shrink-0" />
            <h3 id="pdf-export-title" className="text-sm font-bold truncate">
              Descargar Parte en PDF · {taskCode}
            </h3>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="p-1 text-white/80 hover:text-white disabled:opacity-40"
            aria-label="Cerrar selector de PDF"
          >
            <X size={20} />
          </button>
        </div>

        <div className="p-5 space-y-3.5 overflow-y-auto">
          <p className="text-xs font-medium text-dark-grey">
            Selecciona qué versión del documento PDF deseas generar y descargar:
          </p>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => void onSelectVariant('client', buildPreferences())}
            className="w-full text-left p-4 rounded-sm border-2 border-border hover:border-success hover:bg-emerald-50/40 transition-colors disabled:opacity-60 cursor-pointer space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-sm font-extrabold text-navy">
                <Building2 size={16} className="text-success" />
                {generatingVariant === 'client' ? 'Generando PDF Cliente...' : 'PDF para Cliente'}
              </span>
              <span className="px-2 py-0.5 text-[10px] font-extrabold uppercase bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-xs">
                Comercial
              </span>
            </div>
            <p className="text-xs text-mid-grey leading-relaxed">
              Copia limpia lista para entregar al cliente: contacto directo y{' '}
              <strong>email del técnico asignado</strong>, trabajos realizados, materiales/productos,
              fotografías y firma de conformidad (sin prioridad, cotejos ni historial interno).
            </p>
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => void onSelectVariant('internal', buildPreferences())}
            className="w-full text-left p-4 rounded-sm border-2 border-border hover:border-navy hover:bg-navy/[0.03] transition-colors disabled:opacity-60 cursor-pointer space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-sm font-extrabold text-navy">
                <ShieldCheck size={16} className="text-magenta" />
                {generatingVariant === 'internal'
                  ? 'Generando PDF Interno...'
                  : 'PDF Interno (Completo)'}
              </span>
              <span className="px-2 py-0.5 text-[10px] font-extrabold uppercase bg-navy/10 text-navy border border-navy/25 rounded-xs">
                Uso Interno SAT
              </span>
            </div>
            <p className="text-xs text-mid-grey leading-relaxed">
              Informe completo para gestión SAT: incluye además <strong>Notas Técnicas</strong>,
              Chat Interno, costes orientativos de repuestos, contexto CXC/SLA, Audit Trail y{' '}
              <strong>código QR</strong> de acceso rápido al parte.
            </p>
          </button>

          {/* Opciones rápidas antes de generar */}
          <div className="p-3 bg-off-white border border-border rounded-xs space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-navy">
              <SlidersHorizontal size={13} className="text-magenta" />
              Opciones rápidas de contenido
            </div>

            <div className="space-y-1.5 text-xs text-charcoal">
              <label
                className={`flex items-center gap-2 ${
                  photoCount === 0 ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                }`}
              >
                <input
                  type="checkbox"
                  checked={includePhotos && photoCount > 0}
                  disabled={photoCount === 0 || isBusy}
                  onChange={(e) => setIncludePhotos(e.target.checked)}
                  className="accent-navy w-4 h-4"
                />
                <span>
                  Incluir fotografías adjuntas ({photoCount}){' '}
                  <span className="text-[11px] text-mid-grey">
                    — desmarcar para PDF ligero
                  </span>
                </span>
              </label>

              {(taskType === 'cxc_incident' || taskType === 'project_incident') && hasCrmDeliveryNote && (
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeCrmDeliveryNote}
                    disabled={isBusy}
                    onChange={(e) => setIncludeCrmDeliveryNote(e.target.checked)}
                    className="accent-navy w-4 h-4"
                  />
                  <span>
                    {taskType === 'project_incident'
                      ? 'Mostrar Nº de Pedido / Albarán también en Copia Cliente'
                      : 'Mostrar Nº de Albarán CRM también en Copia Cliente'}
                  </span>
                </label>
              )}

              <div className="pt-1 border-t border-border/60 space-y-1.5">
                <label
                  className={`flex items-center gap-2 ${
                    commentCount === 0 ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={includeComments && commentCount > 0}
                    disabled={commentCount === 0 || isBusy}
                    onChange={(e) => setIncludeComments(e.target.checked)}
                    className="accent-navy w-4 h-4"
                  />
                  <span>Incluir Chat Interno en PDF Interno ({commentCount})</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeAuditTrail}
                    disabled={isBusy}
                    onChange={(e) => setIncludeAuditTrail(e.target.checked)}
                    className="accent-navy w-4 h-4"
                  />
                  <span>Incluir Historial Cronológico (Audit Trail) en PDF Interno</span>
                </label>
              </div>
            </div>
          </div>

          <div className="pt-1 border-t border-border flex justify-end">
            <button
              type="button"
              disabled={isBusy}
              onClick={onClose}
              className="text-xs font-bold text-mid-grey hover:text-charcoal px-2 py-1 disabled:opacity-40"
            >
              Cancelar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
