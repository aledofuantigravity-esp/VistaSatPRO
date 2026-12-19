import { jsPDF } from 'jspdf';
import {
  buildPdfFilename,
  formatDurationLabel,
  formatHistoryEventForPdf,
  getSignatureTimestamp,
  sanitizePdfText,
  type PdfVariant,
} from '@/lib/pdf-helpers';
import { formatActorDisplayName } from '@/lib/task-notification-summary';
import { buildProfileNameLookup } from '@/lib/task-audit';
import {
  PDF_COLORS,
  PDF_FONT,
  applyPdfTheme,
  drawBrandWordmark as drawThemeWordmark,
  drawShopTopBar,
  drawUnifiedPdfFooter,
  setPdfDraw,
  setPdfFill,
  setPdfText,
  type RgbTuple,
} from '@/lib/pdf-theme';
import { getSlaStatus } from '@/lib/sla';
import { DEPARTMENT_META, resolveDepartment } from '@/lib/departments';
import { normalizeSearchText } from '@/lib/search-helpers';
import {
  formatInstallationDatesSummary,
  getEffectiveInstallationScheduledDates,
  getEffectiveInstallationSuggestedDates,
} from '@/lib/installation-dates';
import { getEffectiveInstallationProducts } from '@/lib/installation-products';
import {
  deriveLegacyMerchandiseSummary,
  getEffectiveMerchandiseChecks,
  getMerchandiseCheckStatusLabel,
  getMerchandiseDeliveryNotes,
} from '@/lib/merchandise-checks';
import {
  calculateElapsedDaysAndHours,
  formatDateOnlyEs,
  formatFullDayDateTime,
  getEffectiveClosedAt,
} from '@/lib/task-dates';
import {
  extractTechnicalNotes,
  getLastResolutionAudit,
  isResolutionRequiredForClosure,
} from '@/lib/task-notes';
import { getInstallationVocabulary, getTaskTypeLabel } from '@/lib/task-type-labels';
import {
  type Attachment,
  type PartCatalogItem,
  type Task,
  type TaskComment,
  type TaskHistoryItem,
  getTaskStatusLabel,
  resolveTaskType,
  TASK_PRIORITY_META,
} from '@/types/database';

export type { PdfVariant };

export interface PdfImageItem {
  dataUrl: string;
  format: 'JPEG' | 'PNG';
  width: number;
  height: number;
  label: string;
  capturedAt?: string;
}

export interface PdfSignatureImage {
  dataUrl: string;
  width: number;
  height: number;
}

export interface PdfCxcContext {
  previousMeterBw?: number | null;
  previousMeterColor?: number | null;
  deltaTotal?: number | null;
  intervalDays?: number | null;
  estimatedMonthlyCopies?: number | null;
  isRecurrent?: boolean;
  incidents60d?: number;
}

export interface PdfExportPreferences {
  includePhotos?: boolean;
  includeComments?: boolean;
  includeAuditTrail?: boolean;
  includeCrmDeliveryNote?: boolean;
}

export interface GenerateTaskPdfOptions {
  variant?: PdfVariant;
  logoDataUrl?: string | null;
  orderAttachments?: Attachment[];
  interestAttachments?: Attachment[];
  signatureImage?: PdfSignatureImage | null;
  comments?: TaskComment[];
  partsCatalog?: PartCatalogItem[];
  cxcContext?: PdfCxcContext | null;
  qrCodeDataUrl?: string | null;
  includeComments?: boolean;
  includeAuditTrail?: boolean;
  includeCrmDeliveryNote?: boolean;
}

function resolveCatalogUnitCost(
  material: { name: string; ref?: string },
  catalog: readonly PartCatalogItem[]
): number | null {
  if (!catalog || catalog.length === 0) return null;
  const normRef = material.ref?.trim().toLowerCase() || '';
  const normName = normalizeSearchText(material.name);
  if (normRef) {
    const byRef = catalog.find(
      (item) => (item.ref?.trim().toLowerCase() || '') === normRef && item.unit_cost != null
    );
    if (byRef && byRef.unit_cost != null) return Number(byRef.unit_cost);
  }
  if (normName) {
    const byName = catalog.find(
      (item) => normalizeSearchText(item.name) === normName && item.unit_cost != null
    );
    if (byName && byName.unit_cost != null) return Number(byName.unit_cost);
  }
  return null;
}

function formatEuroEs(value: number): string {
  return `${value.toFixed(2).replace('.', ',')} EUR`;
}

const COLOR = {
  ...PDF_COLORS,
  NEUTRAL_BG: [235, 237, 242] as RgbTuple,
};

function getStatusBadgeColors(status: string): { bg: RgbTuple; text: RgbTuple } {
  if (status === 'completed') return { bg: COLOR.SUCCESS_BG, text: COLOR.SUCCESS };
  if (status === 'in_progress') return { bg: COLOR.INFO_BG, text: COLOR.INFO };
  if (status === 'cancelled') return { bg: COLOR.NEUTRAL_BG, text: COLOR.MID_GREY };
  return { bg: COLOR.WARNING_BG, text: COLOR.WARNING };
}

function getPriorityBadgeColors(priority: string): { bg: RgbTuple; text: RgbTuple } {
  if (priority === 'urgent') return { bg: COLOR.MAGENTA, text: COLOR.WHITE };
  if (priority === 'high') return { bg: COLOR.WARNING_BG, text: COLOR.WARNING };
  if (priority === 'medium') return { bg: COLOR.INFO_BG, text: COLOR.INFO };
  return { bg: COLOR.NEUTRAL_BG, text: COLOR.DARK_GREY };
}

function formatDateTimeEs(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' });
}

/**
 * Genera el PDF corporativo del parte adaptado al tipo de tarea y a la variante:
 * - 'client': versión limpia para cliente (sin notas internas ni audit trail completo)
 * - 'internal': versión completa SAT (incluye Notas Técnicas, SLA e Historial Cronológico)
 */
