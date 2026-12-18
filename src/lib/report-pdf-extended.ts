import { jsPDF } from 'jspdf';
import { getScopeDisplayLabel, resolveDepartment } from '@/lib/departments';
import { getEffectiveInstallationScheduledDates } from '@/lib/installation-dates';
import { getEffectiveInstallationProducts } from '@/lib/installation-products';
import { getMerchandiseDeliveryNotes } from '@/lib/merchandise-checks';
import { formatDurationLabel, sanitizePdfText } from '@/lib/pdf-helpers';
import {
  PDF_COLORS as COLOR,
  PDF_FONT,
  applyPdfTheme,
  drawShopTopBar,
  drawUnifiedPdfFooter,
  setPdfDraw,
  setPdfFill,
  setPdfText,
  type RgbTuple,
} from '@/lib/pdf-theme';
import {
  formatIsoDateEs,
  type ExtendedReportAnalytics,
  type ReportMetricDelta,
} from '@/lib/report-analytics-extended';
import type { ReportFiltersSummary } from '@/lib/report-analytics';
import {
  getInstallationVocabulary,
  getTaskTypeShortLabel,
} from '@/lib/task-type-labels';
import {
  EQUIPMENT_STATUS_META,
  getTaskStatusLabel,
  normalizeTaskStatus,
  resolveTaskType,
  TASK_PRIORITY_META,
  type AdminDepartmentScope,
  type Task,
  type TaskType,
} from '@/types/database';

export type ReportTemplateId =
  | 'executive_master'
  | 'client_360'
  | 'fleet_audit'
  | 'tech_performance'
  | 'installations_ops';

export type ReportAnnexMode = 'none' | 'summary' | 'extended';

export interface ReportPdfSectionsConfig {
  includeCoverAndToc: boolean;
  includeComparison: boolean;
  includeCharts: boolean;
  includeTechBreakdown: boolean;
  includeCustomerBreakdown: boolean;
  includeFleetAudit: boolean;
  includeInstallations: boolean;
  includePartsCosts: boolean;
  annexMode: ReportAnnexMode;
}

export interface ReportTemplateDescriptor {
  id: ReportTemplateId;
  title: string;
  subtitle: string;
  badge: string;
  isClientSafe: boolean;
  defaultSections: ReportPdfSectionsConfig;
}

export const REPORT_PDF_TEMPLATES: Record<ReportTemplateId, ReportTemplateDescriptor> = {
  executive_master: {
    id: 'executive_master',
    title: 'Informe Maestro de Dirección',
    subtitle:
      'Dossier ejecutivo completo con portada, comparativa de periodos, gráficas, parque, equipo, clientes, costes y anexo detallado.',
    badge: 'Completo',
    isClientSafe: false,
    defaultSections: {
      includeCoverAndToc: true,
      includeComparison: true,
      includeCharts: true,
      includeTechBreakdown: true,
      includeCustomerBreakdown: true,
      includeFleetAudit: true,
      includeInstallations: true,
      includePartsCosts: true,
      annexMode: 'extended',
    },
  },
  client_360: {
    id: 'client_360',
    title: 'Dossier 360º para Cliente',
    subtitle:
      'Informe limpio y comercial para entregar al cliente: servicio prestado, parque, instalaciones realizadas y actuaciones (sin costes ni datos internos).',
    badge: 'Comercial',
    isClientSafe: true,
    defaultSections: {
      includeCoverAndToc: true,
      includeComparison: true,
      includeCharts: true,
      includeTechBreakdown: false,
      includeCustomerBreakdown: false,
      includeFleetAudit: true,
      includeInstallations: true,
      includePartsCosts: false,
      annexMode: 'extended',
    },
  },
  fleet_audit: {
    id: 'fleet_audit',
    title: 'Auditoría de Parque y Reincidencias (CXC / RMA)',
    subtitle:
      'Centrado en máquinas problemáticas, evolución de contadores, consumo de repuestos por máquina/cliente y partes asociados.',
    badge: 'Parque',
    isClientSafe: false,
    defaultSections: {
      includeCoverAndToc: true,
      includeComparison: true,
      includeCharts: false,
      includeTechBreakdown: false,
      includeCustomerBreakdown: true,
      includeFleetAudit: true,
      includeInstallations: false,
      includePartsCosts: true,
      annexMode: 'extended',
    },
  },
  tech_performance: {
    id: 'tech_performance',
    title: 'Desempeño de Equipo Técnico',
    subtitle:
      'Evaluación detallada por técnico: volumen, tasa de cierre, tiempos laborables, cumplimiento SLA, carga abierta y fichas individuales.',
    badge: 'Equipo',
    isClientSafe: false,
    defaultSections: {
      includeCoverAndToc: false,
      includeComparison: true,
      includeCharts: true,
      includeTechBreakdown: true,
      includeCustomerBreakdown: false,
      includeFleetAudit: false,
      includeInstallations: false,
      includePartsCosts: false,
      annexMode: 'summary',
    },
  },
  installations_ops: {
    id: 'installations_ops',
    title: 'Operaciones de Instalaciones / Montajes',
    subtitle:
      'Cumplimiento de fechas acordadas, cotejos de mercancía, albaranes CRM, ranking de productos instalados con S/N y anexo de montajes.',
    badge: 'Operativa',
    isClientSafe: false,
    defaultSections: {
      includeCoverAndToc: true,
      includeComparison: true,
      includeCharts: true,
      includeTechBreakdown: true,
      includeCustomerBreakdown: true,
      includeFleetAudit: false,
      includeInstallations: true,
      includePartsCosts: false,
      annexMode: 'extended',
    },
  },
};

export interface ExtendedReportPdfInput {
  templateId: ReportTemplateId;
  sections: ReportPdfSectionsConfig;
  analytics: ExtendedReportAnalytics;
  tasks: Task[];
  filters: ReportFiltersSummary;
  departmentScope: AdminDepartmentScope;
  generatedBy?: string;
  directorNotes?: string;
  logoDataUrl?: string | null;
}

const TYPE_COLOR: Record<TaskType, RgbTuple> = {
  installation: COLOR.PETROL,
  rma_incident: COLOR.NAVY,
  cxc_incident: COLOR.MAGENTA,
  project_incident: COLOR.WARNING,
  task: COLOR.PLUM,
};

function formatCurrencyEur(amount: number): string {
  return `${amount.toFixed(2).replace('.', ',')} EUR`;
}

function formatDeltaBadge(delta: ReportMetricDelta): { text: string; color: RgbTuple } | null {
  if (delta.deltaPct === null || delta.trend === 'none') return null;
  const sign = delta.deltaPct > 0 ? '+' : '';
  const color =
    delta.isPositive === true
      ? COLOR.SUCCESS
      : delta.isPositive === false
      ? COLOR.DANGER
      : COLOR.MID_GREY;
  return { text: `${sign}${delta.deltaPct}% vs ant.`, color };
}

function slugifyPart(val: string): string {
  return val
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 26);
}

export function buildExtendedReportPdfFilename(input: ExtendedReportPdfInput): string {
  const datePart = new Date().toISOString().slice(0, 10);
  const tmpl = REPORT_PDF_TEMPLATES[input.templateId];
  const custSlug =
    tmpl.isClientSafe && input.filters.isSingleCustomer && input.filters.customerName
      ? `_${slugifyPart(input.filters.customerName)}`
      : '';
  return `VistaSatPRO_${input.templateId}${custSlug}_${datePart}.pdf`;
}

async function urlToDataUrlSafe(url: string): Promise<string | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result));
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/**
 * Genera un informe PDF corporativo modular (desde resumen ejecutivo hasta dossier extenso de >15 págs).
 */
