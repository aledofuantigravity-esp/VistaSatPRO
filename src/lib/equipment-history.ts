import { normalizeSearchText } from '@/lib/search-helpers';
import {
  EQUIPMENT_STATUS_META,
  normalizeTaskStatus,
  resolveTaskType,
  type Equipment,
  type Task,
} from '@/types/database';

export interface EquipmentMeterPoint {
  taskId: string;
  code: string;
  dateIso: string;
  meterBw: number | null;
  meterColor: number | null;
  total: number | null;
  deltaTotal: number | null;
  status: string;
}

export interface EquipmentMaterialHistoryEntry {
  taskId: string;
  code: string;
  dateIso: string;
  name: string;
  ref?: string;
  qty: number;
}

export interface EquipmentHistorySummary {
  normalizedSerial: string;
  displaySerial: string;
  latestModel: string | null;
  latestCustomerName: string | null;
  totalTasks: number;
  openTasks: number;
  completedTasks: number;
  recentIncidents60d: number;
  isRecurrent: boolean;
  tasks: Task[];
  meterHistory: EquipmentMeterPoint[];
  materialsHistory: EquipmentMaterialHistoryEntry[];
}

export type EquipmentSortOption =
  | 'activity_desc'
  | 'incidents_desc'
  | 'model_asc'
  | 'meter_desc';

export interface EquipmentDirectoryRow {
  equipment: Equipment;
  history: EquipmentHistorySummary;
  cxcCount: number;
  rmaCount: number;
  latestMeterTotal: number | null;
  lastActivityAt: string;
  customerName: string;
}

/**
 * Normaliza un Nº de Serie ignorando espacios, guiones, puntos o barras
 * para agrupar el historial completo de un mismo equipo.
 */