export function generateTaskPDF(
  task: Task,
  history: TaskHistoryItem[],
  photos: PdfImageItem[] = [],
  physicalWorkOrderPhotos: PdfImageItem[] = [],
  options: GenerateTaskPdfOptions = {}
): Blob {
  const variant: PdfVariant = options.variant || 'internal';
  const logoDataUrl = options.logoDataUrl || null;
  const orderAttachments = options.orderAttachments || [];
  const interestAttachments = options.interestAttachments || [];
  const partsCatalog = options.partsCatalog || [];
  const comments = options.comments || [];
  const includeComments = options.includeComments !== false;
  const includeAuditTrail = options.includeAuditTrail !== false;
  const includeCrmDeliveryNote =
    variant === 'internal' ? true : options.includeCrmDeliveryNote === true;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  applyPdfTheme(doc);
  const pageWidth = doc.internal.pageSize.getWidth();
  const M = 14;
  const CW = pageWidth - M * 2; // 182 mm
  const MAX_Y = 276;

  const taskType = resolveTaskType(task);
  const taskDept = resolveDepartment(task.department);
  const technicianEmail = (task.assignee?.email || '').trim() || null;
  const instVocab = getInstallationVocabulary(taskDept);
  const installationProducts =
    taskType === 'installation' || taskType === 'project_incident'
      ? getEffectiveInstallationProducts(task)
      : [];
  const typeLabel = getTaskTypeLabel(taskType, taskDept);
  const statusLabel = getTaskStatusLabel(task.status);
  const priorityLabel = TASK_PRIORITY_META[task.priority]?.label ?? task.priority;
  const customerName = sanitizePdfText(task.customer?.name || 'Cliente no especificado');

  const headerSubtitle =
    taskType === 'installation'
      ? `PARTE DE ${instVocab.singular.toUpperCase()} PROFESIONAL`
      : taskType === 'cxc_incident'
      ? 'PARTE DE INCIDENCIA CXC'
      : taskType === 'project_incident'
      ? 'PARTE DE INCIDENCIA DE MOBILIARIO'
      : taskType === 'task'
      ? 'PARTE DE SEGUIMIENTO DE TAREA'
      : 'PARTE DE ASISTENCIA TÉCNICA (INCIDENCIA RMA)';

  let y = 0;
  let sectionNum = 1;

  const setColorFill = (rgb: RgbTuple) => setPdfFill(doc, rgb);
  const setColorDraw = (rgb: RgbTuple) => setPdfDraw(doc, rgb);
  const setColorText = (rgb: RgbTuple) => setPdfText(doc, rgb);

  const drawBrandWordmark = (wx: number, wy: number) => {
    drawThemeWordmark(doc, wx, wy, 17.5);
  };

  const drawContinuationHeader = () => {
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(8.5);
    setColorText(COLOR.NAVY);
    doc.text(sanitizePdfText(`VistaSatPRO · ${typeLabel}`), M, 7.6);

    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(7.6);
    setColorText(COLOR.MID_GREY);
    doc.text(
      sanitizePdfText(
        `${task.code} · ${variant === 'client' ? 'Copia Cliente' : 'Uso Interno SAT'}`
      ),
      pageWidth - M,
      7.6,
      { align: 'right' }
    );

    setColorDraw(COLOR.BORDER);
    doc.setLineWidth(0.3);
    doc.line(M, 11.2, pageWidth - M, 11.2);
    setColorFill(COLOR.MAGENTA);
    doc.rect(M, 10.6, 18, 0.8, 'F');
  };

  const addContinuationPage = () => {
    doc.addPage();
    drawContinuationHeader();
    y = 18;
  };

  const ensureSpace = (needed = 16) => {
    if (y + needed > MAX_Y) {
      addContinuationPage();
    }
  };

  const addSectionTitle = (title: string) => {
    ensureSpace(16);
    const numbered = sanitizePdfText(`${sectionNum++}. ${title}`).toUpperCase();
    setColorFill(COLOR.OFF_WHITE);
    doc.rect(M, y - 5, CW, 8.2, 'F');
    setColorFill(COLOR.NAVY);
    doc.rect(M, y - 5, 1.4, 8.2, 'F');
    setColorFill(COLOR.MAGENTA);
    doc.rect(M, y + 1, 1.4, 2.2, 'F');

    setColorText(COLOR.NAVY_DARK);
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(9.2);
    doc.text(numbered, M + 4.5, y + 0.6);
    y += 10.5;
  };

  const drawBadge = (
    text: string,
    x: number,
    baselineY: number,
    bg: RgbTuple,
    fg: RgbTuple,
    alignRight = false
  ): number => {
    const clean = sanitizePdfText(text).toUpperCase();
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(7.2);
    const padX = 3.2;
    const textW = doc.getTextWidth(clean);
    const pillW = textW + padX * 2;
    const drawX = alignRight ? x - pillW : x;
    setColorFill(bg);
    doc.roundedRect(drawX, baselineY - 4, pillW, 5.6, 1.4, 1.4, 'F');
    setColorText(fg);
    doc.text(clean, drawX + padX, baselineY - 0.1);
    return pillW;
  };

  // ─── 1. CABECERA PRINCIPAL (ESTILO SHOP.VISTALEGRE.COM) ───────────────────
  drawShopTopBar(doc);
  let brandX = M;
  if (logoDataUrl) {
    try {
      setColorFill(COLOR.WHITE);
      setColorDraw(COLOR.BORDER);
      doc.setLineWidth(0.28);
      doc.roundedRect(M, 7.5, 14, 14, 2.2, 2.2, 'FD');
      doc.addImage(logoDataUrl, 'PNG', M + 1.2, 8.7, 11.6, 11.6);
      brandX = M + 17.5;
    } catch {
      brandX = M;
    }
  }

  drawBrandWordmark(brandX, 13.5);

  doc.setFont(PDF_FONT, 'normal');
  doc.setFontSize(8.6);
  setColorText(COLOR.MID_GREY);
  doc.text(sanitizePdfText(headerSubtitle), brandX, 19.6);

  if (technicianEmail) {
    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(7.6);
    setColorText(COLOR.PETROL);
    doc.text(sanitizePdfText(`Contacto técnico: ${technicianEmail}`), brandX, 24.4);
  }

  // Píldora de edición (Copia Cliente vs Informe Interno SAT)
  const editionText =
    variant === 'client' ? 'COPIA PARA CLIENTE' : 'INFORME INTERNO SAT';
  drawBadge(
    editionText,
    brandX,
    31.5,
    variant === 'client' ? COLOR.SUCCESS_BG : COLOR.MAGENTA,
    variant === 'client' ? COLOR.SUCCESS : COLOR.WHITE,
    false
  );

  // Caja código del parte en derecha (fondo claro corporativo)
  setColorFill(COLOR.SOFT_NAVY);
  setColorDraw(COLOR.BORDER);
  doc.setLineWidth(0.3);
  doc.roundedRect(pageWidth - M - 48, 6.8, 48, 13.5, 1.5, 1.5, 'FD');
  setColorFill(COLOR.NAVY);
  doc.rect(pageWidth - M - 48, 6.8, 1.5, 13.5, 'F');

  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(6.6);
  setColorText(COLOR.MID_GREY);
  doc.text('CÓDIGO DE PARTE', pageWidth - M - 23.5, 11.2, { align: 'center' });

  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(12.2);
  setColorText(COLOR.NAVY);
  doc.text(sanitizePdfText(task.code), pageWidth - M - 23.5, 17.6, { align: 'center' });

  // Badges de Estado y Prioridad (Prioridad oculta en Copia Cliente)
  const statusColors = getStatusBadgeColors(task.status);
  if (variant === 'client') {
    drawBadge(
      statusLabel,
      pageWidth - M,
      30.4,
      statusColors.bg,
      statusColors.text,
      true
    );
  } else {
    const prioColors = getPriorityBadgeColors(task.priority);
    const prioW = drawBadge(
      `Prioridad: ${priorityLabel}`,
      pageWidth - M,
      30.4,
      prioColors.bg,
      prioColors.text,
      true
    );
    drawBadge(
      statusLabel,
      pageWidth - M - prioW - 2.5,
      30.4,
      statusColors.bg,
      statusColors.text,
      true
    );
  }

  // Separador inferior limpio dentro de márgenes
  setColorDraw(COLOR.BORDER);
  doc.setLineWidth(0.35);
  doc.line(M, 38.2, pageWidth - M, 38.2);
  setColorFill(COLOR.NAVY);
  doc.rect(M, 37.6, 26, 1.1, 'F');
  setColorFill(COLOR.MAGENTA);
  doc.rect(M + 26, 37.6, 10, 1.1, 'F');

  y = 43.5;

  // Banda de alerta si el parte está en la papelera (solo visible en papelera / interno)
  if (task.deleted_at) {
    const reasonText = task.deletion_reason?.trim()
      ? `Motivo: ${task.deletion_reason.trim()}`
      : 'Parte actualmente en papelera.';
    const deletedMeta = `Eliminado el ${formatDateTimeEs(task.deleted_at)} por ${
      task.deleter?.full_name || 'Usuario'
    } · ${reasonText}`;
    const delLines = doc.splitTextToSize(sanitizePdfText(deletedMeta), CW - 10) as string[];
    const delH = 7.5 + delLines.length * 4 + 2.5;
    ensureSpace(delH + 4);
    setColorFill(COLOR.DANGER_BG);
    setColorDraw(COLOR.DANGER);
    doc.setLineWidth(0.35);
    doc.roundedRect(M, y, CW, delH, 1.2, 1.2, 'FD');
    setColorFill(COLOR.DANGER);
    doc.rect(M, y, 1.6, delH, 'F');
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(7.6);
    setColorText(COLOR.DANGER);
    doc.text('PARTE ELIMINADO (EN PAPELERA)', M + 4.5, y + 5);
    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(7.8);
    setColorText(COLOR.CHARCOAL);
    doc.text(delLines, M + 4.5, y + 9.5);
    y += delH + 4.5;
  }

  const sla = getSlaStatus(task);
  const slaValue = sla
    ? sla.shortLabel
    : task.status === 'completed' && task.due_date && task.completed_at
    ? Date.parse(task.completed_at) <= Date.parse(task.due_date)
      ? 'SLA Cumplido'
      : 'Fuera de SLA'
    : 'Sin límite SLA';

  const instScheduledDates = getEffectiveInstallationScheduledDates(task);
  const instSuggestedDates = getEffectiveInstallationSuggestedDates(task);

  // ─── 2. TARJETAS EN 2 COLUMNAS: CLIENTE Y CONTACTO TÉCNICO SAT ───────────
  interface InfoRow {
    label: string;
    value: string;
    bold?: boolean;
  }

  const fullAddress = sanitizePdfText(
    [task.site_address || task.customer?.address, task.site_city || task.customer?.city]
      .filter(Boolean)
      .join(', ')
  );

  const clientRows: InfoRow[] = [
    { label: 'Cliente', value: customerName, bold: true },
    ...(task.customer?.tax_id
      ? [{ label: 'CIF / NIF', value: sanitizePdfText(task.customer.tax_id) }]
      : []),
    ...(fullAddress ? [{ label: 'Dirección', value: fullAddress }] : []),
    ...(task.site_contact_name || task.customer?.contact_name
      ? [
          {
            label: 'Contacto',
            value: sanitizePdfText(task.site_contact_name || task.customer?.contact_name || ''),
          },
        ]
      : []),
    ...(task.site_contact_phone || task.customer?.contact_phone
      ? [
          {
            label: 'Teléfono',
            value: sanitizePdfText(task.site_contact_phone || task.customer?.contact_phone || ''),
          },
        ]
      : []),
    ...(task.customer?.contact_email
      ? [{ label: 'Email', value: sanitizePdfText(task.customer.contact_email) }]
      : []),
  ];

  const serviceRows: InfoRow[] = [
    {
      label: 'Técnico',
      value: sanitizePdfText(task.assignee?.full_name || 'Sin asignar'),
      bold: true,
    },
    ...(task.assignee?.phone
      ? [{ label: 'Tel. técnico', value: sanitizePdfText(task.assignee.phone), bold: true }]
      : []),
    ...(technicianEmail
      ? [{ label: 'Email técnico', value: sanitizePdfText(technicianEmail) }]
      : []),
    {
      label: 'Dpto.',
      value: DEPARTMENT_META[resolveDepartment(task.department)].label,
    },
    ...(variant === 'internal' && task.creator?.full_name
      ? [
          {
            label: 'Abierto por',
            value: sanitizePdfText(formatActorDisplayName(task.creator)),
          },
        ]
      : []),
    ...(variant === 'internal' && task.assigned_at
      ? [{ label: 'Asignado el', value: formatDateTimeEs(task.assigned_at) }]
      : []),
    ...(variant === 'internal' && taskType !== 'installation'
      ? [
          {
            label: 'SLA',
            value: task.due_date
              ? `${slaValue} (${formatDateOnlyEs(task.due_date, 'short')})`
              : slaValue,
          },
        ]
      : []),
  ];

  const twoColGap = 4;
  const twoColW = (CW - twoColGap) / 2; // 89 mm
  const labelW = 22;
  const valMaxW = twoColW - labelW - 6;

  const measureInfoRows = (rows: InfoRow[]) => {
    doc.setFontSize(8.2);
    let h = 11; // cabecera 7.5 + margen top
    const measured = rows.map((row) => {
      doc.setFont(PDF_FONT, row.bold ? 'bold' : 'normal');
      const lines = doc.splitTextToSize(row.value || '—', valMaxW) as string[];
      const rowH = Math.max(1, lines.length) * 4 + 1.8;
      h += rowH;
      return { ...row, lines, rowH };
    });
    return { totalH: h + 2.5, measured };
  };

  const leftCol = measureInfoRows(clientRows);
  const rightCol = measureInfoRows(serviceRows);
  const infoBoxH = Math.max(leftCol.totalH, rightCol.totalH);

  ensureSpace(infoBoxH + 6);

  const drawInfoCard = (
    x: number,
    title: string,
    rows: Array<InfoRow & { lines: string[]; rowH: number }>
  ) => {
    setColorFill(COLOR.WHITE);
    setColorDraw(COLOR.BORDER);
    doc.setLineWidth(0.32);
    doc.roundedRect(x, y, twoColW, infoBoxH, 1.4, 1.4, 'FD');

    setColorFill(COLOR.OFF_WHITE);
    doc.rect(x + 0.2, y + 0.2, twoColW - 0.4, 7.2, 'F');
    setColorDraw(COLOR.BORDER);
    doc.line(x, y + 7.4, x + twoColW, y + 7.4);

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(8);
    setColorText(COLOR.NAVY);
    doc.text(sanitizePdfText(title).toUpperCase(), x + 3.2, y + 5.1);

    let cy = y + 12.2;
    for (const r of rows) {
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7.9);
      setColorText(COLOR.MID_GREY);
      doc.text(`${r.label}:`, x + 3.2, cy);

      doc.setFont(PDF_FONT, r.bold ? 'bold' : 'normal');
      doc.setFontSize(8.1);
      setColorText(COLOR.CHARCOAL);
      doc.text(r.lines, x + 3.2 + labelW, cy);
      cy += r.rowH;
    }
  };

  drawInfoCard(M, 'Datos del Cliente y Ubicación', leftCol.measured);
  drawInfoCard(M + twoColW + twoColGap, 'Contacto Técnico y Servicio', rightCol.measured);

  y += infoBoxH + 4.5;

  // ─── 3b. FECHAS DE APERTURA, CIERRE Y TIEMPO TRANSCURRIDO (ÚNICA FRANJA) ──
  const closedAtIso = getEffectiveClosedAt(task);
  const elapsedDaysHours = calculateElapsedDaysAndHours(task.created_at, closedAtIso);
  const datesGap = 3;
  const datesCardW = (CW - datesGap * 2) / 3;
  const datesCardH = 16.5;
  ensureSpace(datesCardH + 5);

  const dateCards: Array<{
    bg: RgbTuple;
    accent: RgbTuple;
    title: string;
    value: string;
    sub: string;
    valueColor: RgbTuple;
  }> = [
    {
      bg: COLOR.OFF_WHITE,
      accent: COLOR.NAVY,
      title: 'APERTURA DEL PARTE',
      value: formatFullDayDateTime(task.created_at),
      sub: 'Registro inicial',
      valueColor: COLOR.CHARCOAL,
    },
    {
      bg: closedAtIso
        ? COLOR.SUCCESS_BG
        : task.status === 'cancelled'
        ? COLOR.NEUTRAL_BG
        : COLOR.WARNING_BG,
      accent: closedAtIso
        ? COLOR.SUCCESS
        : task.status === 'cancelled'
        ? COLOR.MID_GREY
        : COLOR.WARNING,
      title: 'FECHA DE CIERRE',
      value: closedAtIso
        ? formatFullDayDateTime(closedAtIso)
        : task.status === 'cancelled'
        ? 'Parte cancelado'
        : 'Pendiente de cierre',
      sub: closedAtIso ? 'Servicio finalizado' : 'Sin cierre definitivo',
      valueColor: closedAtIso
        ? COLOR.SUCCESS
        : task.status === 'cancelled'
        ? COLOR.MID_GREY
        : COLOR.WARNING,
    },
    {
      bg: COLOR.SOFT_NAVY,
      accent: COLOR.PETROL,
      title: closedAtIso ? 'TIEMPO TOTAL' : 'TIEMPO ABIERTO',
      value: `${formatDurationLabel(task.created_at, closedAtIso)} (${elapsedDaysHours.formatted})`,
      sub:
        variant === 'internal' && task.estimated_duration
          ? `Est.: ${task.estimated_duration} min`
          : closedAtIso
          ? 'Desde apertura a cierre'
          : 'Transcurrido hasta hoy',
      valueColor: COLOR.NAVY,
    },
  ];

  dateCards.forEach((dc, idx) => {
    const dx = M + idx * (datesCardW + datesGap);
    setColorFill(dc.bg);
    setColorDraw(COLOR.BORDER);
    doc.setLineWidth(0.28);
    doc.roundedRect(dx, y, datesCardW, datesCardH, 1.2, 1.2, 'FD');

    setColorFill(dc.accent);
    doc.rect(dx, y, 1.4, datesCardH, 'F');

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(6.3);
    setColorText(COLOR.MID_GREY);
    doc.text(sanitizePdfText(dc.title), dx + 3.4, y + 4.3);

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(7.4);
    setColorText(dc.valueColor);
    const valLines = (
      doc.splitTextToSize(sanitizePdfText(dc.value), datesCardW - 5.2) as string[]
    ).slice(0, 2);
    doc.text(valLines, dx + 3.4, y + 8.3);

    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(6.5);
    setColorText(COLOR.MID_GREY);
    doc.text(sanitizePdfText(dc.sub), dx + 3.4, y + 14.5);
  });

  y += datesCardH + 5.5;

  // ─── 4. DETALLE OPERATIVO SEGÚN TIPO DE PARTE ──────────────────────────────
  addSectionTitle(
    taskType === 'installation'
      ? variant === 'client'
        ? `Planificación, Solicitud y Productos de ${instVocab.singular}`
        : 'Planificación, Solicitud, Productos y Cotejo'
      : taskType === 'cxc_incident'
      ? 'Equipo, Contadores y Resolución CXC'
      : taskType === 'project_incident'
      ? 'Mobiliario Afectado, Incidencia y Resolución'
      : taskType === 'task'
      ? 'Detalle y Resolución de la Tarea'
      : 'Equipo, Avería y Resolución'
  );

  // Recuadro Equipo y Nº de Serie (solo RMA y CXC; en Instalación y Project va listado de productos)
  if (taskType === 'rma_incident' || taskType === 'cxc_incident') {
    ensureSpace(16);
    setColorFill(COLOR.OFF_WHITE);
    setColorDraw(COLOR.BORDER);
    doc.setLineWidth(0.3);
    doc.roundedRect(M, y, CW, 13.5, 1.2, 1.2, 'FD');

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(7);
    setColorText(COLOR.MID_GREY);
    doc.text('EQUIPO / MODELO', M + 3.5, y + 4.5);
    doc.text(
      taskType === 'cxc_incident'
        ? task.is_external_machine
          ? 'Nº DE SERIE (MÁQUINA EXTERNA)'
          : 'Nº DE SERIE (OBLIGATORIO)'
        : 'Nº DE SERIE',
      M + CW / 2 + 4,
      y + 4.5
    );

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(9.2);
    setColorText(COLOR.CHARCOAL);
    doc.text(
      sanitizePdfText(task.equipment_ref || 'No especificado').slice(0, 48),
      M + 3.5,
      y + 10.2
    );
    setColorText(task.equipment_sn ? COLOR.NAVY : COLOR.MID_GREY);
    doc.text(
      sanitizePdfText(
        task.equipment_sn ||
          (taskType === 'cxc_incident' && task.is_external_machine
            ? 'Máquina externa (no requerido)'
            : 'Sin especificar')
      ).slice(0, 40),
      M + CW / 2 + 4,
      y + 10.2
    );

    y += 16.5;
  }

  // Tarjetas CXC (B/N, Color y Total)
  if (taskType === 'cxc_incident') {
    ensureSpace(20);
    const cxcGap = 3;
    const cxcW = (CW - cxcGap * 2) / 3;
    const totalCopies =
      task.meter_bw != null || task.meter_color != null
        ? (task.meter_bw || 0) + (task.meter_color || 0)
        : null;

    const cxcCards = [
      {
        label: 'COPIAS B/N',
        value: task.meter_bw != null ? task.meter_bw.toLocaleString('es-ES') : 'No registrado',
        bg: COLOR.OFF_WHITE,
        valColor: COLOR.CHARCOAL,
      },
      {
        label: 'COPIAS COLOR',
        value:
          task.meter_color != null ? task.meter_color.toLocaleString('es-ES') : 'No registrado',
        bg: COLOR.OFF_WHITE,
        valColor: COLOR.PETROL,
      },
      {
        label: 'TOTAL CONTADOR',
        value: totalCopies != null ? totalCopies.toLocaleString('es-ES') : '—',
        bg: COLOR.SOFT_NAVY,
        valColor: COLOR.NAVY,
      },
    ];

    cxcCards.forEach((card, idx) => {
      const cx = M + idx * (cxcW + cxcGap);
      setColorFill(card.bg);
      setColorDraw(COLOR.BORDER);
      doc.roundedRect(cx, y, cxcW, 14.5, 1.2, 1.2, 'FD');

      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7);
      setColorText(COLOR.MID_GREY);
      doc.text(card.label, cx + 3.5, y + 4.8);

      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(10.5);
      setColorText(card.valColor);
      doc.text(card.value, cx + 3.5, y + 11.2);
    });

    y += 17.5;

    // Contexto comparativo CXC e incidencia reincidente (solo Informe Interno SAT)
    const cxcCtx = options.cxcContext;
    if (variant === 'internal' && cxcCtx) {
      const ctxParts: string[] = [];
      if (cxcCtx.deltaTotal != null) {
        const sign = cxcCtx.deltaTotal >= 0 ? '+' : '';
        const daysTxt =
          cxcCtx.intervalDays != null ? ` en ${cxcCtx.intervalDays} día(s)` : '';
        ctxParts.push(
          `Desde visita ant.: ${sign}${cxcCtx.deltaTotal.toLocaleString('es-ES')} copias${daysTxt}`
        );
      }
      if (cxcCtx.estimatedMonthlyCopies != null) {
        ctxParts.push(
          `Media mensual est.: ${cxcCtx.estimatedMonthlyCopies.toLocaleString('es-ES')} copias/mes`
        );
      }
      if (cxcCtx.isRecurrent) {
        ctxParts.push(
          `EQUIPO REINCIDENTE (${cxcCtx.incidents60d ?? 3} incidencias en 60 días)`
        );
      }
      if (ctxParts.length > 0) {
        ensureSpace(10);
        setColorFill(cxcCtx.isRecurrent ? COLOR.DANGER_BG : COLOR.OFF_WHITE);
        setColorDraw(cxcCtx.isRecurrent ? COLOR.MAGENTA : COLOR.BORDER);
        doc.setLineWidth(0.28);
        doc.roundedRect(M, y - 1, CW, 7.6, 1.1, 1.1, 'FD');
        doc.setFont(PDF_FONT, 'bold');
        doc.setFontSize(7.2);
        setColorText(cxcCtx.isRecurrent ? COLOR.MAGENTA : COLOR.NAVY);
        doc.text(sanitizePdfText(ctxParts.join('  ·  ')), M + 3.5, y + 4);
        y += 9.5;
      }
    }
  }

  // Tarjetas específicas de Instalación + listado de pedidos adjuntos (interno)
  if (taskType === 'installation') {
    if (variant === 'client') {
      ensureSpace(22);
      const instGap = 4;
      const instW = (CW - instGap) / 2;
      const instH = 17.5;

      const schedDisplay =
        instScheduledDates.length > 0
          ? formatInstallationDatesSummary(instScheduledDates, 'short', task.scheduled_time)
          : 'Pendiente de acordar';

      setColorFill(COLOR.OFF_WHITE);
      setColorDraw(COLOR.BORDER);
      doc.roundedRect(M, y, instW, instH, 1.2, 1.2, 'FD');
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(6.8);
      setColorText(COLOR.MID_GREY);
      doc.text(
        instScheduledDates.length > 1 ? 'FECHAS ACORDADAS' : 'FECHA ACORDADA',
        M + 3.2,
        y + 4.8
      );
      doc.setFontSize(schedDisplay.length > 26 ? 7.6 : 8.8);
      setColorText(instScheduledDates.length > 0 ? COLOR.NAVY : COLOR.WARNING);
      const schedLines = (
        doc.splitTextToSize(sanitizePdfText(schedDisplay), instW - 6.4) as string[]
      ).slice(0, 2);
      doc.text(schedLines, M + 3.2, y + 10.6);

      const c2x = M + instW + instGap;
      const hasPhysical =
        physicalWorkOrderPhotos.length > 0 || task.physical_work_order_attached === true;
      const physBg = hasPhysical ? COLOR.SUCCESS_BG : COLOR.OFF_WHITE;
      const physFg = hasPhysical ? COLOR.SUCCESS : COLOR.MID_GREY;
      const physLabel = hasPhysical ? 'ADJUNTADO' : 'PENDIENTE';

      setColorFill(physBg);
      setColorDraw(COLOR.BORDER);
      doc.roundedRect(c2x, y, instW, instH, 1.2, 1.2, 'FD');
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(6.8);
      setColorText(COLOR.MID_GREY);
      doc.text('PARTE DE TRABAJO FÍSICO', c2x + 3.2, y + 4.8);
      doc.setFontSize(9);
      setColorText(physFg);
      doc.text(physLabel, c2x + 3.2, y + 11.2);
      if (physicalWorkOrderPhotos.length > 0) {
        doc.setFont(PDF_FONT, 'normal');
        doc.setFontSize(6.8);
        setColorText(COLOR.DARK_GREY);
        doc.text(
          `${physicalWorkOrderPhotos.length} documento(s) adjunto(s)`,
          c2x + 3.2,
          y + 15.2
        );
      }

      y += instH + 4;
    } else {
      ensureSpace(23);
      const instGap = 3;
      const instW = (CW - instGap * 2) / 3;
      const instH = 18.5;

      // Tarjeta 1: Fecha(s) acordada(s) o sugerida(s)
      const schedDisplay =
        instScheduledDates.length > 0
          ? formatInstallationDatesSummary(instScheduledDates, 'short', task.scheduled_time)
          : instSuggestedDates.length > 0
          ? `Sug.: ${formatInstallationDatesSummary(
              instSuggestedDates,
              'short',
              task.scheduled_time
            )}`
          : 'Pendiente de acordar';
      setColorFill(COLOR.OFF_WHITE);
      setColorDraw(COLOR.BORDER);
      doc.roundedRect(M, y, instW, instH, 1.2, 1.2, 'FD');
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(6.8);
      setColorText(COLOR.MID_GREY);
      doc.text(
        instScheduledDates.length > 1 ? 'FECHAS ACORDADAS' : 'FECHA ACORDADA',
        M + 3,
        y + 4.8
      );
      doc.setFontSize(schedDisplay.length > 22 ? 7.4 : 8.5);
      setColorText(instScheduledDates.length > 0 ? COLOR.NAVY : COLOR.WARNING);
      const schedLines = (
        doc.splitTextToSize(sanitizePdfText(schedDisplay), instW - 6) as string[]
      ).slice(0, 2);
      doc.text(schedLines, M + 3, y + 10.6);

      // Tarjeta 2: Cotejo de mercancía (soporta múltiples albaranes)
      const merchandiseChecks = getEffectiveMerchandiseChecks(task);
      const merchSummary = deriveLegacyMerchandiseSummary(merchandiseChecks);
      const deliveryNotes = getMerchandiseDeliveryNotes({
        merchandise_checks: merchandiseChecks,
      });
      const c2x = M + instW + instGap;
      const cotejoBg =
        merchSummary.done === true
          ? COLOR.SUCCESS_BG
          : merchSummary.done === false
          ? COLOR.DANGER_BG
          : merchSummary.totalCount === 0
          ? COLOR.NEUTRAL_BG
          : COLOR.WARNING_BG;
      const cotejoFg =
        merchSummary.done === true
          ? COLOR.SUCCESS
          : merchSummary.done === false
          ? COLOR.DANGER
          : merchSummary.totalCount === 0
          ? COLOR.MID_GREY
          : COLOR.WARNING;
      setColorFill(cotejoBg);
      setColorDraw(COLOR.BORDER);
      doc.roundedRect(c2x, y, instW, instH, 1.2, 1.2, 'FD');
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(6.8);
      setColorText(COLOR.MID_GREY);
      doc.text('COTEJO DE MERCANCÍA', c2x + 3, y + 4.8);
      doc.setFontSize(merchSummary.label.length > 13 ? 8.2 : 9.2);
      setColorText(cotejoFg);
      doc.text(sanitizePdfText(merchSummary.label), c2x + 3, y + 11);
      if (deliveryNotes.length > 0) {
        doc.setFont(PDF_FONT, 'normal');
        doc.setFontSize(6.8);
        setColorText(COLOR.DARK_GREY);
        doc.text(
          `${deliveryNotes.length} albarán${deliveryNotes.length === 1 ? '' : 'es'} registrado${
            deliveryNotes.length === 1 ? '' : 's'
          }`,
          c2x + 3,
          y + 15.6
        );
      } else if (merchSummary.checkedAt) {
        doc.setFont(PDF_FONT, 'normal');
        doc.setFontSize(6.8);
        setColorText(COLOR.DARK_GREY);
        doc.text(formatDateTimeEs(merchSummary.checkedAt), c2x + 3, y + 15.6);
      }

      // Tarjeta 3: Parte de trabajo físico
      const c3x = M + (instW + instGap) * 2;
      const hasPhysical =
        physicalWorkOrderPhotos.length > 0 || task.physical_work_order_attached === true;
      const physicalNotAttached =
        !hasPhysical && (task.physical_work_order_attached === false || task.status === 'completed');
      const physBg = hasPhysical
        ? COLOR.SUCCESS_BG
        : physicalNotAttached
        ? COLOR.WARNING_BG
        : COLOR.OFF_WHITE;
      const physFg = hasPhysical
        ? COLOR.SUCCESS
        : physicalNotAttached
        ? COLOR.WARNING
        : COLOR.MID_GREY;
      const physLabel = hasPhysical
        ? 'ADJUNTADO'
        : physicalNotAttached
        ? 'NO ADJUNTADO'
        : 'PENDIENTE';

      setColorFill(physBg);
      setColorDraw(COLOR.BORDER);
      doc.roundedRect(c3x, y, instW, instH, 1.2, 1.2, 'FD');
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(6.8);
      setColorText(COLOR.MID_GREY);
      doc.text('PARTE DE TRABAJO FÍSICO', c3x + 3, y + 4.8);
      doc.setFontSize(9.2);
      setColorText(physFg);
      doc.text(physLabel, c3x + 3, y + 11);
      if (physicalWorkOrderPhotos.length > 0) {
        doc.setFont(PDF_FONT, 'normal');
        doc.setFontSize(6.8);
        setColorText(COLOR.DARK_GREY);
        doc.text(
          `${physicalWorkOrderPhotos.length} doc. adjunto(s)`,
          c3x + 3,
          y + 15.6
        );
      }

      y += instH + 3.5;

      if (merchandiseChecks.length > 0) {
        ensureSpace(16);
        setColorFill(COLOR.NAVY);
        doc.rect(M, y, CW, 6.4, 'F');
        doc.setFont(PDF_FONT, 'bold');
        doc.setFontSize(7.4);
        setColorText(COLOR.WHITE);
        doc.text(
          `COTEJOS DE MERCANCÍA Y ALBARANES (${merchandiseChecks.length})`,
          M + 3.5,
          y + 4.4
        );
        y += 6.4;

        merchandiseChecks.forEach((chk, idx) => {
          doc.setFont(PDF_FONT, 'normal');
          doc.setFontSize(7.8);
          const noteLines = chk.notes?.trim()
            ? (doc.splitTextToSize(
                sanitizePdfText(`Obs.: ${chk.notes.trim()}`),
                CW - 10
              ) as string[])
            : [];
          const hasMeta = Boolean(chk.checked_at) || Boolean(chk.checked_by_name);
          const rowH = 6.2 + (hasMeta ? 3.8 : 0) + noteLines.length * 3.8 + 1.2;
          ensureSpace(rowH + 1);

          setColorFill(idx % 2 === 0 ? COLOR.WHITE : COLOR.OFF_WHITE);
          setColorDraw(COLOR.BORDER);
          doc.setLineWidth(0.22);
          doc.rect(M, y, CW, rowH, 'FD');

          const chkLabel = chk.delivery_note
            ? `Albarán: ${chk.delivery_note}`
            : `Cotejo #${idx + 1} (sin nº de albarán)`;
          doc.setFont(PDF_FONT, 'bold');
          doc.setFontSize(8.2);
          setColorText(COLOR.NAVY);
          doc.text(sanitizePdfText(chkLabel), M + 3.5, y + 4.5);

          const stColor =
            chk.status === 'done'
              ? COLOR.SUCCESS
              : chk.status === 'not_done'
              ? COLOR.DANGER
              : COLOR.WARNING;
          doc.setFont(PDF_FONT, 'bold');
          doc.setFontSize(7.5);
          setColorText(stColor);
          doc.text(
            sanitizePdfText(getMerchandiseCheckStatusLabel(chk.status).toUpperCase()),
            M + CW - 3.5,
            y + 4.5,
            { align: 'right' }
          );

          let curY = y + 8.3;
          if (hasMeta) {
            const metaParts = [
              chk.checked_at ? `Verificado: ${formatDateTimeEs(chk.checked_at)}` : null,
              chk.checked_by_name || null,
            ].filter(Boolean);
            doc.setFont(PDF_FONT, 'normal');
            doc.setFontSize(7);
            setColorText(COLOR.MID_GREY);
            doc.text(sanitizePdfText(metaParts.join(' · ')), M + 3.5, curY);
            curY += 3.8;
          }

          if (noteLines.length > 0) {
            doc.setFont(PDF_FONT, 'normal');
            doc.setFontSize(7.6);
            setColorText(COLOR.DARK_GREY);
            doc.text(noteLines, M + 3.5, curY);
          }

          y += rowH;
        });

        y += 3.5;
      } else if (task.merchandise_check_notes?.trim()) {
        const checkNoteLines = doc.splitTextToSize(
          sanitizePdfText(`Obs. cotejo: ${task.merchandise_check_notes}`),
          CW - 8
        ) as string[];
        const noteH = checkNoteLines.length * 4.2 + 5;
        ensureSpace(noteH + 2);
        setColorFill(COLOR.OFF_WHITE);
        setColorDraw(COLOR.BORDER);
        doc.roundedRect(M, y, CW, noteH, 1, 1, 'FD');
        doc.setFont(PDF_FONT, 'normal');
        doc.setFontSize(8.1);
        setColorText(COLOR.DARK_GREY);
        doc.text(checkNoteLines, M + 4, y + 4.5);
        y += noteH + 3;
      }

      if (orderAttachments.length > 0) {
        const boxH = 8 + orderAttachments.length * 4.5;
        ensureSpace(boxH + 3);
        setColorFill(COLOR.SOFT_NAVY);
        setColorDraw(COLOR.BORDER);
        doc.roundedRect(M, y, CW, boxH, 1.2, 1.2, 'FD');
        doc.setFont(PDF_FONT, 'bold');
        doc.setFontSize(7.5);
        setColorText(COLOR.NAVY);
        doc.text(
          `PEDIDOS DE ${instVocab.singular.toUpperCase()} ADJUNTOS (${orderAttachments.length}):`,
          M + 3.5,
          y + 5
        );
        doc.setFont(PDF_FONT, 'normal');
        doc.setFontSize(7.8);
        setColorText(COLOR.CHARCOAL);
        orderAttachments.forEach((ord, idx) => {
          doc.text(
            sanitizePdfText(`- ${ord.file_name} (${formatDateTimeEs(ord.created_at)})`),
            M + 5,
            y + 9.8 + idx * 4.5
          );
        });
        y += boxH + 3.5;
      }

      if (interestAttachments.length > 0) {
        const boxH = 8 + interestAttachments.length * 4.5;
        ensureSpace(boxH + 3);
        setColorFill(COLOR.SOFT_NAVY);
        setColorDraw(COLOR.BORDER);
        doc.roundedRect(M, y, CW, boxH, 1.2, 1.2, 'FD');
        doc.setFont(PDF_FONT, 'bold');
        doc.setFontSize(7.5);
        setColorText(COLOR.NAVY);
        doc.text(`DOCUMENTOS DE INTERÉS ADJUNTOS (${interestAttachments.length}):`, M + 3.5, y + 5);
        doc.setFont(PDF_FONT, 'normal');
        doc.setFontSize(7.8);
        setColorText(COLOR.CHARCOAL);
        interestAttachments.forEach((docAtt, idx) => {
          doc.text(
            sanitizePdfText(`- ${docAtt.file_name} (${formatDateTimeEs(docAtt.created_at)})`),
            M + 5,
            y + 9.8 + idx * 4.5
          );
        });
        y += boxH + 3.5;
      }
    }
  }

  // Referencia de Pedido / Albarán de origen en Incidencias Project
  if (taskType === 'project_incident' && includeCrmDeliveryNote && task.crm_delivery_note?.trim()) {
    ensureSpace(11);
    setColorFill(COLOR.OFF_WHITE);
    setColorDraw(COLOR.BORDER);
    doc.setLineWidth(0.25);
    doc.roundedRect(M, y, CW, 8.2, 1.1, 1.1, 'FD');
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(7.4);
    setColorText(COLOR.NAVY);
    const refLbl = 'PEDIDO / ALBARÁN DE ORIGEN:';
    doc.text(refLbl, M + 3.5, y + 5.3);
    const refLblW = doc.getTextWidth(refLbl);
    doc.setFont(PDF_FONT, 'normal');
    setColorText(COLOR.CHARCOAL);
    doc.text(sanitizePdfText(task.crm_delivery_note.trim()).slice(0, 72), M + 5.5 + refLblW, y + 5.3);
    y += 11;
  }

  // Caja Descripción del Problema / Solicitud / Tarea
  const descTitle =
    taskType === 'installation'
      ? `SOLICITUD DE ${instVocab.singular.toUpperCase()}`
      : taskType === 'task'
      ? 'DESCRIPCIÓN DE LA TAREA'
      : 'DESCRIPCIÓN DE LA INCIDENCIA / AVERÍA';
  doc.setFont(PDF_FONT, 'normal');
  doc.setFontSize(8.8);
  const descLines = doc.splitTextToSize(
    sanitizePdfText(
      task.problem_desc?.trim() ||
        (taskType === 'installation'
          ? 'Sin observaciones adicionales de alcance.'
          : 'Sin descripción.')
    ),
    CW - 10
  ) as string[];
  const descBoxH = 8.5 + descLines.length * 4.5 + 2.5;
  ensureSpace(descBoxH + 4);

  setColorFill(COLOR.OFF_WHITE);
  setColorDraw(COLOR.BORDER);
  doc.setLineWidth(0.28);
  doc.roundedRect(M, y, CW, descBoxH, 1.2, 1.2, 'FD');
  setColorFill(COLOR.PETROL);
  doc.rect(M, y, 1.5, descBoxH, 'F');

  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(7.3);
  setColorText(COLOR.PETROL);
  doc.text(descTitle, M + 4.5, y + 5.2);

  doc.setFont(PDF_FONT, 'normal');
  doc.setFontSize(8.8);
  setColorText(COLOR.CHARCOAL);
  doc.text(descLines, M + 4.5, y + 10.2);

  y += descBoxH + 4;

  // ─── 4B. PRODUCTOS Y EQUIPOS (INSTALACIÓN / MONTAJE / MOBILIARIO AFECTADO) ─
  if (
    (taskType === 'installation' || taskType === 'project_incident') &&
    installationProducts.length > 0
  ) {
    const isMobIncident = taskType === 'project_incident';
    addSectionTitle(isMobIncident ? 'Mobiliario / Productos Afectados' : instVocab.productsTitle);

    const colProdW = isMobIncident ? 156 : 108;
    const colSnW = isMobIncident ? 0 : 48;

    const drawProductsHeader = () => {
      setColorFill(COLOR.NAVY);
      doc.rect(M, y, CW, 7.2, 'F');
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(8);
      setColorText(COLOR.WHITE);
      doc.text(
        isMobIncident
          ? 'ARTÍCULO / MOBILIARIO AFECTADO'
          : taskDept === 'project'
          ? 'PRODUCTO / EQUIPO A MONTAR'
          : 'PRODUCTO / EQUIPO A INSTALAR',
        M + 3,
        y + 4.8
      );
      if (!isMobIncident) {
        doc.text('Nº DE SERIE', M + colProdW + 2, y + 4.8);
      }
      doc.text('CANT.', pageWidth - M - 3, y + 4.8, { align: 'right' });
      y += 7.2;
    };

    drawProductsHeader();

    let totalProductUnits = 0;
    installationProducts.forEach((prod, idx) => {
      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(8.4);
      const nameLines = doc.splitTextToSize(sanitizePdfText(prod.name), colProdW - 5) as string[];
      const snLines = !isMobIncident
        ? (doc.splitTextToSize(
            sanitizePdfText(prod.serial_number?.trim() || '—'),
            colSnW - 4
          ) as string[])
        : [];
      const maxLines = Math.max(nameLines.length, snLines.length, 1);
      const rowH = maxLines * 4.2 + 3.2;

      if (y + rowH > MAX_Y) {
        addContinuationPage();
        drawProductsHeader();
      }

      setColorFill(idx % 2 === 0 ? COLOR.WHITE : COLOR.OFF_WHITE);
      setColorDraw(COLOR.BORDER);
      doc.setLineWidth(0.22);
      doc.rect(M, y, CW, rowH, 'FD');

      setColorText(COLOR.CHARCOAL);
      doc.text(nameLines, M + 3, y + 4.6);

      if (!isMobIncident) {
        setColorText(prod.serial_number?.trim() ? COLOR.NAVY : COLOR.MID_GREY);
        doc.text(snLines, M + colProdW + 2, y + 4.6);
      }

      doc.setFont(PDF_FONT, 'bold');
      setColorText(COLOR.NAVY);
      const qty = Math.max(1, Math.floor(Number(prod.qty) || 1));
      totalProductUnits += qty;
      doc.text(String(qty), pageWidth - M - 3, y + 4.6, { align: 'right' });

      y += rowH;
    });

    ensureSpace(8);
    setColorFill(COLOR.SOFT_NAVY);
    setColorDraw(COLOR.BORDER);
    doc.rect(M, y, CW, 7, 'FD');
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(8);
    setColorText(COLOR.NAVY);
    doc.text(
      `Total: ${installationProducts.length} ${isMobIncident ? 'artículo(s)' : 'producto(s)'}`,
      M + 3,
      y + 4.7
    );
    doc.text(`${totalProductUnits} ud.`, pageWidth - M - 3, y + 4.7, { align: 'right' });

    y += 10;
  }

  // Caja destacada de Resolución (obligatoria en RMA, CXC y Tareas; excluida en Instalaciones)
  if (isResolutionRequiredForClosure(taskType)) {
    const cleanResolution = task.resolution?.trim() ? sanitizePdfText(task.resolution) : '';
    const audit = getLastResolutionAudit(task, history);
    const resLines = doc.splitTextToSize(
      cleanResolution || 'Resolución pendiente de registrar por el equipo técnico.',
      CW - 10
    ) as string[];
    const resBoxH = 9 + resLines.length * 4.5 + 3;
    ensureSpace(resBoxH + 4);

    setColorFill(cleanResolution ? COLOR.SUCCESS_BG : COLOR.WARNING_BG);
    setColorDraw(COLOR.BORDER);
    doc.setLineWidth(0.28);
    doc.roundedRect(M, y, CW, resBoxH, 1.2, 1.2, 'FD');
    setColorFill(cleanResolution ? COLOR.SUCCESS : COLOR.WARNING);
    doc.rect(M, y, 1.5, resBoxH, 'F');

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(7.5);
    setColorText(cleanResolution ? COLOR.SUCCESS : COLOR.WARNING);
    doc.text(
      variant === 'client' ? 'TRABAJOS REALIZADOS / RESOLUCIÓN' : 'RESOLUCIÓN DEL PROBLEMA',
      M + 4.5,
      y + 5.2
    );

    if (variant === 'internal' && cleanResolution && audit) {
      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(7.2);
      setColorText(COLOR.MID_GREY);
      doc.text(
        sanitizePdfText(`${audit.authorName} · ${formatDateTimeEs(audit.updatedAt)}`),
        M + CW - 4,
        y + 5.2,
        { align: 'right' }
      );
    }

    doc.setFont(cleanResolution ? PDF_FONT : PDF_FONT, cleanResolution ? 'normal' : 'italic');
    doc.setFontSize(8.9);
    setColorText(COLOR.CHARCOAL);
    doc.text(resLines, M + 4.5, y + 10.4);

    y += resBoxH + 4;
  }

  y += 2;

  // ─── 5. NOTAS TÉCNICAS E INCIDENCIAS (SOLO INFORME INTERNO) ────────────────
  if (variant === 'internal') {
    const technicalNotes = extractTechnicalNotes(task, history);
    if (technicalNotes.length > 0) {
      addSectionTitle(`Notas Técnicas e Incidencias (${technicalNotes.length})`);

      technicalNotes.forEach((noteItem, idx) => {
        doc.setFont(PDF_FONT, 'normal');
        doc.setFontSize(8.5);
        const noteLines = doc.splitTextToSize(sanitizePdfText(noteItem.text), CW - 9) as string[];
        const cardH = 8 + noteLines.length * 4.3 + 2.5;
        ensureSpace(cardH + 3);

        setColorFill(idx === 0 ? COLOR.SOFT_NAVY : COLOR.OFF_WHITE);
        setColorDraw(COLOR.BORDER);
        doc.setLineWidth(0.28);
        doc.roundedRect(M, y, CW, cardH, 1.2, 1.2, 'FD');
        if (idx === 0) {
          setColorFill(COLOR.NAVY);
          doc.rect(M, y, 1.4, cardH, 'F');
        }

        doc.setFont(PDF_FONT, 'bold');
        doc.setFontSize(8);
        setColorText(COLOR.NAVY);
        doc.text(sanitizePdfText(noteItem.authorName), M + 4, y + 5.2);

        doc.setFont(PDF_FONT, 'normal');
        doc.setFontSize(7.3);
        setColorText(COLOR.MID_GREY);
        doc.text(formatDateTimeEs(noteItem.createdAt), M + CW - 3.5, y + 5.2, {
          align: 'right',
        });

        doc.setFont(PDF_FONT, 'normal');
        doc.setFontSize(8.5);
        setColorText(COLOR.CHARCOAL);
        doc.text(noteLines, M + 4, y + 10);

        y += cardH + 2.8;
      });

      y += 3;
    }
  }

  // ─── 6. TABLA DE MATERIALES Y REPUESTOS UTILIZADOS ─────────────────────────
  if (task.materials_used && task.materials_used.length > 0) {
    addSectionTitle('Materiales y Repuestos Utilizados');

    const materialCosts = task.materials_used.map((mat) =>
      variant === 'internal' ? resolveCatalogUnitCost(mat, partsCatalog) : null
    );
    const showCosts = variant === 'internal' && materialCosts.some((c) => c != null);

    const colDescW = showCosts ? 80 : 108;
    const colRefW = showCosts ? 34 : 48;
    const colQtyX = showCosts ? M + colDescW + colRefW + 14 : pageWidth - M - 3;
    const colUnitX = M + colDescW + colRefW + 39;

    const drawMaterialsHeader = () => {
      setColorFill(COLOR.NAVY);
      doc.rect(M, y, CW, 7.2, 'F');
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7.8);
      setColorText(COLOR.WHITE);
      doc.text('DESCRIPCIÓN DEL MATERIAL / REPUESTO', M + 3, y + 4.8);
      doc.text('REFERENCIA', M + colDescW + 2, y + 4.8);
      doc.text('CANT.', colQtyX, y + 4.8, { align: 'right' });
      if (showCosts) {
        doc.text('COSTE UD.', colUnitX, y + 4.8, { align: 'right' });
        doc.text('SUBTOTAL', pageWidth - M - 3, y + 4.8, { align: 'right' });
      }
      y += 7.2;
    };

    drawMaterialsHeader();

    let totalUnits = 0;
    let totalCostEur = 0;
    task.materials_used.forEach((mat, idx) => {
      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(8.2);
      const nameLines = doc.splitTextToSize(sanitizePdfText(mat.name), colDescW - 5) as string[];
      const refLines = doc.splitTextToSize(sanitizePdfText(mat.ref || '—'), colRefW - 4) as string[];
      const maxLines = Math.max(nameLines.length, refLines.length, 1);
      const rowH = maxLines * 4.2 + 3.2;

      if (y + rowH > MAX_Y) {
        addContinuationPage();
        drawMaterialsHeader();
      }

      setColorFill(idx % 2 === 0 ? COLOR.WHITE : COLOR.OFF_WHITE);
      setColorDraw(COLOR.BORDER);
      doc.setLineWidth(0.22);
      doc.rect(M, y, CW, rowH, 'FD');

      setColorText(COLOR.CHARCOAL);
      doc.text(nameLines, M + 3, y + 4.6);
      setColorText(COLOR.DARK_GREY);
      doc.text(refLines, M + colDescW + 2, y + 4.6);

      doc.setFont(PDF_FONT, 'bold');
      setColorText(COLOR.NAVY);
      const qty = Math.max(1, Number(mat.qty) || 1);
      totalUnits += qty;
      doc.text(String(qty), colQtyX, y + 4.6, { align: 'right' });

      if (showCosts) {
        const unitCost = materialCosts[idx];
        doc.setFont(PDF_FONT, 'normal');
        setColorText(COLOR.DARK_GREY);
        doc.text(
          unitCost != null ? formatEuroEs(unitCost) : '—',
          colUnitX,
          y + 4.6,
          { align: 'right' }
        );
        doc.setFont(PDF_FONT, 'bold');
        setColorText(COLOR.CHARCOAL);
        const subtotal = unitCost != null ? unitCost * qty : null;
        if (subtotal != null) totalCostEur += subtotal;
        doc.text(
          subtotal != null ? formatEuroEs(subtotal) : '—',
          pageWidth - M - 3,
          y + 4.6,
          { align: 'right' }
        );
      }

      y += rowH;
    });

    // Fila de totales
    ensureSpace(8);
    setColorFill(COLOR.SOFT_NAVY);
    setColorDraw(COLOR.BORDER);
    doc.rect(M, y, CW, 7, 'FD');
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(8);
    setColorText(COLOR.NAVY);
    doc.text(
      `Total: ${task.materials_used.length} referencia(s)`,
      M + 3,
      y + 4.7
    );
    doc.text(`${totalUnits} ud.`, colQtyX, y + 4.7, { align: 'right' });
    if (showCosts) {
      doc.text(
        `Total orientativo: ${formatEuroEs(totalCostEur)}`,
        pageWidth - M - 3,
        y + 4.7,
        { align: 'right' }
      );
    }

    if (
      taskType === 'cxc_incident' &&
      includeCrmDeliveryNote &&
      task.crm_delivery_note?.trim()
    ) {
      y += 8.5;
      ensureSpace(9);
      setColorFill(COLOR.OFF_WHITE);
      setColorDraw(COLOR.BORDER);
      doc.setLineWidth(0.22);
      doc.rect(M, y, CW, 7.5, 'FD');
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(8.2);
      setColorText(COLOR.NAVY);
      const labelTxt = 'Nº DE ALBARÁN CRM:';
      doc.text(labelTxt, M + 3, y + 4.9);
      const labelW = doc.getTextWidth(labelTxt);
      doc.setFont(PDF_FONT, 'normal');
      setColorText(COLOR.CHARCOAL);
      doc.text(sanitizePdfText(task.crm_delivery_note.trim()), M + 5 + labelW, y + 4.9);
      y += 12;
    } else {
      y += 12;
    }
  }

  // ─── 6B. CHAT INTERNO DEL PARTE (SOLO INFORME INTERNO) ────────────────────
  if (variant === 'internal' && includeComments && comments.length > 0) {
    const orderedComments = [...comments].sort((a, b) =>
      a.created_at.localeCompare(b.created_at)
    );
    addSectionTitle(`Chat Interno del Parte (${orderedComments.length})`);

    orderedComments.forEach((comment) => {
      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(8.3);
      const bodyLines = doc.splitTextToSize(sanitizePdfText(comment.body), CW - 9) as string[];
      const cardH = 7.6 + bodyLines.length * 4.1 + 2.4;
      ensureSpace(cardH + 3);

      setColorFill(COLOR.OFF_WHITE);
      setColorDraw(COLOR.BORDER);
      doc.setLineWidth(0.25);
      doc.roundedRect(M, y, CW, cardH, 1.2, 1.2, 'FD');
      setColorFill(COLOR.PETROL);
      doc.rect(M, y, 1.2, cardH, 'F');

      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7.9);
      setColorText(COLOR.NAVY);
      doc.text(
        sanitizePdfText(
          comment.author?.full_name ? formatActorDisplayName(comment.author) : 'Usuario'
        ),
        M + 4,
        y + 5
      );

      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(7.1);
      setColorText(COLOR.MID_GREY);
      doc.text(formatDateTimeEs(comment.created_at), M + CW - 3.5, y + 5, {
        align: 'right',
      });

      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(8.3);
      setColorText(COLOR.CHARCOAL);
      doc.text(bodyLines, M + 4, y + 9.6);

      y += cardH + 2.5;
    });

    y += 3;
  }

  // ─── 7. HISTORIAL DE ACTUACIONES / AUDIT TRAIL (SOLO INFORME INTERNO) ──────
  if (variant === 'internal' && includeAuditTrail) {
    const timelineEvents = [...history]
      .filter((item) => item.event_type !== 'note_added')
      .sort((a, b) => a.created_at.localeCompare(b.created_at));

    if (timelineEvents.length > 0) {
      const pdfProfileLookup = buildProfileNameLookup([], task, history);
      addSectionTitle('Historial Cronológico de Actuaciones (Audit Trail)');

      timelineEvents.forEach((item, idx) => {
        const formatted = formatHistoryEventForPdf(item, pdfProfileLookup);
        doc.setFont(PDF_FONT, 'normal');
        doc.setFontSize(8.2);
        const detailLines = doc.splitTextToSize(formatted.text, CW - 12) as string[];
        const itemH = 4.6 + detailLines.length * 4 + 2.5;

        ensureSpace(itemH + 2);

        const dotX = M + 3.2;
        const dotY = y + 1.4;
        const dotColor: RgbTuple =
          formatted.tone === 'danger'
            ? COLOR.DANGER
            : formatted.tone === 'success'
            ? COLOR.SUCCESS
            : formatted.tone === 'warning'
            ? COLOR.WARNING
            : COLOR.NAVY;

        if (idx < timelineEvents.length - 1 && y + itemH + 4 <= MAX_Y) {
          setColorDraw(COLOR.BORDER);
          doc.setLineWidth(0.4);
          doc.line(dotX, dotY + 1.4, dotX, y + itemH);
        }

        setColorFill(dotColor);
        doc.circle(dotX, dotY, 1.35, 'F');

        const ts = formatDateTimeEs(item.created_at);
        const actor = sanitizePdfText(
          item.actor?.full_name ? formatActorDisplayName(item.actor) : 'Sistema'
        );
        doc.setFont(PDF_FONT, 'bold');
        doc.setFontSize(8);
        setColorText(COLOR.NAVY);
        doc.text(`${ts} · ${actor}`, M + 8, y + 2.2);

        doc.setFont(PDF_FONT, 'normal');
        doc.setFontSize(8.1);
        setColorText(
          formatted.tone === 'danger'
            ? COLOR.DANGER
            : formatted.tone === 'success'
            ? COLOR.SUCCESS
            : COLOR.DARK_GREY
        );
        doc.text(detailLines, M + 8, y + 6.4);

        y += itemH;
      });

      y += 4;
    }
  }

  // ─── 8. FOTOGRAFÍAS ADJUNTAS (1 GRANDE O REJILLA 2 COLUMNAS) ───────────────
  const drawSingleLargeImageSection = (
    title: string,
    items: PdfImageItem[],
    opts: { maxImgW: number; maxImgH: number; badgePrefix: string }
  ) => {
    if (items.length === 0) return;
    if (y > 215) addContinuationPage();
    addSectionTitle(title);

    items.forEach((img, i) => {
      const safeW = Math.max(1, img.width);
      const safeH = Math.max(1, img.height);
      const scale = Math.min(opts.maxImgW / safeW, opts.maxImgH / safeH);
      const drawW = Math.max(20, safeW * scale);
      const drawH = Math.max(20, safeH * scale);

      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(8.3);
      const captionLines = doc.splitTextToSize(
        sanitizePdfText(img.label || 'Fotografía adjunta'),
        CW - 10
      ) as string[];
      const headerH = 7;
      const cardH = headerH + 4 + drawH + 4 + captionLines.length * 4.1 + 3;

      if (y + cardH > MAX_Y) {
        addContinuationPage();
      }

      setColorDraw(COLOR.BORDER);
      setColorFill(COLOR.WHITE);
      doc.setLineWidth(0.32);
      doc.roundedRect(M, y, CW, cardH, 1.4, 1.4, 'FD');

      setColorFill(COLOR.OFF_WHITE);
      doc.rect(M + 0.2, y + 0.2, CW - 0.4, headerH, 'F');
      setColorDraw(COLOR.BORDER);
      doc.line(M, y + headerH, M + CW, y + headerH);

      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7.8);
      setColorText(COLOR.NAVY);
      doc.text(`${opts.badgePrefix} ${i + 1} de ${items.length}`, M + 3.5, y + 4.8);

      if (img.capturedAt) {
        doc.setFont(PDF_FONT, 'normal');
        doc.setFontSize(7.3);
        setColorText(COLOR.MID_GREY);
        doc.text(sanitizePdfText(img.capturedAt), M + CW - 3.5, y + 4.8, { align: 'right' });
      }

      const imgX = M + (CW - drawW) / 2;
      const imgY = y + headerH + 4;
      try {
        doc.addImage(img.dataUrl, img.format, imgX, imgY, drawW, drawH);
        setColorDraw(COLOR.BORDER);
        doc.setLineWidth(0.25);
        doc.rect(imgX, imgY, drawW, drawH);
      } catch {
        doc.setFont(PDF_FONT, 'italic');
        doc.setFontSize(8);
        setColorText(COLOR.LIGHT_GREY);
        doc.text('No se pudo renderizar esta imagen', pageWidth / 2, imgY + drawH / 2, {
          align: 'center',
        });
      }

      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(8.3);
      setColorText(COLOR.DARK_GREY);
      doc.text(captionLines, M + 4, imgY + drawH + 5.5);

      y += cardH + 5.5;
    });

    y += 2;
  };

  if (photos.length === 1) {
    drawSingleLargeImageSection(
      taskType === 'installation'
        ? taskDept === 'project'
          ? 'Fotografías del Montaje (1)'
          : 'Fotografías de la Instalación (1)'
        : 'Fotografías Adjuntas (1)',
      photos,
      { maxImgW: 166, maxImgH: 92, badgePrefix: 'Foto' }
    );
  } else if (photos.length >= 2) {
    if (y > 210) addContinuationPage();
    addSectionTitle(
      taskType === 'installation'
        ? taskDept === 'project'
          ? `Fotografías del Montaje (${photos.length})`
          : `Fotografías de la Instalación (${photos.length})`
        : `Fotografías Adjuntas (${photos.length})`
    );

    const photoGap = 4;
    const cardW = (CW - photoGap) / 2; // 89 mm
    const imgBoxW = cardW - 6; // 83 mm
    const imgBoxH = 56;
    const headerH = 6.8;

    for (let i = 0; i < photos.length; i += 2) {
      const pair = photos.slice(i, i + 2);
      const preparedPair = pair.map((img, offset) => {
        const safeW = Math.max(1, img.width);
        const safeH = Math.max(1, img.height);
        const scale = Math.min(imgBoxW / safeW, imgBoxH / safeH);
        const drawW = Math.max(16, safeW * scale);
        const drawH = Math.max(16, safeH * scale);
        doc.setFont(PDF_FONT, 'normal');
        doc.setFontSize(7.8);
        const captionLines = doc.splitTextToSize(
          sanitizePdfText(img.label || 'Fotografía adjunta'),
          cardW - 7
        ) as string[];
        return {
          img,
          index: i + offset + 1,
          drawW,
          drawH,
          captionLines,
          captionH: captionLines.length * 3.8 + 2.5,
        };
      });

      const maxCaptionH = Math.max(...preparedPair.map((p) => p.captionH));
      const rowImgH = Math.min(imgBoxH, Math.max(24, ...preparedPair.map((p) => p.drawH)));
      const rowCardH = headerH + 3 + rowImgH + 3 + maxCaptionH + 2;

      if (y + rowCardH > MAX_Y) {
        addContinuationPage();
      }

      preparedPair.forEach((p, colIdx) => {
        const cx = M + colIdx * (cardW + photoGap);
        setColorFill(COLOR.WHITE);
        setColorDraw(COLOR.BORDER);
        doc.setLineWidth(0.3);
        doc.roundedRect(cx, y, cardW, rowCardH, 1.4, 1.4, 'FD');

        setColorFill(COLOR.OFF_WHITE);
        doc.rect(cx + 0.2, y + 0.2, cardW - 0.4, headerH, 'F');
        setColorDraw(COLOR.BORDER);
        doc.line(cx, y + headerH, cx + cardW, y + headerH);

        doc.setFont(PDF_FONT, 'bold');
        doc.setFontSize(7.5);
        setColorText(COLOR.NAVY);
        doc.text(`Foto ${p.index} de ${photos.length}`, cx + 3, y + 4.7);

        if (p.img.capturedAt) {
          doc.setFont(PDF_FONT, 'normal');
          doc.setFontSize(6.9);
          setColorText(COLOR.MID_GREY);
          doc.text(sanitizePdfText(p.img.capturedAt), cx + cardW - 3, y + 4.7, {
            align: 'right',
          });
        }

        const imgX = cx + (cardW - p.drawW) / 2;
        const imgY = y + headerH + 3 + (rowImgH - p.drawH) / 2;
        try {
          doc.addImage(p.img.dataUrl, p.img.format, imgX, imgY, p.drawW, p.drawH);
          setColorDraw(COLOR.BORDER);
          doc.setLineWidth(0.2);
          doc.rect(imgX, imgY, p.drawW, p.drawH);
        } catch {
          doc.setFont(PDF_FONT, 'italic');
          doc.setFontSize(7.5);
          setColorText(COLOR.LIGHT_GREY);
          doc.text('No disponible', cx + cardW / 2, y + headerH + rowImgH / 2, {
            align: 'center',
          });
        }

        doc.setFont(PDF_FONT, 'normal');
        doc.setFontSize(7.8);
        setColorText(COLOR.DARK_GREY);
        doc.text(p.captionLines, cx + 3.5, y + headerH + 3 + rowImgH + 4.2);
      });

      y += rowCardH + 4.5;
    }

    y += 2;
  }

  // ─── 9. PARTE DE TRABAJO FÍSICO (INSTALACIONES, ALTA NITIDEZ) ─────────────
  if (taskType === 'installation' && physicalWorkOrderPhotos.length > 0) {
    drawSingleLargeImageSection('Parte de Trabajo Físico', physicalWorkOrderPhotos, {
      maxImgW: 170,
      maxImgH: 185,
      badgePrefix: 'Parte físico',
    });
  }

  // ─── 10. CONFORMIDAD DEL CLIENTE Y VALIDACIÓN TÉCNICA (2 COLUMNAS) ──────────
  const sigBoxH = 56;
  ensureSpace(sigBoxH + 14);
  addSectionTitle('Conformidad y Validación del Servicio');

  const sigColGap = 4;
  const sigColW = (CW - sigColGap) / 2; // 89 mm
  const sigTimestamp = getSignatureTimestamp(history);

  // Columna izquierda: Firma del cliente (proporcional o lista para papel)
  setColorFill(COLOR.WHITE);
  setColorDraw(COLOR.BORDER);
  doc.setLineWidth(0.32);
  doc.roundedRect(M, y, sigColW, sigBoxH, 1.4, 1.4, 'FD');

  setColorFill(COLOR.OFF_WHITE);
  doc.rect(M + 0.2, y + 0.2, sigColW - 0.4, 7, 'F');
  doc.line(M, y + 7.2, M + sigColW, y + 7.2);
  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(7.8);
  setColorText(COLOR.NAVY);
  doc.text('CONFORMIDAD DEL CLIENTE', M + 3.2, y + 4.9);

  const sigAreaX = M + 4;
  const sigAreaY = y + 9.2;
  const sigAreaW = sigColW - 8; // 81 mm
  const sigAreaH = 22.5;
  const sigDataUrl = options.signatureImage?.dataUrl || task.client_signature_url;

  setColorFill(sigDataUrl ? COLOR.OFF_WHITE : COLOR.WHITE);
  setColorDraw(COLOR.BORDER);
  doc.rect(sigAreaX, sigAreaY, sigAreaW, sigAreaH, 'FD');

  if (sigDataUrl) {
    try {
      const innerMaxW = sigAreaW - 4;
      const innerMaxH = sigAreaH - 3;
      let drawSigW = innerMaxW;
      let drawSigH = innerMaxH;
      if (
        options.signatureImage &&
        options.signatureImage.width > 0 &&
        options.signatureImage.height > 0
      ) {
        const scale = Math.min(
          innerMaxW / options.signatureImage.width,
          innerMaxH / options.signatureImage.height
        );
        drawSigW = Math.max(8, options.signatureImage.width * scale);
        drawSigH = Math.max(6, options.signatureImage.height * scale);
      }
      const drawSigX = sigAreaX + (sigAreaW - drawSigW) / 2;
      const drawSigY = sigAreaY + (sigAreaH - drawSigH) / 2;
      doc.addImage(sigDataUrl, 'PNG', drawSigX, drawSigY, drawSigW, drawSigH);
    } catch {
      doc.setFont(PDF_FONT, 'italic');
      doc.setFontSize(8);
      setColorText(COLOR.MID_GREY);
      doc.text('Firma registrada digitalmente', M + sigColW / 2, sigAreaY + sigAreaH / 2 + 1, {
        align: 'center',
      });
    }
  } else {
    setColorDraw(COLOR.LIGHT_GREY);
    doc.setLineWidth(0.25);
    doc.line(sigAreaX + 6, sigAreaY + sigAreaH - 5, sigAreaX + sigAreaW - 6, sigAreaY + sigAreaH - 5);
    doc.setFont(PDF_FONT, 'italic');
    doc.setFontSize(6.8);
    setColorText(COLOR.MID_GREY);
    doc.text('Firma del cliente', M + sigColW / 2, sigAreaY + sigAreaH - 1.8, {
      align: 'center',
    });
  }

  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(7.6);
  setColorText(COLOR.CHARCOAL);
  doc.text(
    sanitizePdfText(
      sigDataUrl
        ? `Firmante: ${task.signer_name || 'Cliente'}`
        : `Nombre / DNI / Fecha: ${task.signer_name ? `${task.signer_name} · ____/____/______` : '___________________________'}`
    ).slice(0, 52),
    M + 4,
    y + 36.2
  );
  doc.setFont(PDF_FONT, 'normal');
  doc.setFontSize(6.8);
  setColorText(COLOR.MID_GREY);
  doc.text(
    sigTimestamp ? `Fecha firma digital: ${formatDateTimeEs(sigTimestamp)}` : 'Pendiente de firma presencial o digital',
    M + 4,
    y + 40.3
  );

  const clauseLines = doc.splitTextToSize(
    sanitizePdfText(
      'El firmante manifiesta su conformidad con los trabajos y/o materiales detallados en el presente parte.'
    ),
    sigColW - 8
  ) as string[];
  doc.setFont(PDF_FONT, 'normal');
  doc.setFontSize(6.4);
  setColorText(COLOR.DARK_GREY);
  doc.text(clauseLines.slice(0, 2), M + 4, y + 45.2);

  // Columna derecha: Validación técnica SAT, contacto directo, QR interno y sello de estado
  const rx = M + sigColW + sigColGap;
  setColorFill(COLOR.WHITE);
  setColorDraw(COLOR.BORDER);
  doc.setLineWidth(0.32);
  doc.roundedRect(rx, y, sigColW, sigBoxH, 1.4, 1.4, 'FD');

  setColorFill(COLOR.OFF_WHITE);
  doc.rect(rx + 0.2, y + 0.2, sigColW - 0.4, 7, 'F');
  doc.line(rx, y + 7.2, rx + sigColW, y + 7.2);
  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(7.8);
  setColorText(COLOR.NAVY);
  doc.text('VALIDACIÓN TÉCNICA SAT', rx + 3.2, y + 4.9);

  let ry = y + 12.2;
  const drawRightField = (lbl: string, val: string, boldVal = false) => {
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(7.4);
    setColorText(COLOR.MID_GREY);
    doc.text(lbl, rx + 4, ry);
    doc.setFont(PDF_FONT, boldVal ? 'bold' : 'normal');
    setColorText(COLOR.CHARCOAL);
    doc.text(sanitizePdfText(val).slice(0, 32), rx + 23, ry);
    ry += 4.6;
  };

  drawRightField('Técnico:', task.assignee?.full_name || 'Sin asignar', true);
  if (task.assignee?.phone) {
    drawRightField('Teléfono:', task.assignee.phone, true);
  }
  if (technicianEmail) {
    drawRightField('Email:', technicianEmail, false);
  }
  drawRightField('Referencia:', task.code, true);
  drawRightField(
    'Cierre:',
    task.completed_at ? formatDateTimeEs(task.completed_at) : 'Pendiente de cierre',
    false
  );

  // Sello visual de estado + Código QR en Informe Interno
  const stampColors = getStatusBadgeColors(task.status);
  const showQr = variant === 'internal' && Boolean(options.qrCodeDataUrl);
  const stampY = y + 36.2;
  const stampH = 15.5;
  const stampW = showQr ? sigColW - 27 : sigColW - 8;

  setColorFill(stampColors.bg);
  setColorDraw(stampColors.text);
  doc.setLineWidth(0.45);
  doc.roundedRect(rx + 4, stampY, stampW, stampH, 1.5, 1.5, 'FD');
  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(showQr ? 8.3 : 9.3);
  setColorText(stampColors.text);
  doc.text(`ESTADO: ${statusLabel.toUpperCase()}`, rx + 4 + stampW / 2, stampY + 9.2, {
    align: 'center',
  });

  if (showQr && options.qrCodeDataUrl) {
    const qrSize = 14.5;
    const qrX = rx + sigColW - qrSize - 4;
    const qrY = stampY - 1;
    try {
      doc.addImage(options.qrCodeDataUrl, 'PNG', qrX, qrY, qrSize, qrSize);
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(5.7);
      setColorText(COLOR.MID_GREY);
      doc.text('Abrir parte', qrX + qrSize / 2, qrY + qrSize + 2.4, { align: 'center' });
    } catch {
      // Silencioso si el QR no es válido
    }
  }

  // ─── 11. PIE DE PÁGINA CORPORATIVO EN TODAS LAS PÁGINAS ───────────────────
  const generatedLabel = formatDateTimeEs(new Date().toISOString());
  drawUnifiedPdfFooter(
    doc,
    M,
    `VistaSatPRO · ${task.code} · ${
      variant === 'client' ? 'Copia para Cliente' : 'Informe Interno SAT'
    } · ${generatedLabel}`
  );

  return doc.output('blob');
}

