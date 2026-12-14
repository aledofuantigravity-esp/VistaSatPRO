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
  intervalDays: number | null;
  monthlyRateTotal: number | null;
  status: string;
}

export type CxcMeterValidationKind =
  | 'lower_than_previous'
  | 'suspicious_high_jump';

export interface CxcMeterFieldValidation {
  field: 'bw' | 'color';
  kind: CxcMeterValidationKind;
  enteredValue: number;
  previousValue: number;
  previousCode: string;
  previousDateIso: string;
  suggestedValue?: number;
  message: string;
}

export interface CxcMeterReferencePoint {
  value: number;
  code: string;
  dateIso: string;
}

export interface CxcMeterValidationResult {
  warnings: CxcMeterFieldValidation[];
  latestReference: {
    bw: CxcMeterReferencePoint | null;
    color: CxcMeterReferencePoint | null;
    total: CxcMeterReferencePoint | null;
  };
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
  estimatedMonthlyCopies: number | null;
  estimatedMonthlyBw: number | null;
  estimatedMonthlyColor: number | null;
  meterSpanDays: number | null;
  hasNegativeMeterDelta: boolean;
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

export type SerialZeroVariationReason =
  | 'exact'
  | 'trailing_zeros'
  | 'leading_zeros'
  | 'zeros_variation';

export type SerialMatchReason =
  | SerialZeroVariationReason
  | 'prefix'
  | 'contains'
  | 'model';

export interface EquipmentSerialSuggestion {
  equipment: Equipment;
  score: number;
  isSameCustomer: boolean;
  reason: SerialMatchReason;
  reasonLabel: string;
}

export interface DuplicateEquipmentGroup {
  rootKey: string;
  equipments: Equipment[];
  reasonLabel: string;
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

const MIN_ZERO_VARIATION_ROOT_LEN = 6;

function stripTrailingDoubleZero(norm: string): string {
  if (norm.endsWith('00') && norm.length - 2 >= MIN_ZERO_VARIATION_ROOT_LEN) {
    return norm.slice(0, -2);
  }
  return norm;
}

function stripLeadingZeros(norm: string): string {
  const stripped = norm.replace(/^0+/, '');
  return stripped.length >= MIN_ZERO_VARIATION_ROOT_LEN ? stripped : norm;
}

/**
 * Raíz canónica de un Nº de Serie para detectar variaciones habituales de tecleo
 * (`00` finales y ceros iniciales), protegiendo códigos cortos para evitar falsos positivos.
 */
export function getSerialCanonicalRoot(sn?: string | null): string {
  const norm = normalizeSerialNumber(sn);
  if (!norm) return '';
  return stripLeadingZeros(stripTrailingDoubleZero(norm));
}

/**
 * Comprueba si dos números de serie corresponden probablemente a la misma máquina
 * (coincidencia exacta o variación de `00` finales y/o `0` iniciales).
 */
export function areSerialsLikelySameMachine(
  snA?: string | null,
  snB?: string | null
): { match: boolean; reason: SerialZeroVariationReason | null } {
  const normA = normalizeSerialNumber(snA);
  const normB = normalizeSerialNumber(snB);
  if (normA.length < 3 || normB.length < 3) {
    return { match: false, reason: null };
  }
  if (normA === normB) {
    return { match: true, reason: 'exact' };
  }
  if (
    normA.length < MIN_ZERO_VARIATION_ROOT_LEN ||
    normB.length < MIN_ZERO_VARIATION_ROOT_LEN
  ) {
    return { match: false, reason: null };
  }

  const trailingA = stripTrailingDoubleZero(normA);
  const trailingB = stripTrailingDoubleZero(normB);
  if (trailingA === trailingB && trailingA.length >= MIN_ZERO_VARIATION_ROOT_LEN) {
    return { match: true, reason: 'trailing_zeros' };
  }

  const leadingA = stripLeadingZeros(normA);
  const leadingB = stripLeadingZeros(normB);
  if (leadingA === leadingB && leadingA.length >= MIN_ZERO_VARIATION_ROOT_LEN) {
    return { match: true, reason: 'leading_zeros' };
  }

  const rootA = getSerialCanonicalRoot(normA);
  const rootB = getSerialCanonicalRoot(normB);
  if (rootA === rootB && rootA.length >= MIN_ZERO_VARIATION_ROOT_LEN) {
    return { match: true, reason: 'zeros_variation' };
  }

  return { match: false, reason: null };
}

function getZeroReasonLabel(reason: SerialZeroVariationReason): string {
  switch (reason) {
    case 'exact':
      return 'Coincidencia exacta';
    case 'trailing_zeros':
      return 'Coincide con/sin 00';
    case 'leading_zeros':
      return 'Coincide sin 0 inicial';
    case 'zeros_variation':
      return 'Coincide (variación de ceros)';
  }
}

/**
 * Sugiere equipos registrados en Parque / Reparaciones mientras el técnico teclea el Nº de Serie,
 * priorizando los equipos del cliente del parte y reconociendo variaciones de `00` / `0` inicial.
 */
export function suggestEquipmentsBySerial(
  equipments: readonly Equipment[],
  query: string,
  options?: { preferredCustomerId?: string | null; limit?: number }
): EquipmentSerialSuggestion[] {
  const preferredCustomerId = options?.preferredCustomerId || null;
  const limit = options?.limit ?? 8;
  const normQuery = normalizeSerialNumber(query);
  const queryRoot = getSerialCanonicalRoot(query);
  const textQuery = normalizeSearchText(query);

  if (!normQuery && !textQuery) {
    if (!preferredCustomerId) return [];
    return equipments
      .filter((eq) => eq.customer_id === preferredCustomerId && eq.status !== 'retired')
      .sort((a, b) => a.model.localeCompare(b.model, 'es'))
      .slice(0, limit)
      .map((equipment) => ({
        equipment,
        score: 800,
        isSameCustomer: true,
        reason: 'prefix' as const,
        reasonLabel: 'Equipo de este cliente',
      }));
  }

  if (normQuery.length < 2 && textQuery.length < 3) return [];

  const results: EquipmentSerialSuggestion[] = [];

  for (const eq of equipments) {
    const isSameCustomer = Boolean(
      preferredCustomerId && eq.customer_id === preferredCustomerId
    );
    const eqNorm = eq.normalized_serial || normalizeSerialNumber(eq.serial_number);
    const eqRoot = getSerialCanonicalRoot(eqNorm);

    let baseScore = 0;
    let reason: SerialMatchReason | null = null;
    let reasonLabel = '';

    const zeroMatch =
      normQuery.length >= 3
        ? areSerialsLikelySameMachine(normQuery, eqNorm)
        : { match: false, reason: null };

    if (zeroMatch.match && zeroMatch.reason) {
      reason = zeroMatch.reason;
      reasonLabel = getZeroReasonLabel(zeroMatch.reason);
      baseScore =
        zeroMatch.reason === 'exact'
          ? 1000
          : zeroMatch.reason === 'trailing_zeros'
          ? 920
          : zeroMatch.reason === 'leading_zeros'
          ? 900
          : 880;
    } else if (
      normQuery.length >= 2 &&
      (eqNorm.startsWith(normQuery) ||
        (queryRoot.length >= 3 && eqRoot.startsWith(queryRoot)))
    ) {
      reason = 'prefix';
      reasonLabel = 'Empieza por…';
      baseScore = 720;
    } else if (
      normQuery.length >= 2 &&
      (eqNorm.includes(normQuery) ||
        (normQuery.length >= 5 &&
          eqRoot.length >= MIN_ZERO_VARIATION_ROOT_LEN &&
          normQuery.includes(eqRoot)))
    ) {
      reason = 'contains';
      reasonLabel = 'Coincidencia parcial';
      baseScore = 560;
    } else if (
      textQuery.length >= 3 &&
      (normalizeSearchText(eq.model).includes(textQuery) ||
        normalizeSearchText(eq.customer?.name).includes(textQuery))
    ) {
      reason = 'model';
      reasonLabel = 'Por modelo / cliente';
      baseScore = 320;
    }

    if (!reason || baseScore === 0) continue;

    // Excluir equipos retirados en coincidencias débiles si no son exactos/ceros
    if (eq.status === 'retired' && baseScore < 880) continue;

    const score =
      baseScore + (isSameCustomer ? 150 : 0) - (eq.status === 'retired' ? 50 : 0);

    results.push({
      equipment: eq,
      score,
      isSameCustomer,
      reason,
      reasonLabel,
    });
  }

  return results
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.equipment.model.localeCompare(b.equipment.model, 'es');
    })
    .slice(0, limit);
}

