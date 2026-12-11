import { jsPDF } from 'jspdf';
import { computeCustomerStats } from '@/lib/customer-helpers';
import {
  DEPARTMENT_META,
  getEffectiveDepartmentScope,
  getScopeDisplayLabel,
  resolveDepartment,
} from '@/lib/departments';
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

type RgbTuple = readonly [number, number, number];

const COLOR = {
  NAVY: [0, 33, 105] as RgbTuple,
  MAGENTA: [207, 9, 94] as RgbTuple,
  PETROL: [0, 72, 118] as RgbTuple,
  PLUM: [94, 54, 84] as RgbTuple,
  CHARCOAL: [34, 34, 34] as RgbTuple,
  DARK_GREY: [53, 55, 64] as RgbTuple,
  MID_GREY: [102, 102, 102] as RgbTuple,
  OFF_WHITE: [248, 247, 247] as RgbTuple,
  SOFT_NAVY: [238, 242, 249] as RgbTuple,
  BORDER: [221, 221, 221] as RgbTuple,
  WHITE: [255, 255, 255] as RgbTuple,
  SUCCESS: [26, 122, 74] as RgbTuple,
  SUCCESS_BG: [232, 246, 239] as RgbTuple,
  WARNING: [180, 106, 8] as RgbTuple,
  WARNING_BG: [254, 243, 199] as RgbTuple,
  DANGER: [212, 0, 0] as RgbTuple,
  DANGER_BG: [254, 226, 226] as RgbTuple,
};

