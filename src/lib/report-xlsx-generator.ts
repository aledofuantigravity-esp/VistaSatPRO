import { resolveDepartment } from '@/lib/departments';
import { getEffectiveInstallationScheduledDates } from '@/lib/installation-dates';
import { getEffectiveInstallationProducts } from '@/lib/installation-products';
import { getMerchandiseDeliveryNotes } from '@/lib/merchandise-checks';
import {
  formatIsoDateEs,
  type ExtendedReportAnalytics,
} from '@/lib/report-analytics-extended';
import type { ReportFiltersSummary } from '@/lib/report-analytics';
import { getSlaStatus } from '@/lib/sla';
import { calculateBusinessHours } from '@/lib/task-dates';
import { getTaskTypeShortLabel } from '@/lib/task-type-labels';
import { downloadXlsxWorkbook, buildXlsxBlob, type XlsxSheet } from '@/lib/xlsx-export';
import {
  EQUIPMENT_STATUS_META,
  getTaskStatusLabel,
  resolveTaskType,
  TASK_PRIORITY_META,
  type AdminDepartmentScope,
  type Task,
} from '@/types/database';

export interface ReportXlsxInput {
  analytics: ExtendedReportAnalytics;
  tasks: Task[];
  filters: ReportFiltersSummary;
  departmentScope: AdminDepartmentScope;
  generatedBy?: string;
}

/**
 * Construye las 7 pestañas completas del Libro Excel Operativo SAT (.xlsx).
 */