export function normalizeSerialNumber(sn?: string | null): string {
  if (!sn) return '';
  return sn
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/**
 * Regla estricta del Parque de Equipos: solo cuentan partes activos (no eliminados)
 * de tipo CXC o RMA con Nº de Serie válido, excluyendo Tareas, Instalaciones/Montajes
 * y partes CXC marcados como Máquina externa.
 */
export function isEquipmentTrackedTask(
  task: Pick<Task, 'task_type' | 'deleted_at' | 'is_external_machine' | 'equipment_sn'>
): boolean {
  if (task.deleted_at) return false;
  const tt = resolveTaskType(task);
  if (tt !== 'cxc_incident' && tt !== 'rma_incident') return false;
  if (tt === 'cxc_incident' && Boolean(task.is_external_machine)) return false;
  return normalizeSerialNumber(task.equipment_sn).length >= 3;
}

/**
 * Construye el historial operativo completo de un equipo por su Nº de Serie
 * (estrictamente CXC no externas y RMA): partes asociados, evolución de
 * contadores CXC con variación entre visitas, piezas sustituidas e indicador de reincidencia.
 */
export function buildEquipmentHistory(
  serial: string,
  tasks: readonly Task[],
  now: Date = new Date()
): EquipmentHistorySummary {
  const targetKey = normalizeSerialNumber(serial);
  if (targetKey.length < 3) {
    return {
      normalizedSerial: targetKey,
      displaySerial: serial.trim(),
      latestModel: null,
      latestCustomerName: null,
      totalTasks: 0,
      openTasks: 0,
      completedTasks: 0,
      recentIncidents60d: 0,
      isRecurrent: false,
      tasks: [],
      meterHistory: [],
      materialsHistory: [],
    };
  }

  const matchingTasks = tasks
    .filter(
      (t) =>
        isEquipmentTrackedTask(t) && normalizeSerialNumber(t.equipment_sn) === targetKey
    )
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));

  const sixtyDaysAgoMs = now.getTime() - 60 * 86_400_000;
  let openTasks = 0;
  let completedTasks = 0;
  let recentIncidents60d = 0;

  for (const t of matchingTasks) {
    const st = normalizeTaskStatus(t.status);
    if (st === 'completed') completedTasks += 1;
    else if (st !== 'cancelled') openTasks += 1;

    const createdMs = Date.parse(t.created_at);
    if (!Number.isNaN(createdMs) && createdMs >= sixtyDaysAgoMs) {
      recentIncidents60d += 1;
    }
  }

  const chronologicalAsc = [...matchingTasks].sort((a, b) =>
    (a.created_at || '').localeCompare(b.created_at || '')
  );

  const meterHistoryAsc: EquipmentMeterPoint[] = [];
  let prevTotal: number | null = null;
  for (const t of chronologicalAsc) {
    const bw = typeof t.meter_bw === 'number' && Number.isFinite(t.meter_bw) ? t.meter_bw : null;
    const color =
      typeof t.meter_color === 'number' && Number.isFinite(t.meter_color) ? t.meter_color : null;
    if (bw === null && color === null) continue;
    const total = (bw ?? 0) + (color ?? 0);
    const deltaTotal = prevTotal !== null ? total - prevTotal : null;
    prevTotal = total;
    meterHistoryAsc.push({
      taskId: t.id,
      code: t.code,
      dateIso: t.completed_at || t.created_at,
      meterBw: bw,
      meterColor: color,
      total,
      deltaTotal,
      status: normalizeTaskStatus(t.status),
    });
  }

  const meterHistory = [...meterHistoryAsc].reverse();

  const materialsHistory: EquipmentMaterialHistoryEntry[] = [];
  for (const t of matchingTasks) {
    const mats = Array.isArray(t.materials_used) ? t.materials_used : [];
    for (const m of mats) {
      const cleanName = (m.name || '').trim();
      if (!cleanName) continue;
      materialsHistory.push({
        taskId: t.id,
        code: t.code,
        dateIso: t.completed_at || t.created_at,
        name: cleanName,
        ref: m.ref?.trim() || undefined,
        qty: Math.max(1, Number(m.qty) || 1),
      });
    }
  }

  const latestModel =
    matchingTasks.find((t) => Boolean(t.equipment_ref?.trim()))?.equipment_ref?.trim() || null;
  const latestCustomerName =
    matchingTasks.find((t) => Boolean(t.customer?.name?.trim()))?.customer?.name?.trim() || null;
  const displaySerial =
    matchingTasks.find((t) => Boolean(t.equipment_sn?.trim()))?.equipment_sn?.trim() ||
    serial.trim();

  return {
    normalizedSerial: targetKey,
    displaySerial,
    latestModel,
    latestCustomerName,
    totalTasks: matchingTasks.length,
    openTasks,
    completedTasks,
    recentIncidents60d,
    isRecurrent: recentIncidents60d >= 2,
    tasks: matchingTasks,
    meterHistory,
    materialsHistory,
  };
}

/**
 * Combina el registro oficial de `equipments` con sus partes CXC/RMA válidos
 * para construir las filas enriquecidas de `/equipment`.
 */
export function buildEquipmentDirectoryRows(
  equipments: readonly Equipment[],
  tasks: readonly Task[],
  now: Date = new Date()
): EquipmentDirectoryRow[] {
  const tasksBySerial = new Map<string, Task[]>();
  for (const t of tasks) {
    if (!isEquipmentTrackedTask(t)) continue;
    const key = normalizeSerialNumber(t.equipment_sn);
    const bucket = tasksBySerial.get(key) || [];
    bucket.push(t);
    tasksBySerial.set(key, bucket);
  }

  return equipments.map((equipment) => {
    const key = equipment.normalized_serial || normalizeSerialNumber(equipment.serial_number);
    const matching = tasksBySerial.get(key) || [];
    const history = buildEquipmentHistory(equipment.serial_number, matching, now);

    let cxcCount = 0;
    let rmaCount = 0;
    let lastTaskActivity = '';
    for (const t of history.tasks) {
      const tt = resolveTaskType(t);
      if (tt === 'cxc_incident') cxcCount += 1;
      else if (tt === 'rma_incident') rmaCount += 1;
      const ts = t.updated_at || t.created_at || '';
      if (ts > lastTaskActivity) lastTaskActivity = ts;
    }

    const latestMeterTotal = history.meterHistory[0]?.total ?? null;
    const lastActivityAt =
      lastTaskActivity && lastTaskActivity > (equipment.updated_at || equipment.created_at || '')
        ? lastTaskActivity
        : equipment.updated_at || equipment.created_at;
    const customerName =
      equipment.customer?.name?.trim() || history.latestCustomerName || 'Sin cliente asignado';

    return {
      equipment,
      history,
      cxcCount,
      rmaCount,
      latestMeterTotal,
      lastActivityAt,
      customerName,
    };
  });
}

