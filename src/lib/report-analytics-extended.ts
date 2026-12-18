import { computeReportAnalytics, type ReportAnalytics, type ReportFiltersSummary, type ReportPdfVariant } from '@/lib/report-analytics';
import { getUserRoleDisplayLabel, resolveDepartment } from '@/lib/departments';
import { formatDurationHours, isOpenTask } from '@/lib/dashboard-helpers';
import { normalizeSerialNumber } from '@/lib/equipment-history';
import { getEffectiveInstallationScheduledDates } from '@/lib/installation-dates';
import { getEffectiveInstallationProducts } from '@/lib/installation-products';
import { getSlaStatus } from '@/lib/sla';
import { calculateBusinessHours } from '@/lib/task-dates';
import {
  getInstallationVocabulary,
  getVisibleTaskTypesForScope,
} from '@/lib/task-type-labels';
import {
  normalizeTaskStatus,
  resolveTaskType,
  type AdminDepartmentScope,
  type Customer,
  type Department,
  type Equipment,
  type EquipmentStatus,
  type PartCatalogItem,
  type Profile,
  type Task,
  type TaskType,
} from '@/types/database';

export type ReportPeriodPreset =
  | '7d'
  | 'this_month'
  | 'prev_month'
  | 'this_quarter'
  | 'this_year'
  | 'all'
  | 'custom';

export interface ReportMetricDelta {
  current: number | null;
  previous: number | null;
  delta: number | null;
  deltaPct: number | null;
  trend: 'up' | 'down' | 'flat' | 'none';
  isPositive: boolean | null;
}

export interface ReportPeriodComparison {
  hasPreviousPeriod: boolean;
  previousRangeLabel: string | null;
  total: ReportMetricDelta;
  completed: ReportMetricDelta;
  closeRate: ReportMetricDelta;
  avgHours: ReportMetricDelta;
  slaCompliancePct: ReportMetricDelta;
  estimatedCost: ReportMetricDelta;
}

export interface BacklogAgingBucket {
  id: '0_2d' | '3_7d' | '8_15d' | 'over_15d';
  label: string;
  count: number;
  pct: number;
  taskIds: string[];
}

export interface DepartmentComparisonRow {
  department: Department;
  label: string;
  total: number;
  open: number;
  completed: number;
  closeRate: number;
  avgHoursFormatted: string;
  slaCompliancePct: number | null;
  estimatedCost: number;
  taskIds: string[];
}

export interface EquipmentReportRow {
  serialNumber: string;
  normalizedSerial: string;
  model: string;
  customerName: string;
  status: EquipmentStatus | 'external';
  incidentsCount: number;
  openCount: number;
  closedCount: number;
  estimatedPartsCost: number;
  latestMeterBw: number | null;
  latestMeterColor: number | null;
  copiesBwDelta: number | null;
  copiesColorDelta: number | null;
  isProblematic: boolean;
  taskIds: string[];
}

export interface InstallationProductDetailRow {
  name: string;
  qty: number;
  taskCount: number;
  serialNumbers: string[];
  taskIds: string[];
}

export interface InstallationComplianceDetail {
  total: number;
  open: number;
  completed: number;
  scheduled: number;
  unscheduled: number;
  onTimeCompleted: number;
  lateCompleted: number;
  onTimePct: number | null;
  merchandiseCheckedPct: number;
  physicalOrderPct: number;
  products: InstallationProductDetailRow[];
}

export interface PartsCostBreakdown {
  totalEstimatedCost: number;
  totalUnits: number;
  pricedItemsCount: number;
  unpricedItemsCount: number;
  unpricedParts: Array<{ name: string; ref?: string; qty: number; taskCount: number }>;
  byCategory: Array<{ category: string; qty: number; estimatedCost: number; taskCount: number }>;
  byCustomer: Array<{
    customerId: string;
    customerName: string;
    estimatedCost: number;
    qty: number;
    taskIds: string[];
  }>;
  byEquipment: Array<{
    serialNumber: string;
    model: string;
    customerName: string;
    estimatedCost: number;
    qty: number;
    taskIds: string[];
  }>;
}

export interface ExtendedTechRow {
  id: string;
  name: string;
  roleLabel: string;
  total: number;
  open: number;
  completed: number;
  rate: number;
  avgHours: string;
  avgHoursNum: number | null;
  slaTracked: number;
  slaCompliancePct: number | null;
  staleOpenCount: number;
  byTypeCount: Record<TaskType, number>;
  uniqueCustomers: number;
  estimatedPartsCost: number;
  taskIds: string[];
}

export interface ExtendedCustomerRow {
  id: string;
  name: string;
  taxId: string | null;
  city: string | null;
  total: number;
  open: number;
  completed: number;
  pct: number;
  byTypeCount: Record<TaskType, number>;
  estimatedPartsCost: number;
  parkMachinesCount: number;
  criticalOpenCount: number;
  taskIds: string[];
}

