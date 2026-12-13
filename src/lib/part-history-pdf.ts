import { jsPDF } from 'jspdf';
import { DEPARTMENT_META, resolveDepartment } from '@/lib/departments';
import type { PartUsageHistorySummary } from '@/lib/parts-catalog-helpers';
import { sanitizePdfText } from '@/lib/pdf-helpers';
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
import { getTaskTypeShortLabel } from '@/lib/task-type-labels';
import {
  TASK_STATUS_META,
  type PartCatalogItem,
  type Profile,
} from '@/types/database';

export interface PartHistoryPdfInput {
  part: PartCatalogItem;
  summary: PartUsageHistorySummary;
  viewer: Pick<Profile, 'full_name' | 'role' | 'department'>;
  now?: Date;
}

function slugifyName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
}

export function buildPartHistoryPdfFilename(
  part: Pick<PartCatalogItem, 'name' | 'ref'>,
  now: Date = new Date()
): string {
  const datePart = now.toISOString().slice(0, 10);
  const slug = slugifyName(part.ref || part.name || 'producto') || 'producto';
  return `VistaSatPRO_producto_${slug}_${datePart}.pdf`;
}

function formatDateShort(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
  });
}

function formatEur(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) {
    return 'Sin coste';
  }
  return `${Number(value).toFixed(2)} €`;
}

/**
 * Genera el documento jsPDF corporativo con la ficha del producto/servicio,
 * sus métricas de consumo, principales clientes y desglose cronológico por parte.
 */