export function buildReportXlsxSheets(input: ReportXlsxInput): XlsxSheet[] {
  const { analytics, tasks, filters } = input;
  const { base, comparison } = analytics;

  const periodLabel =
    filters.dateFrom || filters.dateTo
      ? `${filters.dateFrom ? formatIsoDateEs(filters.dateFrom) : 'Inicio'} a ${
          filters.dateTo ? formatIsoDateEs(filters.dateTo) : 'Hoy'
        }`
      : 'Todo el histórico';

  // 1. Resumen Ejecutivo
  const summaryRows: Array<Array<string | number | null>> = [
    ['Ámbito / Departamento', input.departmentScope.toUpperCase(), null, periodLabel],
    ['Generado por', input.generatedBy || 'Sistema', null, new Date().toLocaleString('es-ES')],
    [
      'Filtros aplicados',
      `Tipo: ${filters.typeLabel || 'Todos'} | Técnico: ${filters.technicianName || 'Todos'} | Cliente: ${filters.customerName || 'Todos'} | Estado: ${filters.statusLabel || 'Todos'}`,
      null,
      comparison.previousRangeLabel
        ? `Comparado vs: ${comparison.previousRangeLabel}`
        : 'Sin periodo comparativo',
    ],
    ['', '', null, ''],
    ['Total Partes Filtrados', base.kpis.total, comparison.total.deltaPct, 'partes'],
    ['Partes Completados', base.kpis.completed, comparison.completed.deltaPct, 'partes'],
    ['Partes Abiertos', base.kpis.open, null, `Urgentes/Altos: ${base.kpis.urgentHighOpenCount}`],
    ['Tasa de Cierre (%)', base.kpis.closeRate, comparison.closeRate.deltaPct, '%'],
    [
      'Tiempo Medio Resolución (laborable)',
      base.kpis.avgHoursFormatted,
      comparison.avgHours.deltaPct,
      `${base.kpis.closedWithDurationCount} cierres medidos`,
    ],
    [
      'Cumplimiento SLA (%)',
      base.kpis.slaCompliancePct ?? null,
      comparison.slaCompliancePct.deltaPct,
      `${base.kpis.slaOverdueCount} vencido(s) de ${base.kpis.slaTrackedCount} con plazo`,
    ],
    [
      'Coste Estimado Repuestos (EUR)',
      analytics.partsCost.totalEstimatedCost,
      comparison.estimatedCost.deltaPct,
      `${analytics.partsCost.totalUnits} unidades consumidas`,
    ],
    ['', '', null, ''],
    ['HALLAZGOS CLAVE', '', null, ''],
    ...analytics.executiveNarrative.map((line, i) => [`#${i + 1}`, line, null, '']),
    ['', '', null, ''],
    ['ANTIGÜEDAD DEL BACKLOG ABIERTO', 'Partes abiertos', '% sobre abiertos', ''],
    ...analytics.backlogAging.map((b) => [b.label, b.count, b.pct, '']),
  ];

  const sheetSummary: XlsxSheet = {
    name: 'Resumen Ejecutivo',
    columns: [
      { header: 'Indicador / Sección', width: 34, format: 'text' },
      { header: 'Valor actual', width: 52, format: 'text' },
      { header: 'Variación Δ %', width: 15, format: 'percent' },
      { header: 'Observaciones / Contexto', width: 36, format: 'text' },
    ],
    rows: summaryRows,
  };

  // 2. Partes Detallados
  const sheetTasks: XlsxSheet = {
    name: 'Partes Detallados',
    columns: [
      { header: 'Código', width: 15 },
      { header: 'Dpto.', width: 10 },
      { header: 'Tipo', width: 16 },
      { header: 'Cliente', width: 28 },
      { header: 'CIF / NIF', width: 14 },
      { header: 'Ciudad', width: 16 },
      { header: 'Equipo / Modelo', width: 24 },
      { header: 'Nº Serie', width: 16 },
      { header: 'Prioridad', width: 12 },
      { header: 'Estado', width: 14 },
      { header: 'SLA', width: 16 },
      { header: 'Técnico', width: 20 },
      { header: 'Creado por', width: 20 },
      { header: 'Fecha apertura', width: 15 },
      { header: 'Fecha cierre', width: 15 },
      { header: 'Fecha acordada', width: 18 },
      { header: 'Fecha límite', width: 15 },
      { header: 'Horas laborables', width: 16, format: 'number' },
      { header: 'Albarán CRM / Cotejo', width: 22 },
      { header: 'Repuestos (ud.)', width: 15, format: 'number' },
      { header: 'Firmante', width: 18 },
      { header: 'Descripción / Avería', width: 42 },
      { header: 'Resolución técnica', width: 42 },
    ],
    rows: tasks.map((t) => {
      const dept = resolveDepartment(t.department);
      const tt = resolveTaskType(t);
      const sla = getSlaStatus(t);
      const bizHours =
        t.completed_at ? calculateBusinessHours(t.created_at, t.completed_at) : null;
      const sched = getEffectiveInstallationScheduledDates(t);
      const albaranes = getMerchandiseDeliveryNotes(t);
      const matQty = (t.materials_used || []).reduce(
        (s, m) => s + Math.max(0, Number(m.qty || 0)),
        0
      );
      return [
        t.code,
        dept === 'project' ? 'Project' : 'Tech',
        getTaskTypeShortLabel(tt, dept),
        t.customer?.name || 'Sin cliente',
        t.customer?.tax_id || '',
        t.site_city || t.customer?.city || '',
        t.equipment_ref || '',
        t.equipment_sn || '',
        TASK_PRIORITY_META[t.priority].label,
        getTaskStatusLabel(t.status),
        sla?.shortLabel || '',
        t.assignee?.full_name || 'Sin asignar',
        t.creator?.full_name || '',
        t.created_at.slice(0, 10),
        t.completed_at ? t.completed_at.slice(0, 10) : '',
        sched.join(', '),
        t.due_date ? t.due_date.slice(0, 10) : '',
        bizHours !== null ? Math.round(bizHours * 10) / 10 : null,
        [t.crm_delivery_note, ...albaranes].filter(Boolean).join(' · '),
        matQty,
        t.signer_name || '',
        t.problem_desc || '',
        t.resolution || t.resolution_notes || '',
      ];
    }),
  };

  // 3. Rendimiento Técnicos
  const sheetTechs: XlsxSheet = {
    name: 'Rendimiento Tecnicos',
    columns: [
      { header: 'Técnico', width: 26 },
      { header: 'Rol / Dpto.', width: 20 },
      { header: 'Total Partes', width: 13, format: 'number' },
      { header: 'Abiertos', width: 12, format: 'number' },
      { header: 'Completados', width: 13, format: 'number' },
      { header: 'Tasa Cierre %', width: 14, format: 'percent' },
      { header: 'Tiempo Medio', width: 15 },
      { header: 'SLA %', width: 12, format: 'percent' },
      { header: 'Estancados (>7d)', width: 16, format: 'number' },
      { header: 'Clientes atendidos', width: 18, format: 'number' },
      { header: 'Instalaciones', width: 14, format: 'number' },
      { header: 'RMA', width: 10, format: 'number' },
      { header: 'CXC', width: 10, format: 'number' },
      { header: 'Incidencias', width: 12, format: 'number' },
      { header: 'Tareas', width: 10, format: 'number' },
      { header: 'Coste Repuestos (€)', width: 18, format: 'currency' },
    ],
    rows: analytics.extendedTechs.map((row) => [
      row.name,
      row.roleLabel,
      row.total,
      row.open,
      row.completed,
      row.rate,
      row.avgHours,
      row.slaCompliancePct,
      row.staleOpenCount,
      row.uniqueCustomers,
      row.byTypeCount.installation,
      row.byTypeCount.rma_incident,
      row.byTypeCount.cxc_incident,
      row.byTypeCount.project_incident,
      row.byTypeCount.task,
      row.estimatedPartsCost,
    ]),
  };

  // 4. Resumen Clientes
  const sheetCustomers: XlsxSheet = {
    name: 'Resumen Clientes',
    columns: [
      { header: 'Cliente', width: 32 },
      { header: 'CIF / NIF', width: 14 },
      { header: 'Ciudad', width: 18 },
      { header: 'Total Partes', width: 13, format: 'number' },
      { header: 'Abiertos', width: 12, format: 'number' },
      { header: 'Completados', width: 13, format: 'number' },
      { header: '% Volumen', width: 12, format: 'percent' },
      { header: 'Críticos Abiertos', width: 16, format: 'number' },
      { header: 'Máq. en Parque', width: 15, format: 'number' },
      { header: 'Instalaciones', width: 14, format: 'number' },
      { header: 'RMA', width: 10, format: 'number' },
      { header: 'CXC', width: 10, format: 'number' },
      { header: 'Incidencias', width: 12, format: 'number' },
      { header: 'Tareas', width: 10, format: 'number' },
      { header: 'Coste Repuestos (€)', width: 18, format: 'currency' },
    ],
    rows: analytics.extendedCustomers.map((row) => [
      row.name,
      row.taxId || '',
      row.city || '',
      row.total,
      row.open,
      row.completed,
      row.pct,
      row.criticalOpenCount,
      row.parkMachinesCount,
      row.byTypeCount.installation,
      row.byTypeCount.rma_incident,
      row.byTypeCount.cxc_incident,
      row.byTypeCount.project_incident,
      row.byTypeCount.task,
      row.estimatedPartsCost,
    ]),
  };

  // 5. Repuestos y Costes
  const sheetParts: XlsxSheet = {
    name: 'Repuestos y Costes',
    columns: [
      { header: 'Producto / Repuesto', width: 36 },
      { header: 'Referencia', width: 18 },
      { header: 'Partes usados', width: 14, format: 'number' },
      { header: 'Unidades', width: 12, format: 'number' },
      { header: 'Coste Unitario (€)', width: 18, format: 'currency' },
      { header: 'Coste Total Est. (€)', width: 18, format: 'currency' },
      { header: 'Estado tarifa', width: 22 },
    ],
    rows: base.consumedParts.map((p) => [
      p.name,
      p.ref || '',
      p.taskCount,
      p.qty,
      p.unitCost,
      p.estimatedCost,
      p.unitCost !== null ? 'Con tarifa orientativa' : 'Sin tarifa en catálogo',
    ]),
  };

  // 6. Instalaciones y Productos
  const instProductsRows: Array<Array<string | number | null>> = [];
  for (const t of tasks) {
    if (resolveTaskType(t) !== 'installation') continue;
    const sched = getEffectiveInstallationScheduledDates(t);
    const prods = getEffectiveInstallationProducts(t);
    const albaranes = getMerchandiseDeliveryNotes(t);
    if (prods.length === 0) {
      instProductsRows.push([
        t.code,
        t.customer?.name || 'Sin cliente',
        getTaskStatusLabel(t.status),
        sched.join(', '),
        t.completed_at ? t.completed_at.slice(0, 10) : '',
        '(Sin desglose de productos)',
        0,
        '',
        albaranes.join(', '),
      ]);
    } else {
      for (const p of prods) {
        instProductsRows.push([
          t.code,
          t.customer?.name || 'Sin cliente',
          getTaskStatusLabel(t.status),
          sched.join(', '),
          t.completed_at ? t.completed_at.slice(0, 10) : '',
          p.name,
          p.qty,
          p.serial_number || '',
          albaranes.join(', '),
        ]);
      }
    }
  }

  const sheetInstallations: XlsxSheet = {
    name: 'Instalaciones y Productos',
    columns: [
      { header: 'Código Parte', width: 15 },
      { header: 'Cliente', width: 28 },
      { header: 'Estado', width: 14 },
      { header: 'Fechas acordadas', width: 20 },
      { header: 'Fecha cierre', width: 14 },
      { header: 'Producto / Equipo instalado', width: 36 },
      { header: 'Cantidad', width: 12, format: 'number' },
      { header: 'Nº de Serie', width: 20 },
      { header: 'Albaranes cotejados', width: 24 },
    ],
    rows: instProductsRows,
  };

  // 7. Parque CXC y Equipos
  const sheetEquipments: XlsxSheet = {
    name: 'Parque CXC y Equipos',
    columns: [
      { header: 'Nº de Serie', width: 18 },
      { header: 'Modelo', width: 28 },
      { header: 'Cliente', width: 28 },
      { header: 'Estado', width: 14 },
      { header: 'Incidencias', width: 12, format: 'number' },
      { header: 'Abiertas', width: 10, format: 'number' },
      { header: 'Cerradas', width: 10, format: 'number' },
      { header: 'Reincidente (>=3)', width: 16 },
      { header: 'Últ. Contador B/N', width: 16, format: 'number' },
      { header: 'Últ. Contador Color', width: 18, format: 'number' },
      { header: 'Copias B/N periodo', width: 18, format: 'number' },
      { header: 'Copias Color periodo', width: 20, format: 'number' },
      { header: 'Coste Repuestos (€)', width: 18, format: 'currency' },
    ],
    rows: analytics.equipmentRows.map((eq) => [
      eq.serialNumber,
      eq.model,
      eq.customerName,
      eq.status === 'external'
        ? 'Máquina externa'
        : EQUIPMENT_STATUS_META[eq.status]?.label || eq.status,
      eq.incidentsCount,
      eq.openCount,
      eq.closedCount,
      eq.isProblematic ? 'Sí (Reincidente)' : 'No',
      eq.latestMeterBw,
      eq.latestMeterColor,
      eq.copiesBwDelta,
      eq.copiesColorDelta,
      eq.estimatedPartsCost,
    ]),
  };

  return [
    sheetSummary,
    sheetTasks,
    sheetTechs,
    sheetCustomers,
    sheetParts,
    sheetInstallations,
    sheetEquipments,
  ];
}

export function buildReportXlsxFilename(filters: ReportFiltersSummary): string {
  const datePart = new Date().toISOString().slice(0, 10);
  if (filters.isSingleCustomer && filters.customerName) {
    const slug = filters.customerName
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 26);
    return `VistaSatPRO_libro_informe_${slug}_${datePart}.xlsx`;
  }
  return `VistaSatPRO_libro_informe_${datePart}.xlsx`;
}

export function generateReportXlsxBlob(input: ReportXlsxInput): Blob {
  return buildXlsxBlob(buildReportXlsxSheets(input));
}

export function downloadReportXlsx(input: ReportXlsxInput): void {
  downloadXlsxWorkbook(
    buildReportXlsxFilename(input.filters),
    buildReportXlsxSheets(input)
  );
}
