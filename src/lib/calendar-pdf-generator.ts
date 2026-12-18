import { jsPDF } from 'jspdf';
import {
  buildAgendaGroups,
  toLocalDateKey,
  type CalendarEvent,
  type CalendarPeriodKpis,
} from '@/lib/calendar-helpers';
import {
  deriveLegacyMerchandiseSummary,
  getEffectiveMerchandiseChecks,
  getMerchandiseDeliveryNotes,
} from '@/lib/merchandise-checks';
import { resolveDepartment, type AdminDepartmentScope } from '@/lib/departments';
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
import { normalizeOptionalTime } from '@/lib/task-dates';
import {
  getInstallationVocabulary,
  getTaskTypeShortLabel,
} from '@/lib/task-type-labels';
import {
  getTaskStatusLabel,
  resolveTaskType,
  TASK_PRIORITY_META,
  type TaskType,
} from '@/types/database';

export interface CalendarPlanPdfInput {
  periodTitle: string;
  periodSlug: string;
  categoryLabel: string;
  techLabel: string;
  generatedBy?: string;
  departmentScope?: AdminDepartmentScope;
  logoDataUrl?: string | null;
  events: CalendarEvent[];
  kpis: CalendarPeriodKpis;
  todayKey?: string;
  now?: Date;
}

const TYPE_COLOR: Record<TaskType, RgbTuple> = {
  installation: COLOR.PETROL,
  rma_incident: COLOR.NAVY,
  cxc_incident: COLOR.MAGENTA,
  project_incident: COLOR.WARNING,
  task: COLOR.PLUM,
};

function slugifyPart(val: string): string {
  return val
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 30);
}

/**
 * Construye el nombre de archivo PDF de la Hoja de Planificación.
 */