/**
 * Devuelve coincidencias no exactas causadas por variaciones de `00` finales o `0` iniciales
 * para mostrar un aviso no bloqueante mientras se introduce manualmente un S/N.
 */
export function findSerialZeroVariationMatches(
  equipments: readonly Equipment[],
  serialInput: string,
  preferredCustomerId?: string | null
): EquipmentSerialSuggestion[] {
  const normInput = normalizeSerialNumber(serialInput);
  if (normInput.length < MIN_ZERO_VARIATION_ROOT_LEN) return [];

  const matches: EquipmentSerialSuggestion[] = [];
  for (const eq of equipments) {
    const check = areSerialsLikelySameMachine(normInput, eq.serial_number);
    if (!check.match || !check.reason) continue;
    if (check.reason === 'exact') {
      // Ya corresponde exactamente a una ficha existente
      return [];
    }
    const isSameCustomer = Boolean(
      preferredCustomerId && eq.customer_id === preferredCustomerId
    );
    const baseScore =
      check.reason === 'trailing_zeros'
        ? 920
        : check.reason === 'leading_zeros'
        ? 900
        : 880;
    matches.push({
      equipment: eq,
      score: baseScore + (isSameCustomer ? 150 : 0),
      isSameCustomer,
      reason: check.reason,
      reasonLabel: getZeroReasonLabel(check.reason),
    });
  }

  return matches.sort((a, b) => b.score - a.score);
}

