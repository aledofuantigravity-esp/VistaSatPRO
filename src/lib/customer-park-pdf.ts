import { jsPDF } from 'jspdf';
import {
  buildEquipmentDirectoryRows,
  sortEquipmentRows,
} from '@/lib/equipment-history';
import {
  getEffectiveDepartmentScope,
  getScopeDisplayLabel,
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
  EQUIPMENT_STATUS_META,
  normalizeTaskStatus,
  resolveTaskType,
  TASK_STATUS_META,
  type AdminDepartmentScope,
  type Customer,
  type Equipment,
  type Profile,
  type Task,
} from '@/types/database';

export interface CustomerParkPdfInput {
  customer: Customer;
  equipments: Equipment[];
  tasks: Task[];
  viewer: Pick<Profile, 'full_name' | 'role' | 'department'>;
  departmentScope?: AdminDepartmentScope;
  now?: Date;
}

function slugifyPart(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
}

export function buildCustomerParkPdfFilename(
  customer: Pick<Customer, 'name'>,
  now: Date = new Date()
): string {
  const datePart = now.toISOString().slice(0, 10);
  const slug = slugifyPart(customer.name || 'cliente') || 'cliente';
  return `VistaSatPRO_parque_${slug}_${datePart}.pdf`;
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

function formatNum(value: number | null): string {
  if (value === null) return '—';
  return value.toLocaleString('es-ES');
}

/**
 * Genera el PDF corporativo del Parque / Reparaciones de un cliente,
 * incluyendo el resumen de sus máquinas, últimas lecturas CXC, media mensual
 * estimada y detalle de incidencias por equipo.
 */
export function generateCustomerParkPdfDoc(input: CustomerParkPdfInput): jsPDF {
  const now = input.now ?? new Date();
  const effectiveScope =
    input.departmentScope || getEffectiveDepartmentScope(input.viewer);
  const scopeLabel = getScopeDisplayLabel(effectiveScope);

  const rows = sortEquipmentRows(
    buildEquipmentDirectoryRows(input.equipments, input.tasks, now),
    'activity_desc'
  );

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
      sanitizePdfText(`VistaSatPRO · Parque de ${input.customer.name}`),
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

  // ── 1. Cabecera limpia estilo shop.vistalegre.com ─────────────────────────
  drawShopTopBar(doc);
  drawBrandWordmark(doc, M, 11.5, 16.5);

  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(10.5);
  setText(COLOR.NAVY_DARK);
  doc.text('HISTORIAL DE PARQUE DE MÁQUINAS', pageWidth - M, 10.5, {
    align: 'right',
  });

  doc.setFont(PDF_FONT, 'normal');
  doc.setFontSize(7.4);
  setText(COLOR.MID_GREY);
  doc.text(
    sanitizePdfText(`Parque / Reparaciones · Ámbito: ${scopeLabel}`),
    pageWidth - M,
    15,
    { align: 'right' }
  );

  y =
    drawContextStrip(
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

  setFill(COLOR.OFF_WHITE);
  setDraw(COLOR.BORDER);
  doc.setLineWidth(0.25);
  doc.roundedRect(M, y, CW, 22, 1.1, 1.1, 'FD');
  setFill(COLOR.NAVY);
  doc.rect(M, y, 2, 22, 'F');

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
  doc.text(sanitizePdfText(`Dirección: ${fullAddress}`).slice(0, 96), M + 5, y + 12.2);
  doc.text(
    sanitizePdfText(
      `Contacto: ${contactParts.length > 0 ? contactParts.join(' · ') : 'No especificado'}`
    ).slice(0, 96),
    M + 5,
    y + 17.5
  );

  y += 27;

  // ── 3. KPIs globales del parque del cliente ───────────────────────────────
  const activeCount = rows.filter((r) => r.equipment.status === 'active').length;
  const totalIncidents = rows.reduce((acc, r) => acc + r.history.totalTasks, 0);
  const openIncidents = rows.reduce((acc, r) => acc + r.history.openTasks, 0);
  const combinedLatestCopies = rows.reduce(
    (acc, r) => acc + (r.latestMeterTotal ?? 0),
    0
  );
  const hasAnyMeter = rows.some((r) => r.latestMeterTotal != null);
  const monthlyEstimates = rows
    .map((r) => r.history.estimatedMonthlyCopies)
    .filter((v): v is number => v !== null);
  const combinedMonthlyCopies =
    monthlyEstimates.length > 0
      ? monthlyEstimates.reduce((acc, v) => acc + v, 0)
      : null;

  const kpiGap = 3;
  const kpiW = (CW - kpiGap * 3) / 4;
  const kpis = [
    {
      label: 'MÁQUINAS EN PARQUE',
      value: `${rows.length} (${activeCount} act.)`,
      accent: COLOR.NAVY,
    },
    {
      label: 'INCIDENCIAS CXC/RMA',
      value: `${totalIncidents} (${openIncidents} ab.)`,
      accent: COLOR.MAGENTA,
    },
    {
      label: 'ÚLT. COPIAS ACUM.',
      value: hasAnyMeter ? combinedLatestCopies.toLocaleString('es-ES') : '—',
      accent: COLOR.NAVY_DARK,
    },
    {
      label: 'MEDIA MENSUAL PARQUE',
      value:
        combinedMonthlyCopies !== null
          ? `${combinedMonthlyCopies.toLocaleString('es-ES')}/m`
          : '—',
      accent: COLOR.PETROL,
    },
  ];

  kpis.forEach((k, idx) => {
    const kx = M + idx * (kpiW + kpiGap);
    setFill(COLOR.WHITE);
    setDraw(COLOR.BORDER);
    doc.setLineWidth(0.25);
    doc.roundedRect(kx, y, kpiW, 15.5, 1.1, 1.1, 'FD');
    setFill(k.accent);
    doc.rect(kx, y, kpiW, 1.3, 'F');

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(6.3);
    setText(COLOR.MID_GREY);
    doc.text(sanitizePdfText(k.label), kx + 2.8, y + 5.2);

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(9.5);
    setText(COLOR.NAVY_DARK);
    doc.text(sanitizePdfText(k.value), kx + 2.8, y + 11.8);
  });

  y += 21;

  // ── 4. Tabla resumen de máquinas asociadas ────────────────────────────────
  drawSectionHeading(`PARQUE DE MÁQUINAS ASOCIADO (${rows.length})`);

  const drawSummaryHeader = () => {
    setFill(COLOR.NAVY);
    doc.rect(M, y, CW, 6.5, 'F');
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(6.9);
    setText(COLOR.WHITE);
    doc.text('MODELO / EQUIPO', M + 2.5, y + 4.4);
    doc.text('Nº DE SERIE', M + 58, y + 4.4);
    doc.text('ESTADO', M + 93, y + 4.4);
    doc.text('PARTES', M + 123, y + 4.4, { align: 'right' });
    doc.text('ÚLT. TOTAL', M + 149, y + 4.4, { align: 'right' });
    doc.text('MEDIA/MES', M + CW - 2.5, y + 4.4, { align: 'right' });
    y += 6.5;
  };

  drawSummaryHeader();

  rows.forEach((row, idx) => {
    if (y + 6.5 > MAX_Y) {
      doc.addPage();
      drawContinuationHeader();
      drawSummaryHeader();
    }
    setFill(idx % 2 === 0 ? COLOR.WHITE : COLOR.OFF_WHITE);
    doc.rect(M, y, CW, 6.3, 'F');
    setDraw(COLOR.BORDER);
    doc.setLineWidth(0.18);
    doc.line(M, y + 6.3, pageWidth - M, y + 6.3);

    const statusLabel = EQUIPMENT_STATUS_META[row.equipment.status]?.label || 'Activo';
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(7.2);
    setText(COLOR.NAVY_DARK);
    doc.text(sanitizePdfText(row.equipment.model).slice(0, 32), M + 2.5, y + 4.3);

    doc.setFont(PDF_FONT, 'normal');
    setText(COLOR.CHARCOAL);
    doc.text(sanitizePdfText(row.equipment.serial_number).slice(0, 20), M + 58, y + 4.3);

    setText(COLOR.DARK_GREY);
    doc.text(sanitizePdfText(statusLabel), M + 93, y + 4.3);

    doc.setFont(PDF_FONT, 'bold');
    setText(COLOR.NAVY);
    doc.text(`${row.cxcCount}C / ${row.rmaCount}R`, M + 123, y + 4.3, { align: 'right' });

    doc.setFont(PDF_FONT, 'normal');
    setText(COLOR.CHARCOAL);
    doc.text(formatNum(row.latestMeterTotal), M + 149, y + 4.3, { align: 'right' });

    doc.setFont(PDF_FONT, 'bold');
    setText(row.history.estimatedMonthlyCopies != null ? COLOR.PETROL : COLOR.MID_GREY);
    doc.text(
      row.history.estimatedMonthlyCopies != null
        ? `${row.history.estimatedMonthlyCopies.toLocaleString('es-ES')}/m`
        : '—',
      M + CW - 2.5,
      y + 4.3,
      { align: 'right' }
    );

    y += 6.3;
  });

  y += 6;

  // ── 5. Detalle cronológico por máquina ────────────────────────────────────
  drawSectionHeading('DETALLE E HISTORIAL POR MÁQUINA');

  rows.forEach((row) => {
    const eq = row.equipment;
    const latestMeter = row.history.meterHistory[0] ?? null;
    const headerLines: string[] = [
      `Ubicación: ${eq.location || 'No especificada'} · Últ. actividad: ${formatDateShort(row.lastActivityAt)}`,
    ];
    if (latestMeter) {
      headerLines.push(
        `Última lectura (${formatDateShort(latestMeter.dateIso)}): B/N ${formatNum(latestMeter.meterBw)} · Color ${formatNum(latestMeter.meterColor)} · Total ${formatNum(latestMeter.total)}${
          row.history.estimatedMonthlyCopies != null
            ? ` · Media est.: ${row.history.estimatedMonthlyCopies.toLocaleString('es-ES')} copias/mes`
            : ''
        }`
      );
    }

    ensureSpace(24);
    const headerH = 11 + headerLines.length * 4.2;
    setFill(COLOR.SOFT_NAVY);
    setDraw(COLOR.BORDER);
    doc.setLineWidth(0.25);
    doc.roundedRect(M, y, CW, headerH, 1.1, 1.1, 'FD');
    setFill(row.history.isRecurrent ? COLOR.MAGENTA : COLOR.NAVY);
    doc.rect(M, y, 2, headerH, 'F');

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(9);
    setText(COLOR.NAVY_DARK);
    doc.text(
      sanitizePdfText(`${eq.model} · S/N ${eq.serial_number}`),
      M + 4.5,
      y + 5.5
    );

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(7.2);
    setText(row.history.isRecurrent ? COLOR.MAGENTA : COLOR.NAVY);
    doc.text(
      sanitizePdfText(
        row.history.isRecurrent
          ? `REINCIDENTE (${row.history.recentIncidents60d} en 60d)`
          : `${row.history.totalTasks} parte${row.history.totalTasks === 1 ? '' : 's'}`
      ),
      pageWidth - M - 3.5,
      y + 5.5,
      { align: 'right' }
    );

    let hy = y + 10.2;
    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(7.3);
    setText(COLOR.DARK_GREY);
    headerLines.forEach((line) => {
      doc.text(sanitizePdfText(line).slice(0, 110), M + 4.5, hy);
      hy += 4.2;
    });

    y += headerH + 2.5;

    if (row.history.tasks.length === 0) {
      ensureSpace(8);
      doc.setFont(PDF_FONT, 'italic');
      doc.setFontSize(7.4);
      setText(COLOR.MID_GREY);
      doc.text('Sin incidencias CXC o RMA registradas todavía para esta máquina.', M + 4, y + 4);
      y += 8;
      return;
    }

    row.history.tasks.forEach((t) => {
      const tt = resolveTaskType(t);
      const typeLabel = getTaskTypeShortLabel(tt, t.department);
      const statusLabelTask = TASK_STATUS_META[normalizeTaskStatus(t.status)].label;
      const descText = sanitizePdfText(t.problem_desc?.trim() || 'Sin descripción');
      const resText = t.resolution?.trim()
        ? sanitizePdfText(`Resolución: ${t.resolution.trim()}`)
        : '';

      const descLines = doc.splitTextToSize(descText, CW - 12).slice(0, 2);
      const resLines = resText ? doc.splitTextToSize(resText, CW - 12).slice(0, 2) : [];
      const cardH =
        10.5 + descLines.length * 3.6 + (resLines.length > 0 ? resLines.length * 3.6 + 1 : 0);

      ensureSpace(cardH + 2.5);

      setFill(COLOR.WHITE);
      setDraw(COLOR.BORDER);
      doc.setLineWidth(0.2);
      doc.roundedRect(M + 2, y, CW - 2, cardH, 0.9, 0.9, 'FD');
      setFill(tt === 'cxc_incident' ? COLOR.MAGENTA : COLOR.NAVY);
      doc.rect(M + 2, y, 1.5, cardH, 'F');

      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7.8);
      setText(COLOR.NAVY_DARK);
      doc.text(sanitizePdfText(`${t.code} · ${typeLabel}`), M + 5.5, y + 4.8);

      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7.1);
      setText(
        normalizeTaskStatus(t.status) === 'completed' ? COLOR.SUCCESS : COLOR.MAGENTA
      );
      doc.text(
        sanitizePdfText(`${statusLabelTask} · ${formatDateShort(t.created_at)}`),
        pageWidth - M - 3.5,
        y + 4.8,
        { align: 'right' }
      );

      let cy = y + 8.8;
      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(7.3);
      setText(COLOR.DARK_GREY);
      doc.text(descLines, M + 5.5, cy);
      cy += descLines.length * 3.6;

      if (resLines.length > 0) {
        doc.setFont(PDF_FONT, 'italic');
        setText(COLOR.SUCCESS);
        doc.text(resLines, M + 5.5, cy + 0.8);
      }

      y += cardH + 2.2;
    });

    y += 3.5;
  });

  drawUnifiedPdfFooter(
    doc,
    M,
    `VistaSatPRO · Parque de ${input.customer.name}`
  );

  return doc;
}

export function downloadCustomerParkPdf(input: CustomerParkPdfInput): void {
  const doc = generateCustomerParkPdfDoc(input);
  doc.save(buildCustomerParkPdfFilename(input.customer, input.now));
}