export function generateExtendedReportPDF(input: ExtendedReportPdfInput): Blob {
  const template = REPORT_PDF_TEMPLATES[input.templateId];
  const isClient = template.isClientSafe;

  // Regla de privacidad estricta en Dossier para Cliente
  const sec: ReportPdfSectionsConfig = isClient
    ? {
        ...input.sections,
        includeTechBreakdown: false,
        includeCustomerBreakdown: false,
        includePartsCosts: false,
      }
    : input.sections;

  const { analytics, filters, tasks } = input;
  const { base, comparison } = analytics;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  applyPdfTheme(doc);
  const pageWidth = doc.internal.pageSize.getWidth();
  const M = 14;
  const CW = pageWidth - M * 2; // 182 mm
  const MAX_Y = 276;

  const setColorFill = (rgb: RgbTuple) => setPdfFill(doc, rgb);
  const setColorDraw = (rgb: RgbTuple) => setPdfDraw(doc, rgb);
  const setColorText = (rgb: RgbTuple) => setPdfText(doc, rgb);

  let y = 0;

  const periodLabel =
    filters.dateFrom || filters.dateTo
      ? `${filters.dateFrom ? formatIsoDateEs(filters.dateFrom) : 'Inicio'} a ${
          filters.dateTo ? formatIsoDateEs(filters.dateTo) : 'Hoy'
        }`
      : 'Todo el histórico';

  const drawWhiteBrandWordmark = (x: number, wy: number, size: number) => {
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(size);
    setColorText(COLOR.WHITE);
    doc.text('Vista', x, wy);
    const w1 = doc.getTextWidth('Vista');
    setColorText(COLOR.MAGENTA);
    doc.text('Sat', x + w1, wy);
    const w2 = doc.getTextWidth('Sat');
    setColorText(COLOR.WHITE);
    doc.text('PRO', x + w1 + w2, wy);
  };

  const drawContinuationHeader = () => {
    drawShopTopBar(doc);
    setColorFill(COLOR.NAVY);
    doc.rect(0, 2, pageWidth, 12, 'F');
    drawWhiteBrandWordmark(M, 9.6, 10.5);
    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(7.6);
    setColorText(COLOR.WHITE);
    doc.text(
      sanitizePdfText(`${template.title} · ${periodLabel}`),
      pageWidth - M,
      9.4,
      { align: 'right' }
    );
    y = 20;
  };

  const addPageClean = () => {
    doc.addPage();
    drawContinuationHeader();
  };

  const ensureSpace = (needed: number) => {
    if (y + needed > MAX_Y) {
      addPageClean();
    }
  };

  const drawSectionHeading = (title: string, subtitle?: string) => {
    ensureSpace(15);
    setColorFill(COLOR.MAGENTA);
    doc.rect(M, y, 2.2, 5.4, 'F');
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(10);
    setColorText(COLOR.NAVY_DARK);
    doc.text(sanitizePdfText(title), M + 4.5, y + 4.3);
    y += 6.2;
    if (subtitle) {
      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(7.6);
      setColorText(COLOR.MID_GREY);
      doc.text(sanitizePdfText(subtitle), M + 4.5, y + 2.2);
      y += 4.2;
    }
    setColorDraw(COLOR.BORDER);
    doc.setLineWidth(0.25);
    doc.line(M, y, M + CW, y);
    y += 3.5;
  };

  const drawTableHeader = (
    cols: Array<{ label: string; x: number; align?: 'left' | 'center' | 'right' }>
  ) => {
    setColorFill(COLOR.NAVY);
    doc.rect(M, y, CW, 6.8, 'F');
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(6.8);
    setColorText(COLOR.WHITE);
    for (const c of cols) {
      doc.text(sanitizePdfText(c.label.toUpperCase()), c.x, y + 4.6, {
        align: c.align || 'left',
      });
    }
    y += 6.8;
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // 1. PORTADA EJECUTIVA E ÍNDICE (OPCIONAL)
  // ═══════════════════════════════════════════════════════════════════════════
  if (sec.includeCoverAndToc) {
    drawShopTopBar(doc);
    setColorFill(COLOR.NAVY);
    doc.rect(0, 2, pageWidth, 56, 'F');
    setColorFill(COLOR.MAGENTA);
    doc.rect(0, 58, pageWidth, 1.8, 'F');

    if (input.logoDataUrl) {
      try {
        doc.addImage(input.logoDataUrl, 'PNG', M, 10, 14, 14);
      } catch {
        // Ignorar si la imagen no carga
      }
    }
    const brandX = input.logoDataUrl ? M + 18 : M;
    drawWhiteBrandWordmark(brandX, 17, 16);

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(17);
    setColorText(COLOR.WHITE);
    doc.text(sanitizePdfText(template.title), M, 35);

    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(9.5);
    setColorText([220, 229, 245]);
    const scopeLine =
      isClient && filters.isSingleCustomer && filters.customerName
        ? `Cliente: ${filters.customerName} · Periodo: ${periodLabel}`
        : `Ámbito: ${getScopeDisplayLabel(input.departmentScope)} · Periodo: ${periodLabel}`;
    doc.text(sanitizePdfText(scopeLine), M, 43);

    doc.setFontSize(8);
    setColorText([190, 205, 232]);
    doc.text(
      sanitizePdfText(
        `Emitido el ${new Date().toLocaleString('es-ES')} · ${
          isClient ? 'Edición para Cliente' : `Uso Interno · Por: ${input.generatedBy || 'Sistema'}`
        }`
      ),
      M,
      51
    );

    y = 66;

    // Caja de filtros aplicados
    setColorFill(COLOR.STRIP_BG);
    setColorDraw(COLOR.BORDER);
    doc.setLineWidth(0.25);
    doc.rect(M, y, CW, 13, 'FD');
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(7.5);
    setColorText(COLOR.NAVY_DARK);
    doc.text('ALCANCE Y FILTROS DEL INFORME', M + 3.5, y + 4.8);
    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(7.6);
    setColorText(COLOR.CHARCOAL);
    const filterSummary = [
      `Partes analizados: ${tasks.length}`,
      `Tipo: ${filters.typeLabel || 'Todos'}`,
      !isClient ? `Técnico: ${filters.technicianName || 'Todos'}` : null,
      !isClient ? `Cliente: ${filters.customerName || 'Todos'}` : null,
      `Estado: ${filters.statusLabel || 'Todos'}`,
    ]
      .filter(Boolean)
      .join('  ·  ');
    doc.text(sanitizePdfText(filterSummary), M + 3.5, y + 10);
    y += 18;

    // Conclusiones automáticas clave
    const cleanNarrative = analytics.executiveNarrative.filter((line) =>
      isClient ? !/coste|tarifa|repuestos asciende/i.test(line) : true
    );
    if (cleanNarrative.length > 0) {
      drawSectionHeading(
        'Hallazgos Clave del Periodo',
        'Síntesis automática calculada sobre los datos reales filtrados'
      );
      for (const bullet of cleanNarrative) {
        const lines = doc.splitTextToSize(sanitizePdfText(`• ${bullet}`), CW - 6) as string[];
        ensureSpace(lines.length * 4 + 2);
        doc.setFont(PDF_FONT, 'normal');
        doc.setFontSize(8.2);
        setColorText(COLOR.CHARCOAL);
        doc.text(lines, M + 2, y + 2.8);
        y += lines.length * 4 + 1.5;
      }
      y += 3;
    }

    // Observaciones manuales de Dirección / Comercial
    if (input.directorNotes?.trim()) {
      const noteLines = doc.splitTextToSize(
        sanitizePdfText(input.directorNotes.trim()),
        CW - 8
      ) as string[];
      const boxH = Math.max(16, noteLines.length * 4.2 + 9);
      ensureSpace(boxH + 4);
      setColorFill(COLOR.SOFT_NAVY);
      setColorDraw(COLOR.NAVY);
      doc.setLineWidth(0.35);
      doc.rect(M, y, CW, boxH, 'FD');
      setColorFill(COLOR.NAVY);
      doc.rect(M, y, 2.2, boxH, 'F');
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(8);
      setColorText(COLOR.NAVY);
      doc.text(
        isClient ? 'OBSERVACIONES Y RECOMENDACIONES' : 'CONCLUSIONES DE DIRECCIÓN',
        M + 5,
        y + 5.2
      );
      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(8);
      setColorText(COLOR.CHARCOAL);
      doc.text(noteLines, M + 5, y + 10);
      y += boxH + 5;
    }

    // Índice de capítulos incluidos
    const tocItems: string[] = ['1. Cuadro de Mando e Indicadores KPI'];
    let idx = 2;
    if (sec.includeCharts) tocItems.push(`${idx++}. Gráficas de Evolución, Backlog y SLA`);
    if (sec.includeInstallations && analytics.installationCompliance.total > 0) {
      tocItems.push(`${idx++}. Instalaciones / Montajes y Productos`);
    }
    if (sec.includeFleetAudit && analytics.equipmentRows.length > 0) {
      tocItems.push(`${idx++}. Auditoría de Parque CXC / RMA y Reincidencias`);
    }
    if (sec.includeTechBreakdown && analytics.extendedTechs.length > 0) {
      tocItems.push(`${idx++}. Rendimiento del Equipo Técnico y Fichas`);
    }
    if (sec.includeCustomerBreakdown && analytics.extendedCustomers.length > 0) {
      tocItems.push(`${idx++}. Distribución y Carga por Clientes`);
    }
    if (sec.includePartsCosts && base.consumedParts.length > 0) {
      tocItems.push(`${idx++}. Desglose de Repuestos y Costes Orientativos`);
    }
    if (sec.annexMode !== 'none' && tasks.length > 0) {
      tocItems.push(
        `${idx++}. Anexo ${
          sec.annexMode === 'extended' ? 'Extendido (Fichas Completas)' : 'Resumido'
        } de Partes (${tasks.length})`
      );
    }

    ensureSpace(tocItems.length * 4.5 + 14);
    drawSectionHeading('Contenido del Documento');
    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(8.2);
    setColorText(COLOR.DARK_GREY);
    for (const item of tocItems) {
      doc.text(sanitizePdfText(item), M + 4, y + 3);
      y += 4.6;
    }

    // Empezar el cuerpo principal en la página 2 limpia
    addPageClean();
  } else {
    // Sin portada: cabecera compacta en página 1
    drawShopTopBar(doc);
    setColorFill(COLOR.NAVY);
    doc.rect(0, 2, pageWidth, 24, 'F');
    setColorFill(COLOR.MAGENTA);
    doc.rect(0, 26, pageWidth, 1.4, 'F');
    if (input.logoDataUrl) {
      try {
        doc.addImage(input.logoDataUrl, 'PNG', M, 6, 12, 12);
      } catch {
        // Silencioso
      }
    }
    drawWhiteBrandWordmark(input.logoDataUrl ? M + 15 : M, 12.5, 13);
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(11);
    setColorText(COLOR.WHITE);
    doc.text(sanitizePdfText(template.title), M, 21.5);
    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(8);
    setColorText([215, 225, 242]);
    doc.text(
      sanitizePdfText(`Periodo: ${periodLabel} · ${tasks.length} parte(s)`),
      pageWidth - M,
      21,
      { align: 'right' }
    );
    y = 32;
  }

  // Observaciones manuales cuando no hay portada
  if (!sec.includeCoverAndToc && input.directorNotes?.trim()) {
    const noteLines = doc.splitTextToSize(
      sanitizePdfText(input.directorNotes.trim()),
      CW - 8
    ) as string[];
    const boxH = Math.max(15, noteLines.length * 4.2 + 8.5);
    ensureSpace(boxH + 4);
    setColorFill(COLOR.SOFT_NAVY);
    setColorDraw(COLOR.NAVY);
    doc.setLineWidth(0.35);
    doc.rect(M, y, CW, boxH, 'FD');
    setColorFill(COLOR.NAVY);
    doc.rect(M, y, 2.2, boxH, 'F');
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(8);
    setColorText(COLOR.NAVY);
    doc.text(
      isClient ? 'OBSERVACIONES Y RECOMENDACIONES' : 'CONCLUSIONES DE DIRECCIÓN',
      M + 5,
      y + 5
    );
    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(8);
    setColorText(COLOR.CHARCOAL);
    doc.text(noteLines, M + 5, y + 9.8);
    y += boxH + 5;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 2. CUADRO DE MANDO KPI + COMPARATIVA PERIODO ANTERIOR + TECH VS PROJECT
  // ═══════════════════════════════════════════════════════════════════════════
  drawSectionHeading(
    'Cuadro de Mando e Indicadores KPI',
    sec.includeComparison && comparison.hasPreviousPeriod
      ? `Comparativa automática frente al periodo previo (${comparison.previousRangeLabel})`
      : undefined
  );

  const kpiCards: Array<{
    label: string;
    value: string;
    sub: string;
    accent: RgbTuple;
    delta?: ReportMetricDelta;
  }> = [
    {
      label: 'TOTAL PARTES',
      value: String(base.kpis.total),
      sub: `${base.kpis.open} abiertos · ${base.kpis.cancelled} cancel.`,
      accent: COLOR.NAVY,
      delta: comparison.total,
    },
    {
      label: 'COMPLETADOS',
      value: String(base.kpis.completed),
      sub: `Tasa de cierre: ${base.kpis.closeRate}%`,
      accent: COLOR.SUCCESS,
      delta: comparison.completed,
    },
    {
      label: 'TIEMPO MEDIO',
      value: base.kpis.avgHoursFormatted,
      sub: `${base.kpis.closedWithDurationCount} cierres L-V`,
      accent: COLOR.PETROL,
      delta: comparison.avgHours,
    },
    {
      label: 'CUMPLIMIENTO SLA',
      value:
        base.kpis.slaCompliancePct !== null ? `${base.kpis.slaCompliancePct}%` : '—',
      sub: `${base.kpis.slaOverdueCount} vencidos / ${base.kpis.slaTrackedCount}`,
      accent:
        base.kpis.slaOverdueCount > 0 ? COLOR.DANGER : COLOR.SUCCESS,
      delta: comparison.slaCompliancePct,
    },
  ];

  const cardGap = 3.2;
  const cardW = (CW - cardGap * 3) / 4;
  const cardH = 22;
  ensureSpace(cardH + 4);

  kpiCards.forEach((c, idx) => {
    const cx = M + idx * (cardW + cardGap);
    setColorFill(COLOR.OFF_WHITE);
    setColorDraw(COLOR.BORDER);
    doc.setLineWidth(0.25);
    doc.rect(cx, y, cardW, cardH, 'FD');
    setColorFill(c.accent);
    doc.rect(cx, y, cardW, 1.5, 'F');

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(6.5);
    setColorText(COLOR.MID_GREY);
    doc.text(sanitizePdfText(c.label), cx + 3, y + 5.6);

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(13.5);
    setColorText(COLOR.CHARCOAL);
    doc.text(sanitizePdfText(c.value), cx + 3, y + 12.6);

    const badge =
      sec.includeComparison && c.delta ? formatDeltaBadge(c.delta) : null;
    if (badge) {
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(6.3);
      setColorText(badge.color);
      doc.text(sanitizePdfText(badge.text), cx + cardW - 2.5, y + 12.2, {
        align: 'right',
      });
    }

    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(6.5);
    setColorText(COLOR.MID_GREY);
    doc.text(sanitizePdfText(c.sub), cx + 3, y + 18.8);
  });
  y += cardH + 5;

  // Comparativa Tech vs Project (solo interno cuando ámbito = all y ambos tienen datos)
  if (
    !isClient &&
    input.departmentScope === 'all' &&
    analytics.departmentComparison.length === 2
  ) {
    ensureSpace(26);
    drawTableHeader([
      { label: 'Departamento', x: M + 3 },
      { label: 'Partes', x: M + 52, align: 'right' },
      { label: 'Abiertos', x: M + 74, align: 'right' },
      { label: 'Cerrados', x: M + 96, align: 'right' },
      { label: 'Tasa', x: M + 116, align: 'right' },
      { label: 'Ø Resol.', x: M + 140, align: 'right' },
      { label: 'SLA %', x: M + 158, align: 'right' },
      { label: 'Coste Est.', x: M + CW - 3, align: 'right' },
    ]);
    analytics.departmentComparison.forEach((d, i) => {
      setColorFill(i % 2 === 0 ? COLOR.WHITE : COLOR.OFF_WHITE);
      setColorDraw(COLOR.BORDER);
      doc.setLineWidth(0.15);
      doc.rect(M, y, CW, 6.2, 'FD');
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7.5);
      setColorText(d.department === 'tech' ? COLOR.NAVY : COLOR.PETROL);
      doc.text(d.label, M + 3, y + 4.3);
      doc.setFont(PDF_FONT, 'normal');
      setColorText(COLOR.CHARCOAL);
      doc.text(String(d.total), M + 52, y + 4.3, { align: 'right' });
      doc.text(String(d.open), M + 74, y + 4.3, { align: 'right' });
      doc.text(String(d.completed), M + 96, y + 4.3, { align: 'right' });
      doc.text(`${d.closeRate}%`, M + 116, y + 4.3, { align: 'right' });
      doc.text(sanitizePdfText(d.avgHoursFormatted), M + 140, y + 4.3, {
        align: 'right',
      });
      doc.text(
        d.slaCompliancePct !== null ? `${d.slaCompliancePct}%` : '—',
        M + 158,
        y + 4.3,
        { align: 'right' }
      );
      doc.text(formatCurrencyEur(d.estimatedCost), M + CW - 3, y + 4.3, {
        align: 'right',
      });
      y += 6.2;
    });
    y += 5;
  }

  // Focos críticos abiertos (solo interno)
  if (!isClient && base.criticalTasks.length > 0) {
    drawSectionHeading(
      `Focos Críticos Abiertos (${base.criticalTasks.length})`,
      'Partes abiertos con prioridad Urgente o SLA vencido / vence hoy'
    );
    const critRows = base.criticalTasks.slice(0, 10);
    drawTableHeader([
      { label: 'Código', x: M + 3 },
      { label: 'Cliente', x: M + 28 },
      { label: 'Tipo', x: M + 84 },
      { label: 'Prioridad', x: M + 110 },
      { label: 'SLA', x: M + 132 },
      { label: 'Técnico', x: M + 156 },
      { label: 'Antig.', x: M + CW - 3, align: 'right' },
    ]);
    critRows.forEach((c, idx) => {
      ensureSpace(7);
      setColorFill(idx % 2 === 0 ? COLOR.WHITE : COLOR.DANGER_BG);
      setColorDraw(COLOR.BORDER);
      doc.setLineWidth(0.15);
      doc.rect(M, y, CW, 5.8, 'FD');
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7);
      setColorText(COLOR.NAVY);
      doc.text(sanitizePdfText(c.code), M + 3, y + 4);
      doc.setFont(PDF_FONT, 'normal');
      setColorText(COLOR.CHARCOAL);
      doc.text(sanitizePdfText(c.customerName).slice(0, 28), M + 28, y + 4);
      doc.text(sanitizePdfText(c.taskTypeLabel).slice(0, 14), M + 84, y + 4);
      setColorText(c.priority === 'urgent' ? COLOR.DANGER : COLOR.WARNING);
      doc.text(sanitizePdfText(c.priorityLabel), M + 110, y + 4);
      setColorText(c.isOverdue ? COLOR.DANGER : COLOR.DARK_GREY);
      doc.text(sanitizePdfText(c.slaLabel).slice(0, 14), M + 132, y + 4);
      setColorText(COLOR.DARK_GREY);
      doc.text(sanitizePdfText(c.technicianName).slice(0, 13), M + 156, y + 4);
      doc.text(sanitizePdfText(c.ageLabel), M + CW - 3, y + 4, { align: 'right' });
      y += 5.8;
    });
    y += 5;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 3. GRÁFICAS VECTORIALES (EVOLUCIÓN + TIPO + BACKLOG)
  // ═══════════════════════════════════════════════════════════════════════════
  if (sec.includeCharts) {
    drawSectionHeading(
      'Gráficas de Evolución, Distribución y Backlog',
      base.timelineGranularityLabel
    );

    const chartW = (CW - 4) / 2;
    const chartH = 44;
    ensureSpace(chartH + 8);

    // Gráfica izquierda: Aperturas vs Cierres
    setColorFill(COLOR.WHITE);
    setColorDraw(COLOR.BORDER);
    doc.setLineWidth(0.25);
    doc.rect(M, y, chartW, chartH, 'FD');
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(7.5);
    setColorText(COLOR.NAVY_DARK);
    doc.text('Aperturas vs Cierres', M + 3, y + 5);

    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(6.2);
    setColorFill(COLOR.NAVY);
    doc.rect(M + chartW - 32, y + 2.8, 2.5, 2.5, 'F');
    setColorText(COLOR.DARK_GREY);
    doc.text('Abiertos', M + chartW - 28.5, y + 5);
    setColorFill(COLOR.SUCCESS);
    doc.rect(M + chartW - 16, y + 2.8, 2.5, 2.5, 'F');
    doc.text('Cerrados', M + chartW - 12.5, y + 5);

    const buckets = base.timeline.slice(-10);
    const maxVal = Math.max(
      1,
      ...buckets.map((b) => Math.max(b.opened, b.closed))
    );
    const plotX = M + 4;
    const plotY = y + 9;
    const plotW = chartW - 8;
    const plotH = chartH - 16;
    setColorDraw(COLOR.BORDER);
    doc.line(plotX, plotY + plotH, plotX + plotW, plotY + plotH);

    if (buckets.length > 0) {
      const slotW = plotW / buckets.length;
      const barW = Math.min(3.4, (slotW - 2) / 2);
      buckets.forEach((b, i) => {
        const bx = plotX + i * slotW + (slotW - barW * 2 - 0.8) / 2;
        const h1 = (b.opened / maxVal) * plotH;
        const h2 = (b.closed / maxVal) * plotH;
        if (h1 > 0) {
          setColorFill(COLOR.NAVY);
          doc.rect(bx, plotY + plotH - h1, barW, h1, 'F');
        }
        if (h2 > 0) {
          setColorFill(COLOR.SUCCESS);
          doc.rect(bx + barW + 0.8, plotY + plotH - h2, barW, h2, 'F');
        }
        doc.setFont(PDF_FONT, 'normal');
        doc.setFontSize(5.4);
        setColorText(COLOR.MID_GREY);
        doc.text(
          sanitizePdfText(b.label).slice(0, 6),
          plotX + i * slotW + slotW / 2,
          plotY + plotH + 3.8,
          { align: 'center' }
        );
      });
    }

    // Gráfica derecha: Antigüedad del Backlog abierto + Distribución por Tipo
    const rightX = M + chartW + 4;
    setColorFill(COLOR.WHITE);
    setColorDraw(COLOR.BORDER);
    doc.rect(rightX, y, chartW, chartH, 'FD');
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(7.5);
    setColorText(COLOR.NAVY_DARK);
    doc.text('Antigüedad del Backlog Abierto', rightX + 3, y + 5);

    let ry = y + 10;
    const maxBucketCount = Math.max(
      1,
      ...analytics.backlogAging.map((b) => b.count)
    );
    analytics.backlogAging.forEach((b, i) => {
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(6.8);
      setColorText(COLOR.CHARCOAL);
      doc.text(b.label, rightX + 3, ry + 3);

      const barTrackX = rightX + 20;
      const barTrackW = chartW - 38;
      setColorFill(COLOR.STRIP_BG);
      doc.rect(barTrackX, ry, barTrackW, 4, 'F');
      const fillW = (b.count / maxBucketCount) * barTrackW;
      if (fillW > 0) {
        const barColor =
          i === 3 ? COLOR.DANGER : i === 2 ? COLOR.WARNING : i === 1 ? COLOR.PETROL : COLOR.SUCCESS;
        setColorFill(barColor);
        doc.rect(barTrackX, ry, fillW, 4, 'F');
      }
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(6.6);
      setColorText(COLOR.NAVY_DARK);
      doc.text(`${b.count} (${b.pct}%)`, rightX + chartW - 3, ry + 3, {
        align: 'right',
      });
      ry += 7.5;
    });

    y += chartH + 5;

    // Barras de distribución por Tipo de Parte + Tiempo Medio
    ensureSpace(base.byType.length * 6.5 + 10);
    drawTableHeader([
      { label: 'Tipo de intervención', x: M + 3 },
      { label: 'Total', x: M + 80, align: 'right' },
      { label: 'Abiertos', x: M + 104, align: 'right' },
      { label: 'Cerrados', x: M + 128, align: 'right' },
      { label: '% Peso', x: M + 150, align: 'right' },
      { label: 'Ø Resolución (L-V)', x: M + CW - 3, align: 'right' },
    ]);
    base.byType.forEach((bt, i) => {
      setColorFill(i % 2 === 0 ? COLOR.WHITE : COLOR.OFF_WHITE);
      setColorDraw(COLOR.BORDER);
      doc.setLineWidth(0.15);
      doc.rect(M, y, CW, 5.8, 'FD');
      setColorFill(TYPE_COLOR[bt.taskType]);
      doc.rect(M, y, 1.4, 5.8, 'F');
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7.2);
      setColorText(COLOR.CHARCOAL);
      doc.text(sanitizePdfText(bt.label), M + 4, y + 4);
      doc.setFont(PDF_FONT, 'normal');
      doc.text(String(bt.total), M + 80, y + 4, { align: 'right' });
      doc.text(String(bt.open), M + 104, y + 4, { align: 'right' });
      doc.text(String(bt.completed), M + 128, y + 4, { align: 'right' });
      doc.text(`${bt.pct}%`, M + 150, y + 4, { align: 'right' });
      doc.setFont(PDF_FONT, 'bold');
      setColorText(COLOR.NAVY);
      doc.text(sanitizePdfText(bt.avgFormatted), M + CW - 3, y + 4, { align: 'right' });
      y += 5.8;
    });
    y += 5;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 4. INSTALACIONES / MONTAJES Y PRODUCTOS
  // ═══════════════════════════════════════════════════════════════════════════
  const ic = analytics.installationCompliance;
  if (sec.includeInstallations && ic.total > 0) {
    const instVocab = getInstallationVocabulary(input.departmentScope);
    drawSectionHeading(
      `${instVocab.plural}: Cumplimiento y Productos Instalados`,
      `${ic.total} parte(s) · ${ic.completed} completados · ${ic.scheduled} con fecha acordada`
    );

    ensureSpace(18);
    const miniW = (CW - 9) / 4;
    const instCards = [
      {
        label: 'EN FECHA ACORDADA',
        val: ic.onTimePct !== null ? `${ic.onTimePct}%` : '—',
        sub: `${ic.onTimeCompleted} en plazo · ${ic.lateCompleted} tarde`,
      },
      {
        label: 'CON FECHA FIRME',
        val: `${ic.scheduled}/${ic.total}`,
        sub: `${ic.unscheduled} pendiente(s) de fechar`,
      },
      {
        label: 'COTEJO MERCANCÍA',
        val: `${ic.merchandiseCheckedPct}%`,
        sub: `${base.installationsSummary.merchandiseChecked} revisado(s)`,
      },
      {
        label: 'PARTE FÍSICO ADJUNTO',
        val: `${ic.physicalOrderPct}%`,
        sub: `${base.installationsSummary.physicalOrderAttached} adjunto(s)`,
      },
    ];
    instCards.forEach((c, i) => {
      const cx = M + i * (miniW + 3);
      setColorFill(COLOR.OFF_WHITE);
      setColorDraw(COLOR.BORDER);
      doc.rect(cx, y, miniW, 16, 'FD');
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(6.2);
      setColorText(COLOR.MID_GREY);
      doc.text(c.label, cx + 2.5, y + 4.5);
      doc.setFontSize(11);
      setColorText(COLOR.PETROL);
      doc.text(sanitizePdfText(c.val), cx + 2.5, y + 10);
      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(6.2);
      setColorText(COLOR.MID_GREY);
      doc.text(sanitizePdfText(c.sub), cx + 2.5, y + 14);
    });
    y += 19;

    if (ic.products.length > 0) {
      drawTableHeader([
        { label: 'Producto / Equipo a Instalar', x: M + 3 },
        { label: 'Partes', x: M + 96, align: 'right' },
        { label: 'Unidades', x: M + 116, align: 'right' },
        { label: 'Nº de Serie asociados', x: M + 124 },
      ]);
      ic.products.slice(0, 20).forEach((p, idx) => {
        ensureSpace(7);
        setColorFill(idx % 2 === 0 ? COLOR.WHITE : COLOR.OFF_WHITE);
        setColorDraw(COLOR.BORDER);
        doc.setLineWidth(0.15);
        doc.rect(M, y, CW, 5.8, 'FD');
        doc.setFont(PDF_FONT, 'bold');
        doc.setFontSize(7);
        setColorText(COLOR.CHARCOAL);
        doc.text(sanitizePdfText(p.name).slice(0, 48), M + 3, y + 4);
        doc.setFont(PDF_FONT, 'normal');
        doc.text(String(p.taskCount), M + 96, y + 4, { align: 'right' });
        doc.setFont(PDF_FONT, 'bold');
        setColorText(COLOR.NAVY);
        doc.text(String(p.qty), M + 116, y + 4, { align: 'right' });
        doc.setFont(PDF_FONT, 'normal');
        setColorText(COLOR.MID_GREY);
        doc.text(
          sanitizePdfText(p.serialNumbers.join(', ') || '—').slice(0, 32),
          M + 124,
          y + 4
        );
        y += 5.8;
      });
      y += 5;
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 5. AUDITORÍA DE PARQUE CXC / RMA Y MÁQUINAS REINCIDENTES
  // ═══════════════════════════════════════════════════════════════════════════
  if (sec.includeFleetAudit && analytics.equipmentRows.length > 0) {
    drawSectionHeading(
      `Auditoría de Parque (CXC / RMA) · ${analytics.equipmentRows.length} máquina(s)`,
      analytics.problematicEquipments.length > 0
        ? `${analytics.problematicEquipments.length} máquina(s) reincidente(s) con >= 3 incidencias`
        : 'Sin máquinas con >= 3 incidencias en el periodo filtrado'
    );

    drawTableHeader([
      { label: 'Nº Serie', x: M + 3 },
      { label: 'Modelo', x: M + 32 },
      ...(!isClient ? [{ label: 'Cliente', x: M + 74 }] : []),
      { label: 'Estado', x: M + (isClient ? 92 : 112) },
      { label: 'Avisos', x: M + (isClient ? 120 : 138), align: 'right' as const },
      { label: 'Últ. Cont. B/N', x: M + (isClient ? 152 : 162), align: 'right' as const },
      ...(!isClient
        ? [{ label: 'Coste Rep.', x: M + CW - 3, align: 'right' as const }]
        : [{ label: 'Cont. Color', x: M + CW - 3, align: 'right' as const }]),
    ]);

    analytics.equipmentRows.slice(0, 28).forEach((eq, idx) => {
      ensureSpace(6.5);
      setColorFill(
        eq.isProblematic
          ? COLOR.DANGER_BG
          : idx % 2 === 0
          ? COLOR.WHITE
          : COLOR.OFF_WHITE
      );
      setColorDraw(COLOR.BORDER);
      doc.setLineWidth(0.15);
      doc.rect(M, y, CW, 5.8, 'FD');

      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(6.8);
      setColorText(eq.isProblematic ? COLOR.DANGER : COLOR.NAVY);
      doc.text(sanitizePdfText(eq.serialNumber).slice(0, 15), M + 3, y + 4);

      doc.setFont(PDF_FONT, 'normal');
      setColorText(COLOR.CHARCOAL);
      doc.text(sanitizePdfText(eq.model).slice(0, isClient ? 30 : 22), M + 32, y + 4);

      if (!isClient) {
        doc.text(sanitizePdfText(eq.customerName).slice(0, 20), M + 74, y + 4);
      }

      const stLabel =
        eq.status === 'external'
          ? 'Externa'
          : EQUIPMENT_STATUS_META[eq.status]?.label || eq.status;
      setColorText(COLOR.DARK_GREY);
      doc.text(sanitizePdfText(stLabel), M + (isClient ? 92 : 112), y + 4);

      doc.setFont(PDF_FONT, 'bold');
      setColorText(eq.isProblematic ? COLOR.DANGER : COLOR.CHARCOAL);
      doc.text(
        `${eq.incidentsCount}${eq.isProblematic ? ' (!)' : ''}`,
        M + (isClient ? 120 : 138),
        y + 4,
        { align: 'right' }
      );

      doc.setFont(PDF_FONT, 'normal');
      setColorText(COLOR.DARK_GREY);
      doc.text(
        eq.latestMeterBw !== null ? eq.latestMeterBw.toLocaleString('es-ES') : '—',
        M + (isClient ? 152 : 162),
        y + 4,
        { align: 'right' }
      );

      if (!isClient) {
        doc.text(formatCurrencyEur(eq.estimatedPartsCost), M + CW - 3, y + 4, {
          align: 'right',
        });
      } else {
        doc.text(
          eq.latestMeterColor !== null ? eq.latestMeterColor.toLocaleString('es-ES') : '—',
          M + CW - 3,
          y + 4,
          { align: 'right' }
        );
      }
      y += 5.8;
    });
    y += 5;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 6. RENDIMIENTO DEL EQUIPO TÉCNICO + FICHAS INDIVIDUALES (SOLO INTERNO)
  // ═══════════════════════════════════════════════════════════════════════════
  if (sec.includeTechBreakdown && analytics.extendedTechs.length > 0) {
    drawSectionHeading(
      'Rendimiento Detallado por Técnico',
      'Volumen, cierre, tiempos laborables, cumplimiento SLA y carga estancada'
    );
    drawTableHeader([
      { label: 'Técnico', x: M + 3 },
      { label: 'Total', x: M + 66, align: 'right' },
      { label: 'Abiert.', x: M + 84, align: 'right' },
      { label: 'Cerr.', x: M + 100, align: 'right' },
      { label: 'Tasa', x: M + 116, align: 'right' },
      { label: 'Ø Resol.', x: M + 138, align: 'right' },
      { label: 'SLA %', x: M + 156, align: 'right' },
      { label: 'Coste Rep.', x: M + CW - 3, align: 'right' },
    ]);

    analytics.extendedTechs.forEach((tech, idx) => {
      ensureSpace(7);
      setColorFill(idx % 2 === 0 ? COLOR.WHITE : COLOR.OFF_WHITE);
      setColorDraw(COLOR.BORDER);
      doc.setLineWidth(0.15);
      doc.rect(M, y, CW, 6, 'FD');

      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7.1);
      setColorText(COLOR.CHARCOAL);
      doc.text(sanitizePdfText(tech.name).slice(0, 28), M + 3, y + 4.1);

      doc.setFont(PDF_FONT, 'normal');
      doc.text(String(tech.total), M + 66, y + 4.1, { align: 'right' });
      setColorText(tech.open > 0 ? COLOR.MAGENTA : COLOR.DARK_GREY);
      doc.text(String(tech.open), M + 84, y + 4.1, { align: 'right' });
      setColorText(COLOR.SUCCESS);
      doc.text(String(tech.completed), M + 100, y + 4.1, { align: 'right' });
      setColorText(COLOR.CHARCOAL);
      doc.text(`${tech.rate}%`, M + 116, y + 4.1, { align: 'right' });
      setColorText(COLOR.NAVY);
      doc.text(sanitizePdfText(tech.avgHours), M + 138, y + 4.1, { align: 'right' });
      setColorText(COLOR.DARK_GREY);
      doc.text(
        tech.slaCompliancePct !== null ? `${tech.slaCompliancePct}%` : '—',
        M + 156,
        y + 4.1,
        { align: 'right' }
      );
      doc.text(formatCurrencyEur(tech.estimatedPartsCost), M + CW - 3, y + 4.1, {
        align: 'right',
      });
      y += 6;
    });
    y += 4;

    // Fichas individuales por técnico cuando la plantilla es Maestra o Desempeño Técnico
    if (
      input.templateId === 'executive_master' ||
      input.templateId === 'tech_performance'
    ) {
      analytics.extendedTechs.forEach((tech) => {
        ensureSpace(16);
        setColorFill(COLOR.OFF_WHITE);
        setColorDraw(COLOR.BORDER);
        doc.setLineWidth(0.2);
        doc.rect(M, y, CW, 12.5, 'FD');
        setColorFill(COLOR.NAVY);
        doc.rect(M, y, 1.6, 12.5, 'F');

        doc.setFont(PDF_FONT, 'bold');
        doc.setFontSize(8);
        setColorText(COLOR.NAVY_DARK);
        doc.text(
          sanitizePdfText(`${tech.name} (${tech.roleLabel})`),
          M + 4,
          y + 4.8
        );

        doc.setFont(PDF_FONT, 'normal');
        doc.setFontSize(7.1);
        setColorText(COLOR.DARK_GREY);
        const typeDetail =
          input.departmentScope === 'project'
            ? `Mont: ${tech.byTypeCount.installation} · Incid.: ${tech.byTypeCount.project_incident} · Tareas: ${tech.byTypeCount.task}`
            : input.departmentScope === 'tech'
            ? `Inst: ${tech.byTypeCount.installation} · RMA: ${tech.byTypeCount.rma_incident} · CXC: ${tech.byTypeCount.cxc_incident} · Tareas: ${tech.byTypeCount.task}`
            : `Inst/Mont: ${tech.byTypeCount.installation} · RMA: ${tech.byTypeCount.rma_incident} · CXC: ${tech.byTypeCount.cxc_incident} · Incid: ${tech.byTypeCount.project_incident} · Tareas: ${tech.byTypeCount.task}`;
        const detail = `${typeDetail}  |  Clientes atendidos: ${tech.uniqueCustomers}  |  Partes estancados (>7d): ${tech.staleOpenCount}`;
        doc.text(sanitizePdfText(detail), M + 4, y + 9.8);
        y += 14;
      });
      y += 3;
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 7. DISTRIBUCIÓN POR CLIENTES (SOLO INTERNO)
  // ═══════════════════════════════════════════════════════════════════════════
  if (sec.includeCustomerBreakdown && analytics.extendedCustomers.length > 0) {
    drawSectionHeading(
      `Distribución por Clientes (Top ${Math.min(20, analytics.extendedCustomers.length)})`
    );
    drawTableHeader([
      { label: 'Cliente', x: M + 3 },
      { label: 'Ciudad', x: M + 68 },
      { label: 'Partes', x: M + 102, align: 'right' },
      { label: 'Abiert.', x: M + 118, align: 'right' },
      { label: 'Cerr.', x: M + 134, align: 'right' },
      { label: 'Parque', x: M + 150, align: 'right' },
      { label: 'Coste Rep.', x: M + CW - 3, align: 'right' },
    ]);

    analytics.extendedCustomers.slice(0, 20).forEach((c, idx) => {
      ensureSpace(6.5);
      setColorFill(idx % 2 === 0 ? COLOR.WHITE : COLOR.OFF_WHITE);
      setColorDraw(COLOR.BORDER);
      doc.setLineWidth(0.15);
      doc.rect(M, y, CW, 5.8, 'FD');

      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7);
      setColorText(COLOR.CHARCOAL);
      doc.text(sanitizePdfText(c.name).slice(0, 34), M + 3, y + 4);
      doc.setFont(PDF_FONT, 'normal');
      setColorText(COLOR.MID_GREY);
      doc.text(sanitizePdfText(c.city || '—').slice(0, 16), M + 68, y + 4);
      setColorText(COLOR.CHARCOAL);
      doc.text(String(c.total), M + 102, y + 4, { align: 'right' });
      setColorText(c.open > 0 ? COLOR.MAGENTA : COLOR.DARK_GREY);
      doc.text(String(c.open), M + 118, y + 4, { align: 'right' });
      setColorText(COLOR.SUCCESS);
      doc.text(String(c.completed), M + 134, y + 4, { align: 'right' });
      setColorText(COLOR.NAVY);
      doc.text(String(c.parkMachinesCount), M + 150, y + 4, { align: 'right' });
      setColorText(COLOR.CHARCOAL);
      doc.text(formatCurrencyEur(c.estimatedPartsCost), M + CW - 3, y + 4, {
        align: 'right',
      });
      y += 5.8;
    });
    y += 5;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 8. REPUESTOS Y COSTES ORIENTATIVOS (SOLO INTERNO)
  // ═══════════════════════════════════════════════════════════════════════════
  if (sec.includePartsCosts && base.consumedParts.length > 0) {
    drawSectionHeading(
      'Consumo de Repuestos y Costes Orientativos',
      `${analytics.partsCost.totalUnits} unidades consumidas · Coste total estimado: ${formatCurrencyEur(
        analytics.partsCost.totalEstimatedCost
      )}`
    );

    drawTableHeader([
      { label: 'Producto / Repuesto', x: M + 3 },
      { label: 'Ref.', x: M + 86 },
      { label: 'Partes', x: M + 116, align: 'right' },
      { label: 'Ud.', x: M + 132, align: 'right' },
      { label: 'Coste Ud.', x: M + 156, align: 'right' },
      { label: 'Total Est.', x: M + CW - 3, align: 'right' },
    ]);

    base.consumedParts.slice(0, 30).forEach((p, idx) => {
      ensureSpace(6.5);
      setColorFill(idx % 2 === 0 ? COLOR.WHITE : COLOR.OFF_WHITE);
      setColorDraw(COLOR.BORDER);
      doc.setLineWidth(0.15);
      doc.rect(M, y, CW, 5.8, 'FD');

      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7);
      setColorText(COLOR.CHARCOAL);
      doc.text(sanitizePdfText(p.name).slice(0, 42), M + 3, y + 4);
      doc.setFont(PDF_FONT, 'normal');
      setColorText(COLOR.MID_GREY);
      doc.text(sanitizePdfText(p.ref || '—').slice(0, 14), M + 86, y + 4);
      setColorText(COLOR.CHARCOAL);
      doc.text(String(p.taskCount), M + 116, y + 4, { align: 'right' });
      doc.setFont(PDF_FONT, 'bold');
      setColorText(COLOR.NAVY);
      doc.text(String(p.qty), M + 132, y + 4, { align: 'right' });
      doc.setFont(PDF_FONT, 'normal');
      setColorText(COLOR.DARK_GREY);
      doc.text(
        p.unitCost !== null ? formatCurrencyEur(p.unitCost) : 'Sin tarifa',
        M + 156,
        y + 4,
        { align: 'right' }
      );
      doc.setFont(PDF_FONT, 'bold');
      setColorText(p.estimatedCost !== null ? COLOR.CHARCOAL : COLOR.MID_GREY);
      doc.text(
        p.estimatedCost !== null ? formatCurrencyEur(p.estimatedCost) : '—',
        M + CW - 3,
        y + 4,
        { align: 'right' }
      );
      y += 5.8;
    });

    if (analytics.partsCost.unpricedParts.length > 0) {
      y += 2;
      ensureSpace(8);
      doc.setFont(PDF_FONT, 'italic');
      doc.setFontSize(7.2);
      setColorText(COLOR.WARNING);
      doc.text(
        sanitizePdfText(
          `Nota: ${analytics.partsCost.unpricedParts.length} producto(s) consumido(s) no tienen coste orientativo configurado en el catálogo.`
        ),
        M,
        y + 3
      );
      y += 6;
    } else {
      y += 4;
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 9. ANEXO DE PARTES (RESUMIDO O EXTENDIDO COMPLETO)
  // ═══════════════════════════════════════════════════════════════════════════
  if (sec.annexMode === 'summary' && tasks.length > 0) {
    drawSectionHeading(
      `Anexo Resumido de Partes (${Math.min(tasks.length, 250)} de ${tasks.length})`
    );
    const drawSummaryHdr = () =>
      drawTableHeader([
        { label: 'Código', x: M + 3 },
        { label: 'Tipo', x: M + 25 },
        { label: isClient ? 'Equipo / Servicio' : 'Cliente', x: M + 41 },
        { label: 'Estado', x: M + 96 },
        { label: 'Prior.', x: M + 118 },
        ...(!isClient ? [{ label: 'Técnico', x: M + 134 }] : []),
        { label: 'Fecha', x: M + 168, align: 'right' },
        { label: 'Dur.', x: M + CW - 3, align: 'right' },
      ]);
    drawSummaryHdr();

    tasks.slice(0, 250).forEach((t, idx) => {
      if (y + 6 > MAX_Y) {
        addPageClean();
        drawSummaryHdr();
      }
      const tt = resolveTaskType(t);
      const stNorm = normalizeTaskStatus(t.status);
      const stColor =
        stNorm === 'completed'
          ? COLOR.SUCCESS
          : stNorm === 'in_progress'
          ? COLOR.PETROL
          : COLOR.MID_GREY;

      setColorFill(idx % 2 === 0 ? COLOR.WHITE : COLOR.OFF_WHITE);
      setColorDraw(COLOR.BORDER);
      doc.setLineWidth(0.15);
      doc.rect(M, y, CW, 5.6, 'FD');

      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(6.8);
      setColorText(COLOR.NAVY);
      doc.text(sanitizePdfText(t.code), M + 3, y + 3.9);

      doc.setFont(PDF_FONT, 'normal');
      setColorText(COLOR.DARK_GREY);
      doc.text(
        sanitizePdfText(getTaskTypeShortLabel(tt, resolveDepartment(t.department))),
        M + 25,
        y + 3.9
      );

      setColorText(COLOR.CHARCOAL);
      const midCol = isClient
        ? t.equipment_ref || t.problem_desc || 'Servicio'
        : t.customer?.name || 'Cliente';
      doc.text(sanitizePdfText(midCol).slice(0, 27), M + 41, y + 3.9);

      doc.setFont(PDF_FONT, 'bold');
      setColorText(stColor);
      doc.text(sanitizePdfText(getTaskStatusLabel(t.status)).slice(0, 12), M + 96, y + 3.9);

      doc.setFont(PDF_FONT, 'normal');
      setColorText(COLOR.DARK_GREY);
      doc.text(sanitizePdfText(TASK_PRIORITY_META[t.priority].label), M + 118, y + 3.9);
      if (!isClient) {
        doc.text(
          sanitizePdfText(t.assignee?.full_name || 'Sin asignar').slice(0, 13),
          M + 134,
          y + 3.9
        );
      }
      doc.text(
        new Date(t.created_at).toLocaleDateString('es-ES', {
          day: '2-digit',
          month: '2-digit',
          year: '2-digit',
        }),
        M + 168,
        y + 3.9,
        { align: 'right' }
      );
      doc.text(
        sanitizePdfText(formatDurationLabel(t.created_at, t.completed_at)).slice(0, 10),
        M + CW - 3,
        y + 3.9,
        { align: 'right' }
      );
      y += 5.6;
    });
  } else if (sec.annexMode === 'extended' && tasks.length > 0) {
    drawSectionHeading(
      `Anexo Extendido — Fichas Completas (${tasks.length} parte${tasks.length === 1 ? '' : 's'})`,
      'Detalle individual de solicitud, equipo, resolución técnica, materiales y firma'
    );

    tasks.forEach((t) => {
      const dept = resolveDepartment(t.department);
      const tt = resolveTaskType(t);
      const typeLabel = getTaskTypeShortLabel(tt, dept);
      const statusLabel = getTaskStatusLabel(t.status);
      const sched = getEffectiveInstallationScheduledDates(t);
      const albaranes = getMerchandiseDeliveryNotes(t);

      const probText = sanitizePdfText((t.problem_desc || '').trim());
      const resText = sanitizePdfText(
        (t.resolution || t.resolution_notes || '').trim()
      );
      const probLines = probText
        ? (doc.splitTextToSize(`Solicitud / Avería: ${probText}`, CW - 8) as string[]).slice(0, 4)
        : [];
      const resLines = resText
        ? (doc.splitTextToSize(`Resolución técnica: ${resText}`, CW - 8) as string[]).slice(0, 4)
        : [];

      const matsList =
        tt === 'installation'
          ? getEffectiveInstallationProducts(t).map(
              (p) => `${p.name} (x${p.qty}${p.serial_number ? ` · S/N ${p.serial_number}` : ''})`
            )
          : (t.materials_used || []).map((m) => `${m.name} (x${m.qty})`);
      const matsText = matsList.length > 0 ? sanitizePdfText(`Materiales / Productos: ${matsList.join(', ')}`) : '';
      const matsLines = matsText
        ? (doc.splitTextToSize(matsText, CW - 8) as string[]).slice(0, 3)
        : [];

      const boxH =
        16 +
        probLines.length * 3.6 +
        (resLines.length > 0 ? resLines.length * 3.6 + 1.5 : 0) +
        (matsLines.length > 0 ? matsLines.length * 3.6 + 1.5 : 0);

      ensureSpace(boxH + 3);

      setColorFill(COLOR.WHITE);
      setColorDraw(COLOR.BORDER);
      doc.setLineWidth(0.25);
      doc.rect(M, y, CW, boxH, 'FD');

      setColorFill(TYPE_COLOR[tt]);
      doc.rect(M, y, 1.8, boxH, 'F');

      // Cabecera de ficha
      setColorFill(COLOR.STRIP_BG);
      doc.rect(M + 1.8, y, CW - 1.8, 6.4, 'F');

      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(8);
      setColorText(COLOR.NAVY_DARK);
      doc.text(
        sanitizePdfText(`${t.code} · ${typeLabel.toUpperCase()}`),
        M + 4.5,
        y + 4.4
      );

      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7.2);
      setColorText(COLOR.CHARCOAL);
      const rightMeta = [
        statusLabel,
        `Prioridad ${TASK_PRIORITY_META[t.priority].label}`,
        !isClient ? `Téc: ${t.assignee?.full_name || 'Sin asignar'}` : null,
      ]
        .filter(Boolean)
        .join(' · ');
      doc.text(sanitizePdfText(rightMeta), M + CW - 3, y + 4.4, { align: 'right' });

      let cy = y + 10.2;
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7.4);
      setColorText(COLOR.CHARCOAL);
      const metaLine1 = [
        !isClient ? `Cliente: ${t.customer?.name || 'Cliente'}` : null,
        t.equipment_ref ? `Equipo: ${t.equipment_ref}` : null,
        t.equipment_sn ? `S/N: ${t.equipment_sn}` : null,
        t.crm_delivery_note ? `Alb. CRM: ${t.crm_delivery_note}` : null,
        albaranes.length > 0 ? `Cotejo: ${albaranes.join(', ')}` : null,
      ]
        .filter(Boolean)
        .join('  ·  ');
      doc.text(sanitizePdfText(metaLine1 || 'Servicio técnico').slice(0, 108), M + 4.5, cy);
      cy += 4;

      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(7);
      setColorText(COLOR.MID_GREY);
      const metaDates = [
        `Apertura: ${new Date(t.created_at).toLocaleDateString('es-ES')}`,
        t.completed_at
          ? `Cierre: ${new Date(t.completed_at).toLocaleDateString('es-ES')} (${formatDurationLabel(
              t.created_at,
              t.completed_at
            )})`
          : null,
        sched.length > 0 ? `Acordada: ${sched.join(', ')}` : null,
        t.signer_name ? `Firmado por: ${t.signer_name}` : null,
      ]
        .filter(Boolean)
        .join('  ·  ');
      doc.text(sanitizePdfText(metaDates).slice(0, 112), M + 4.5, cy);
      cy += 4.2;

      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(7.2);
      setColorText(COLOR.DARK_GREY);
      if (probLines.length > 0) {
        doc.text(probLines, M + 4.5, cy);
        cy += probLines.length * 3.6 + 1;
      }
      if (resLines.length > 0) {
        setColorText(COLOR.NAVY_DARK);
        doc.text(resLines, M + 4.5, cy);
        cy += resLines.length * 3.6 + 1;
      }
      if (matsLines.length > 0) {
        setColorText(COLOR.PETROL);
        doc.text(matsLines, M + 4.5, cy);
      }

      y += boxH + 2.8;
    });
  }

  // Pie corporativo paginado en todas las páginas
  const editionFooter = isClient
    ? `${template.title} · Copia Cliente`
    : `${template.title} · Uso Interno SAT`;
  drawUnifiedPdfFooter(doc, M, `VistaSatPRO · ${editionFooter}`);

  return doc.output('blob');
}

export async function downloadExtendedReportPDF(
  input: ExtendedReportPdfInput
): Promise<void> {
  const logoDataUrl =
    input.logoDataUrl !== undefined
      ? input.logoDataUrl
      : await urlToDataUrlSafe('/icons/icon-192.png');

  const blob = generateExtendedReportPDF({ ...input, logoDataUrl });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = buildExtendedReportPdfFilename(input);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}