const TYPE_COLORS: Record<TaskType, RgbTuple> = {
  cxc_incident: COLOR.MAGENTA,
  rma_incident: COLOR.NAVY,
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
  const pageWidth = doc.internal.pageSize.getWidth();
  const M = 14;
  const CW = pageWidth - M * 2; // 182 mm
  const MAX_Y = 276;

  let y = 0;

  const setFill = (rgb: RgbTuple) => doc.setFillColor(rgb[0], rgb[1], rgb[2]);
  const setDraw = (rgb: RgbTuple) => doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
  const setText = (rgb: RgbTuple) => doc.setTextColor(rgb[0], rgb[1], rgb[2]);

  const drawContinuationHeader = () => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    setText(COLOR.NAVY);
    doc.text(
      sanitizePdfText(`VistaSatPRO · Historial de ${input.customer.name}`),
      M,
      7.8
    );
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    setText(COLOR.MID_GREY);
    doc.text(
      sanitizePdfText(`Emitido: ${now.toLocaleString('es-ES')}`),
      pageWidth - M,
      7.8,
      { align: 'right' }
    );
    setDraw(COLOR.BORDER);
    doc.setLineWidth(0.3);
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

  // ── 1. Cabecera corporativa ───────────────────────────────────────────────
  setFill(COLOR.NAVY);
  doc.rect(0, 0, pageWidth, 24, 'F');
  setFill(COLOR.MAGENTA);
  doc.rect(0, 24, pageWidth, 1.5, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  setText(COLOR.WHITE);
  doc.text('HISTORIAL DE INTERVENCIONES DE CLIENTE', M, 10.8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  setText([220, 228, 242]);
  doc.text(
    sanitizePdfText(
      `VistaSatPRO · Ámbito: ${scopeLabel} · Emitido: ${now.toLocaleDateString('es-ES')}`
    ),
    M,
    18.2
  );

  y = 31;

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
    ? doc.splitTextToSize(sanitizePdfText(`Notas: ${input.customer.notes.trim()}`), CW - 8)
    : [];
  const boxHeight = 25 + (notesLines.length > 0 ? notesLines.length * 4 + 2 : 0);

  setFill(COLOR.OFF_WHITE);
  setDraw(COLOR.BORDER);
  doc.setLineWidth(0.35);
  doc.roundedRect(M, y, CW, boxHeight, 1.5, 1.5, 'FD');
  setFill(COLOR.NAVY);
  doc.rect(M, y, 2, boxHeight, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  setText(COLOR.NAVY);
  doc.text(sanitizePdfText(input.customer.name), M + 5, y + 6.5);

  if (input.customer.tax_id) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    setText(COLOR.MAGENTA);
    doc.text(
      sanitizePdfText(`CIF/NIF: ${input.customer.tax_id}`),
      pageWidth - M - 4,
      y + 6.5,
      { align: 'right' }
    );
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.3);
  setText(COLOR.DARK_GREY);
  doc.text(sanitizePdfText(`Dirección: ${fullAddress}`).slice(0, 105), M + 5, y + 12.8);
  doc.text(
    sanitizePdfText(
      `Contacto: ${contactParts.length > 0 ? contactParts.join(' · ') : 'No especificado'}`
    ).slice(0, 105),
    M + 5,
    y + 18.2
  );

  if (notesLines.length > 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.8);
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
    { label: 'TOTAL PARTES', value: String(stats.total), color: COLOR.NAVY, bg: COLOR.SOFT_NAVY },
    { label: 'ABIERTOS', value: String(stats.active), color: COLOR.MAGENTA, bg: [253, 242, 248] as RgbTuple },
    { label: 'COMPLETADOS', value: String(stats.completed), color: COLOR.SUCCESS, bg: COLOR.SUCCESS_BG },
    { label: 'ÚLTIMA VISITA', value: lastVisitLabel, color: COLOR.PETROL, bg: [236, 245, 250] as RgbTuple },
  ];

  kpis.forEach((k, idx) => {
    const kx = M + idx * (kpiW + kpiGap);
    setFill(k.bg);
    setDraw(COLOR.BORDER);
    doc.setLineWidth(0.25);
    doc.roundedRect(kx, y, kpiW, 14, 1.2, 1.2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.6);
    setText(COLOR.MID_GREY);
    doc.text(k.label, kx + 3, y + 4.4);
    doc.setFontSize(10.5);
    setText(k.color);
    doc.text(sanitizePdfText(k.value), kx + 3, y + 10.8);
  });

  y += 18;

  if (input.filterSummary) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.6);
    setText(COLOR.MID_GREY);
    doc.text(sanitizePdfText(`Filtros aplicados: ${input.filterSummary}`), M, y);
    y += 5;
  }

  // ── 4. Listado cronológico de partes ──────────────────────────────────────
  setFill(COLOR.MAGENTA);
  doc.rect(M, y, 2.2, 5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.8);
  setText(COLOR.NAVY);
  doc.text(`INTERVENCIONES REGISTRADAS (${input.tasks.length})`, M + 4.5, y + 4);
  y += 8;

  if (input.tasks.length === 0) {
    setFill(COLOR.OFF_WHITE);
    setDraw(COLOR.BORDER);
    doc.roundedRect(M, y, CW, 14, 1.2, 1.2, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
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
      doc.setLineWidth(0.3);
      doc.roundedRect(M, y, CW, cardH, 1.2, 1.2, 'FD');
      setFill(TYPE_COLORS[tType] || COLOR.NAVY);
      doc.rect(M, y, 1.8, cardH, 'F');

      // Línea 1: código + tipo + dpto + fecha
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      setText(COLOR.NAVY);
      doc.text(sanitizePdfText(t.code), M + 4.5, y + 5.5);

      const headerMeta = `${DEPARTMENT_META[tDept].label} · ${typeLabel} · ${stLabel} · ${prioLabel}`;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      setText(COLOR.PETROL);
      doc.text(sanitizePdfText(headerMeta), M + 32, y + 5.5);

      const dateStr = new Date(t.created_at).toLocaleDateString('es-ES');
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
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

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
      setText(COLOR.DARK_GREY);
      doc.text(sanitizePdfText(equipLine).slice(0, 106), M + 4.5, y + 10.6);

      let innerY = y + 15.2;
      if (descLines.length > 0) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.7);
        setText(COLOR.CHARCOAL);
        doc.text(descLines, M + 4.5, innerY);
        innerY += descLines.length * 3.8;
      }
      if (resLines.length > 0) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.6);
        setText(COLOR.SUCCESS);
        doc.text(resLines, M + 4.5, innerY);
      }

      y += cardH + 3;
    }
  }

  // ── 5. Pie de página corporativo en todas las páginas ─────────────────────
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    setDraw(COLOR.BORDER);
    doc.setLineWidth(0.25);
    doc.line(M, 284, pageWidth - M, 284);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.3);
    setText(COLOR.MID_GREY);
    doc.text(
      sanitizePdfText(`VistaSatPRO · Historial de ${input.customer.name}`),
      M,
      288.2
    );
    doc.setFont('helvetica', 'bold');
    setText(COLOR.NAVY);
    doc.text(`Página ${p} de ${totalPages}`, pageWidth - M, 288.2, { align: 'right' });
  }

  return doc;
}

export function downloadCustomerHistoryPdf(input: CustomerHistoryPdfInput): void {
  const doc = generateCustomerHistoryPdfDoc(input);
  doc.save(buildCustomerHistoryPdfFilename(input.customer, input.now));
}