export function buildCalendarPdfFilename(
  periodSlug: string,
  techLabel?: string
): string {
  const safePeriod = slugifyPart(periodSlug || 'agenda') || 'agenda';
  const techSlug =
    techLabel && techLabel !== 'Todos los técnicos'
      ? `_${slugifyPart(techLabel)}`
      : '';
  return `VistaSatPRO_calendario_${safePeriod}${techSlug}.pdf`;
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
 * Genera el Blob PDF corporativo de la Hoja de Planificación Operativa
 * distinguiendo instalaciones con fecha cerrada y tareas con fecha sugerida.
 */
export function generateCalendarPlanPDF(input: CalendarPlanPdfInput): Blob {
  const now = input.now ?? new Date();
  const todayKey = input.todayKey || toLocalDateKey(now);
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

  // ─── CABECERA LIMPIA ESTILO SHOP.VISTALEGRE.COM ────────────────────────────
  drawShopTopBar(doc);

  let textLeft = M;
  if (input.logoDataUrl) {
    try {
      doc.addImage(input.logoDataUrl, 'PNG', M, 5.2, 13.5, 13.5);
      textLeft = M + 16.5;
    } catch {
      textLeft = M;
    }
  }

  drawBrandWordmark(doc, textLeft, 11.5, 16.5);

  doc.setFont(PDF_FONT, 'normal');
  doc.setFontSize(7.8);
  setColorText(COLOR.NAVY_DARK);
  doc.text('HOJA DE PLANIFICACIÓN OPERATIVA · CALENDARIO', textLeft, 16.5);

  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(8.2);
  setColorText(COLOR.NAVY_DARK);
  doc.text(sanitizePdfText(input.periodTitle), pageWidth - M, 10.5, {
    align: 'right',
  });

  doc.setFont(PDF_FONT, 'normal');
  doc.setFontSize(7.2);
  setColorText(COLOR.MID_GREY);
  doc.text(
    sanitizePdfText(
      [
        `Emitido: ${now.toLocaleString('es-ES')}`,
        input.generatedBy ? `Por: ${input.generatedBy}` : null,
      ]
        .filter(Boolean)
        .join(' · ')
    ),
    pageWidth - M,
    15.5,
    { align: 'right' }
  );

  // Franja contextual #F4F4F4 de filtros activos
  y = drawContextStrip(
    doc,
    19,
    M,
    `Vista: ${input.periodTitle}  |  Categoría: ${input.categoryLabel}  |  Técnico: ${input.techLabel}`
  ) + 4;

  // ─── TIRA DE 4 KPIs ────────────────────────────────────────────────────────
  const scope: AdminDepartmentScope = input.departmentScope || 'tech';
  const scopeVocab = getInstallationVocabulary(scope);
  const isProjectScope = scope === 'project';
  const kpiGap = 3;
  const kpiW = (CW - kpiGap * 3) / 4;
  const kpiH = 16;
  const kpiCards = [
    {
      label:
        scope === 'project'
          ? 'MONTAJES CERRADOS'
          : scope === 'all'
            ? 'INST./MONT. CERR.'
            : 'INST. CERRADAS',
      value: String(input.kpis.installationsInPeriod),
      sub: `Hoy: ${input.kpis.installationsToday}`,
      accent: COLOR.PETROL,
    },
    {
      label: 'FECHAS SUGERIDAS',
      value: String(input.kpis.suggestedInPeriod),
      sub: isProjectScope ? 'Tareas' : 'RMA / CXC / Tareas',
      accent: COLOR.NAVY,
    },
    {
      label: 'ATRASADAS',
      value: String(input.kpis.overdueCount),
      sub: 'Fecha pasada abierta',
      accent: input.kpis.overdueCount > 0 ? COLOR.DANGER : COLOR.SUCCESS,
    },
    {
      label: 'SIN PLANIFICAR',
      value: String(input.kpis.unscheduledTotal),
      sub: 'Pendientes de fecha',
      accent: COLOR.MAGENTA,
    },
  ];

  kpiCards.forEach((card, i) => {
    const cx = M + i * (kpiW + kpiGap);
    setColorFill(COLOR.OFF_WHITE);
    setColorDraw(COLOR.BORDER);
    doc.roundedRect(cx, y, kpiW, kpiH, 1.1, 1.1, 'FD');
    setColorFill(card.accent);
    doc.rect(cx, y, kpiW, 1.4, 'F');

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(6.3);
    setColorText(COLOR.MID_GREY);
    doc.text(card.label, cx + 2.5, y + 5.4);

    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(10.8);
    setColorText(card.accent);
    doc.text(card.value, cx + 2.5, y + 10.6);

    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(6.4);
    setColorText(COLOR.DARK_GREY);
    doc.text(sanitizePdfText(card.sub), cx + 2.5, y + 14.3);
  });

  y += kpiH + 6;

  const ensureSpace = (needed: number) => {
    if (y + needed <= MAX_Y) return;
    doc.addPage();
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(8.2);
    setColorText(COLOR.NAVY_DARK);
    doc.text(
      sanitizePdfText(`VistaSatPRO · Planificación Operativa (${input.periodTitle})`),
      M,
      8
    );
    setColorDraw(COLOR.BORDER);
    doc.setLineWidth(0.25);
    doc.line(M, 10.5, pageWidth - M, 10.5);
    setColorFill(COLOR.MAGENTA);
    doc.rect(M, 10, 18, 0.8, 'F');
    y = 16;
  };

  // ─── AGENDA CRONOLÓGICA AGRUPADA POR DÍA ───────────────────────────────────
  const groups = buildAgendaGroups(input.events, todayKey);

  if (groups.length === 0) {
    ensureSpace(18);
    setColorFill(COLOR.OFF_WHITE);
    setColorDraw(COLOR.BORDER);
    doc.roundedRect(M, y, CW, 14, 1.1, 1.1, 'FD');
    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(8.2);
    setColorText(COLOR.MID_GREY);
    doc.text(
      sanitizePdfText(
        `No hay ${scopeVocab.lowerPlural} con fecha cerrada ni tareas con fecha sugerida para los filtros actuales.`
      ),
      M + 4,
      y + 8.5
    );
  } else {
    for (const grp of groups) {
      ensureSpace(18);

      // Cabecera de grupo diario
      const hdrFill = grp.isOverdue
        ? COLOR.DANGER_BG
        : grp.isToday
        ? COLOR.SOFT_NAVY
        : COLOR.STRIP_BG;
      const hdrText = grp.isOverdue ? COLOR.DANGER : COLOR.NAVY_DARK;

      setColorFill(hdrFill);
      setColorDraw(COLOR.BORDER);
      doc.setLineWidth(0.25);
      doc.rect(M, y, CW, 7, 'FD');
      setColorFill(grp.isOverdue ? COLOR.DANGER : COLOR.MAGENTA);
      doc.rect(M, y, 2, 7, 'F');

      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(8);
      setColorText(hdrText);
      doc.text(sanitizePdfText(grp.label.toUpperCase()), M + 4.5, y + 4.8);

      doc.setFont(PDF_FONT, 'bold');
      doc.setFontSize(7.2);
      setColorText(COLOR.MID_GREY);
      doc.text(
        `${grp.events.length} parte${grp.events.length === 1 ? '' : 's'}`,
        M + CW - 3,
        y + 4.8,
        { align: 'right' }
      );
      y += 7;

      for (const ev of grp.events) {
        const t = ev.task;
        const tt = resolveTaskType(t);
        const isInstClosed = ev.kind === 'installation_closed';
        const isInstSuggested = ev.kind === 'installation_suggested';
        const isSla = ev.kind === 'sla_due';
        const dayCounter =
          ev.totalDays && ev.totalDays > 1 && ev.dayIndex
            ? ` · DIA ${ev.dayIndex}/${ev.totalDays}`
            : '';

        const subDetails: string[] = [];
        const loc = [t.site_city || t.customer?.city, t.site_address]
          .filter(Boolean)
          .join(' · ');
        const mainText = [t.equipment_ref, loc].filter(Boolean).join(' — ');
        if (mainText) subDetails.push(mainText);

        if (isInstClosed || isInstSuggested) {
          const checks = getEffectiveMerchandiseChecks(t);
          const merchSummary = deriveLegacyMerchandiseSummary(checks);
          const albaranes = getMerchandiseDeliveryNotes({ merchandise_checks: checks });
          subDetails.push(
            `Cotejo: ${merchSummary.label}${
              albaranes.length > 0 ? ` · Alb.: ${albaranes.join(', ')}` : ''
            }`
          );
        } else if (t.problem_desc?.trim()) {
          subDetails.push(t.problem_desc.trim().slice(0, 110));
        }

        const descString = subDetails.join(' | ');
        doc.setFont(PDF_FONT, 'normal');
        doc.setFontSize(7.1);
        const extraLines = descString
          ? (doc.splitTextToSize(sanitizePdfText(descString), CW - 10) as string[]).slice(
              0,
              2
            )
          : [];

        const rowH = 8 + extraLines.length * 3.6 + 1.4;
        ensureSpace(rowH + 1);

        const isCompleted = ev.isCompleted;
        setColorFill(isCompleted ? ([244, 251, 247] as RgbTuple) : COLOR.WHITE);
        setColorDraw(isCompleted ? COLOR.SUCCESS : COLOR.BORDER);
        doc.setLineWidth(0.2);
        doc.rect(M, y, CW, rowH, 'FD');

        // Acento lateral según tipo o estado completado
        setColorFill(
          isCompleted ? COLOR.SUCCESS : isSla ? COLOR.WARNING : TYPE_COLOR[tt]
        );
        doc.rect(M, y, 1.5, rowH, 'F');

        // Línea principal: Código + Tipo/Modalidad + Cliente + Técnico/Prioridad derecha
        doc.setFont(PDF_FONT, 'bold');
        doc.setFontSize(7.6);
        setColorText(isCompleted ? COLOR.SUCCESS : COLOR.NAVY_DARK);
        const evCodeTxt = sanitizePdfText(
          isCompleted ? `[OK] ${t.code}` : t.code
        );
        doc.text(evCodeTxt, M + 4, y + 4.8);
        const evCodeW = doc.getTextWidth(evCodeTxt);

        const taskDept = resolveDepartment(t.department);
        const taskVocab = getInstallationVocabulary(taskDept);
        const optTime =
          (isInstClosed || isInstSuggested)
            ? normalizeOptionalTime(t.scheduled_time) || normalizeOptionalTime(ev.timeLabel)
            : null;
        const timeTag = optTime ? ` · ${optTime}` : '';
        const kindTag = isCompleted
          ? `${
              isInstClosed || isInstSuggested
                ? taskVocab.singular.toUpperCase()
                : getTaskTypeShortLabel(tt, taskDept).toUpperCase()
            } · FINALIZADA${dayCounter}${timeTag}`
          : isInstClosed
          ? `${taskVocab.singular.toUpperCase()} · ${
              taskDept === 'project' ? 'CERRADO' : 'CERRADA'
            }${dayCounter}${timeTag}`
          : isInstSuggested
          ? `${taskVocab.short.toUpperCase()} · ${
              taskDept === 'project' ? 'SUGERIDO' : 'SUGERIDA'
            }${dayCounter}${timeTag}`
          : isSla
          ? 'FECHA LIMITE'
          : `${getTaskTypeShortLabel(tt, taskDept).toUpperCase()} · OBJETIVO`;

        doc.setFont(PDF_FONT, 'bold');
        doc.setFontSize(6);
        const tagW = doc.getTextWidth(sanitizePdfText(kindTag)) + 4;
        const tagX = Math.max(M + 28, M + 4 + evCodeW + 2.5);
        if (isCompleted) {
          setColorFill(COLOR.SUCCESS_BG);
          setColorDraw(COLOR.SUCCESS);
          doc.roundedRect(tagX, y + 1.6, tagW, 4.4, 0.8, 0.8, 'FD');
          setColorText(COLOR.SUCCESS);
        } else if (isInstClosed) {
          setColorFill(COLOR.PETROL);
          doc.roundedRect(tagX, y + 1.6, tagW, 4.4, 0.8, 0.8, 'F');
          setColorText(COLOR.WHITE);
        } else {
          setColorFill(COLOR.OFF_WHITE);
          setColorDraw(isSla ? COLOR.WARNING : TYPE_COLOR[tt]);
          doc.roundedRect(tagX, y + 1.6, tagW, 4.4, 0.8, 0.8, 'FD');
          setColorText(isSla ? COLOR.WARNING : TYPE_COLOR[tt]);
        }
        doc.text(sanitizePdfText(kindTag), tagX + 2, y + 4.6);

        const custX = tagX + tagW + 2.5;
        doc.setFont(PDF_FONT, 'bold');
        doc.setFontSize(7.5);
        setColorText(COLOR.CHARCOAL);
        doc.text(
          sanitizePdfText(t.customer?.name || 'Cliente').slice(0, 30),
          custX,
          y + 4.8
        );

        const rightInfo = `${t.assignee?.full_name || 'Sin asignar'} · ${
          TASK_PRIORITY_META[t.priority].label
        } · ${getTaskStatusLabel(t.status)}`;
        doc.setFont(PDF_FONT, 'normal');
        doc.setFontSize(6.6);
        setColorText(COLOR.MID_GREY);
        doc.text(sanitizePdfText(rightInfo), M + CW - 3, y + 4.8, {
          align: 'right',
        });

        if (extraLines.length > 0) {
          doc.setFont(PDF_FONT, 'normal');
          doc.setFontSize(7);
          setColorText(COLOR.DARK_GREY);
          doc.text(extraLines, M + 4, y + 8.6);
        }

        y += rowH;
      }

      y += 4;
    }
  }

  // ─── PIE CORPORATIVO PAGINADO ──────────────────────────────────────────────
  drawUnifiedPdfFooter(
    doc,
    M,
    `VistaSatPRO · Calendario Operativo (${input.periodTitle})`
  );

  return doc.output('blob');
}

/**
 * Descarga en navegador el PDF corporativo de la Hoja de Planificación Operativa.
 */
export async function downloadCalendarPlanPDF(
  input: CalendarPlanPdfInput
): Promise<void> {
  const logoDataUrl =
    input.logoDataUrl !== undefined
      ? input.logoDataUrl
      : await urlToDataUrlSafe('/icons/icon-192.png');

  const blob = generateCalendarPlanPDF({ ...input, logoDataUrl });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = buildCalendarPdfFilename(input.periodSlug, input.techLabel);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
