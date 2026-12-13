import { DEPARTMENT_META, resolveDepartment } from '@/lib/departments';
import { normalizeSearchText } from '@/lib/search-helpers';
import type { Department, PartCatalogItem, Task } from '@/types/database';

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
  const keyToPartIds = new Map<string, string[]>();
  for (const part of parts) {
    const dept: Department = resolveDepartment(part.department);
    const key = `${dept}::${normalizeCatalogPartKey(part.name)}`;
    const list = keyToPartIds.get(key) || [];
    list.push(part.id);
    keyToPartIds.set(key, list);
  }

  const counts: Record<string, number> = {};
  for (const part of parts) {
    counts[part.id] = 0;
  }

  for (const task of tasks) {
    if (task.deleted_at) continue;
    const dept: Department = resolveDepartment(task.department);
    const seenKeysInTask = new Set<string>();

    const mats = Array.isArray(task.materials_used) ? task.materials_used : [];
    for (const m of mats) {
      const k = normalizeCatalogPartKey(m?.name);
      if (k) seenKeysInTask.add(`${dept}::${k}`);
    }

    const prods = Array.isArray(task.installation_products)
      ? task.installation_products
      : [];
    for (const p of prods) {
      const k = normalizeCatalogPartKey(p?.name);
      if (k) seenKeysInTask.add(`${dept}::${k}`);
    }

    for (const fullKey of seenKeysInTask) {
      const ids = keyToPartIds.get(fullKey);
      if (!ids) continue;
      for (const id of ids) {
        counts[id] = (counts[id] ?? 0) + 1;
      }
    }
  }

  return counts;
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