export function generatePartHistoryPdfDoc(input: PartHistoryPdfInput): jsPDF {
  const now = input.now ?? new Date();
  const { part, summary } = input;
  const deptLabel = DEPARTMENT_META[resolveDepartment(part.department)].label;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  applyPdfTheme(doc);
  const pageWidth = doc.internal.pageSize.getWidth();
  const M = 14;
  const CW = pageWidth - M * 2;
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
      sanitizePdfText(`VistaSatPRO · Producto: ${part.name}`).slice(0, 62),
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

  const drawSectionHeading = (title: string) => {
    ensureSpace(12);
    setFill(COLOR.NAVY);
    doc.rect(M, y, 2.2, 4.8, 'F');
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(9.5);
    setText(COLOR.NAVY_DARK);
    doc.text(sanitizePdfText(title), M + 4.5, y + 3.8);
    y += 7;
  };

  // ── 1. Cabecera corporativa estilo shop.vistalegre.com ───────────────────
  drawShopTopBar(doc);
  drawBrandWordmark(doc, M, 11.5, 16.5);

  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(10.2);
  setText(COLOR.NAVY_DARK);
  doc.text('FICHA E HISTORIAL DE PRODUCTO / SERVICIO', pageWidth - M, 10.5, {
    align: 'right',
  });

  doc.setFont(PDF_FONT, 'normal');
  doc.setFontSize(7.4);
  setText(COLOR.MID_GREY);
  doc.text(`Catálogo SAT · División ${deptLabel}`, pageWidth - M, 15, {
    align: 'right',
  });

  y =
    drawContextStrip(
      doc,
      17.5,
      M,
      `${part.ref ? `Ref. ${part.ref} · ` : ''}${part.name}`.slice(0, 68),
      `Emitido: ${now.toLocaleString('es-ES')}`
    ) + 4.5;

  // ── 2. Recuadro de ficha del producto ─────────────────────────────────────
  const notesLines = part.notes?.trim()
    ? doc.splitTextToSize(sanitizePdfText(`Notas: ${part.notes.trim()}`), CW - 9)
    : [];
  const boxHeight = 24 + (notesLines.length > 0 ? notesLines.length * 4 + 2 : 0);

  setFill(COLOR.OFF_WHITE);
  setDraw(COLOR.BORDER);
  doc.setLineWidth(0.25);
  doc.roundedRect(M, y, CW, boxHeight, 1.1, 1.1, 'FD');
  setFill(COLOR.NAVY);
  doc.rect(M, y, 2, boxHeight, 'F');

  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(11);
  setText(COLOR.NAVY_DARK);
  doc.text(sanitizePdfText(part.name).slice(0, 64), M + 5, y + 6.5);

  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(7.8);
  setText(part.is_active ? COLOR.SUCCESS : COLOR.MID_GREY);
  doc.text(
    part.is_active ? 'ACTIVO EN CATÁLOGO' : 'INACTIVO',
    pageWidth - M - 4,
    y + 6.5,
    { align: 'right' }
  );

  doc.setFont(PDF_FONT, 'normal');
  doc.setFontSize(8);
  setText(COLOR.DARK_GREY);
  doc.text(
    sanitizePdfText(
      `Ref.: ${part.ref || 'Sin ref.'} · Categoría: ${part.category || 'Sin categoría'} · División: ${deptLabel}`
    ),
    M + 5,
    y + 12.6
  );
  doc.text(
    sanitizePdfText(
      `Coste unitario orientativo: ${formatEur(part.unit_cost)} · Primer uso: ${formatDateShort(summary.firstUsedAt)} · Último uso: ${formatDateShort(summary.lastUsedAt)}`
    ),
    M + 5,
    y + 18
  );

  if (notesLines.length > 0) {
    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(7.5);
    setText(COLOR.MID_GREY);
    doc.text(notesLines, M + 5, y + 23.2);
  }

  y += boxHeight + 5;

  // ── 3. 4 Mini-KPIs ────────────────────────────────────────────────────────
  const kpiWidth = (CW - 9) / 4;
  const kpis = [
    {
      label: 'UNIDADES USADAS',
      value: String(summary.totalUnits),
      accent: COLOR.MAGENTA,
    },
    {
      label: 'PARTES (AB. / CERR.)',
      value: `${summary.totalTasks} (${summary.openTasks}/${summary.completedTasks})`,
      accent: COLOR.NAVY,
    },
    {
      label: 'COSTE ACUMULADO',
      value: formatEur(summary.totalEstimatedCost),
      accent: COLOR.PETROL,
    },
    {
      label: 'ÚLTIMO USO',
      value: formatDateShort(summary.lastUsedAt),
      accent: COLOR.NAVY_DARK,
    },
  ];

  kpis.forEach((k, idx) => {
    const kx = M + idx * (kpiWidth + 3);
    setFill(COLOR.WHITE);
    setDraw(COLOR.BORDER);
    doc.setLineWidth(0.25);
    doc.roundedRect(kx, y, kpiWidth, 16, 1.1, 1.1, 'FD');
    setFill(k.accent);
    doc.rect(kx, y, kpiWidth, 1.3, 'F');

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(6.5);
    setText(COLOR.MID_GREY);
    doc.text(sanitizePdfText(k.label), kx + 3, y + 5.5);

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(9.5);
    setText(COLOR.NAVY_DARK);
    doc.text(sanitizePdfText(k.value), kx + 3, y + 12.2);
  });

  y += 22;

  // ── 4. Clientes principales ───────────────────────────────────────────────
  if (summary.topCustomers.length > 0) {
    drawSectionHeading(`CLIENTES CON MÁS CONSUMO (${summary.topCustomers.length})`);

    summary.topCustomers.forEach((cust, idx) => {
      ensureSpace(6.5);
      setFill(idx % 2 === 0 ? COLOR.WHITE : COLOR.OFF_WHITE);
      doc.rect(M, y, CW, 6.2, 'F');
      setDraw(COLOR.BORDER);
      doc.setLineWidth(0.18);
      doc.line(M, y + 6.2, pageWidth - M, y + 6.2);

      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7.6);
      setText(COLOR.NAVY_DARK);
      doc.text(sanitizePdfText(cust.customerName).slice(0, 62), M + 3, y + 4.2);

      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(7.4);
      setText(COLOR.MID_GREY);
      doc.text(
        sanitizePdfText(
          `${cust.taskCount} parte${cust.taskCount === 1 ? '' : 's'} · ${cust.totalUnits} ud${cust.totalUnits === 1 ? '' : 's'}.`
        ),
        M + CW - 3,
        y + 4.2,
        { align: 'right' }
      );
      y += 6.2;
    });

    y += 5;
  }

  // ── 5. Historial cronológico de partes ────────────────────────────────────
  drawSectionHeading(`HISTORIAL DE USOS EN PARTES (${summary.entries.length})`);

  if (summary.entries.length === 0) {
    ensureSpace(10);
    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(8.2);
    setText(COLOR.MID_GREY);
    doc.text('Este producto/servicio aún no figura en ningún parte activo.', M + 2, y + 4);
    y += 10;
  } else {
    const drawUsageHeader = () => {
      setFill(COLOR.NAVY);
      doc.rect(M, y, CW, 6.5, 'F');
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7);
      setText(COLOR.WHITE);
      doc.text('FECHA', M + 2.5, y + 4.4);
      doc.text('PARTE / TIPO', M + 21, y + 4.4);
      doc.text('CLIENTE / EQUIPO', M + 58, y + 4.4);
      doc.text('TÉCNICO', M + 128, y + 4.4);
      doc.text('UDS.', M + 158, y + 4.4, { align: 'right' });
      doc.text('ESTADO', M + CW - 2.5, y + 4.4, { align: 'right' });
      y += 6.5;
    };

    drawUsageHeader();

    summary.entries.forEach((entry, idx) => {
      const equipDetail = [
        entry.equipmentRef,
        entry.equipmentSn ? `S/N ${entry.equipmentSn}` : null,
        entry.crmDeliveryNote ? `Alb. ${entry.crmDeliveryNote}` : null,
      ]
        .filter(Boolean)
        .join(' · ');
      const hasSubline = Boolean(equipDetail);
      const rowHeight = hasSubline ? 10.2 : 6.6;

      if (y + rowHeight > MAX_Y) {
        doc.addPage();
        drawContinuationHeader();
        drawUsageHeader();
      }

      setFill(idx % 2 === 0 ? COLOR.WHITE : COLOR.OFF_WHITE);
      doc.rect(M, y, CW, rowHeight, 'F');
      setDraw(COLOR.BORDER);
      doc.setLineWidth(0.18);
      doc.line(M, y + rowHeight, pageWidth - M, y + rowHeight);

      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(7.2);
      setText(COLOR.DARK_GREY);
      doc.text(formatDateShort(entry.usedAt), M + 2.5, y + 4.2);

      doc.setFont(PDF_FONT, 'bold');
      setText(COLOR.NAVY_DARK);
      doc.text(sanitizePdfText(entry.taskCode), M + 21, y + 4.2);

      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(6.6);
      setText(COLOR.MID_GREY);
      const typeOrigin = `${getTaskTypeShortLabel(entry.taskType, entry.department)} · ${
        entry.source === 'installation_product' ? 'Instal.' : 'Repuesto'
      }`;
      if (hasSubline) {
        doc.text(sanitizePdfText(typeOrigin), M + 21, y + 8.3);
      }

      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7.4);
      setText(COLOR.CHARCOAL);
      doc.text(sanitizePdfText(entry.customerName).slice(0, 35), M + 58, y + 4.2);

      if (hasSubline) {
        doc.setFont(PDF_FONT, 'normal');
        doc.setFontSize(6.7);
        setText(COLOR.MID_GREY);
        doc.text(sanitizePdfText(equipDetail).slice(0, 44), M + 58, y + 8.3);
      }

      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(7.1);
      setText(COLOR.DARK_GREY);
      doc.text(sanitizePdfText(entry.technicianName).slice(0, 15), M + 128, y + 4.2);

      doc.setFont(PDF_FONT, 'bold');
      setText(COLOR.MAGENTA);
      doc.text(`x${entry.qty}`, M + 158, y + 4.2, { align: 'right' });

      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(6.9);
      const statusLabel = TASK_STATUS_META[entry.taskStatus]?.label || entry.taskStatus;
      setText(entry.taskStatus === 'completed' ? COLOR.SUCCESS : COLOR.NAVY);
      doc.text(sanitizePdfText(statusLabel), M + CW - 2.5, y + 4.2, {
        align: 'right',
      });

      y += rowHeight;
    });
  }

  drawUnifiedPdfFooter(
    doc,
    M,
    `VistaSatPRO · Producto ${part.ref || part.name}`
  );
  return doc;
}

export function downloadPartHistoryPdf(input: PartHistoryPdfInput): void {
  const doc = generatePartHistoryPdfDoc(input);
  doc.save(buildPartHistoryPdfFilename(input.part, input.now));
}
