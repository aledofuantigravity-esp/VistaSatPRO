import { jsPDF } from 'jspdf';
import { formatRelativeAge, getInstallationDatesTag } from '@/lib/dashboard-helpers';
import {
  formatInstallationDatesSummary,
  getEffectiveInstallationScheduledDates,
  getEffectiveInstallationSuggestedDates,
} from '@/lib/installation-dates';
import {
  deriveLegacyMerchandiseSummary,
  getEffectiveMerchandiseChecks,
  getMerchandiseDeliveryNotes,
} from '@/lib/merchandise-checks';
import { sanitizePdfText } from '@/lib/pdf-helpers';
import {
  PDF_COLORS as COLOR,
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
import {
  getEffectiveDepartmentScope,
  getScopeDisplayLabel,
  resolveDepartment,
} from '@/lib/departments';
import { getSlaStatus } from '@/lib/sla';
import { buildTasksPdfData } from '@/lib/tasks-pdf-data';
import { getInstallationVocabulary } from '@/lib/task-type-labels';
import {
  normalizeTaskStatus,
  resolveTaskType,
  TASK_PRIORITY_META,
  TASK_STATUS_META,
  type AdminDepartmentScope,
  type Profile,
  type Task,
  type TaskType,
} from '@/types/database';

export interface TasksPdfInput {
  tasks: Task[];
  viewer: Profile;
  departmentScope?: AdminDepartmentScope;
  logoDataUrl?: string | null;
  now?: Date;
}

const TYPE_COLORS: Record<TaskType, RgbTuple> = {
  cxc_incident: COLOR.MAGENTA,
  rma_incident: COLOR.NAVY,
  installation: COLOR.PETROL,
  project_incident: COLOR.WARNING,
  task: COLOR.PLUM,
};

function slugifyFilenamePart(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28);
}

/**
 * Construye el nombre del archivo PDF descargado según rol (Técnico vs Admin/Coordinador).
 */
