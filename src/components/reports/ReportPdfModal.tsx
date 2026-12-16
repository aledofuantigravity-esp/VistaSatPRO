'use client';

import { useEffect, useState } from 'react';
import {
  Building2,
  CalendarClock,
  Check,
  FileDown,
  FileText,
  Printer,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import {
  REPORT_PDF_TEMPLATES,
  type ReportAnnexMode,
  type ReportPdfSectionsConfig,
  type ReportTemplateId,
} from '@/lib/report-pdf-extended';

export interface ReportPdfExportSelection {
  templateId: ReportTemplateId;
  sections: ReportPdfSectionsConfig;
  directorNotes: string;
}

interface ReportPdfModalProps {
  taskCount: number;
  customerFilterLabel?: string;
  isSingleCustomer: boolean;
  generating: boolean;
  onClose: () => void;
  onExport: (selection: ReportPdfExportSelection) => Promise<void>;
}

const TEMPLATE_ORDER: ReportTemplateId[] = [
  'executive_master',
  'client_360',
  'fleet_audit',
  'tech_performance',
  'installations_ops',
];

function TemplateIcon({ id, size = 16 }: { id: ReportTemplateId; size?: number }) {
  switch (id) {
    case 'executive_master':
      return <ShieldCheck size={size} className="text-magenta" />;
    case 'client_360':
      return <Building2 size={size} className="text-success" />;
    case 'fleet_audit':
      return <Printer size={size} className="text-petrol" />;
    case 'tech_performance':
      return <Users size={size} className="text-navy" />;
    case 'installations_ops':
      return <CalendarClock size={size} className="text-petrol" />;
  }
}

export function ReportPdfModal({
  taskCount,
  customerFilterLabel,
  isSingleCustomer,
  generating,
  onClose,
  onExport,
}: ReportPdfModalProps) {
  const [templateId, setTemplateId] = useState<ReportTemplateId>('executive_master');
  const [sections, setSections] = useState<ReportPdfSectionsConfig>(
    () => ({ ...REPORT_PDF_TEMPLATES.executive_master.defaultSections })
  );
  const [directorNotes, setDirectorNotes] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !generating) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [generating, onClose]);

  const activeTemplate = REPORT_PDF_TEMPLATES[templateId];
  const isClientTemplate = activeTemplate.isClientSafe;

  const handleSelectTemplate = (id: ReportTemplateId) => {
    setTemplateId(id);
    setSections({ ...REPORT_PDF_TEMPLATES[id].defaultSections });
  };

  const toggleSection = (
    key: Exclude<keyof ReportPdfSectionsConfig, 'annexMode'>
  ) => {
    if (
      isClientTemplate &&
      (key === 'includeTechBreakdown' ||
        key === 'includeCustomerBreakdown' ||
        key === 'includePartsCosts')
    ) {
      return;
    }
    setSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-charcoal/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => {
        if (!generating) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-pdf-modal-title"
    >
      <div
        className="bg-white w-full sm:max-w-3xl rounded-t-lg sm:rounded-lg shadow-elevated overflow-hidden max-h-[92dvh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-navy text-white px-5 py-3.5 flex items-center justify-between gap-2 border-b-2 border-magenta flex-shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <FileDown size={18} className="text-magenta flex-shrink-0" />
            <h3 id="report-pdf-modal-title" className="text-sm font-bold truncate">
              Estudio de Informes PDF ({taskCount} parte{taskCount === 1 ? '' : 's'})
            </h3>
          </div>
          <button
            type="button"
            disabled={generating}
            onClick={onClose}
            className="p-1 text-white/80 hover:text-white disabled:opacity-40 cursor-pointer"
            aria-label="Cerrar selector de informe PDF"
          >
            <X size={20} />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
          {/* 1. Plantillas */}
          <div className="space-y-2">
            <p className="text-xs font-extrabold uppercase tracking-wider text-navy">
              1. Elige una plantilla de informe
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {TEMPLATE_ORDER.map((id) => {
                const tmpl = REPORT_PDF_TEMPLATES[id];
                const selected = templateId === id;
                return (
                  <button
                    key={id}
                    type="button"
                    disabled={generating}
                    onClick={() => handleSelectTemplate(id)}
                    className={`text-left p-3 rounded-sm border-2 transition-colors cursor-pointer space-y-1 ${
                      selected
                        ? tmpl.isClientSafe
                          ? 'border-success bg-emerald-50/45'
                          : 'border-navy bg-navy/[0.04]'
                        : 'border-border hover:border-navy/50 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-charcoal">
                        <TemplateIcon id={id} size={15} />
                        {tmpl.title}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 text-[9px] font-extrabold uppercase rounded-xs border ${
                          tmpl.isClientSafe
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                            : 'bg-magenta/10 text-magenta border-magenta/30'
                        }`}
                      >
                        {tmpl.badge}
                      </span>
                    </div>
                    <p className="text-[11px] text-mid-grey leading-snug">
                      {tmpl.subtitle}
                    </p>
                  </button>
                );
              })}
            </div>

            {isClientTemplate && !isSingleCustomer && (
              <div className="p-2.5 bg-amber-50 border-l-4 border-amber-500 text-[11px] text-amber-950">
                Consejo: si quieres entregar un dossier 360º a un cliente específico, filtra
                primero por ese cliente en el panel de filtros. Se omitirán automáticamente datos
                internos, rendimiento técnico y costes.
              </div>
            )}
            {isClientTemplate && isSingleCustomer && customerFilterLabel && (
              <div className="p-2.5 bg-emerald-50 border-l-4 border-success text-[11px] text-emerald-950 font-semibold">
                Dossier limpio preparado para: <strong>{customerFilterLabel}</strong> (sin costes
                internos ni otros clientes).
              </div>
            )}
          </div>

          {/* 2. Capítulos modulares */}
          <div className="space-y-2 pt-2 border-t border-border/70">
            <p className="text-xs font-extrabold uppercase tracking-wider text-navy">
              2. Personaliza los bloques a incluir
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              {(
                [
                  {
                    key: 'includeCoverAndToc',
                    label: 'Portada ejecutiva, hallazgos e índice',
                    internalOnly: false,
                  },
                  {
                    key: 'includeComparison',
                    label: 'Comparativa periodo anterior (Δ %) y dptos.',
                    internalOnly: false,
                  },
                  {
                    key: 'includeCharts',
                    label: 'Gráficas de evolución, backlog y tipos',
                    internalOnly: false,
                  },
                  {
                    key: 'includeInstallations',
                    label: 'Instalaciones / Montajes y productos',
                    internalOnly: false,
                  },
                  {
                    key: 'includeFleetAudit',
                    label: 'Auditoría de Parque CXC / RMA y reincidencias',
                    internalOnly: false,
                  },
                  {
                    key: 'includeTechBreakdown',
                    label: 'Rendimiento del equipo y fichas técnicas',
                    internalOnly: true,
                  },
                  {
                    key: 'includeCustomerBreakdown',
                    label: 'Distribución y carga por clientes',
                    internalOnly: true,
                  },
                  {
                    key: 'includePartsCosts',
                    label: 'Consumo de repuestos y costes orientativos',
                    internalOnly: true,
                  },
                ] as const
              ).map((item) => {
                const blocked = isClientTemplate && item.internalOnly;
                const checked = !blocked && sections[item.key];
                return (
                  <label
                    key={item.key}
                    className={`flex items-center gap-2 p-2 rounded-xs border text-xs select-none ${
                      blocked
                        ? 'bg-off-white/60 border-border/50 text-mid-grey cursor-not-allowed opacity-65'
                        : checked
                        ? 'bg-navy/[0.04] border-navy/35 text-charcoal font-semibold cursor-pointer'
                        : 'bg-white border-border text-dark-grey cursor-pointer'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={generating || blocked}
                      onChange={() => toggleSection(item.key)}
                      className="accent-navy"
                    />
                    <span className="truncate">{item.label}</span>
                  </label>
                );
              })}
            </div>

            {/* Nivel de detalle del Anexo */}
            <div className="pt-1 flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-dark-grey inline-flex items-center gap-1">
                <FileText size={13} className="text-magenta" /> Anexo de partes:
              </span>
              {(
                [
                  { id: 'none', label: 'Sin anexo' },
                  { id: 'summary', label: 'Tabla resumida (compacto)' },
                  { id: 'extended', label: 'Fichas extendidas (resoluciones y materiales)' },
                ] as Array<{ id: ReportAnnexMode; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={generating}
                  onClick={() =>
                    setSections((prev) => ({ ...prev, annexMode: opt.id }))
                  }
                  className={`px-2.5 py-1 text-[11px] font-bold rounded-xs border transition-colors cursor-pointer ${
                    sections.annexMode === opt.id
                      ? 'bg-magenta text-white border-magenta'
                      : 'bg-off-white text-dark-grey border-border hover:border-navy'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* 3. Comentarios manuales de Dirección / Comercial */}
          <div className="space-y-1.5 pt-2 border-t border-border/70">
            <label
              htmlFor="report-director-notes"
              className="block text-xs font-extrabold uppercase tracking-wider text-navy"
            >
              3. {isClientTemplate ? 'Observaciones para el cliente' : 'Conclusiones de Dirección'} (opcional)
            </label>
            <textarea
              id="report-director-notes"
              rows={2}
              value={directorNotes}
              disabled={generating}
              onChange={(e) => setDirectorNotes(e.target.value)}
              placeholder={
                isClientTemplate
                  ? 'Ej. Resumen mensual del servicio técnico y recomendaciones preventivas...'
                  : 'Ej. Priorizar sustitución de equipos reincidentes y cierre de backlog >15 días...'
              }
              className="w-full px-3 py-2 bg-bg-input border border-border text-xs text-charcoal rounded-xs"
            />
          </div>
        </div>

        <div className="px-5 py-3.5 bg-off-white border-t border-border flex flex-wrap items-center justify-between gap-3 flex-shrink-0">
          <span className="text-[11px] text-mid-grey inline-flex items-center gap-1">
            <Check size={13} className="text-success" />
            Plantilla activa: <strong className="text-charcoal">{activeTemplate.title}</strong>
          </span>
          <div className="flex items-center gap-2.5">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={generating}
              onClick={onClose}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="accent"
              size="sm"
              isLoading={generating}
              onClick={() =>
                void onExport({
                  templateId,
                  sections,
                  directorNotes,
                })
              }
            >
              <FileDown size={14} /> Generar Informe PDF
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