/**
 * Detecta grupos de equipos en Parque / Reparaciones cuyo Nº de Serie comparte la misma
 * raíz canónica (variaciones de `00` finales y/o `0` iniciales) para revisarlos y fusionarlos.
 */
export function findPotentialDuplicateEquipments(
  equipments: readonly Equipment[]
): DuplicateEquipmentGroup[] {
  const buckets = new Map<string, Equipment[]>();

  for (const eq of equipments) {
    const root = getSerialCanonicalRoot(eq.serial_number);
    if (root.length < MIN_ZERO_VARIATION_ROOT_LEN) continue;
    const list = buckets.get(root) || [];
    list.push(eq);
    buckets.set(root, list);
  }

  const groups: DuplicateEquipmentGroup[] = [];
  for (const [rootKey, list] of buckets.entries()) {
    if (list.length < 2) continue;

    // Ordenar colocando primero el mejor candidato a principal
    const sorted = [...list].sort((a, b) => {
      const scoreEquip = (e: Equipment) =>
        (e.status === 'active' ? 100 : e.status === 'workshop' ? 50 : 0) +
        (e.customer_id ? 30 : 0) +
        (e.model && e.model !== 'Equipo sin modelo' ? 20 : 0) +
        Math.min(20, normalizeSerialNumber(e.serial_number).length);
      return scoreEquip(b) - scoreEquip(a);
    });

    const reasons = new Set<SerialZeroVariationReason>();
    for (let i = 0; i < sorted.length; i += 1) {
      for (let j = i + 1; j < sorted.length; j += 1) {
        const res = areSerialsLikelySameMachine(
          sorted[i].serial_number,
          sorted[j].serial_number
        );
        if (res.match && res.reason && res.reason !== 'exact') {
          reasons.add(res.reason);
        }
      }
    }

    let reasonLabel = 'Variación de ceros (00 / 0 inicial)';
    if (reasons.size === 1) {
      if (reasons.has('trailing_zeros')) reasonLabel = 'Variación de 00 finales';
      else if (reasons.has('leading_zeros')) reasonLabel = 'Variación de 0 inicial';
    }

    groups.push({ rootKey, equipments: sorted, reasonLabel });
  }

  return groups;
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

const AVG_DAYS_PER_MONTH = 30.4375;
const MIN_MONTHLY_ESTIMATE_DAYS = 7;
const MIN_INTERVAL_RATE_DAYS = 5;
const SUSPICIOUS_SINGLE_JUMP_COPIES = 150_000;

function computeMonthlyRate(
  delta: number | null,
  elapsedDays: number | null,
  minDays: number
): number | null {
  if (delta === null || elapsedDays === null) return null;
  if (delta < 0 || elapsedDays < minDays) return null;
  return Math.round((delta / elapsedDays) * AVG_DAYS_PER_MONTH);
}

function estimateChannelMonthlyRate(
  pointsAsc: readonly EquipmentMeterPoint[],
  pickValue: (pt: EquipmentMeterPoint) => number | null
): number | null {
  let first: { val: number; ms: number; taskId: string } | null = null;
  let last: { val: number; ms: number; taskId: string } | null = null;
  for (const pt of pointsAsc) {
    const val = pickValue(pt);
    const ms = Date.parse(pt.dateIso);
    if (val === null || Number.isNaN(ms)) continue;
    if (!first) first = { val, ms, taskId: pt.taskId };
    last = { val, ms, taskId: pt.taskId };
  }
  if (!first || !last || first.taskId === last.taskId) return null;
  const elapsedDays = (last.ms - first.ms) / 86_400_000;
  return computeMonthlyRate(last.val - first.val, elapsedDays, MIN_MONTHLY_ESTIMATE_DAYS);
}

/**
 * Construye el historial operativo completo de un equipo por su Nº de Serie
 * (estrictamente CXC no externas y RMA): partes asociados, evolución de
 * contadores CXC con variación entre visitas, media mensual estimada,
 * piezas sustituidas e indicador de reincidencia.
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
      estimatedMonthlyCopies: null,
      estimatedMonthlyBw: null,
      estimatedMonthlyColor: null,
      meterSpanDays: null,
      hasNegativeMeterDelta: false,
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
    (a.completed_at || a.created_at || '').localeCompare(b.completed_at || b.created_at || '')
  );

  const meterHistoryAsc: EquipmentMeterPoint[] = [];
  let prevTotal: number | null = null;
  let prevMs: number | null = null;
  let hasNegativeMeterDelta = false;
  for (const t of chronologicalAsc) {
    const bw = typeof t.meter_bw === 'number' && Number.isFinite(t.meter_bw) ? t.meter_bw : null;
    const color =
      typeof t.meter_color === 'number' && Number.isFinite(t.meter_color) ? t.meter_color : null;
    if (bw === null && color === null) continue;
    const total = (bw ?? 0) + (color ?? 0);
    const dateIso = t.completed_at || t.created_at;
    const curMs = Date.parse(dateIso);
    const intervalDays =
      prevMs !== null && !Number.isNaN(curMs)
        ? Math.max(0, Math.round((curMs - prevMs) / 86_400_000))
        : null;
    const exactIntervalDays =
      prevMs !== null && !Number.isNaN(curMs) ? (curMs - prevMs) / 86_400_000 : null;
    const deltaTotal = prevTotal !== null ? total - prevTotal : null;
    if (deltaTotal !== null && deltaTotal < 0) {
      hasNegativeMeterDelta = true;
    }
    const monthlyRateTotal = computeMonthlyRate(
      deltaTotal,
      exactIntervalDays,
      MIN_INTERVAL_RATE_DAYS
    );
    prevTotal = total;
    if (!Number.isNaN(curMs)) prevMs = curMs;
    meterHistoryAsc.push({
      taskId: t.id,
      code: t.code,
      dateIso,
      meterBw: bw,
      meterColor: color,
      total,
      deltaTotal,
      intervalDays,
      monthlyRateTotal,
      status: normalizeTaskStatus(t.status),
    });
  }

  const meterHistory = [...meterHistoryAsc].reverse();

  let meterSpanDays: number | null = null;
  if (meterHistoryAsc.length >= 2) {
    const firstMs = Date.parse(meterHistoryAsc[0].dateIso);
    const lastMs = Date.parse(meterHistoryAsc[meterHistoryAsc.length - 1].dateIso);
    if (!Number.isNaN(firstMs) && !Number.isNaN(lastMs) && lastMs >= firstMs) {
      meterSpanDays = Math.round((lastMs - firstMs) / 86_400_000);
    }
  }

  const estimatedMonthlyCopies = hasNegativeMeterDelta
    ? null
    : estimateChannelMonthlyRate(meterHistoryAsc, (pt) => pt.total);
  const estimatedMonthlyBw = hasNegativeMeterDelta
    ? null
    : estimateChannelMonthlyRate(meterHistoryAsc, (pt) => pt.meterBw);
  const estimatedMonthlyColor = hasNegativeMeterDelta
    ? null
    : estimateChannelMonthlyRate(meterHistoryAsc, (pt) => pt.meterColor);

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
    estimatedMonthlyCopies,
    estimatedMonthlyBw,
    estimatedMonthlyColor,
    meterSpanDays,
    hasNegativeMeterDelta,
    tasks: matchingTasks,
    meterHistory,
    materialsHistory,
  };
}

function parseNonNegativeMeterInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.round(parsed);
}

function formatMeterDateShortEs(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
  });
}

function findLatestChannelRef(
  sortedDesc: readonly EquipmentMeterPoint[],
  pick: (pt: EquipmentMeterPoint) => number | null
): CxcMeterReferencePoint | null {
  for (const pt of sortedDesc) {
    const val = pick(pt);
    if (val !== null) {
      return { value: val, code: pt.code, dateIso: pt.dateIso };
    }
  }
  return null;
}

function validateSingleMeterChannel(
  field: 'bw' | 'color',
  label: string,
  enteredValue: number | null,
  previous: CxcMeterReferencePoint | null
): CxcMeterFieldValidation | null {
  if (enteredValue === null || !previous) return null;
  const dateHint = formatMeterDateShortEs(previous.dateIso);
  const whenStr = dateHint ? `${previous.code} · ${dateHint}` : previous.code;

  if (enteredValue < previous.value) {
    const timesTen = enteredValue * 10;
    const isLikelyMissingDigit =
      enteredValue > 0 &&
      timesTen >= previous.value &&
      timesTen <= Math.max(previous.value * 1.5, previous.value + 50_000);

    return {
      field,
      kind: 'lower_than_previous',
      enteredValue,
      previousValue: previous.value,
      previousCode: previous.code,
      previousDateIso: previous.dateIso,
      suggestedValue: isLikelyMissingDigit ? timesTen : undefined,
      message: `El contador ${label} (${enteredValue.toLocaleString('es-ES')}) es inferior al último registrado (${previous.value.toLocaleString('es-ES')} en ${whenStr}). ¿Falta un dígito o hubo reinicio?`,
    };
  }

  const delta = enteredValue - previous.value;
  if (previous.value > 0 && delta >= SUSPICIOUS_SINGLE_JUMP_COPIES) {
    return {
      field,
      kind: 'suspicious_high_jump',
      enteredValue,
      previousValue: previous.value,
      previousCode: previous.code,
      previousDateIso: previous.dateIso,
      message: `Incremento muy elevado en ${label} (+${delta.toLocaleString('es-ES')} copias respecto a ${previous.value.toLocaleString('es-ES')} en ${whenStr}). Comprueba que no sobre ningún dígito.`,
    };
  }

  return null;
}

/**
 * Valida de forma no bloqueante las lecturas CXC introducidas comparándolas
 * con el historial registrado para evitar errores de dedo (dígitos omitidos o sobrantes).
 */
export function validateCxcMeterReadings(
  meterHistory: readonly EquipmentMeterPoint[],
  input: {
    bwInput: string;
    colorInput: string;
    isExternalMachine?: boolean;
    excludeTaskId?: string;
  }
): CxcMeterValidationResult {
  if (input.isExternalMachine) {
    return {
      warnings: [],
      latestReference: { bw: null, color: null, total: null },
    };
  }

  const relevantDesc = [...meterHistory]
    .filter((pt) => pt.taskId !== input.excludeTaskId)
    .sort((a, b) => (b.dateIso || '').localeCompare(a.dateIso || ''));

  const latestBw = findLatestChannelRef(relevantDesc, (pt) => pt.meterBw);
  const latestColor = findLatestChannelRef(relevantDesc, (pt) => pt.meterColor);
  const latestTotal = findLatestChannelRef(relevantDesc, (pt) => pt.total);

  const bwVal = parseNonNegativeMeterInput(input.bwInput);
  const colorVal = parseNonNegativeMeterInput(input.colorInput);

  const warnings: CxcMeterFieldValidation[] = [];
  const bwWarning = validateSingleMeterChannel('bw', 'B/N', bwVal, latestBw);
  if (bwWarning) warnings.push(bwWarning);

  const colorWarning = validateSingleMeterChannel('color', 'Color', colorVal, latestColor);
  if (colorWarning) warnings.push(colorWarning);

  return {
    warnings,
    latestReference: {
      bw: latestBw,
      color: latestColor,
      total: latestTotal,
    },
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
    const eqRoot = getSerialCanonicalRoot(eq.serial_number).toLowerCase();
    const queryRoot =
      compactQuery.length >= MIN_ZERO_VARIATION_ROOT_LEN
        ? getSerialCanonicalRoot(compactQuery).toLowerCase()
        : '';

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

    return (
      tokens.every((tok) => {
        if (hay.includes(tok)) return true;
        const compactTok = tok.replace(/[^a-z0-9]/g, '');
        if (compactTok.length < 2) return false;
        if (normalizeSerialNumber(eq.serial_number).toLowerCase().includes(compactTok)) {
          return true;
        }
        return (
          compactTok.length >= MIN_ZERO_VARIATION_ROOT_LEN &&
          eqRoot === getSerialCanonicalRoot(compactTok).toLowerCase()
        );
      }) ||
      (compactQuery.length >= 3 &&
        normalizeSerialNumber(eq.serial_number).toLowerCase().includes(compactQuery)) ||
      (queryRoot.length >= MIN_ZERO_VARIATION_ROOT_LEN && eqRoot === queryRoot)
    );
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
    'Media Mensual Est.',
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
      escapeCsvCell(
        row.history.estimatedMonthlyCopies != null
          ? row.history.estimatedMonthlyCopies
          : ''
      ),
      escapeCsvCell(row.equipment.notes),
    ].join(';')
  );

  return `\uFEFF${[headers.map(escapeCsvCell).join(';'), ...csvRows].join('\r\n')}`;
}

