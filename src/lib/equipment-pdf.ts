import { jsPDF } from 'jspdf';
import type { EquipmentHistorySummary } from '@/lib/equipment-history';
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
import { resolveEquipmentType } from '@/lib/equipment-history';
import {
  EQUIPMENT_STATUS_META,
  EQUIPMENT_TYPE_META,
  normalizeTaskStatus,
  resolveTaskType,
  TASK_STATUS_META,
  type Equipment,
  type EquipmentConsumableShipment,
  type EquipmentTransfer,
  type Profile,
} from '@/types/database';

export interface EquipmentHistoryPdfInput {
  equipment: Equipment;
  history: EquipmentHistorySummary;
  viewer: Pick<Profile, 'full_name' | 'role' | 'department'>;
  transfers?: EquipmentTransfer[];
  shipments?: EquipmentConsumableShipment[];
  now?: Date;
}

function slugifySerial(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
}

export function buildEquipmentHistoryPdfFilename(
  equipment: Pick<Equipment, 'serial_number'>,
  now: Date = new Date()
): string {
  const datePart = now.toISOString().slice(0, 10);
  const slug = slugifySerial(equipment.serial_number || 'equipo') || 'equipo';
  return `VistaSatPRO_equipo_${slug}_${datePart}.pdf`;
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

function formatNumber(n: number | null): string {
  if (n === null) return '—';
  return n.toLocaleString('es-ES');
}

/**
 * Genera el documento jsPDF corporativo con la ficha técnica del equipo,
 * evolución de contadores CXC, piezas sustituidas e historial de incidencias CXC/RMA.
 */
export function generateEquipmentHistoryPdfDoc(input: EquipmentHistoryPdfInput): jsPDF {
  const now = input.now ?? new Date();
  const { equipment, history } = input;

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
      sanitizePdfText(`VistaSatPRO · Equipo S/N ${equipment.serial_number}`),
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
  doc.text('FICHA E HISTORIAL DE EQUIPO (CXC / RMA)', pageWidth - M, 10.5, {
    align: 'right',
  });

  doc.setFont(PDF_FONT, 'normal');
  doc.setFontSize(7.4);
  setText(COLOR.MID_GREY);
  doc.text('Parque / Reparaciones · División Tech', pageWidth - M, 15, {
    align: 'right',
  });

  y =
    drawContextStrip(
      doc,
      17.5,
      M,
      `S/N: ${equipment.serial_number} · ${equipment.model}`,
      `Emitido: ${now.toLocaleString('es-ES')}`
    ) + 4.5;

  // ── 2. Recuadro de ficha del equipo ───────────────────────────────────────
  const customerLabel =
    equipment.customer?.name || history.latestCustomerName || 'Sin cliente asignado';
  const statusLabel = EQUIPMENT_STATUS_META[equipment.status]?.label || 'Activo';
  const notesLines = equipment.notes?.trim()
    ? doc.splitTextToSize(sanitizePdfText(`Notas: ${equipment.notes.trim()}`), CW - 9)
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
  doc.text(sanitizePdfText(equipment.model), M + 5, y + 6.5);

  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(7.8);
  setText(history.isRecurrent ? COLOR.MAGENTA : COLOR.NAVY);
  doc.text(
    sanitizePdfText(
      history.isRecurrent
        ? `REINCIDENTE (${history.recentIncidents60d} en 60d)`
        : `Estado: ${statusLabel}`
    ),
    pageWidth - M - 4,
    y + 6.5,
    { align: 'right' }
  );

  doc.setFont(PDF_FONT, 'normal');
  doc.setFontSize(8);
  setText(COLOR.DARK_GREY);
  const equipmentTypeLabel =
    EQUIPMENT_TYPE_META[resolveEquipmentType(equipment)].label;
  doc.text(
    sanitizePdfText(
      `Nº de Serie: ${equipment.serial_number} · Tipo: ${equipmentTypeLabel} · Estado: ${statusLabel}`
    ),
    M + 5,
    y + 12.8
  );
  doc.text(
    sanitizePdfText(
      `Cliente: ${customerLabel}${equipment.location ? ` · Ubicación: ${equipment.location}` : ''}`
    ).slice(0, 96),
    M + 5,
    y + 18.2
  );

  if (notesLines.length > 0) {
    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(7.6);
    setText(COLOR.MID_GREY);
    doc.text(notesLines, M + 5, y + 23.5);
  }

  y += boxHeight + 5;

  // ── 3. 5 Mini-KPIs ────────────────────────────────────────────────────────
  const latestMeter = history.meterHistory[0] ?? null;
  const kpiWidth = (CW - 12) / 5;
  const kpis = [
    {
      label: 'INCIDENCIAS',
      value: String(history.totalTasks),
      accent: COLOR.NAVY,
    },
    {
      label: 'ABIERTAS / CERR.',
      value: `${history.openTasks} / ${history.completedTasks}`,
      accent: COLOR.MAGENTA,
    },
    {
      label: 'ÚLT. CONTADOR',
      value: latestMeter ? formatNumber(latestMeter.total) : 'Sin lectura',
      accent: COLOR.PETROL,
    },
    {
      label: 'MEDIA MENSUAL',
      value:
        history.estimatedMonthlyCopies != null
          ? `${formatNumber(history.estimatedMonthlyCopies)}/m`
          : '—',
      accent: COLOR.PETROL,
    },
    {
      label: 'PIEZAS SUST.',
      value: String(history.materialsHistory.length),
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
    doc.setFontSize(6.1);
    setText(COLOR.MID_GREY);
    doc.text(sanitizePdfText(k.label), kx + 2.5, y + 5.5);

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(9.2);
    setText(COLOR.NAVY_DARK);
    doc.text(sanitizePdfText(k.value), kx + 2.5, y + 12.2);
  });

  y += 22;

  // ── 4. Evolución de contadores CXC ────────────────────────────────────────
  if (history.meterHistory.length > 0) {
    drawSectionHeading(`EVOLUCIÓN DE CONTADORES CXC (${history.meterHistory.length})`);

    const drawMeterTableHeader = () => {
      setFill(COLOR.NAVY);
      doc.rect(M, y, CW, 6.5, 'F');
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7.1);
      setText(COLOR.WHITE);
      doc.text('FECHA', M + 3, y + 4.4);
      doc.text('ORIGEN / PARTE', M + 25, y + 4.4);
      doc.text('B/N', M + 74, y + 4.4, { align: 'right' });
      doc.text('COLOR', M + 98, y + 4.4, { align: 'right' });
      doc.text('TOTAL', M + 125, y + 4.4, { align: 'right' });
      doc.text('VARIACIÓN', M + 153, y + 4.4, { align: 'right' });
      doc.text('RITMO/MES', M + CW - 3, y + 4.4, { align: 'right' });
      y += 6.5;
    };

    drawMeterTableHeader();

    history.meterHistory.forEach((pt, idx) => {
      if (y + 6.5 > MAX_Y) {
        doc.addPage();
        drawContinuationHeader();
        drawMeterTableHeader();
      }
      setFill(idx % 2 === 0 ? COLOR.WHITE : COLOR.OFF_WHITE);
      doc.rect(M, y, CW, 6.2, 'F');
      setDraw(COLOR.BORDER);
      doc.setLineWidth(0.18);
      doc.line(M, y + 6.2, pageWidth - M, y + 6.2);

      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(7.2);
      setText(COLOR.DARK_GREY);
      doc.text(formatDateShort(pt.dateIso), M + 3, y + 4.2);

      doc.setFont(PDF_FONT, 'bold');
      setText(COLOR.NAVY_DARK);
      doc.text(sanitizePdfText(pt.code), M + 25, y + 4.2);

      doc.setFont(PDF_FONT, 'normal');
      setText(COLOR.CHARCOAL);
      doc.text(formatNumber(pt.meterBw), M + 72, y + 4.2, { align: 'right' });
      doc.text(formatNumber(pt.meterColor), M + 98, y + 4.2, { align: 'right' });

      doc.setFont(PDF_FONT, 'bold');
      setText(COLOR.NAVY);
      doc.text(formatNumber(pt.total), M + 125, y + 4.2, { align: 'right' });

      if (pt.deltaTotal === null) {
        setText(COLOR.MID_GREY);
        doc.text('Inicial', M + 153, y + 4.2, { align: 'right' });
      } else {
        setText(pt.deltaTotal >= 0 ? COLOR.SUCCESS : COLOR.MAGENTA);
        doc.text(
          `${pt.deltaTotal >= 0 ? '+' : ''}${pt.deltaTotal.toLocaleString('es-ES')}`,
          M + 153,
          y + 4.2,
          { align: 'right' }
        );
      }

      doc.setFont(PDF_FONT, 'normal');
      setText(pt.monthlyRateTotal != null ? COLOR.PETROL : COLOR.MID_GREY);
      doc.text(
        pt.monthlyRateTotal != null
          ? `${pt.monthlyRateTotal.toLocaleString('es-ES')}/m`
          : '—',
        M + CW - 3,
        y + 4.2,
        { align: 'right' }
      );

      y += 6.2;
    });

    y += 5;
  }

  // ── 5. Piezas y materiales sustituidos ────────────────────────────────────
  if (history.materialsHistory.length > 0) {
    drawSectionHeading(`REPUESTOS Y MATERIALES SUSTITUIDOS (${history.materialsHistory.length})`);

    history.materialsHistory.forEach((m, idx) => {
      ensureSpace(6.5);
      setFill(idx % 2 === 0 ? COLOR.WHITE : COLOR.OFF_WHITE);
      doc.rect(M, y, CW, 6.2, 'F');
      setDraw(COLOR.BORDER);
      doc.setLineWidth(0.18);
      doc.line(M, y + 6.2, pageWidth - M, y + 6.2);

      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7.4);
      setText(COLOR.CHARCOAL);
      doc.text(
        sanitizePdfText(`${m.name}${m.ref ? ` (Ref. ${m.ref})` : ''}`).slice(0, 68),
        M + 3,
        y + 4.2
      );

      doc.setFont(PDF_FONT, 'normal');
      setText(COLOR.MID_GREY);
      doc.text(
        sanitizePdfText(`x${m.qty} · ${m.code} · ${formatDateShort(m.dateIso)}`),
        pageWidth - M - 3,
        y + 4.2,
        { align: 'right' }
      );
      y += 6.2;
    });

    y += 5;
  }

  // ── 5b. Envíos directos de consumibles y piezas ────────────────────────────
  const shipments = input.shipments ?? [];
  if (shipments.length > 0) {
    drawSectionHeading(`ENVÍOS DIRECTOS DE CONSUMIBLES Y PIEZAS (${shipments.length})`);

    shipments.forEach((sh, idx) => {
      const itemsText = sh.items
        .map((it) => `${it.name}${it.ref ? ` (Ref. ${it.ref})` : ''} x${it.qty}`)
        .join(', ');
      const itemsLines = doc.splitTextToSize(sanitizePdfText(itemsText), CW - 10).slice(0, 3);
      const hasMeters = sh.meter_bw !== null || sh.meter_color !== null;
      const hasSubline = hasMeters || Boolean(sh.notes?.trim());
      const rowH = 6.2 + itemsLines.length * 3.8 + (hasSubline ? 4 : 0);

      ensureSpace(rowH + 2);
      setFill(idx % 2 === 0 ? COLOR.WHITE : COLOR.OFF_WHITE);
      doc.rect(M, y, CW, rowH, 'F');
      setDraw(COLOR.BORDER);
      doc.setLineWidth(0.18);
      doc.line(M, y + rowH, pageWidth - M, y + rowH);

      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7.4);
      setText(COLOR.NAVY);
      doc.text(
        sanitizePdfText(
          `${formatDateShort(sh.shipped_at)}${
            sh.delivery_note?.trim() ? ` · Alb. ${sh.delivery_note.trim()}` : ''
          }`
        ),
        M + 3,
        y + 4.2
      );

      if (sh.created_by_name?.trim()) {
        doc.setFont(PDF_FONT, 'normal');
        doc.setFontSize(7);
        setText(COLOR.MID_GREY);
        doc.text(sanitizePdfText(sh.created_by_name.trim()), pageWidth - M - 3, y + 4.2, {
          align: 'right',
        });
      }

      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(7.3);
      setText(COLOR.CHARCOAL);
      doc.text(itemsLines, M + 3, y + 8.0);

      if (hasSubline) {
        const total =
          sh.meter_bw !== null || sh.meter_color !== null
            ? (sh.meter_bw ?? 0) + (sh.meter_color ?? 0)
            : null;
        const subBits: string[] = [];
        if (total !== null) {
          const parts: string[] = [];
          if (sh.meter_bw !== null && sh.meter_bw !== undefined) {
            parts.push(`B/N ${formatNumber(sh.meter_bw)}`);
          }
          if (sh.meter_color !== null && sh.meter_color !== undefined) {
            parts.push(`Color ${formatNumber(sh.meter_color)}`);
          }
          parts.push(`Total ${formatNumber(total)}`);
          subBits.push(`Copias: ${parts.join(' · ')}`);
        }
        if (sh.notes?.trim()) subBits.push(sh.notes.trim());

        doc.setFontSize(6.9);
        setText(COLOR.DARK_GREY);
        doc.text(
          sanitizePdfText(subBits.join(' | ')).slice(0, 108),
          M + 3,
          y + 8.0 + itemsLines.length * 3.8
        );
      }

      y += rowH;
    });

    y += 5;
  }

  // ── 5c. Historial de traslados entre clientes ──────────────────────────────
  const transfers = input.transfers ?? [];
  if (transfers.length > 0) {
    drawSectionHeading(`HISTORIAL DE TRASLADOS ENTRE CLIENTES (${transfers.length})`);

    transfers.forEach((tr, idx) => {
      ensureSpace(11);
      setFill(idx % 2 === 0 ? COLOR.WHITE : COLOR.OFF_WHITE);
      doc.rect(M, y, CW, 9.6, 'F');
      setDraw(COLOR.BORDER);
      doc.setLineWidth(0.18);
      doc.line(M, y + 9.6, pageWidth - M, y + 9.6);

      const fromLabel = tr.from_customer_name || 'Sin cliente asignado';
      const toLabel = tr.to_customer_name || 'Sin cliente asignado';

      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7.5);
      setText(COLOR.NAVY);
      doc.text(
        sanitizePdfText(`${fromLabel} -> ${toLabel}`).slice(0, 74),
        M + 3,
        y + 4.1
      );

      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(7);
      setText(COLOR.MID_GREY);
      doc.text(
        sanitizePdfText(`${formatDateShort(tr.transferred_at)} · ${tr.transferred_by_name || 'Usuario'}`),
        pageWidth - M - 3,
        y + 4.1,
        { align: 'right' }
      );

      const meterParts: string[] = [];
      if (tr.meter_bw !== null && tr.meter_bw !== undefined) {
        meterParts.push(`B/N ${tr.meter_bw.toLocaleString('es-ES')}`);
      }
      if (tr.meter_color !== null && tr.meter_color !== undefined) {
        meterParts.push(`Color ${tr.meter_color.toLocaleString('es-ES')}`);
      }
      if (tr.to_location?.trim()) {
        meterParts.push(`Ubic.: ${tr.to_location.trim()}`);
      }
      if (tr.reason?.trim()) {
        meterParts.push(`Motivo: ${tr.reason.trim()}`);
      }
      doc.setFontSize(6.9);
      setText(COLOR.DARK_GREY);
      doc.text(
        sanitizePdfText(
          meterParts.length > 0 ? meterParts.join(' · ') : 'Traslado registrado sin notas adicionales'
        ).slice(0, 110),
        M + 3,
        y + 8.0
      );

      y += 9.6;
    });

    y += 5;
  }

  // ── 6. Historial cronológico de incidencias CXC / RMA ─────────────────────
  drawSectionHeading(`HISTORIAL DE INCIDENCIAS CXC Y RMA (${history.tasks.length})`);

  if (history.tasks.length === 0) {
    setFill(COLOR.OFF_WHITE);
    setDraw(COLOR.BORDER);
    doc.roundedRect(M, y, CW, 12, 1.1, 1.1, 'FD');
    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(8.2);
    setText(COLOR.MID_GREY);
    doc.text(
      'Este equipo aún no tiene partes CXC o RMA registrados con su Nº de Serie.',
      M + 4,
      y + 7.2
    );
    y += 16;
  } else {
    history.tasks.forEach((t) => {
      const tt = resolveTaskType(t);
      const typeLabel = getTaskTypeShortLabel(tt, t.department);
      const statusLabelTask = TASK_STATUS_META[normalizeTaskStatus(t.status)].label;
      const descText = sanitizePdfText(t.problem_desc?.trim() || 'Sin descripción');
      const resText = t.resolution?.trim()
        ? sanitizePdfText(`Resolución: ${t.resolution.trim()}`)
        : '';

      const descLines = doc.splitTextToSize(descText, CW - 10).slice(0, 3);
      const resLines = resText ? doc.splitTextToSize(resText, CW - 10).slice(0, 2) : [];
      const cardH = 12 + descLines.length * 3.8 + (resLines.length > 0 ? resLines.length * 3.8 + 1 : 0);

      ensureSpace(cardH + 3);

      setFill(COLOR.WHITE);
      setDraw(COLOR.BORDER);
      doc.setLineWidth(0.25);
      doc.roundedRect(M, y, CW, cardH, 1.1, 1.1, 'FD');
      setFill(tt === 'cxc_incident' ? COLOR.MAGENTA : COLOR.NAVY);
      doc.rect(M, y, 1.8, cardH, 'F');

      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(8.2);
      setText(COLOR.NAVY_DARK);
      doc.text(sanitizePdfText(`${t.code} · ${typeLabel}`), M + 4.5, y + 5.2);

      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7.4);
      setText(
        normalizeTaskStatus(t.status) === 'completed' ? COLOR.SUCCESS : COLOR.MAGENTA
      );
      doc.text(
        sanitizePdfText(`${statusLabelTask} · ${formatDateShort(t.created_at)}`),
        pageWidth - M - 4,
        y + 5.2,
        { align: 'right' }
      );

      let cy = y + 9.5;
      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(7.6);
      setText(COLOR.DARK_GREY);
      doc.text(descLines, M + 4.5, cy);
      cy += descLines.length * 3.8;

      if (resLines.length > 0) {
        doc.setFont(PDF_FONT, 'italic');
        setText(COLOR.SUCCESS);
        doc.text(resLines, M + 4.5, cy + 1);
      }

      y += cardH + 3;
    });
  }

  // ── Pies unificados en todas las páginas ─────────────────────────────────
  drawUnifiedPdfFooter(
    doc,
    M,
    `VistaSatPRO · Ficha Equipo S/N ${equipment.serial_number}`
  );

  return doc;
}

export function downloadEquipmentHistoryPdf(input: EquipmentHistoryPdfInput): void {
  const doc = generateEquipmentHistoryPdfDoc(input);
  doc.save(buildEquipmentHistoryPdfFilename(input.equipment, input.now));
}