/**
 * Filtra filas del parque de equipos por modelo, Nº de serie, cliente, ubicación o notas.
 */
export function searchEquipmentRows(
  rows: readonly EquipmentDirectoryRow[],
  query: string
): EquipmentDirectoryRow[] {
  const norm = normalizeSearchText(query);
  if (!norm) return [...rows];

  const tokens = norm.split(' ').filter(Boolean);
  const compactQuery = norm.replace(/[^a-z0-9]/g, '');

  return rows.filter((row) => {
    const eq = row.equipment;
    const hay = [
      normalizeSearchText(eq.model),
      normalizeSearchText(eq.serial_number),
      normalizeSerialNumber(eq.serial_number).toLowerCase(),
      normalizeSearchText(row.customerName),
      normalizeSearchText(eq.customer?.city),
      normalizeSearchText(eq.location),
      normalizeSearchText(eq.notes),
    ]
      .filter(Boolean)
      .join(' ');

    return tokens.every((tok) => {
      if (hay.includes(tok)) return true;
      const compactTok = tok.replace(/[^a-z0-9]/g, '');
      return (
        compactTok.length >= 2 &&
        normalizeSerialNumber(eq.serial_number).toLowerCase().includes(compactTok)
      );
    }) || (compactQuery.length >= 3 && normalizeSerialNumber(eq.serial_number).toLowerCase().includes(compactQuery));
  });
}

/**
 * Ordena las filas del parque de equipos según el criterio elegido.
 */
export function sortEquipmentRows(
  rows: readonly EquipmentDirectoryRow[],
  sortBy: EquipmentSortOption
): EquipmentDirectoryRow[] {
  const list = [...rows];
  if (sortBy === 'model_asc') {
    return list.sort((a, b) => a.equipment.model.localeCompare(b.equipment.model, 'es'));
  }
  if (sortBy === 'incidents_desc') {
    return list.sort((a, b) => {
      if (b.history.totalTasks !== a.history.totalTasks) {
        return b.history.totalTasks - a.history.totalTasks;
      }
      if (b.history.openTasks !== a.history.openTasks) {
        return b.history.openTasks - a.history.openTasks;
      }
      return a.equipment.model.localeCompare(b.equipment.model, 'es');
    });
  }
  if (sortBy === 'meter_desc') {
    return list.sort((a, b) => {
      const ma = a.latestMeterTotal ?? -1;
      const mb = b.latestMeterTotal ?? -1;
      if (mb !== ma) return mb - ma;
      return a.equipment.model.localeCompare(b.equipment.model, 'es');
    });
  }
  return list.sort((a, b) => (b.lastActivityAt || '').localeCompare(a.lastActivityAt || ''));
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * Genera un CSV UTF-8 con BOM y separador `;` para abrir el parque de equipos en Excel.
 */
export function buildEquipmentsCsv(rows: readonly EquipmentDirectoryRow[]): string {
  const headers = [
    'Modelo',
    'Nº de Serie',
    'Cliente',
    'Ubicación',
    'Estado',
    'Incidencias Totales',
    'Abiertas',
    'CXC',
    'RMA',
    'Último Contador Total',
    'Notas Técnicas',
  ];

  const csvRows = rows.map((row) =>
    [
      escapeCsvCell(row.equipment.model),
      escapeCsvCell(row.equipment.serial_number),
      escapeCsvCell(row.customerName),
      escapeCsvCell(row.equipment.location),
      escapeCsvCell(EQUIPMENT_STATUS_META[row.equipment.status].label),
      escapeCsvCell(row.history.totalTasks),
      escapeCsvCell(row.history.openTasks),
      escapeCsvCell(row.cxcCount),
      escapeCsvCell(row.rmaCount),
      escapeCsvCell(row.latestMeterTotal != null ? row.latestMeterTotal : ''),
      escapeCsvCell(row.equipment.notes),
    ].join(';')
  );

  return `\uFEFF${[headers.map(escapeCsvCell).join(';'), ...csvRows].join('\r\n')}`;
}