export interface ProblematicEquipmentAlert {
  normalizedSerial: string;
  serialNumber: string;
  model: string;
  customerName: string;
  incidents60d: number;
  openTasks: number;
  totalPartsReplaced60d: number;
  latestIncidentAt: string;
}

/**
 * Detecta equipos con reincidencia problemática (por defecto >= 3 incidencias CXC/RMA
 * en los últimos 60 días), excluyendo máquinas externas, instalaciones y tareas generales.
 */
export function findProblematicEquipments(
  tasks: readonly Task[],
  options?: { windowDays?: number; minIncidents?: number; now?: Date }
): ProblematicEquipmentAlert[] {
  const windowDays = Math.max(1, options?.windowDays ?? 60);
  const minIncidents = Math.max(2, options?.minIncidents ?? 3);
  const now = options?.now ?? new Date();
  const cutoffMs = now.getTime() - windowDays * 86_400_000;

  const grouped = new Map<string, Task[]>();
  for (const t of tasks) {
    if (!isEquipmentTrackedTask(t)) continue;
    const createdMs = Date.parse(t.created_at);
    if (Number.isNaN(createdMs) || createdMs < cutoffMs) continue;
    const key = normalizeSerialNumber(t.equipment_sn);
    const bucket = grouped.get(key) || [];
    bucket.push(t);
    grouped.set(key, bucket);
  }

  const alerts: ProblematicEquipmentAlert[] = [];
  for (const [normalizedSerial, list] of grouped.entries()) {
    if (list.length < minIncidents) continue;

    const sortedDesc = [...list].sort((a, b) =>
      (b.created_at || '').localeCompare(a.created_at || '')
    );

    let openTasks = 0;
    let totalPartsReplaced60d = 0;
    for (const t of sortedDesc) {
      const st = normalizeTaskStatus(t.status);
      if (st !== 'completed' && st !== 'cancelled') openTasks += 1;
      const mats = Array.isArray(t.materials_used) ? t.materials_used : [];
      for (const m of mats) {
        if ((m.name || '').trim()) {
          totalPartsReplaced60d += Math.max(1, Number(m.qty) || 1);
        }
      }
    }

    const latest = sortedDesc[0];
    const serialNumber =
      sortedDesc.find((t) => Boolean(t.equipment_sn?.trim()))?.equipment_sn?.trim() ||
      normalizedSerial;
    const model =
      sortedDesc.find((t) => Boolean(t.equipment_ref?.trim()))?.equipment_ref?.trim() ||
      'Equipo sin modelo';
    const customerName =
      sortedDesc.find((t) => Boolean(t.customer?.name?.trim()))?.customer?.name?.trim() ||
      'Sin cliente asignado';

    alerts.push({
      normalizedSerial,
      serialNumber,
      model,
      customerName,
      incidents60d: sortedDesc.length,
      openTasks,
      totalPartsReplaced60d,
      latestIncidentAt: latest.created_at,
    });
  }

  return alerts.sort((a, b) => {
    if (b.incidents60d !== a.incidents60d) return b.incidents60d - a.incidents60d;
    if (b.openTasks !== a.openTasks) return b.openTasks - a.openTasks;
    return b.latestIncidentAt.localeCompare(a.latestIncidentAt);
  });
}
