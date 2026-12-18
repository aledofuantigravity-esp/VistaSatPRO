import { jsPDF } from 'jspdf';
import { computeCustomerStats } from '@/lib/customer-helpers';
import {
  DEPARTMENT_META,
  getEffectiveDepartmentScope,
  getScopeDisplayLabel,
  resolveDepartment,
} from '@/lib/departments';
import {
  PDF_COLORS as COLOR,
  PDF_FONT,
  applyPdfTheme,
  drawBrandWordmark,
  drawContextStrip,
  drawShopTopBar,
  drawUnifiedPdfFooter,
  setPdfDraw,
  setPdfFill,
  setPdfText,
  type RgbTuple,
} from '@/lib/pdf-theme';
import { sanitizePdfText } from '@/lib/pdf-helpers';
import { getTaskTypeShortLabel } from '@/lib/task-type-labels';
import {
  normalizeTaskStatus,
  resolveTaskType,
  TASK_PRIORITY_META,
  TASK_STATUS_META,
  type AdminDepartmentScope,
  type Customer,
  type Profile,
  type Task,
  type TaskType,
} from '@/types/database';

export interface CustomerHistoryPdfInput {
  customer: Customer;
  tasks: Task[];
  viewer: Profile;
  departmentScope?: AdminDepartmentScope;
  filterSummary?: string;
  now?: Date;
}

const TYPE_COLORS: Record<TaskType, RgbTuple> = {
  cxc_incident: COLOR.MAGENTA,
  rma_incident: COLOR.NAVY,
  project_incident: COLOR.WARNING,
  installation: COLOR.PETROL,
  task: COLOR.PLUM,
};

function slugifyPart(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
}

export function buildCustomerHistoryPdfFilename(
  customer: Pick<Customer, 'name'>,
  now: Date = new Date()
): string {
  const datePart = now.toISOString().slice(0, 10);
  const slug = slugifyPart(customer.name || 'cliente') || 'cliente';
  return `VistaSatPRO_historial_${slug}_${datePart}.pdf`;
}

/**
 * Genera el documento jsPDF corporativo con la ficha del cliente y su historial de partes.
 */