export interface ExtendedReportAnalytics {
  base: ReportAnalytics;
  comparison: ReportPeriodComparison;
  backlogAging: BacklogAgingBucket[];
  departmentComparison: DepartmentComparisonRow[];
  equipmentRows: EquipmentReportRow[];
  problematicEquipments: EquipmentReportRow[];
  installationCompliance: InstallationComplianceDetail;
  partsCost: PartsCostBreakdown;
  extendedTechs: ExtendedTechRow[];
  extendedCustomers: ExtendedCustomerRow[];
  executiveNarrative: string[];
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toIsoDateOnly(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function formatIsoDateEs(dateStr: string): string {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  const [y, m, d] = dateStr.split('-');
  return `${d}/${m}/${y}`;
}

/**
 * Calcula las fechas YYYY-MM-DD para los atajos rápidos de periodo.
 */
export function computePeriodPresetRange(
  preset: Exclude<ReportPeriodPreset, 'custom'>,
  now: Date = new Date()
): { dateFrom: string; dateTo: string; label: string } {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayIso = toIsoDateOnly(today);

  switch (preset) {
    case '7d': {
      const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6);
      return { dateFrom: toIsoDateOnly(start), dateTo: todayIso, label: 'Últimos 7 días' };
    }
    case 'this_month': {
      const start = new Date(today.getFullYear(), today.getMonth(), 1);
      return { dateFrom: toIsoDateOnly(start), dateTo: todayIso, label: 'Este mes' };
    }
    case 'prev_month': {
      const start = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      const end = new Date(today.getFullYear(), today.getMonth(), 0);
      return { dateFrom: toIsoDateOnly(start), dateTo: toIsoDateOnly(end), label: 'Mes pasado' };
    }
    case 'this_quarter': {
      const qStartMonth = Math.floor(today.getMonth() / 3) * 3;
      const start = new Date(today.getFullYear(), qStartMonth, 1);
      return { dateFrom: toIsoDateOnly(start), dateTo: todayIso, label: 'Este trimestre' };
    }
    case 'this_year': {
      const start = new Date(today.getFullYear(), 0, 1);
      return { dateFrom: toIsoDateOnly(start), dateTo: todayIso, label: 'Este año' };
    }
    case 'all':
    default:
      return { dateFrom: '', dateTo: '', label: 'Todo el histórico' };
  }
}

/**
 * Calcula automáticamente el periodo equivalente inmediatamente anterior para comparativas Δ %.
 */
export function computePreviousPeriodRange(
  dateFrom?: string,
  dateTo?: string,
  now: Date = new Date()
): { prevFrom: string; prevTo: string; label: string } | null {
  if (!dateFrom && !dateTo) return null;
  const endStr = dateTo || toIsoDateOnly(now);
  if (!dateFrom) return null;

  const start = new Date(`${dateFrom}T12:00:00`);
  const end = new Date(`${endStr}T12:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    return null;
  }

  // Si es mes calendario exacto (del día 1 al último día del mismo mes), comparar con mes anterior completo
  const lastDayOfStartMonth = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
  if (
    start.getDate() === 1 &&
    start.getFullYear() === end.getFullYear() &&
    start.getMonth() === end.getMonth() &&
    end.getDate() === lastDayOfStartMonth
  ) {
    const prevStart = new Date(start.getFullYear(), start.getMonth() - 1, 1);
    const prevEnd = new Date(start.getFullYear(), start.getMonth(), 0);
    const prevFrom = toIsoDateOnly(prevStart);
    const prevTo = toIsoDateOnly(prevEnd);
    return {
      prevFrom,
      prevTo,
      label: `${formatIsoDateEs(prevFrom)} - ${formatIsoDateEs(prevTo)}`,
    };
  }

  const spanDays = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
  const prevEnd = new Date(start.getFullYear(), start.getMonth(), start.getDate() - 1);
  const prevStart = new Date(prevEnd.getFullYear(), prevEnd.getMonth(), prevEnd.getDate() - (spanDays - 1));
  const prevFrom = toIsoDateOnly(prevStart);
  const prevTo = toIsoDateOnly(prevEnd);
  return {
    prevFrom,
    prevTo,
    label: `${formatIsoDateEs(prevFrom)} - ${formatIsoDateEs(prevTo)}`,
  };
}

function buildDelta(
  current: number | null,
  previous: number | null,
  higherIsBetter: boolean | null
): ReportMetricDelta {
  if (current === null || previous === null) {
    return {
      current,
      previous,
      delta: null,
      deltaPct: null,
      trend: 'none',
      isPositive: null,
    };
  }
  const delta = Math.round((current - previous) * 100) / 100;
  const deltaPct =
    previous !== 0
      ? Math.round(((current - previous) / Math.abs(previous)) * 100)
      : current > 0
      ? 100
      : 0;
  const trend: 'up' | 'down' | 'flat' =
    delta > 0.001 ? 'up' : delta < -0.001 ? 'down' : 'flat';
  const isPositive =
    higherIsBetter === null || trend === 'flat'
      ? null
      : higherIsBetter
      ? trend === 'up'
      : trend === 'down';

  return { current, previous, delta, deltaPct, trend, isPositive };
}

function buildCatalogLookup(partsCatalog: PartCatalogItem[]) {
  const byRef = new Map<string, PartCatalogItem>();
  const byName = new Map<string, PartCatalogItem>();
  for (const item of partsCatalog) {
    if (item.ref?.trim()) byRef.set(item.ref.trim().toLowerCase(), item);
    if (item.name?.trim()) byName.set(item.name.trim().toLowerCase(), item);
  }
  return {
    find(name: string, ref?: string | null): PartCatalogItem | undefined {
      if (ref?.trim()) {
        const hit = byRef.get(ref.trim().toLowerCase());
        if (hit) return hit;
      }
      return byName.get(name.trim().toLowerCase());
    },
  };
}

function computeTaskMaterialsCost(
  task: Task,
  catalogLookup: ReturnType<typeof buildCatalogLookup>
): number {
  let sum = 0;
  for (const m of task.materials_used || []) {
    const qty = Math.max(0, Number(m.qty || 0));
    if (qty <= 0) continue;
    const cat = catalogLookup.find(m.name || '', m.ref);
    if (cat && typeof cat.unit_cost === 'number' && cat.unit_cost >= 0) {
      sum += cat.unit_cost * qty;
    }
  }
  return Math.round(sum * 100) / 100;
}

function computeAvgBusinessHoursNumber(tasks: Task[]): number | null {
  const list: number[] = [];
  for (const t of tasks) {
    if (normalizeTaskStatus(t.status) === 'completed' && t.completed_at) {
      const h = calculateBusinessHours(t.created_at, t.completed_at);
      if (h !== null) list.push(h);
    }
  }
  if (list.length === 0) return null;
  return list.reduce((a, b) => a + b, 0) / list.length;
}

/**
 * Calcula analítica avanzada para Informes interactivos, Libro Excel y Estudio PDF.
 */
export function computeExtendedReportAnalytics(params: {
  tasks: Task[];
  previousPeriodTasks?: Task[];
  partsCatalog?: PartCatalogItem[];
  profiles?: Profile[];
  customers?: Customer[];
  equipments?: Equipment[];
  filters: ReportFiltersSummary;
  departmentScope?: AdminDepartmentScope;
  variant?: ReportPdfVariant;
  now?: Date;
}): ExtendedReportAnalytics {
  const now = params.now ?? new Date();
  const departmentScope = params.departmentScope ?? 'all';
  const variant = params.variant ?? 'internal';
  const partsCatalog = params.partsCatalog ?? [];
  const profiles = params.profiles ?? [];
  const customers = params.customers ?? [];
  const equipments = params.equipments ?? [];
  const tasks = params.tasks;
  const prevTasks = params.previousPeriodTasks;

  const base = computeReportAnalytics({
    tasks,
    partsCatalog,
    profiles,
    filters: params.filters,
    departmentScope,
    variant,
  });

  const catalogLookup = buildCatalogLookup(partsCatalog);

  // 1. Comparativa frente al periodo anterior equivalente
  const prevRange = computePreviousPeriodRange(
    params.filters.dateFrom,
    params.filters.dateTo,
    now
  );
  const currentAvgHoursNum = computeAvgBusinessHoursNumber(tasks);
  let comparison: ReportPeriodComparison;

  if (prevRange && prevTasks) {
    const prevBase = computeReportAnalytics({
      tasks: prevTasks,
      partsCatalog,
      profiles,
      filters: {
        ...params.filters,
        dateFrom: prevRange.prevFrom,
        dateTo: prevRange.prevTo,
      },
      departmentScope,
      variant,
    });
    const prevAvgHoursNum = computeAvgBusinessHoursNumber(prevTasks);
    comparison = {
      hasPreviousPeriod: true,
      previousRangeLabel: prevRange.label,
      total: buildDelta(base.kpis.total, prevBase.kpis.total, null),
      completed: buildDelta(base.kpis.completed, prevBase.kpis.completed, true),
      closeRate: buildDelta(base.kpis.closeRate, prevBase.kpis.closeRate, true),
      avgHours: buildDelta(
        currentAvgHoursNum !== null ? Math.round(currentAvgHoursNum * 10) / 10 : null,
        prevAvgHoursNum !== null ? Math.round(prevAvgHoursNum * 10) / 10 : null,
        false
      ),
      slaCompliancePct: buildDelta(
        base.kpis.slaCompliancePct,
        prevBase.kpis.slaCompliancePct,
        true
      ),
      estimatedCost: buildDelta(
        base.kpis.totalEstimatedPartsCost,
        prevBase.kpis.totalEstimatedPartsCost,
        false
      ),
    };
  } else {
    comparison = {
      hasPreviousPeriod: false,
      previousRangeLabel: null,
      total: buildDelta(base.kpis.total, null, null),
      completed: buildDelta(base.kpis.completed, null, true),
      closeRate: buildDelta(base.kpis.closeRate, null, true),
      avgHours: buildDelta(
        currentAvgHoursNum !== null ? Math.round(currentAvgHoursNum * 10) / 10 : null,
        null,
        false
      ),
      slaCompliancePct: buildDelta(base.kpis.slaCompliancePct, null, true),
      estimatedCost: buildDelta(base.kpis.totalEstimatedPartsCost, null, false),
    };
  }

  // 2. Antigüedad del backlog abierto
  const openTasks = tasks.filter((t) => isOpenTask(t));
  const agingMap: Record<BacklogAgingBucket['id'], string[]> = {
    '0_2d': [],
    '3_7d': [],
    '8_15d': [],
    over_15d: [],
  };
  for (const t of openTasks) {
    const createdMs = Date.parse(t.created_at);
    const ageDays = Number.isFinite(createdMs)
      ? Math.max(0, Math.floor((now.getTime() - createdMs) / 86_400_000))
      : 0;
    if (ageDays <= 2) agingMap['0_2d'].push(t.id);
    else if (ageDays <= 7) agingMap['3_7d'].push(t.id);
    else if (ageDays <= 15) agingMap['8_15d'].push(t.id);
    else agingMap.over_15d.push(t.id);
  }
  const openDenom = openTasks.length;
  const backlogAging: BacklogAgingBucket[] = [
    {
      id: '0_2d',
      label: '0–2 días',
      count: agingMap['0_2d'].length,
      pct: openDenom > 0 ? Math.round((agingMap['0_2d'].length / openDenom) * 100) : 0,
      taskIds: agingMap['0_2d'],
    },
    {
      id: '3_7d',
      label: '3–7 días',
      count: agingMap['3_7d'].length,
      pct: openDenom > 0 ? Math.round((agingMap['3_7d'].length / openDenom) * 100) : 0,
      taskIds: agingMap['3_7d'],
    },
    {
      id: '8_15d',
      label: '8–15 días',
      count: agingMap['8_15d'].length,
      pct: openDenom > 0 ? Math.round((agingMap['8_15d'].length / openDenom) * 100) : 0,
      taskIds: agingMap['8_15d'],
    },
    {
      id: 'over_15d',
      label: '+15 días',
      count: agingMap.over_15d.length,
      pct: openDenom > 0 ? Math.round((agingMap.over_15d.length / openDenom) * 100) : 0,
      taskIds: agingMap.over_15d,
    },
  ];

  // 3. Comparativa departamental Tech vs Project
  const departmentComparison: DepartmentComparisonRow[] = (['tech', 'project'] as Department[])
    .filter((d) => departmentScope === 'all' || departmentScope === d)
    .map((dept) => {
      const dTasks = tasks.filter((t) => resolveDepartment(t.department) === dept);
      const dOpen = dTasks.filter((t) => isOpenTask(t));
      const dCompleted = dTasks.filter((t) => normalizeTaskStatus(t.status) === 'completed');
      const dAvg = computeAvgBusinessHoursNumber(dTasks);
      let slaTracked = 0;
      let slaOk = 0;
      let dCost = 0;
      for (const t of dTasks) {
        dCost += computeTaskMaterialsCost(t, catalogLookup);
        const sla = getSlaStatus(t);
        if (sla) {
          slaTracked += 1;
          if (sla.state !== 'overdue') slaOk += 1;
        }
      }
      return {
        department: dept,
        label: dept === 'tech' ? 'Tech' : 'Project',
        total: dTasks.length,
        open: dOpen.length,
        completed: dCompleted.length,
        closeRate: dTasks.length > 0 ? Math.round((dCompleted.length / dTasks.length) * 100) : 0,
        avgHoursFormatted: dAvg !== null ? formatDurationHours(dAvg) : '—',
        slaCompliancePct: slaTracked > 0 ? Math.round((slaOk / slaTracked) * 100) : null,
        estimatedCost: Math.round(dCost * 100) / 100,
        taskIds: dTasks.map((t) => t.id),
      };
    });

  // 4. Análisis de Parque CXC / RMA y reincidencias
  const equipByNorm = new Map<string, Equipment>();
  for (const eq of equipments) {
    if (!eq.deleted_at && eq.normalized_serial) {
      equipByNorm.set(eq.normalized_serial, eq);
    }
  }
  const equipAgg = new Map<
    string,
    {
      serialNumber: string;
      normalizedSerial: string;
      model: string;
      customerName: string;
      status: EquipmentStatus | 'external';
      incidentsCount: number;
      openCount: number;
      closedCount: number;
      estimatedPartsCost: number;
      cxcTasks: Task[];
      taskIds: string[];
    }
  >();

  for (const t of tasks) {
    const tt = resolveTaskType(t);
    if (tt !== 'cxc_incident' && tt !== 'rma_incident') continue;
    const rawSn = (t.equipment_sn || '').trim();
    const normSn = normalizeSerialNumber(rawSn);
    if (normSn.length < 3) continue;

    const reg = equipByNorm.get(normSn);
    const cur = equipAgg.get(normSn) || {
      serialNumber: reg?.serial_number || rawSn,
      normalizedSerial: normSn,
      model: reg?.model || t.equipment_ref?.trim() || 'Equipo sin modelo',
      customerName: reg?.customer?.name || t.customer?.name || 'Cliente no especificado',
      status: t.is_external_machine ? 'external' : reg?.status || 'active',
      incidentsCount: 0,
      openCount: 0,
      closedCount: 0,
      estimatedPartsCost: 0,
      cxcTasks: [],
      taskIds: [],
    };
    cur.incidentsCount += 1;
    if (isOpenTask(t)) cur.openCount += 1;
    else if (normalizeTaskStatus(t.status) === 'completed') cur.closedCount += 1;
    cur.estimatedPartsCost += computeTaskMaterialsCost(t, catalogLookup);
    if (tt === 'cxc_incident') cur.cxcTasks.push(t);
    cur.taskIds.push(t.id);
    equipAgg.set(normSn, cur);
  }

  const equipmentRows: EquipmentReportRow[] = Array.from(equipAgg.values())
    .map((entry) => {
      const sortedCxc = [...entry.cxcTasks].sort((a, b) =>
        (a.created_at || '').localeCompare(b.created_at || '')
      );
      const bwValues = sortedCxc
        .map((t) => t.meter_bw)
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      const colorValues = sortedCxc
        .map((t) => t.meter_color)
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

      const latestMeterBw = bwValues.length > 0 ? bwValues[bwValues.length - 1] : null;
      const latestMeterColor = colorValues.length > 0 ? colorValues[colorValues.length - 1] : null;
      const copiesBwDelta =
        bwValues.length >= 2 && bwValues[bwValues.length - 1] >= bwValues[0]
          ? bwValues[bwValues.length - 1] - bwValues[0]
          : null;
      const copiesColorDelta =
        colorValues.length >= 2 && colorValues[colorValues.length - 1] >= colorValues[0]
          ? colorValues[colorValues.length - 1] - colorValues[0]
          : null;

      return {
        serialNumber: entry.serialNumber,
        normalizedSerial: entry.normalizedSerial,
        model: entry.model,
        customerName: entry.customerName,
        status: entry.status,
        incidentsCount: entry.incidentsCount,
        openCount: entry.openCount,
        closedCount: entry.closedCount,
        estimatedPartsCost: Math.round(entry.estimatedPartsCost * 100) / 100,
        latestMeterBw,
        latestMeterColor,
        copiesBwDelta,
        copiesColorDelta,
        isProblematic: entry.incidentsCount >= 3,
        taskIds: entry.taskIds,
      };
    })
    .sort((a, b) => {
      if (b.incidentsCount !== a.incidentsCount) return b.incidentsCount - a.incidentsCount;
      return b.estimatedPartsCost - a.estimatedPartsCost;
    });

  const problematicEquipments = equipmentRows.filter((e) => e.isProblematic);

  // 5. Cumplimiento detallado de Instalaciones / Montajes
  const instTasks = tasks.filter((t) => resolveTaskType(t) === 'installation');
  let onTimeCompleted = 0;
  let lateCompleted = 0;
  const instProdMap = new Map<
    string,
    { name: string; qty: number; taskIds: Set<string>; serials: Set<string> }
  >();

  for (const t of instTasks) {
    const sched = getEffectiveInstallationScheduledDates(t);
    if (normalizeTaskStatus(t.status) === 'completed' && t.completed_at && sched.length > 0) {
      const closedDay = t.completed_at.slice(0, 10);
      const lastSchedDay = sched[sched.length - 1];
      if (closedDay <= lastSchedDay) onTimeCompleted += 1;
      else lateCompleted += 1;
    }

    for (const p of getEffectiveInstallationProducts(t)) {
      const name = (p.name || '').trim();
      const qty = Math.max(0, Number(p.qty || 0));
      if (!name || qty <= 0) continue;
      const key = name.toLowerCase();
      const cur = instProdMap.get(key) || {
        name,
        qty: 0,
        taskIds: new Set<string>(),
        serials: new Set<string>(),
      };
      cur.qty += qty;
      cur.taskIds.add(t.id);
      if (p.serial_number?.trim()) cur.serials.add(p.serial_number.trim());
      instProdMap.set(key, cur);
    }
  }

  const evaluatedSchedule = onTimeCompleted + lateCompleted;
  const installationCompliance: InstallationComplianceDetail = {
    total: base.installationsSummary.total,
    open: base.installationsSummary.open,
    completed: base.installationsSummary.completed,
    scheduled: base.installationsSummary.scheduled,
    unscheduled: base.installationsSummary.unscheduled,
    onTimeCompleted,
    lateCompleted,
    onTimePct:
      evaluatedSchedule > 0
        ? Math.round((onTimeCompleted / evaluatedSchedule) * 100)
        : null,
    merchandiseCheckedPct: base.installationsSummary.merchandiseCheckedPct,
    physicalOrderPct: base.installationsSummary.physicalOrderPct,
    products: Array.from(instProdMap.values())
      .map((p) => ({
        name: p.name,
        qty: p.qty,
        taskCount: p.taskIds.size,
        serialNumbers: Array.from(p.serials),
        taskIds: Array.from(p.taskIds),
      }))
      .sort((a, b) => b.qty - a.qty),
  };

  // 6. Desglose económico de Repuestos y Costes
  const unpricedMap = new Map<string, { name: string; ref?: string; qty: number; taskIds: Set<string> }>();
  const catMap = new Map<string, { category: string; qty: number; estimatedCost: number; taskIds: Set<string> }>();
  const custCostMap = new Map<string, { customerId: string; customerName: string; estimatedCost: number; qty: number; taskIds: Set<string> }>();
  const equipCostMap = new Map<string, { serialNumber: string; model: string; customerName: string; estimatedCost: number; qty: number; taskIds: Set<string> }>();

  let pricedItemsCount = 0;
  let unpricedItemsCount = 0;
  let totalMaterialUnits = 0;
  let totalEstimatedCost = 0;

  for (const t of tasks) {
    const mats = t.materials_used || [];
    if (mats.length === 0) continue;
    const custName = t.customer?.name || 'Cliente no especificado';

    for (const m of mats) {
      const name = (m.name || '').trim();
      const qty = Math.max(0, Number(m.qty || 0));
      if (!name || qty <= 0) continue;

      totalMaterialUnits += qty;
      const cat = catalogLookup.find(name, m.ref);
      const hasCost = Boolean(cat && typeof cat.unit_cost === 'number' && cat.unit_cost >= 0);
      const lineCost = hasCost ? (cat!.unit_cost as number) * qty : 0;

      if (hasCost) {
        pricedItemsCount += 1;
        totalEstimatedCost += lineCost;
      } else {
        unpricedItemsCount += 1;
        const uKey = `${name.toLowerCase()}::${(m.ref || '').trim().toLowerCase()}`;
        const uEntry = unpricedMap.get(uKey) || {
          name,
          ref: m.ref?.trim() || undefined,
          qty: 0,
          taskIds: new Set<string>(),
        };
        uEntry.qty += qty;
        uEntry.taskIds.add(t.id);
        unpricedMap.set(uKey, uEntry);
      }

      const categoryLabel = cat?.category?.trim() || 'Sin categoría';
      const catEntry = catMap.get(categoryLabel) || {
        category: categoryLabel,
        qty: 0,
        estimatedCost: 0,
        taskIds: new Set<string>(),
      };
      catEntry.qty += qty;
      catEntry.estimatedCost += lineCost;
      catEntry.taskIds.add(t.id);
      catMap.set(categoryLabel, catEntry);

      const cCostEntry = custCostMap.get(t.customer_id) || {
        customerId: t.customer_id,
        customerName: custName,
        estimatedCost: 0,
        qty: 0,
        taskIds: new Set<string>(),
      };
      cCostEntry.qty += qty;
      cCostEntry.estimatedCost += lineCost;
      cCostEntry.taskIds.add(t.id);
      custCostMap.set(t.customer_id, cCostEntry);

      const normSn = normalizeSerialNumber(t.equipment_sn || '');
      if (normSn.length >= 3) {
        const eqEntry = equipCostMap.get(normSn) || {
          serialNumber: (t.equipment_sn || '').trim(),
          model: t.equipment_ref?.trim() || 'Equipo',
          customerName: custName,
          estimatedCost: 0,
          qty: 0,
          taskIds: new Set<string>(),
        };
        eqEntry.qty += qty;
        eqEntry.estimatedCost += lineCost;
        eqEntry.taskIds.add(t.id);
        equipCostMap.set(normSn, eqEntry);
      }
    }
  }

  const partsCost: PartsCostBreakdown = {
    totalEstimatedCost: Math.round(totalEstimatedCost * 100) / 100,
    totalUnits: totalMaterialUnits,
    pricedItemsCount,
    unpricedItemsCount,
    unpricedParts: Array.from(unpricedMap.values())
      .map((u) => ({ name: u.name, ref: u.ref, qty: u.qty, taskCount: u.taskIds.size }))
      .sort((a, b) => b.qty - a.qty),
    byCategory: Array.from(catMap.values())
      .map((c) => ({
        category: c.category,
        qty: c.qty,
        estimatedCost: Math.round(c.estimatedCost * 100) / 100,
        taskCount: c.taskIds.size,
      }))
      .sort((a, b) => b.estimatedCost - a.estimatedCost || b.qty - a.qty),
    byCustomer: Array.from(custCostMap.values())
      .map((c) => ({
        customerId: c.customerId,
        customerName: c.customerName,
        estimatedCost: Math.round(c.estimatedCost * 100) / 100,
        qty: c.qty,
        taskIds: Array.from(c.taskIds),
      }))
      .filter((c) => c.estimatedCost > 0)
      .sort((a, b) => b.estimatedCost - a.estimatedCost),
    byEquipment: Array.from(equipCostMap.values())
      .map((e) => ({
        serialNumber: e.serialNumber,
        model: e.model,
        customerName: e.customerName,
        estimatedCost: Math.round(e.estimatedCost * 100) / 100,
        qty: e.qty,
        taskIds: Array.from(e.taskIds),
      }))
      .filter((e) => e.estimatedCost > 0)
      .sort((a, b) => b.estimatedCost - a.estimatedCost),
  };

  // 7. Desempeño extendido por Técnico
  const profById = new Map<string, Profile>();
  for (const p of profiles) profById.set(p.id, p);

  const techAgg = new Map<string, { id: string; name: string; roleLabel: string; tasks: Task[] }>();
  for (const t of tasks) {
    const key = t.assigned_to || '__unassigned__';
    const prof = t.assigned_to ? profById.get(t.assigned_to) : undefined;
    const name = t.assignee?.full_name || prof?.full_name || 'Sin asignar';
    const roleLabel = prof
      ? getUserRoleDisplayLabel({ role: prof.role, department: prof.department })
      : t.assigned_to
      ? 'Técnico'
      : 'Sin asignar';
    const entry = techAgg.get(key) || { id: key, name, roleLabel, tasks: [] };
    entry.tasks.push(t);
    techAgg.set(key, entry);
  }

  const extendedTechs: ExtendedTechRow[] = Array.from(techAgg.values())
    .map((entry) => {
      const tOpen = entry.tasks.filter((t) => isOpenTask(t));
      const tComp = entry.tasks.filter((t) => normalizeTaskStatus(t.status) === 'completed');
      const avgNum = computeAvgBusinessHoursNumber(entry.tasks);
      let slaTracked = 0;
      let slaOk = 0;
      let staleOpen = 0;
      let estCost = 0;
      const custSet = new Set<string>();
      const byTypeCount: Record<TaskType, number> = {
        installation: 0,
        rma_incident: 0,
        cxc_incident: 0,
        project_incident: 0,
        task: 0,
      };

      for (const t of entry.tasks) {
        byTypeCount[resolveTaskType(t)] += 1;
        if (t.customer_id) custSet.add(t.customer_id);
        estCost += computeTaskMaterialsCost(t, catalogLookup);
        const sla = getSlaStatus(t);
        if (sla) {
          slaTracked += 1;
          if (sla.state !== 'overdue') slaOk += 1;
        }
        if (isOpenTask(t)) {
          const updatedMs = Date.parse(t.updated_at || t.created_at);
          if (Number.isFinite(updatedMs) && (now.getTime() - updatedMs) / 86_400_000 >= 7) {
            staleOpen += 1;
          }
        }
      }

      return {
        id: entry.id,
        name: entry.name,
        roleLabel: entry.roleLabel,
        total: entry.tasks.length,
        open: tOpen.length,
        completed: tComp.length,
        rate: entry.tasks.length > 0 ? Math.round((tComp.length / entry.tasks.length) * 100) : 0,
        avgHours: avgNum !== null ? formatDurationHours(avgNum) : '—',
        avgHoursNum: avgNum,
        slaTracked,
        slaCompliancePct: slaTracked > 0 ? Math.round((slaOk / slaTracked) * 100) : null,
        staleOpenCount: staleOpen,
        byTypeCount,
        uniqueCustomers: custSet.size,
        estimatedPartsCost: Math.round(estCost * 100) / 100,
        taskIds: entry.tasks.map((t) => t.id),
      };
    })
    .sort((a, b) => b.total - a.total || b.completed - a.completed);

  // 8. Clientes enriquecidos (con conteo de parque, costes y desglose por tipo)
  const customerLookup = new Map<string, Customer>();
  for (const c of customers) customerLookup.set(c.id, c);

  const parkCountByCust = new Map<string, number>();
  for (const eq of equipments) {
    if (!eq.deleted_at && eq.customer_id) {
      parkCountByCust.set(eq.customer_id, (parkCountByCust.get(eq.customer_id) || 0) + 1);
    }
  }

  const custAgg = new Map<string, { id: string; name: string; taxId: string | null; city: string | null; tasks: Task[] }>();
  for (const t of tasks) {
    const refCust = customerLookup.get(t.customer_id);
    const id = t.customer_id || t.customer?.name || 'unknown';
    const cur = custAgg.get(id) || {
      id,
      name: t.customer?.name || refCust?.name || 'Cliente no especificado',
      taxId: t.customer?.tax_id || refCust?.tax_id || null,
      city: t.customer?.city || refCust?.city || t.site_city || null,
      tasks: [],
    };
    cur.tasks.push(t);
    custAgg.set(id, cur);
  }

  const totalTasksCount = tasks.length;
  const extendedCustomers: ExtendedCustomerRow[] = Array.from(custAgg.values())
    .map((entry) => {
      const cOpen = entry.tasks.filter((t) => isOpenTask(t));
      const cComp = entry.tasks.filter((t) => normalizeTaskStatus(t.status) === 'completed');
      const byTypeCount: Record<TaskType, number> = {
        installation: 0,
        rma_incident: 0,
        cxc_incident: 0,
        project_incident: 0,
        task: 0,
      };
      let estCost = 0;
      let criticalOpenCount = 0;

      for (const t of entry.tasks) {
        byTypeCount[resolveTaskType(t)] += 1;
        estCost += computeTaskMaterialsCost(t, catalogLookup);
        if (isOpenTask(t)) {
          const sla = getSlaStatus(t);
          if (t.priority === 'urgent' || sla?.state === 'overdue') {
            criticalOpenCount += 1;
          }
        }
      }

      return {
        id: entry.id,
        name: entry.name,
        taxId: entry.taxId,
        city: entry.city,
        total: entry.tasks.length,
        open: cOpen.length,
        completed: cComp.length,
        pct: totalTasksCount > 0 ? Math.round((entry.tasks.length / totalTasksCount) * 100) : 0,
        byTypeCount,
        estimatedPartsCost: Math.round(estCost * 100) / 100,
        parkMachinesCount: parkCountByCust.get(entry.id) || 0,
        criticalOpenCount,
        taskIds: entry.tasks.map((t) => t.id),
      };
    })
    .sort((a, b) => b.total - a.total || b.open - a.open);

  // 9. Conclusiones ejecutivas ampliadas
  const executiveNarrative = [...base.insights];
  if (comparison.hasPreviousPeriod && comparison.total.deltaPct !== null) {
    const sign = comparison.total.deltaPct > 0 ? '+' : '';
    executiveNarrative.push(
      `Respecto al periodo anterior (${comparison.previousRangeLabel}), el volumen total varió un ${sign}${comparison.total.deltaPct}% (${comparison.total.previous} → ${comparison.total.current} partes).`
    );
  }
  if (variant === 'internal' && problematicEquipments.length > 0) {
    const topEq = problematicEquipments[0];
    executiveNarrative.push(
      `Se detectan ${problematicEquipments.length} máquina(s) reincidente(s) con >= 3 incidencias (destaca ${topEq.model} S/N ${topEq.serialNumber} en ${topEq.customerName} con ${topEq.incidentsCount} avisos).`
    );
  }
  if (variant === 'internal' && partsCost.totalEstimatedCost > 0) {
    executiveNarrative.push(
      `El consumo de repuestos asciende a ${partsCost.totalUnits} ud. con un coste orientativo de ${partsCost.totalEstimatedCost.toFixed(2).replace('.', ',')} EUR.`
    );
  }
  const instVocab = getInstallationVocabulary(departmentScope);
  const visibleTypes = getVisibleTaskTypesForScope(departmentScope);
  if (
    visibleTypes.includes('installation') &&
    installationCompliance.onTimePct !== null &&
    installationCompliance.total > 0
  ) {
    executiveNarrative.push(
      `En ${instVocab.plural}, el cumplimiento de fecha acordada alcanza el ${installationCompliance.onTimePct}% (${installationCompliance.onTimeCompleted} en plazo / ${installationCompliance.lateCompleted} fuera de plazo).`
    );
  }
  if (agingMap.over_15d.length > 0 && variant === 'internal') {
    executiveNarrative.push(
      `Atención al backlog antiguo: hay ${agingMap.over_15d.length} parte(s) abiertos con más de 15 días de antigüedad.`
    );
  }

  return {
    base,
    comparison,
    backlogAging,
    departmentComparison,
    equipmentRows,
    problematicEquipments,
    installationCompliance,
    partsCost,
    extendedTechs,
    extendedCustomers,
    executiveNarrative: executiveNarrative.slice(0, 7),
  };
}
