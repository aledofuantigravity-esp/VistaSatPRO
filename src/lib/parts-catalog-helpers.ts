import { DEPARTMENT_META, resolveDepartment } from '@/lib/departments';
import { normalizeSearchText } from '@/lib/search-helpers';
import { getTaskTypeShortLabel } from '@/lib/task-type-labels';
import {
  normalizeTaskStatus,
  resolveTaskType,
  TASK_STATUS_META,
  type Department,
  type PartCatalogItem,
  type Task,
  type TaskStatus,
  type TaskType,
} from '@/types/database';

export type PartCatalogSortOption = 'name_asc' | 'usage_desc';

export interface PartCatalogSearchResult {
  items: PartCatalogItem[];
  totalMatches: number;
}

/**
 * Normaliza el nombre de un producto o servicio para detectar duplicados
 * ignorando mayúsculas, tildes y espacios repetidos.
 */
export function normalizeCatalogPartKey(name?: string | null): string {
  return (name ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function normalizeCompactRef(value?: string | null): string {
  if (!value) return '';
  return normalizeSearchText(value).replace(/[^a-z0-9]/g, '');
}

function comparePartsByUsageAndName(
  a: PartCatalogItem,
  b: PartCatalogItem,
  usageCounts?: Record<string, number>
): number {
  if (usageCounts) {
    const ua = usageCounts[a.id] ?? 0;
    const ub = usageCounts[b.id] ?? 0;
    if (ub !== ua) return ub - ua;
  }
  return a.name.localeCompare(b.name, 'es');
}

/**
 * Busca productos/servicios en el catálogo sin tildes ni mayúsculas,
 * ordenando por relevancia (nombre, referencia, categoría) y frecuencia de uso.
 */
export function searchPartsCatalog(
  parts: readonly PartCatalogItem[],
  query: string,
  options?: {
    limit?: number;
    usageCounts?: Record<string, number>;
  }
): PartCatalogSearchResult {
  const limit = Math.max(1, options?.limit ?? 12);
  const usageCounts = options?.usageCounts;
  const normQuery = normalizeSearchText(query);

  if (!normQuery) {
    const sorted = [...parts].sort((a, b) =>
      comparePartsByUsageAndName(a, b, usageCounts)
    );
    return {
      items: sorted.slice(0, limit),
      totalMatches: sorted.length,
    };
  }

  const tokens = normQuery.split(' ').filter(Boolean);
  const compactQuery = normalizeCompactRef(query);
  const scored: Array<{ part: PartCatalogItem; score: number }> = [];

  for (const part of parts) {
    const normName = normalizeSearchText(part.name);
    const normRef = normalizeSearchText(part.ref);
    const compactRef = normalizeCompactRef(part.ref);
    const normCat = normalizeSearchText(part.category);
    const normNotes = normalizeSearchText(part.notes);

    const combined = [normName, normRef, compactRef, normCat, normNotes]
      .filter(Boolean)
      .join(' ');

    const allTokensMatch = tokens.every((tok) => {
      if (combined.includes(tok)) return true;
      const compactTok = tok.replace(/[^a-z0-9]/g, '');
      return compactTok.length >= 2 && compactRef.includes(compactTok);
    });

    if (!allTokensMatch) continue;

    let score = 25;
    if (normName.startsWith(normQuery)) {
      score = 100;
    } else if (normName.split(' ').some((w) => w.startsWith(normQuery))) {
      score = 80;
    } else if (
      normRef === normQuery ||
      (compactQuery.length >= 2 && compactRef.includes(compactQuery))
    ) {
      score = 75;
    } else if (normName.includes(normQuery)) {
      score = 65;
    } else if (normCat.includes(normQuery)) {
      score = 40;
    }

    scored.push({ part, score });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return comparePartsByUsageAndName(a.part, b.part, usageCounts);
  });

  return {
    items: scored.slice(0, limit).map((s) => s.part),
    totalMatches: scored.length,
  };
}

export interface PartUsageStat {
  taskCount: number;
  totalUnits: number;
  lastUsedAt: string | null;
}

export type PartUsageSource = 'material' | 'installation_product';

export interface PartUsageEntry {
  id: string;
  taskId: string;
  taskCode: string;
  taskType: TaskType;
  taskStatus: TaskStatus;
  department: Department;
  customerId: string | null;
  customerName: string;
  customerCity: string | null;
  technicianName: string;
  equipmentRef: string | null;
  equipmentSn: string | null;
  crmDeliveryNote: string | null;
  source: PartUsageSource;
  qty: number;
  usedAt: string;
  problemDesc: string;
  estimatedCost: number | null;
}

export interface PartTopCustomerStat {
  customerId: string | null;
  customerName: string;
  taskCount: number;
  totalUnits: number;
}

export interface PartTopEquipmentStat {
  model: string;
  serialNumber: string | null;
  taskCount: number;
  totalUnits: number;
}

export interface PartUsageHistorySummary {
  totalTasks: number;
  openTasks: number;
  completedTasks: number;
  totalUnits: number;
  materialUnits: number;
  installationUnits: number;
  totalEstimatedCost: number | null;
  firstUsedAt: string | null;
  lastUsedAt: string | null;
  topCustomers: PartTopCustomerStat[];
  topEquipments: PartTopEquipmentStat[];
  entries: PartUsageEntry[];
}

/**
 * Calcula estadísticas resumidas de uso (partes distintos, unidades totales y último uso)
 * por cada elemento del catálogo, aislando por departamento y clave normalizada.
 */
export function computePartsUsageStats(
  parts: readonly Pick<PartCatalogItem, 'id' | 'name' | 'department'>[],
  tasks: readonly (Pick<
    Task,
    'id' | 'department' | 'deleted_at' | 'materials_used' | 'installation_products'
  > &
    Partial<Pick<Task, 'created_at' | 'updated_at' | 'completed_at'>>)[]
): Record<string, PartUsageStat> {
  const keyToPartIds = new Map<string, string[]>();
  const stats: Record<string, PartUsageStat> = {};

  for (const part of parts) {
    const dept: Department = resolveDepartment(part.department);
    const key = `${dept}::${normalizeCatalogPartKey(part.name)}`;
    const list = keyToPartIds.get(key) || [];
    list.push(part.id);
    keyToPartIds.set(key, list);
    stats[part.id] = { taskCount: 0, totalUnits: 0, lastUsedAt: null };
  }

  for (const task of tasks) {
    if (task.deleted_at) continue;
    const dept: Department = resolveDepartment(task.department);
    const unitsByKey = new Map<string, number>();

    const mats = Array.isArray(task.materials_used) ? task.materials_used : [];
    for (const m of mats) {
      const k = normalizeCatalogPartKey(m?.name);
      if (!k) continue;
      const fullKey = `${dept}::${k}`;
      const qty = Math.max(1, Number(m?.qty) || 1);
      unitsByKey.set(fullKey, (unitsByKey.get(fullKey) ?? 0) + qty);
    }

    const prods = Array.isArray(task.installation_products)
      ? task.installation_products
      : [];
    for (const p of prods) {
      const k = normalizeCatalogPartKey(p?.name);
      if (!k) continue;
      const fullKey = `${dept}::${k}`;
      const qty = Math.max(1, Number(p?.qty) || 1);
      unitsByKey.set(fullKey, (unitsByKey.get(fullKey) ?? 0) + qty);
    }

    const taskDate = task.completed_at || task.updated_at || task.created_at || null;

    for (const [fullKey, unitsInTask] of unitsByKey.entries()) {
      const ids = keyToPartIds.get(fullKey);
      if (!ids) continue;
      for (const id of ids) {
        const curr = stats[id];
        curr.taskCount += 1;
        curr.totalUnits += unitsInTask;
        if (taskDate && (!curr.lastUsedAt || taskDate > curr.lastUsedAt)) {
          curr.lastUsedAt = taskDate;
        }
      }
    }
  }

  return stats;
}

/**
 * Cuenta en cuántos partes activos (no eliminados) aparece cada producto o material del catálogo,
 * aislando por departamento y clave normalizada.
 */
export function computePartsUsageCounts(
  parts: readonly Pick<PartCatalogItem, 'id' | 'name' | 'department'>[],
  tasks: readonly Pick<
    Task,
    'id' | 'department' | 'deleted_at' | 'materials_used' | 'installation_products'
  >[]
): Record<string, number> {
  const fullStats = computePartsUsageStats(
    parts,
    tasks as readonly Pick<
      Task,
      | 'id'
      | 'department'
      | 'deleted_at'
      | 'materials_used'
      | 'installation_products'
      | 'created_at'
      | 'updated_at'
      | 'completed_at'
    >[]
  );
  const counts: Record<string, number> = {};
  for (const part of parts) {
    counts[part.id] = fullStats[part.id]?.taskCount ?? 0;
  }
  return counts;
}

/**
 * Construye la trazabilidad completa de usos de un producto/servicio del catálogo
 * a partir de los partes activos de su departamento.
 */
export function buildPartUsageHistory(
  part: PartCatalogItem,
  tasks: readonly Task[]
): PartUsageHistorySummary {
  const targetDept = resolveDepartment(part.department);
  const targetKey = normalizeCatalogPartKey(part.name);
  const unitCost =
    part.unit_cost !== null &&
    part.unit_cost !== undefined &&
    Number.isFinite(Number(part.unit_cost))
      ? Number(part.unit_cost)
      : null;

  const entries: PartUsageEntry[] = [];
  const seenTaskIds = new Set<string>();
  let openTasks = 0;
  let completedTasks = 0;
  let totalUnits = 0;
  let materialUnits = 0;
  let installationUnits = 0;
  let firstUsedAt: string | null = null;
  let lastUsedAt: string | null = null;

  const customerAgg = new Map<
    string,
    { customerId: string | null; customerName: string; taskIds: Set<string>; totalUnits: number }
  >();
  const equipmentAgg = new Map<
    string,
    { model: string; serialNumber: string | null; taskIds: Set<string>; totalUnits: number }
  >();

  for (const task of tasks) {
    if (task.deleted_at) continue;
    if (resolveDepartment(task.department) !== targetDept) continue;
    if (!targetKey) continue;

    let matQtyInTask = 0;
    for (const m of Array.isArray(task.materials_used) ? task.materials_used : []) {
      if (normalizeCatalogPartKey(m?.name) === targetKey) {
        matQtyInTask += Math.max(1, Number(m?.qty) || 1);
      }
    }

    let instQtyInTask = 0;
    for (const p of Array.isArray(task.installation_products)
      ? task.installation_products
      : []) {
      if (normalizeCatalogPartKey(p?.name) === targetKey) {
        instQtyInTask += Math.max(1, Number(p?.qty) || 1);
      }
    }

    if (matQtyInTask === 0 && instQtyInTask === 0) continue;

    const usedAt = task.completed_at || task.created_at || task.updated_at;
    const taskType = resolveTaskType(task);
    const taskStatus = normalizeTaskStatus(task.status);
    const customerName = task.customer?.name?.trim() || 'Cliente';
    const customerCity = task.customer?.city?.trim() || null;
    const technicianName = task.assignee?.full_name?.trim() || 'Sin asignar';

    if (!seenTaskIds.has(task.id)) {
      seenTaskIds.add(task.id);
      if (taskStatus === 'completed') completedTasks += 1;
      else if (taskStatus !== 'cancelled') openTasks += 1;

      if (usedAt) {
        if (!firstUsedAt || usedAt < firstUsedAt) firstUsedAt = usedAt;
        if (!lastUsedAt || usedAt > lastUsedAt) lastUsedAt = usedAt;
      }
    }

    const totalUnitsInTask = matQtyInTask + instQtyInTask;
    totalUnits += totalUnitsInTask;
    materialUnits += matQtyInTask;
    installationUnits += instQtyInTask;

    const custKey = task.customer_id || `name:${customerName.toLowerCase()}`;
    const cBucket = customerAgg.get(custKey) || {
      customerId: task.customer_id || null,
      customerName,
      taskIds: new Set<string>(),
      totalUnits: 0,
    };
    cBucket.taskIds.add(task.id);
    cBucket.totalUnits += totalUnitsInTask;
    customerAgg.set(custKey, cBucket);

    const cleanModel = task.equipment_ref?.trim() || '';
    const cleanSn = task.equipment_sn?.trim() || '';
    if (cleanModel || cleanSn) {
      const eqKey = cleanSn
        ? `sn:${cleanSn.toUpperCase().replace(/[^A-Z0-9]/g, '')}`
        : `model:${cleanModel.toLowerCase()}`;
      const eBucket = equipmentAgg.get(eqKey) || {
        model: cleanModel || `Equipo S/N ${cleanSn}`,
        serialNumber: cleanSn || null,
        taskIds: new Set<string>(),
        totalUnits: 0,
      };
      if (!eBucket.serialNumber && cleanSn) eBucket.serialNumber = cleanSn;
      eBucket.taskIds.add(task.id);
      eBucket.totalUnits += totalUnitsInTask;
      equipmentAgg.set(eqKey, eBucket);
    }

    const pushEntry = (source: PartUsageSource, qty: number) => {
      entries.push({
        id: `${task.id}-${source}`,
        taskId: task.id,
        taskCode: task.code,
        taskType,
        taskStatus,
        department: targetDept,
        customerId: task.customer_id || null,
        customerName,
        customerCity,
        technicianName,
        equipmentRef: cleanModel || null,
        equipmentSn: cleanSn || null,
        crmDeliveryNote: task.crm_delivery_note?.trim() || null,
        source,
        qty,
        usedAt,
        problemDesc: task.problem_desc?.trim() || '',
        estimatedCost: unitCost !== null ? Number((unitCost * qty).toFixed(2)) : null,
      });
    };

    if (matQtyInTask > 0) pushEntry('material', matQtyInTask);
    if (instQtyInTask > 0) pushEntry('installation_product', instQtyInTask);
  }

  entries.sort((a, b) => (b.usedAt || '').localeCompare(a.usedAt || ''));

  const topCustomers: PartTopCustomerStat[] = Array.from(customerAgg.values())
    .map((c) => ({
      customerId: c.customerId,
      customerName: c.customerName,
      taskCount: c.taskIds.size,
      totalUnits: c.totalUnits,
    }))
    .sort((a, b) => {
      if (b.totalUnits !== a.totalUnits) return b.totalUnits - a.totalUnits;
      return b.taskCount - a.taskCount;
    })
    .slice(0, 6);

  const topEquipments: PartTopEquipmentStat[] = Array.from(equipmentAgg.values())
    .map((e) => ({
      model: e.model,
      serialNumber: e.serialNumber,
      taskCount: e.taskIds.size,
      totalUnits: e.totalUnits,
    }))
    .sort((a, b) => {
      if (b.totalUnits !== a.totalUnits) return b.totalUnits - a.totalUnits;
      return b.taskCount - a.taskCount;
    })
    .slice(0, 6);

  return {
    totalTasks: seenTaskIds.size,
    openTasks,
    completedTasks,
    totalUnits,
    materialUnits,
    installationUnits,
    totalEstimatedCost:
      unitCost !== null ? Number((unitCost * totalUnits).toFixed(2)) : null,
    firstUsedAt,
    lastUsedAt,
    topCustomers,
    topEquipments,
    entries,
  };
}

/**
 * Ordena elementos del catálogo por nombre A–Z o por mayor número de usos en partes.
 */
export function sortPartsCatalog(
  parts: readonly PartCatalogItem[],
  usageCounts: Record<string, number>,
  sortBy: PartCatalogSortOption
): PartCatalogItem[] {
  const list = [...parts];
  if (sortBy === 'usage_desc') {
    return list.sort((a, b) => comparePartsByUsageAndName(a, b, usageCounts));
  }
  return list.sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * Genera un CSV UTF-8 con BOM y separador `;` del catálogo de productos/servicios.
 */
export function buildPartsCatalogCsv(
  parts: readonly PartCatalogItem[],
  usageCounts: Record<string, number>
): string {
  const headers = [
    'Nombre',
    'Referencia',
    'Categoría',
    'Departamento',
    'Coste Unit.',
    'Estado',
    'Usos en Partes',
    'Notas',
  ];

  const rows = parts.map((p) =>
    [
      escapeCsvCell(p.name),
      escapeCsvCell(p.ref),
      escapeCsvCell(p.category),
      escapeCsvCell(DEPARTMENT_META[resolveDepartment(p.department)].label),
      escapeCsvCell(p.unit_cost != null ? p.unit_cost.toFixed(2) : ''),
      escapeCsvCell(p.is_active ? 'Activo' : 'Inactivo'),
      escapeCsvCell(usageCounts[p.id] ?? 0),
      escapeCsvCell(p.notes),
    ].join(';')
  );

  return `\uFEFF${[headers.map(escapeCsvCell).join(';'), ...rows].join('\r\n')}`;
}

/**
 * Genera un CSV UTF-8 con el historial detallado de usos de un producto/servicio concreto.
 */
export function buildPartUsageCsv(
  part: PartCatalogItem,
  summary: PartUsageHistorySummary
): string {
  const headers = [
    'Producto / Servicio',
    'Referencia',
    'Fecha',
    'Parte',
    'Tipo',
    'Estado',
    'Origen',
    'Cantidad',
    'Cliente',
    'Ciudad',
    'Técnico',
    'Equipo / Modelo',
    'Nº de Serie',
    'Albarán CRM',
    'Coste Estimado (€)',
  ];

  const rows = summary.entries.map((entry) => {
    const dateStr = entry.usedAt
      ? new Date(entry.usedAt).toLocaleDateString('es-ES', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        })
      : '';
    return [
      escapeCsvCell(part.name),
      escapeCsvCell(part.ref),
      escapeCsvCell(dateStr),
      escapeCsvCell(entry.taskCode),
      escapeCsvCell(getTaskTypeShortLabel(entry.taskType, entry.department)),
      escapeCsvCell(TASK_STATUS_META[entry.taskStatus]?.label || entry.taskStatus),
      escapeCsvCell(
        entry.source === 'installation_product'
          ? 'Producto a instalar/montar'
          : 'Repuesto / Material'
      ),
      escapeCsvCell(entry.qty),
      escapeCsvCell(entry.customerName),
      escapeCsvCell(entry.customerCity),
      escapeCsvCell(entry.technicianName),
      escapeCsvCell(entry.equipmentRef),
      escapeCsvCell(entry.equipmentSn),
      escapeCsvCell(entry.crmDeliveryNote),
      escapeCsvCell(entry.estimatedCost != null ? entry.estimatedCost.toFixed(2) : ''),
    ].join(';');
  });

  return `\uFEFF${[headers.map(escapeCsvCell).join(';'), ...rows].join('\r\n')}`;
}