export function generateCustomerHistoryPdfDoc(input: CustomerHistoryPdfInput): jsPDF {
  const now = input.now ?? new Date();
  const effectiveScope =
    input.departmentScope || getEffectiveDepartmentScope(input.viewer);
  const scopeLabel = getScopeDisplayLabel(effectiveScope);
  const stats = computeCustomerStats(input.tasks);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  applyPdfTheme(doc);
  const pageWidth = doc.internal.pageSize.getWidth();
  const M = 14;
  const CW = pageWidth - M * 2; // 182 mm
  const MAX_Y = 276;

  let y = 0;

  const setFill = (rgb: RgbTuple) => setPdfFill(doc, rgb);
  const setDraw = (rgb: RgbTuple) => setPdfDraw(doc, rgb);
  const setText = (rgb: RgbTuple) => setPdfText(doc, rgb);

  const drawContinuationHeader = () => {
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(8.5);
    setText(COLOR.NAVY_DARK);
    doc.text(
      sanitizePdfText(`VistaSatPRO · Historial de ${input.customer.name}`),
      M,
      7.8
    );
    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(7.4);
    setText(COLOR.MID_GREY);
    doc.text(
      sanitizePdfText(`Emitido: ${now.toLocaleString('es-ES')}`),
      pageWidth - M,
      7.8,
      { align: 'right' }
    );
    setDraw(COLOR.BORDER);
    doc.setLineWidth(0.25);
    doc.line(M, 11.2, pageWidth - M, 11.2);
    setFill(COLOR.MAGENTA);
    doc.rect(M, 10.6, 18, 0.8, 'F');
    y = 17;
  };

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > MAX_Y) {
      doc.addPage();
      drawContinuationHeader();
    }
  };

  // ── 1. Cabecera limpia estilo shop.vistalegre.com ─────────────────────────
  drawShopTopBar(doc);
  drawBrandWordmark(doc, M, 11.5, 16.5);

  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(10.5);
  setText(COLOR.NAVY_DARK);
  doc.text('HISTORIAL DE INTERVENCIONES DE CLIENTE', pageWidth - M, 10.5, {
    align: 'right',
  });

  doc.setFont(PDF_FONT, 'normal');
  doc.setFontSize(7.4);
  setText(COLOR.MID_GREY);
  doc.text(
    sanitizePdfText(`Ficha 360° · Ámbito: ${scopeLabel}`),
    pageWidth - M,
    15,
    { align: 'right' }
  );

  y = drawContextStrip(
    doc,
    17.5,
    M,
    `Cliente: ${input.customer.name}`,
    `Emitido: ${now.toLocaleString('es-ES')}`
  ) + 4.5;

  // ── 2. Recuadro de datos del cliente ──────────────────────────────────────
  const fullAddress =
    [input.customer.address, input.customer.postal_code, input.customer.city]
      .filter(Boolean)
      .join(', ') || 'Sin dirección registrada';
  const contactParts = [
    input.customer.contact_name,
    input.customer.contact_phone,
    input.customer.contact_email,
  ].filter(Boolean);

  const notesLines = input.customer.notes?.trim()
    ? doc.splitTextToSize(sanitizePdfText(`Notas: ${input.customer.notes.trim()}`), CW - 9)
    : [];
  const boxHeight = 25 + (notesLines.length > 0 ? notesLines.length * 4 + 2 : 0);

  setFill(COLOR.OFF_WHITE);
  setDraw(COLOR.BORDER);
  doc.setLineWidth(0.25);
  doc.roundedRect(M, y, CW, boxHeight, 1.1, 1.1, 'FD');
  setFill(COLOR.NAVY);
  doc.rect(M, y, 2, boxHeight, 'F');

  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(11.5);
  setText(COLOR.NAVY_DARK);
  doc.text(sanitizePdfText(input.customer.name), M + 5, y + 6.5);

  if (input.customer.tax_id) {
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(7.8);
    setText(COLOR.MAGENTA);
    doc.text(
      sanitizePdfText(`CIF/NIF: ${input.customer.tax_id}`),
      pageWidth - M - 4,
      y + 6.5,
      { align: 'right' }
    );
  }

  doc.setFont(PDF_FONT, 'normal');
  doc.setFontSize(8);
  setText(COLOR.DARK_GREY);
  doc.text(sanitizePdfText(`Dirección: ${fullAddress}`).slice(0, 96), M + 5, y + 12.8);
  doc.text(
    sanitizePdfText(
      `Contacto: ${contactParts.length > 0 ? contactParts.join(' · ') : 'No especificado'}`
    ).slice(0, 96),
    M + 5,
    y + 18.2
  );

  if (notesLines.length > 0) {
    doc.setFont(PDF_FONT, 'italic');
    doc.setFontSize(7.5);
    setText(COLOR.MID_GREY);
    doc.text(notesLines.slice(0, 2), M + 5, y + 23.6);
  }

  y += boxHeight + 5;

  // ── 3. Banda de 4 KPIs resumen ────────────────────────────────────────────
  const kpiGap = 3;
  const kpiW = (CW - kpiGap * 3) / 4;
  const lastVisitLabel = stats.lastActivityAt
    ? new Date(stats.lastActivityAt).toLocaleDateString('es-ES')
    : 'Sin partes';

  const kpis = [
    { label: 'TOTAL PARTES', value: String(stats.total), color: COLOR.NAVY_DARK, bg: COLOR.SOFT_NAVY },
    { label: 'ABIERTOS', value: String(stats.active), color: COLOR.MAGENTA, bg: [253, 242, 248] as RgbTuple },
    { label: 'COMPLETADOS', value: String(stats.completed), color: COLOR.SUCCESS, bg: COLOR.SUCCESS_BG },
    { label: 'ÚLTIMA VISITA', value: lastVisitLabel, color: COLOR.PETROL, bg: [236, 245, 250] as RgbTuple },
  ];

  kpis.forEach((k, idx) => {
    const kx = M + idx * (kpiW + kpiGap);
    setFill(k.bg);
    setDraw(COLOR.BORDER);
    doc.setLineWidth(0.25);
    doc.roundedRect(kx, y, kpiW, 14, 1.1, 1.1, 'FD');
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(6.5);
    setText(COLOR.MID_GREY);
    doc.text(k.label, kx + 3, y + 4.4);
    doc.setFontSize(10.2);
    setText(k.color);
    doc.text(sanitizePdfText(k.value), kx + 3, y + 10.8);
  });

  y += 18;

  if (input.filterSummary) {
    doc.setFont(PDF_FONT, 'italic');
    doc.setFontSize(7.4);
    setText(COLOR.MID_GREY);
    doc.text(sanitizePdfText(`Filtros aplicados: ${input.filterSummary}`), M, y);
    y += 5;
  }

  // ── 4. Listado cronológico de partes ──────────────────────────────────────
  setFill(COLOR.MAGENTA);
  doc.rect(M, y, 2.2, 5, 'F');
  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(9.5);
  setText(COLOR.NAVY_DARK);
  doc.text(`INTERVENCIONES REGISTRADAS (${input.tasks.length})`, M + 4.5, y + 4);
  y += 8;

  if (input.tasks.length === 0) {
    setFill(COLOR.OFF_WHITE);
    setDraw(COLOR.BORDER);
    doc.roundedRect(M, y, CW, 14, 1.1, 1.1, 'FD');
    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(8.2);
    setText(COLOR.MID_GREY);
    doc.text('No hay partes registrados para este cliente con los criterios seleccionados.', M + 5, y + 8.5);
  } else {
    for (const t of input.tasks) {
      const tType = resolveTaskType(t);
      const tDept = resolveDepartment(t.department);
      const typeLabel = getTaskTypeShortLabel(tType, tDept);
      const stKey = normalizeTaskStatus(t.status);
      const stLabel = TASK_STATUS_META[stKey]?.label || t.status;
      const prioLabel = TASK_PRIORITY_META[t.priority]?.label || t.priority;

      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(7.5);
      const descLines = t.problem_desc?.trim()
        ? doc.splitTextToSize(sanitizePdfText(t.problem_desc.trim()), CW - 9).slice(0, 2)
        : [];
      const resLines = t.resolution?.trim()
        ? doc.splitTextToSize(sanitizePdfText(`Resolución: ${t.resolution.trim()}`), CW - 9).slice(0, 2)
        : [];

      const cardH = 18 + descLines.length * 3.8 + resLines.length * 3.8;
      ensureSpace(cardH + 3);

      setFill(COLOR.WHITE);
      setDraw(COLOR.BORDER);
      doc.setLineWidth(0.25);
      doc.roundedRect(M, y, CW, cardH, 1.1, 1.1, 'FD');
      setFill(TYPE_COLORS[tType] || COLOR.NAVY);
      doc.rect(M, y, 1.8, cardH, 'F');

      // Línea 1: código + tipo + dpto + fecha
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(8.8);
      setText(COLOR.NAVY_DARK);
      const codeTxt = sanitizePdfText(t.code);
      doc.text(codeTxt, M + 4.5, y + 5.5);
      const codeW = doc.getTextWidth(codeTxt);

      const headerMeta = `${DEPARTMENT_META[tDept].label} · ${typeLabel} · ${stLabel} · ${prioLabel}`;
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7.2);
      setText(COLOR.PETROL);
      doc.text(sanitizePdfText(headerMeta), Math.max(M + 33, M + 4.5 + codeW + 3), y + 5.5);

      const dateStr = new Date(t.created_at).toLocaleDateString('es-ES');
      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(7.2);
      setText(COLOR.MID_GREY);
      doc.text(sanitizePdfText(dateStr), pageWidth - M - 4, y + 5.5, { align: 'right' });

      // Línea 2: equipo, S/N y técnico
      const snInfo =
        tType === 'cxc_incident' && t.is_external_machine
          ? 'Máquina externa'
          : t.equipment_sn
          ? `S/N: ${t.equipment_sn}`
          : '';
      const equipLine = [
        t.equipment_ref ? `Equipo: ${t.equipment_ref}` : null,
        snInfo || null,
        `Técnico: ${t.assignee?.full_name || 'Sin asignar'}`,
      ]
        .filter(Boolean)
        .join(' · ');

      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(7.6);
      setText(COLOR.DARK_GREY);
      doc.text(sanitizePdfText(equipLine).slice(0, 96), M + 4.5, y + 10.6);

      let innerY = y + 15.2;
      if (descLines.length > 0) {
        doc.setFont(PDF_FONT, 'normal');
        doc.setFontSize(7.5);
        setText(COLOR.CHARCOAL);
        doc.text(descLines, M + 4.5, innerY);
        innerY += descLines.length * 3.8;
      }
      if (resLines.length > 0) {
        doc.setFont(PDF_FONT, 'bold');
        doc.setFontSize(7.4);
        setText(COLOR.SUCCESS);
        doc.text(resLines, M + 4.5, innerY);
      }

      y += cardH + 3;
    }
  }

  // ── 5. Pie de página corporativo en todas las páginas ─────────────────────
  drawUnifiedPdfFooter(doc, M, `VistaSatPRO · Historial de ${input.customer.name}`);

  return doc;
}

export function downloadCustomerHistoryPdf(input: CustomerHistoryPdfInput): void {
  const doc = generateCustomerHistoryPdfDoc(input);
  doc.save(buildCustomerHistoryPdfFilename(input.customer, input.now));
}