export function buildTasksPdfFilename(input: TasksPdfInput): string {
  const datePart = (input.now ?? new Date()).toISOString().slice(0, 10);
  const isCoord =
    input.viewer.role === 'admin' || input.viewer.role === 'coordinator';
  if (isCoord) {
    const scopeSuffix =
      input.departmentScope && input.departmentScope !== 'all'
        ? `_${input.departmentScope}`
        : '';
    return `VistaSatPRO_todas_las_tareas_abiertas${scopeSuffix}_${datePart}.pdf`;
  }
  const ownerSlug = slugifyFilenamePart(input.viewer.full_name || 'tecnico');
  return `VistaSatPRO_mis_tareas_${ownerSlug}_${datePart}.pdf`;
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
 * Genera el Blob PDF corporativo de cartera de partes abiertos segmentados por tipo
 * (incluyendo sub-apartados para Instalaciones con fecha vs sin fecha y resumen final de tiempos medios).
 */
export function generateTasksPDF(input: TasksPdfInput): Blob {
  const now = input.now ?? new Date();
  const effectiveDeptScope =
    input.departmentScope || getEffectiveDepartmentScope(input.viewer);
  const deptScopeLabel = getScopeDisplayLabel(effectiveDeptScope);
  const deptVocab = getInstallationVocabulary(effectiveDeptScope);
  const isProjectScope = effectiveDeptScope === 'project';
  const data = buildTasksPdfData({
    tasks: input.tasks,
    viewer: input.viewer,
    departmentScope: effectiveDeptScope,
    now,
  });

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  applyPdfTheme(doc);
  const pageWidth = doc.internal.pageSize.getWidth();
  const M = 14;
  const CW = pageWidth - M * 2; // 182 mm
  const MAX_Y = 276;

  let y = 0;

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
    doc.text(
      sanitizePdfText(
        data.scope === 'admin'
          ? 'VistaSatPRO · Todas las Tareas Abiertas'
          : `VistaSatPRO · Mis Tareas Abiertas (${data.ownerName})`
      ),
      M,
      7.6
    );
    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(7.5);
    setColorText(COLOR.MID_GREY);
    doc.text(
      sanitizePdfText(`Emitido: ${now.toLocaleString('es-ES')}`),
      pageWidth - M,
      7.6,
      { align: 'right' }
    );

    setColorDraw(COLOR.BORDER);
    doc.setLineWidth(0.3);
    doc.line(M, 11.2, pageWidth - M, 11.2);
    setColorFill(COLOR.MAGENTA);
    doc.rect(M, 10.6, 18, 0.8, 'F');
    y = 18;
  };

  const addContinuationPage = () => {
    doc.addPage();
    drawContinuationHeader();
  };

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > MAX_Y) {
      addContinuationPage();
    }
  };

  const addSectionTitle = (title: string, accent: RgbTuple = COLOR.MAGENTA, count?: number) => {
    ensureSpace(14);
    setColorFill(accent);
    doc.rect(M, y, 2.2, 5.2, 'F');
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(9.8);
    setColorText(COLOR.NAVY_DARK);
    const label = count !== undefined ? `${title} (${count})` : title;
    doc.text(sanitizePdfText(label.toUpperCase()), M + 4.5, y + 4.2);
    setColorDraw(COLOR.BORDER);
    doc.setLineWidth(0.25);
    doc.line(M, y + 6.8, pageWidth - M, y + 6.8);
    y += 10;
  };

  const drawBadge = (
    text: string,
    x: number,
    baselineY: number,
    bg: RgbTuple,
    fg: RgbTuple,
    fontSize = 6.7
  ): number => {
    const clean = sanitizePdfText(text).toUpperCase();
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(fontSize);
    const padX = 2.2;
    const textW = doc.getTextWidth(clean);
    const pillW = textW + padX * 2;
    setColorFill(bg);
    doc.roundedRect(x, baselineY - 3.6, pillW, 4.8, 1.1, 1.1, 'F');
    setColorText(fg);
    doc.text(clean, x + padX, baselineY - 0.1);
    return pillW;
  };

  // ─── 1. CABECERA PRINCIPAL CORPORATIVA (ESTILO SHOP.VISTALEGRE.COM) ────────
  drawShopTopBar(doc);
  let brandX = M;
  if (input.logoDataUrl) {
    try {
      setColorFill(COLOR.WHITE);
      setColorDraw(COLOR.BORDER);
      doc.setLineWidth(0.28);
      doc.roundedRect(M, 7.5, 14, 14, 2.2, 2.2, 'FD');
      doc.addImage(input.logoDataUrl, 'PNG', M + 1.2, 8.7, 11.6, 11.6);
      brandX = M + 17.5;
    } catch {
      brandX = M;
    }
  }

  drawBrandWordmark(brandX, 14.2);

  doc.setFont(PDF_FONT, 'normal');
  doc.setFontSize(8.3);
  setColorText(COLOR.MID_GREY);
  doc.text(
    sanitizePdfText(
      data.scope === 'admin'
        ? 'CARTERA OPERATIVA — TODAS LAS TAREAS ABIERTAS'
        : 'HOJA DE RUTA — MIS TAREAS ABIERTAS'
    ),
    brandX,
    20.2
  );

  // Caja derecha clara (alcance + titular + fecha emisión)
  const metaW = 60;
  const metaX = pageWidth - M - metaW;
  setColorFill(COLOR.SOFT_NAVY);
  setColorDraw(COLOR.BORDER);
  doc.setLineWidth(0.28);
  doc.roundedRect(metaX, 6.5, metaW, 18.5, 1.4, 1.4, 'FD');
  setColorFill(COLOR.NAVY);
  doc.rect(metaX, 6.5, 1.5, 18.5, 'F');

  drawBadge(
    data.scope === 'admin' ? 'VISTA GLOBAL EQUIPO' : 'CARTERA DEL TECNICO',
    metaX + 3.5,
    11.5,
    COLOR.MAGENTA,
    COLOR.WHITE,
    6.5
  );

  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(7.4);
  setColorText(COLOR.CHARCOAL);
  doc.text(
    sanitizePdfText(
      data.scope === 'admin'
        ? `Por: ${data.ownerName}`
        : `Técnico: ${data.ownerName}`
    ).slice(0, 32),
    metaX + 3.5,
    17.6
  );
  doc.setFont(PDF_FONT, 'normal');
  doc.setFontSize(6.8);
  setColorText(COLOR.MID_GREY);
  doc.text(
    sanitizePdfText(`Emitido: ${now.toLocaleString('es-ES')}`),
    metaX + 3.5,
    22.2
  );

  // Banda inferior de alcance en tono claro con acento izquierdo
  setColorFill(COLOR.OFF_WHITE);
  setColorDraw(COLOR.BORDER);
  doc.setLineWidth(0.25);
  doc.roundedRect(M, 27.5, CW, 7.6, 1.1, 1.1, 'FD');
  setColorFill(COLOR.MAGENTA);
  doc.rect(M, 27.5, 1.6, 7.6, 'F');

  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(7.6);
  setColorText(COLOR.NAVY);
  doc.text(
    sanitizePdfText(
      data.scope === 'admin'
        ? `Alcance: ${data.kpis.totalOpen} parte(s) abierto(s) · Ámbito: ${deptScopeLabel}`
        : `Alcance: ${data.kpis.totalOpen} parte(s) abierto(s) asignado(s) a ${data.ownerName} (${deptScopeLabel})`
    ),
    M + 4,
    32.4
  );

  // Separador fino inferior dentro de márgenes
  setColorDraw(COLOR.BORDER);
  doc.setLineWidth(0.32);
  doc.line(M, 39.2, pageWidth - M, 39.2);
  setColorFill(COLOR.NAVY);
  doc.rect(M, 38.6, 26, 1.1, 'F');
  setColorFill(COLOR.MAGENTA);
  doc.rect(M + 26, 38.6, 10, 1.1, 'F');

  y = 45;

  // ─── 2. RESUMEN DE CARTERA ABIERTA (4 TARJETAS KPI) ───────────────────────
  addSectionTitle('Resumen de Cartera Abierta', COLOR.MAGENTA);

  const kpiGap = 3;
  const kpiW = (CW - kpiGap * 3) / 4;
  const kpiH = 21;
  const { kpis } = data;

  const kpiCards: Array<{
    accent: RgbTuple;
    label: string;
    value?: string;
    sub?: string;
    valueColor?: RgbTuple;
    segmented?: Array<{ label: string; value: number; color: RgbTuple }>;
  }> = [
    {
      accent: COLOR.NAVY,
      label: 'TOTAL ABIERTOS',
      value: String(kpis.totalOpen),
      sub: `${kpis.pending} pend. · ${kpis.inProgress} en proc.`,
    },
    {
      accent: kpis.slaOverdue > 0 || kpis.urgentHigh > 0 ? COLOR.DANGER : COLOR.SUCCESS,
      label: 'URGENTES / SLA',
      value: String(kpis.urgentHigh),
      sub: `${kpis.slaOverdue} venc. · ${kpis.slaDueToday} vence hoy`,
      valueColor: kpis.slaOverdue > 0 || kpis.urgentHigh > 0 ? COLOR.DANGER : COLOR.SUCCESS,
    },
    {
      accent: COLOR.PETROL,
      label: deptVocab.plural.toUpperCase(),
      value: String(kpis.instScheduledCount + kpis.instUnscheduledCount),
      sub: `${kpis.instScheduledCount} con fecha · ${kpis.instUnscheduledCount} sin fecha`,
    },
    {
      accent: COLOR.PLUM,
      label: 'POR CATEGORIA',
      segmented: isProjectScope
        ? [
            {
              label: `${deptVocab.short}:`,
              value: kpis.instScheduledCount + kpis.instUnscheduledCount,
              color: COLOR.PETROL,
            },
            { label: 'Incid.:', value: kpis.projectIncidentsCount, color: COLOR.WARNING },
            { label: 'Tarea:', value: kpis.tasksCount, color: COLOR.PLUM },
          ]
        : effectiveDeptScope === 'tech'
        ? [
            { label: 'CXC:', value: kpis.cxcCount, color: COLOR.MAGENTA },
            { label: 'RMA:', value: kpis.rmaCount, color: COLOR.NAVY },
            {
              label: `${deptVocab.short}:`,
              value: kpis.instScheduledCount + kpis.instUnscheduledCount,
              color: COLOR.PETROL,
            },
            { label: 'Tarea:', value: kpis.tasksCount, color: COLOR.PLUM },
          ]
        : [
            { label: 'CXC:', value: kpis.cxcCount, color: COLOR.MAGENTA },
            { label: 'RMA:', value: kpis.rmaCount, color: COLOR.NAVY },
            {
              label: `${deptVocab.short}:`,
              value: kpis.instScheduledCount + kpis.instUnscheduledCount,
              color: COLOR.PETROL,
            },
            { label: 'Incid.:', value: kpis.projectIncidentsCount, color: COLOR.WARNING },
            { label: 'Tarea:', value: kpis.tasksCount, color: COLOR.PLUM },
          ],
    },
  ];

  ensureSpace(kpiH + 6);
  kpiCards.forEach((card, idx) => {
    const cx = M + idx * (kpiW + kpiGap);
    setColorFill(COLOR.WHITE);
    setColorDraw(COLOR.BORDER);
    doc.setLineWidth(0.28);
    doc.roundedRect(cx, y, kpiW, kpiH, 1.2, 1.2, 'FD');

    setColorFill(card.accent);
    doc.rect(cx, y, kpiW, 1.8, 'F');

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(6.3);
    setColorText(COLOR.MID_GREY);
    doc.text(sanitizePdfText(card.label), cx + 2.5, y + 5.5);

    if (card.segmented) {
      const hasMoreThanFour = card.segmented.length > 4;
      const colOffsets = [cx + 2.5, cx + kpiW / 2 + 0.5];
      const rowOffsets = hasMoreThanFour
        ? [y + 10.0, y + 14.3, y + 18.6]
        : [y + 11.4, y + 17.4];
      card.segmented.forEach((seg, sIdx) => {
        const sCol = sIdx % 2;
        const sRow = Math.floor(sIdx / 2);
        const sx = colOffsets[sCol];
        const sy = rowOffsets[sRow] ?? rowOffsets[rowOffsets.length - 1];

        setColorFill(seg.color);
        doc.circle(sx + 0.9, sy - 0.9, 0.8, 'F');

        doc.setFont(PDF_FONT, 'bold');
        doc.setFontSize(hasMoreThanFour ? 6.1 : 6.8);
        setColorText(COLOR.MID_GREY);
        const lbl = sanitizePdfText(seg.label);
        doc.text(lbl, sx + 2.4, sy);
        const lw = doc.getTextWidth(lbl);
        setColorText(COLOR.CHARCOAL);
        doc.text(String(seg.value), sx + 2.9 + lw, sy);
      });
      return;
    }

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(12);
    setColorText(card.valueColor || COLOR.CHARCOAL);
    doc.text(sanitizePdfText(card.value || '0'), cx + 2.5, y + 12.2);

    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(6.4);
    setColorText(COLOR.MID_GREY);
    doc.text(sanitizePdfText(card.sub || '').slice(0, 32), cx + 2.5, y + 17.8);
  });

  y += kpiH + 6;

  // ─── 3. ACCIÓN INMEDIATA (SI HAY ALERTAS SLA O INSTALACIONES PRÓXIMAS) ────
  if (data.immediateAlerts.length > 0) {
    const alertBoxH = 10 + data.immediateAlerts.length * 4.8 + 2;
    ensureSpace(alertBoxH + 5);
    setColorFill(COLOR.DANGER_BG);
    setColorDraw(COLOR.DANGER);
    doc.setLineWidth(0.28);
    doc.roundedRect(M, y, CW, alertBoxH, 1.2, 1.2, 'FD');
    setColorFill(COLOR.DANGER);
    doc.rect(M, y, 1.8, alertBoxH, 'F');

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(8.2);
    setColorText(COLOR.DANGER);
    doc.text(
      sanitizePdfText(`ACCION INMEDIATA / PRIORIDAD HOY (${data.immediateAlerts.length})`),
      M + 4.5,
      y + 5.8
    );

    data.immediateAlerts.forEach((al, idx) => {
      const ay = y + 10.8 + idx * 4.8;
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7.3);
      setColorText(COLOR.NAVY);
      doc.text(sanitizePdfText(`${al.code} [${al.typeLabel}]`), M + 4.5, ay);

      doc.setFont(PDF_FONT, 'normal');
      setColorText(COLOR.CHARCOAL);
      doc.text(
        sanitizePdfText(`${al.customerName} — ${al.reason}`).slice(0, 82),
        M + 42,
        ay
      );
    });

    y += alertBoxH + 6;
  }

  // ─── 4. CARGA ABIERTA POR TÉCNICO (SOLO ADMINISTRADOR) ───────────────────
  if (data.scope === 'admin' && data.techLoad.length > 0) {
    addSectionTitle('Carga Abierta por Técnico', COLOR.NAVY, data.techLoad.length);

    const drawTechHeader = () => {
      setColorFill(COLOR.NAVY);
      doc.rect(M, y, CW, 6.8, 'F');
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7.2);
      setColorText(COLOR.WHITE);
      doc.text('TECNICO', M + 3, y + 4.6);
      if (isProjectScope) {
        doc.text('TOTAL', M + 92, y + 4.6, { align: 'right' });
        doc.text('MONTAJES', M + 116, y + 4.6, { align: 'right' });
        doc.text('INCID.', M + 136, y + 4.6, { align: 'right' });
        doc.text('TAREAS', M + 156, y + 4.6, { align: 'right' });
        doc.text('URG./ALTA', M + CW - 3, y + 4.6, { align: 'right' });
      } else {
        doc.text('TOTAL', M + 74, y + 4.6, { align: 'right' });
        doc.text('CXC', M + 92, y + 4.6, { align: 'right' });
        doc.text('RMA', M + 109, y + 4.6, { align: 'right' });
        doc.text(deptVocab.short.toUpperCase(), M + 129, y + 4.6, { align: 'right' });
        doc.text('INCID.', M + 146, y + 4.6, { align: 'right' });
        doc.text('TAREAS', M + 163, y + 4.6, { align: 'right' });
        doc.text('URG./ALTA', M + CW - 3, y + 4.6, { align: 'right' });
      }
      y += 6.8;
    };

    ensureSpace(16);
    drawTechHeader();

    data.techLoad.forEach((row, idx) => {
      const rowH = 6;
      if (y + rowH > MAX_Y) {
        addContinuationPage();
        drawTechHeader();
      }
      setColorFill(idx % 2 === 0 ? COLOR.WHITE : COLOR.OFF_WHITE);
      setColorDraw(COLOR.BORDER);
      doc.setLineWidth(0.2);
      doc.rect(M, y, CW, rowH, 'FD');

      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7.5);
      setColorText(COLOR.CHARCOAL);
      doc.text(sanitizePdfText(row.name).slice(0, 34), M + 3, y + 4.2);

      if (isProjectScope) {
        doc.setFont(PDF_FONT, 'bold');
        setColorText(COLOR.NAVY);
        doc.text(String(row.total), M + 92, y + 4.2, { align: 'right' });

        doc.setFont(PDF_FONT, 'normal');
        setColorText(COLOR.DARK_GREY);
        doc.text(String(row.installations), M + 116, y + 4.2, { align: 'right' });
        doc.text(String(row.projectIncidents), M + 136, y + 4.2, { align: 'right' });
        doc.text(String(row.tasks), M + 156, y + 4.2, { align: 'right' });
      } else {
        doc.setFont(PDF_FONT, 'bold');
        setColorText(COLOR.NAVY);
        doc.text(String(row.total), M + 74, y + 4.2, { align: 'right' });

        doc.setFont(PDF_FONT, 'normal');
        setColorText(COLOR.DARK_GREY);
        doc.text(String(row.cxc), M + 92, y + 4.2, { align: 'right' });
        doc.text(String(row.rma), M + 109, y + 4.2, { align: 'right' });
        doc.text(String(row.installations), M + 129, y + 4.2, { align: 'right' });
        doc.text(String(row.projectIncidents), M + 146, y + 4.2, { align: 'right' });
        doc.text(String(row.tasks), M + 163, y + 4.2, { align: 'right' });
      }

      doc.setFont(PDF_FONT, 'bold');
      setColorText(row.urgentHigh > 0 ? COLOR.DANGER : COLOR.MID_GREY);
      doc.text(String(row.urgentHigh), M + CW - 3, y + 4.2, { align: 'right' });
      y += rowH;
    });

    y += 6;
  }

  // ─── 5. RENDERIZADOR DE FICHAS DE PARTES ABIERTOS ──────────────────────────
  const getPriorityBadgeColors = (priority: Task['priority']): { bg: RgbTuple; fg: RgbTuple } => {
    switch (priority) {
      case 'urgent':
        return { bg: COLOR.MAGENTA, fg: COLOR.WHITE };
      case 'high':
        return { bg: [252, 231, 243], fg: COLOR.MAGENTA };
      case 'medium':
        return { bg: COLOR.WARNING_BG, fg: COLOR.WARNING };
      default:
        return { bg: COLOR.OFF_WHITE, fg: COLOR.MID_GREY };
    }
  };

  const drawTaskItemCard = (task: Task, accent: RgbTuple) => {
    const tt = resolveTaskType(task);
    const normStatus = normalizeTaskStatus(task.status);
    const sla = getSlaStatus(task);

    // Datos de cliente y ubicación
    const customerName = task.customer?.name || 'Cliente';
    const taxId = task.customer?.tax_id ? ` · CIF: ${task.customer.tax_id}` : '';
    const addr = [
      task.site_address || task.customer?.address,
      task.site_city || task.customer?.city,
    ]
      .filter(Boolean)
      .join(', ');
    const contactName = task.site_contact_name || task.customer?.contact_name;
    const contactPhone = task.site_contact_phone || task.customer?.contact_phone;
    const contactEmail = task.customer?.contact_email;
    const contactParts = [
      contactName ? `Contacto: ${contactName}` : null,
      contactPhone ? `Tel: ${contactPhone}` : null,
      contactEmail ? `Email: ${contactEmail}` : null,
    ].filter(Boolean);

    // Línea técnica específica según tipo (en instalaciones NUNCA mostramos installation_products)
    let detailHeader = '';
    if (tt === 'cxc_incident') {
      const bits = [
        task.equipment_ref ? `Equipo: ${task.equipment_ref}` : null,
        task.equipment_sn ? `S/N: ${task.equipment_sn}` : null,
        task.meter_bw !== null && task.meter_bw !== undefined ? `Copias B/N: ${task.meter_bw}` : null,
        task.meter_color !== null && task.meter_color !== undefined
          ? `Color: ${task.meter_color}`
          : null,
      ].filter(Boolean);
      detailHeader = bits.join(' · ');
    } else if (tt === 'rma_incident') {
      const bits = [
        task.equipment_ref ? `Equipo: ${task.equipment_ref}` : null,
        task.equipment_sn ? `S/N: ${task.equipment_sn}` : null,
      ].filter(Boolean);
      detailHeader = bits.join(' · ');
    } else if (tt === 'project_incident') {
      const prodsCount = Array.isArray(task.installation_products)
        ? task.installation_products.length
        : 0;
      const bits = [
        task.crm_delivery_note ? `Ped./Alb.: ${task.crm_delivery_note}` : null,
        prodsCount > 0 ? `Mobiliario afectado: ${prodsCount} art.` : null,
      ].filter(Boolean);
      detailHeader = bits.join(' · ');
    } else if (tt === 'installation') {
      const schedDates = getEffectiveInstallationScheduledDates(task);
      const suggDates = getEffectiveInstallationSuggestedDates(task);
      const schedTag =
        schedDates.length > 0 ? getInstallationDatesTag(task, now).label : null;
      const effectiveChecks = getEffectiveMerchandiseChecks(task);
      const merchSummary = deriveLegacyMerchandiseSummary(effectiveChecks);
      const deliveryNotes = getMerchandiseDeliveryNotes({
        merchandise_checks: effectiveChecks,
      });
      const merchLabel =
        merchSummary.done === true
          ? deliveryNotes.length > 1
            ? `Cotejo: Realizado (${deliveryNotes.length})`
            : 'Cotejo: Realizado'
          : merchSummary.done === false
          ? 'Cotejo: No realizado'
          : merchSummary.doneCount > 0
          ? `Cotejo: ${merchSummary.doneCount}/${merchSummary.totalCount}`
          : 'Cotejo: Pendiente';
      const bits = [
        schedDates.length > 0
          ? `Acordada: ${formatInstallationDatesSummary(
              schedDates,
              'short',
              task.scheduled_time
            )}${schedTag ? ` (${schedTag})` : ''}`
          : suggDates.length > 0
          ? `Sugerida: ${formatInstallationDatesSummary(
              suggDates,
              'short',
              task.scheduled_time
            )} (pend. confirmar)`
          : 'Fecha acordada: Pendiente de asignar',
        task.equipment_ref ? `Equipo: ${task.equipment_ref}` : null,
        merchLabel,
        deliveryNotes.length > 0 ? `Alb.: ${deliveryNotes.join(', ')}` : null,
      ].filter(Boolean);
      detailHeader = bits.join(' · ');
    }

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(7.3);
    const detailHeaderLines = detailHeader
      ? (doc.splitTextToSize(sanitizePdfText(detailHeader), CW - 10) as string[]).slice(0, 3)
      : [];

    const descPrefix =
      tt === 'installation'
        ? `Solicitud de ${getInstallationVocabulary(resolveDepartment(task.department)).lowerSingular}: `
        : '';
    const descBody =
      task.problem_desc?.trim() ||
      (tt === 'installation' ? 'Sin observaciones adicionales.' : 'Sin descripción.');
    const descText = sanitizePdfText(`${descPrefix}${descBody}`);
    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(7.5);
    const descLines = (doc.splitTextToSize(descText, CW - 10) as string[]).slice(0, 4);

    // Calcular altura exacta de la ficha para evitar saltos de página partidos
    const customerBlockH = 5 + (addr ? 4 : 0) + (contactParts.length > 0 ? 4 : 0) + 2;
    const detailHeaderH =
      detailHeaderLines.length > 0 ? detailHeaderLines.length * 3.8 + 0.8 : 0;
    const descBlockH = descLines.length * 3.8;
    const cardH = 10.5 + customerBlockH + detailHeaderH + descBlockH + 4.5;

    ensureSpace(cardH + 3);

    // Contenedor tarjeta
    setColorFill(COLOR.WHITE);
    setColorDraw(COLOR.BORDER);
    doc.setLineWidth(0.26);
    doc.roundedRect(M, y, CW, cardH, 1.2, 1.2, 'FD');

    // Acento lateral izquierdo
    setColorFill(accent);
    doc.rect(M, y, 2, cardH, 'F');

    // Cabecera de tarjeta: [checkbox técnico] + Código + Badges + Fecha/Técnico derecha
    let hx = M + 4.5;
    if (data.scope === 'technician') {
      setColorDraw(COLOR.NAVY);
      doc.setLineWidth(0.32);
      doc.rect(hx, y + 2.8, 3.2, 3.2, 'D');
      hx += 5;
    }

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(8.4);
    setColorText(COLOR.NAVY);
    doc.text(sanitizePdfText(task.code), hx, y + 5.4);
    hx += doc.getTextWidth(sanitizePdfText(task.code)) + 2.5;

    const prioColors = getPriorityBadgeColors(task.priority);
    hx += drawBadge(
      TASK_PRIORITY_META[task.priority].label,
      hx,
      y + 5.4,
      prioColors.bg,
      prioColors.fg,
      6.4
    ) + 1.8;

    const statusColors =
      normStatus === 'in_progress'
        ? { bg: COLOR.INFO_BG, fg: COLOR.PETROL }
        : { bg: COLOR.OFF_WHITE, fg: COLOR.DARK_GREY };
    hx += drawBadge(
      TASK_STATUS_META[normStatus].label,
      hx,
      y + 5.4,
      statusColors.bg,
      statusColors.fg,
      6.4
    ) + 1.8;

    if (sla) {
      const slaColors =
        sla.state === 'overdue'
          ? { bg: COLOR.DANGER_BG, fg: COLOR.DANGER }
          : sla.state === 'due_today'
          ? { bg: COLOR.WARNING_BG, fg: COLOR.WARNING }
          : { bg: COLOR.SUCCESS_BG, fg: COLOR.SUCCESS };
      drawBadge(sla.shortLabel, hx, y + 5.4, slaColors.bg, slaColors.fg, 6.2);
    }

    const openedShort = new Date(task.created_at).toLocaleDateString('es-ES');
    const rightMeta =
      data.scope === 'admin'
        ? `Téc.: ${task.assignee?.full_name || 'Sin asignar'} · ${formatRelativeAge(
            task.created_at,
            now
          )} (${openedShort})`
        : `${formatRelativeAge(task.created_at, now)} (${openedShort})`;
    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(6.9);
    setColorText(COLOR.MID_GREY);
    doc.text(sanitizePdfText(rightMeta), M + CW - 3.5, y + 5.4, { align: 'right' });

    // Sub-caja Cliente y Datos de Contacto
    const custY = y + 8.5;
    setColorFill(COLOR.OFF_WHITE);
    setColorDraw(COLOR.BORDER);
    doc.setLineWidth(0.18);
    doc.roundedRect(M + 4, custY, CW - 7, customerBlockH, 0.9, 0.9, 'FD');

    let cy = custY + 4;
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(7.8);
    setColorText(COLOR.CHARCOAL);
    const citySuffix =
      task.site_city || task.customer?.city
        ? ` [${task.site_city || task.customer?.city}]`
        : '';
    doc.text(
      sanitizePdfText(`Cliente: ${customerName}${taxId}${citySuffix}`).slice(0, 92),
      M + 6.2,
      cy
    );

    if (addr) {
      cy += 4;
      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(7.1);
      setColorText(COLOR.DARK_GREY);
      doc.text(sanitizePdfText(`Dirección: ${addr}`).slice(0, 96), M + 6.2, cy);
    }

    if (contactParts.length > 0) {
      cy += 4;
      doc.setFont(PDF_FONT, 'normal');
      doc.setFontSize(7.1);
      setColorText(COLOR.NAVY);
      doc.text(sanitizePdfText(contactParts.join(' · ')).slice(0, 96), M + 6.2, cy);
    }

    // Detalle operativo + descripción / solicitud
    let dy = custY + customerBlockH + 4;
    if (detailHeaderLines.length > 0) {
      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7.3);
      setColorText(tt === 'installation' ? COLOR.PETROL : COLOR.NAVY);
      doc.text(detailHeaderLines, M + 4.5, dy);
      dy += detailHeaderH;
    }

    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(7.5);
    setColorText(COLOR.CHARCOAL);
    doc.text(descLines, M + 4.5, dy);

    y += cardH + 3;
  };

  const renderSectionList = (
    title: string,
    list: Task[],
    accent: RgbTuple,
    emptyText = 'Sin partes abiertos en esta categoría.'
  ) => {
    addSectionTitle(title, accent, list.length);
    if (list.length === 0) {
      ensureSpace(10);
      setColorFill(COLOR.OFF_WHITE);
      setColorDraw(COLOR.BORDER);
      doc.setLineWidth(0.2);
      doc.roundedRect(M, y, CW, 7.5, 1, 1, 'FD');
      doc.setFont(PDF_FONT, 'italic');
      doc.setFontSize(7.6);
      setColorText(COLOR.MID_GREY);
      doc.text(sanitizePdfText(emptyText), M + 3.5, y + 5);
      y += 11;
      return;
    }
    list.forEach((t) => drawTaskItemCard(t, accent));
    y += 2.5;
  };

  // Bloques segmentados solicitados
  if (!isProjectScope) {
    renderSectionList('Incidencias CXC Abiertas', data.sections.cxc, COLOR.MAGENTA);
    renderSectionList('Incidencias RMA Abiertas', data.sections.rma, COLOR.NAVY);
  }
  if (effectiveDeptScope !== 'tech') {
    renderSectionList(
      'Incidencias de Mobiliario Abiertas',
      data.sections.projectIncidents,
      COLOR.WARNING
    );
  }

  // Bloque Instalaciones / Montajes con sus 2 sub-apartados separados (con fecha vs sin fecha)
  const totalInst =
    data.sections.installationsScheduled.length +
    data.sections.installationsUnscheduled.length;
  addSectionTitle(
    `${deptVocab.plural} ${isProjectScope ? 'Abiertos' : 'Abiertas'}`,
    COLOR.PETROL,
    totalInst
  );

  const renderSubheading = (subtitle: string, count: number, color: RgbTuple) => {
    ensureSpace(12);
    setColorFill(COLOR.SOFT_NAVY);
    setColorDraw(color);
    doc.setLineWidth(0.22);
    doc.roundedRect(M, y, CW, 6.4, 0.9, 0.9, 'FD');
    setColorFill(color);
    doc.rect(M, y, 2.2, 6.4, 'F');
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(8.1);
    setColorText(color);
    doc.text(sanitizePdfText(`${subtitle} (${count})`), M + 4.5, y + 4.4);
    y += 8.5;
  };

  renderSubheading(
    `${deptVocab.plural} con Fecha de ${deptVocab.singular} Asignada`,
    data.sections.installationsScheduled.length,
    COLOR.PETROL
  );
  if (data.sections.installationsScheduled.length === 0) {
    ensureSpace(9);
    doc.setFont(PDF_FONT, 'italic');
    doc.setFontSize(7.5);
    setColorText(COLOR.MID_GREY);
    doc.text(
      sanitizePdfText(`No hay ${deptVocab.lowerPlural} con fecha asignada.`),
      M + 2,
      y + 3.5
    );
    y += 7.5;
  } else {
    data.sections.installationsScheduled.forEach((t) =>
      drawTaskItemCard(t, COLOR.PETROL)
    );
    y += 2;
  }

  renderSubheading(
    `${deptVocab.plural} sin Fecha de ${deptVocab.singular} Asignada`,
    data.sections.installationsUnscheduled.length,
    COLOR.WARNING
  );
  if (data.sections.installationsUnscheduled.length === 0) {
    ensureSpace(9);
    doc.setFont(PDF_FONT, 'italic');
    doc.setFontSize(7.5);
    setColorText(COLOR.MID_GREY);
    doc.text(
      sanitizePdfText(`No hay ${deptVocab.lowerPlural} pendientes de asignar fecha.`),
      M + 2,
      y + 3.5
    );
    y += 7.5;
  } else {
    data.sections.installationsUnscheduled.forEach((t) =>
      drawTaskItemCard(t, COLOR.WARNING)
    );
    y += 2.5;
  }

  renderSectionList('Tareas Generales Abiertas', data.sections.tasks, COLOR.PLUM);

  // ─── 6. RESUMEN FINAL: TIEMPO MEDIO DE CIERRE SEGMENTADO POR TIPO ─────────
  addSectionTitle('Resumen de Tiempos Medios de Cierre por Tipo', COLOR.NAVY);

  const closureBoxH = 34;
  ensureSpace(closureBoxH + 6);

  setColorFill(COLOR.WHITE);
  setColorDraw(COLOR.BORDER);
  doc.setLineWidth(0.28);
  doc.roundedRect(M, y, CW, closureBoxH, 1.4, 1.4, 'FD');

  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(7.8);
  setColorText(COLOR.NAVY);
  doc.text(
    sanitizePdfText(
      data.scope === 'admin'
        ? `Media global del equipo: ${data.resolutionByType.globalFormatted}`
        : `Tu media global de cierre: ${data.resolutionByType.globalFormatted}`
    ),
    M + 4,
    y + 5.6
  );

  doc.setFont(PDF_FONT, 'normal');
  doc.setFontSize(7.2);
  setColorText(COLOR.MID_GREY);
  doc.text(
    sanitizePdfText(
      `Sobre ${data.resolutionByType.globalCount} parte(s) cerrado(s) con fecha`
    ),
    M + CW - 4,
    y + 5.6,
    { align: 'right' }
  );

  const maxAvg = Math.max(
    1,
    ...data.resolutionByType.orderedByType.map((s) => s.avgHours ?? 0)
  );
  const statCount = Math.max(1, data.resolutionByType.orderedByType.length);
  const statW = (CW - 8 - 3 * (statCount - 1)) / statCount;

  data.resolutionByType.orderedByType.forEach((stat, idx) => {
    const sx = M + 4 + idx * (statW + 3);
    const sy = y + 8.5;
    const typeColor = TYPE_COLORS[stat.taskType];

    setColorFill(COLOR.OFF_WHITE);
    setColorDraw(COLOR.BORDER);
    doc.setLineWidth(0.22);
    doc.roundedRect(sx, sy, statW, 22, 1, 1, 'FD');

    setColorFill(typeColor);
    doc.rect(sx, sy, statW, 1.6, 'F');

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(7);
    setColorText(COLOR.DARK_GREY);
    doc.text(sanitizePdfText(stat.label), sx + 2.5, sy + 5.6);

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(10.5);
    setColorText(COLOR.NAVY);
    doc.text(sanitizePdfText(stat.formatted), sx + 2.5, sy + 11.8);

    // Barra comparativa proporcional
    const barW = statW - 5;
    setColorFill(COLOR.BORDER);
    doc.roundedRect(sx + 2.5, sy + 14.2, barW, 2, 0.7, 0.7, 'F');
    if (stat.avgHours !== null && stat.avgHours > 0) {
      const fillW = Math.max(2, (stat.avgHours / maxAvg) * barW);
      setColorFill(typeColor);
      doc.roundedRect(sx + 2.5, sy + 14.2, fillW, 2, 0.7, 0.7, 'F');
    }

    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(6.5);
    setColorText(COLOR.MID_GREY);
    doc.text(
      sanitizePdfText(
        stat.count === 0
          ? 'Aún sin cierres'
          : stat.count === 1
          ? '1 cierre'
          : `${stat.count} cierres`
      ),
      sx + 2.5,
      sy + 19.8
    );
  });

  // ─── PIE CORPORATIVO EN TODAS LAS PÁGINAS ─────────────────────────────────
  const footerTitle =
    data.scope === 'admin'
      ? 'VistaSatPRO · Todas las Tareas Abiertas'
      : `VistaSatPRO · Mis Tareas Abiertas (${data.ownerName})`;

  drawUnifiedPdfFooter(doc, M, footerTitle);

  return doc.output('blob');
}

/**
 * Carga el logotipo corporativo, genera el PDF de cartera de partes abiertos y lanza su descarga.
 */
export async function downloadTasksPDF(input: TasksPdfInput): Promise<void> {
  const logoDataUrl =
    input.logoDataUrl !== undefined
      ? input.logoDataUrl
      : await urlToDataUrlSafe('/icons/icon-192.png');

  const blob = generateTasksPDF({ ...input, logoDataUrl });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = buildTasksPdfFilename(input);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}
