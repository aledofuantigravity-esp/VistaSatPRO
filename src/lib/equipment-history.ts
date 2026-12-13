import {
  normalizeTaskStatus,
  resolveTaskType,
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
 * Construye el historial operativo completo de un equipo por su Nº de Serie:
 * partes asociados, evolución de contadores CXC con variación entre visitas,
 * piezas sustituidas anteriormente e indicador de reincidencia en 60 días.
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
    .filter((t) => !t.deleted_at && normalizeSerialNumber(t.equipment_sn) === targetKey)
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));

  const sixtyDaysAgoMs = now.getTime() - 60 * 86_400_000;
  let openTasks = 0;
  let completedTasks = 0;
  let recentIncidents60d = 0;

  for (const t of matchingTasks) {
    const st = normalizeTaskStatus(t.status);
    if (st === 'completed') completedTasks += 1;
    else if (st !== 'cancelled') openTasks += 1;

    const tt = resolveTaskType(t);
    if (tt === 'cxc_incident' || tt === 'rma_incident') {
      const createdMs = Date.parse(t.created_at);
      if (!Number.isNaN(createdMs) && createdMs >= sixtyDaysAgoMs) {
        recentIncidents60d += 1;
      }
    }
  }

  // Evolución de contadores CXC en orden cronológico ascendente para calcular variaciones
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

  // Mostrar lecturas más recientes primero conservando deltaTotal cronológico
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