async function urlToDataUrl(url: string): Promise<string> {
  if (url.startsWith('data:')) return url;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

/**
 * Descarga y normaliza una imagen para jsPDF:
 * - Preserva orientación EXIF y proporciones reales (naturalWidth × naturalHeight)
 * - Convierte WEBP/PNG/JPG a JPEG optimizado (máx. 1600 px) con fondo blanco
 */
async function prepareImageForPdf(
  url: string,
  label: string,
  capturedAt?: string
): Promise<PdfImageItem | null> {
  try {
    const rawDataUrl = await urlToDataUrl(url);
    if (!rawDataUrl.startsWith('data:image/')) return null;

    if (typeof document === 'undefined') {
      const format = rawDataUrl.includes('image/png') ? 'PNG' : 'JPEG';
      return { dataUrl: rawDataUrl, format, width: 1200, height: 900, label, capturedAt };
    }

    const img = await loadHtmlImage(rawDataUrl);
    const naturalW = img.naturalWidth || 1200;
    const naturalH = img.naturalHeight || 900;
    const maxDim = 1600;
    const ratio = Math.min(1, maxDim / Math.max(naturalW, naturalH));
    const targetW = Math.max(1, Math.round(naturalW * ratio));
    const targetH = Math.max(1, Math.round(naturalH * ratio));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      const format = rawDataUrl.includes('image/png') ? 'PNG' : 'JPEG';
      return { dataUrl: rawDataUrl, format, width: naturalW, height: naturalH, label, capturedAt };
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const normalizedUrl = canvas.toDataURL('image/jpeg', 0.85);
    return {
      dataUrl: normalizedUrl,
      format: 'JPEG',
      width: targetW,
      height: targetH,
      label,
      capturedAt,
    };
  } catch {
    return null;
  }
}

function isImageAttachment(att: Attachment): boolean {
  if (att.mime_type) {
    return att.mime_type.startsWith('image/');
  }
  return /\.(jpe?g|png|webp|gif|bmp)$/i.test(att.file_name);
}

function isInterestDocAttachment(att: Attachment): boolean {
  return (
    att.attachment_kind === 'interest_document' ||
    Boolean(att.caption?.startsWith('[DOC_INTERES]'))
  );
}

function isOrderAttachment(att: Attachment): boolean {
  if (isInterestDocAttachment(att)) return false;
  return (
    att.attachment_kind === 'installation_order' ||
    Boolean(att.caption?.startsWith('[PEDIDO_INSTALACION]'))
  );
}

function isPhysicalOrderAttachment(att: Attachment): boolean {
  return (
    att.attachment_kind === 'physical_work_order' ||
    Boolean(att.caption?.startsWith('[PARTE_FISICO]'))
  );
}

export async function downloadTaskPDF(
  task: Task,
  history: TaskHistoryItem[],
  attachments: Attachment[] = [],
  variant: PdfVariant = 'internal',
  extra?: {
    comments?: TaskComment[];
    partsCatalog?: PartCatalogItem[];
    cxcContext?: PdfCxcContext | null;
    taskUrl?: string;
    preferences?: PdfExportPreferences;
  }
) {
  let preparedTask = task;
  let signatureImage: PdfSignatureImage | null = null;
  if (task.client_signature_url) {
    let sigDataUrl = task.client_signature_url;
    if (!sigDataUrl.startsWith('data:')) {
      try {
        sigDataUrl = await urlToDataUrl(task.client_signature_url);
        preparedTask = { ...task, client_signature_url: sigDataUrl };
      } catch {
        // Si falla la descarga, genera el PDF sin romper
      }
    }
    if (sigDataUrl.startsWith('data:') && typeof document !== 'undefined') {
      try {
        const sigImgEl = await loadHtmlImage(sigDataUrl);
        if (sigImgEl.naturalWidth > 0 && sigImgEl.naturalHeight > 0) {
          signatureImage = {
            dataUrl: sigDataUrl,
            width: sigImgEl.naturalWidth,
            height: sigImgEl.naturalHeight,
          };
        }
      } catch {
        // Mantiene fallback de firma estándar
      }
    }
  }

  let logoDataUrl: string | null = null;
  try {
    logoDataUrl = await urlToDataUrl('/icons/icon-192.png');
  } catch {
    logoDataUrl = null;
  }

  let qrCodeDataUrl: string | null = null;
  if (variant === 'internal' && extra?.taskUrl) {
    try {
      const QRCode = await import('qrcode');
      qrCodeDataUrl = await QRCode.toDataURL(extra.taskUrl, {
        width: 160,
        margin: 1,
        color: {
          dark: '#002169',
          light: '#FFFFFF',
        },
      });
    } catch {
      qrCodeDataUrl = null;
    }
  }

  const orderAttachments = attachments.filter(isOrderAttachment);
  const interestAttachments = attachments.filter(isInterestDocAttachment);
  const includePhotos = extra?.preferences?.includePhotos !== false;
  const generalImageAttachments = includePhotos
    ? attachments.filter(
        (a) =>
          !isOrderAttachment(a) &&
          !isInterestDocAttachment(a) &&
          !isPhysicalOrderAttachment(a) &&
          isImageAttachment(a)
      )
    : [];
  const physicalImageAttachments = attachments.filter(
    (a) => isPhysicalOrderAttachment(a) && isImageAttachment(a)
  );

  const photos: PdfImageItem[] = [];
  for (const att of generalImageAttachments) {
    const capturedAt = att.created_at
      ? new Date(att.created_at).toLocaleString('es-ES', {
          dateStyle: 'short',
          timeStyle: 'short',
        })
      : undefined;
    const prepared = await prepareImageForPdf(
      att.public_url,
      att.caption || att.file_name,
      capturedAt
    );
    if (prepared) photos.push(prepared);
  }

  const physicalWorkOrderPhotos: PdfImageItem[] = [];
  for (const att of physicalImageAttachments) {
    const capturedAt = att.created_at
      ? new Date(att.created_at).toLocaleString('es-ES', {
          dateStyle: 'short',
          timeStyle: 'short',
        })
      : undefined;
    const cleanCaption = att.caption?.replace(/^\[PARTE_FISICO\]\s*/, '') || 'Parte de trabajo físico';
    const prepared = await prepareImageForPdf(att.public_url, cleanCaption, capturedAt);
    if (prepared) physicalWorkOrderPhotos.push(prepared);
  }

  const blob = generateTaskPDF(preparedTask, history, photos, physicalWorkOrderPhotos, {
    variant,
    logoDataUrl,
    orderAttachments,
    interestAttachments,
    signatureImage,
    comments: extra?.comments,
    partsCatalog: extra?.partsCatalog,
    cxcContext: extra?.cxcContext,
    qrCodeDataUrl,
    includeComments: extra?.preferences?.includeComments,
    includeAuditTrail: extra?.preferences?.includeAuditTrail,
    includeCrmDeliveryNote: extra?.preferences?.includeCrmDeliveryNote,
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = buildPdfFilename(task, variant);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

export {
  buildReportPdfFilename,
  downloadReportPDF,
  generateReportPDF,
  type ReportPdfInput,
  type ReportPdfVariant,
} from '@/lib/report-pdf-generator';
