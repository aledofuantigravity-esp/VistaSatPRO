import { normalizeSearchText } from '@/lib/search-helpers';
import { normalizeTaskStatus, type Customer, type Task } from '@/types/database';

export type CustomerSortOption = 'name_asc' | 'active_desc' | 'total_desc';

export interface DuplicateCustomerMatch {
  customer: Customer;
  reason: 'tax_id' | 'name';
  label: string;
}

export interface CustomerStats {
  total: number;
  active: number;
  completed: number;
  cancelled: number;
  lastActivityAt: string | null;
}

const COMPANY_SUFFIXES_REGEX =
  /\b(s\s*l\s*u|s\s*l\s*p|s\s*l\s*l|s\s*l|s\s*a\s*u|s\s*a|c\s*b|s\s*c\s*p|s\s*c|coop)$/i;

/**
 * Normaliza un nombre de empresa/cliente para detectar posibles duplicados:
 * quita tildes, puntuación y formas societarias habituales (S.L., S.A., S.L.U., etc.).
 */
export function normalizeCompanyNameForDuplicate(value?: string | null): string {
  const base = normalizeSearchText(value)
    .replace(/[.,\-/_()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!base) return '';
  return base
    .replace(COMPANY_SUFFIXES_REGEX, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normaliza un CIF / NIF eliminando espacios, guiones y puntos en mayúsculas.
 */
export function normalizeTaxId(value?: string | null): string {
  if (!value) return '';
  return value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/**
 * Detecta posibles clientes duplicados en el directorio por CIF/NIF exacto o nombre muy parecido.
 */
export function findPotentialDuplicateCustomers(
  input: {
    name?: string | null;
    taxId?: string | null;
    excludeCustomerId?: string | null;
  },
  existing: readonly Customer[]
): DuplicateCustomerMatch[] {
  const normTax = normalizeTaxId(input.taxId);
  const normName = normalizeCompanyNameForDuplicate(input.name);
  if (normTax.length < 5 && normName.length < 3) return [];

  const matches: DuplicateCustomerMatch[] = [];
  const seenIds = new Set<string>();

  // Priorizar coincidencia exacta por CIF/NIF
  if (normTax.length >= 5) {
    for (const c of existing) {
      if (input.excludeCustomerId && c.id === input.excludeCustomerId) continue;
      const cTax = normalizeTaxId(c.tax_id);
      if (cTax && cTax === normTax) {
        matches.push({ customer: c, reason: 'tax_id', label: 'Mismo CIF / NIF' });
        seenIds.add(c.id);
      }
    }
  }

  // Coincidencia por nombre normalizado
  if (normName.length >= 3) {
    for (const c of existing) {
      if (seenIds.has(c.id)) continue;
      if (input.excludeCustomerId && c.id === input.excludeCustomerId) continue;
      const cName = normalizeCompanyNameForDuplicate(c.name);
      if (!cName || cName.length < 3) continue;

      const exact = cName === normName;
      const partial =
        normName.length >= 5 &&
        cName.length >= 5 &&
        (cName.includes(normName) || normName.includes(cName));

      if (exact || partial) {
        matches.push({
          customer: c,
          reason: 'name',
          label: exact ? 'Nombre coincidente' : 'Nombre muy parecido',
        });
        seenIds.add(c.id);
      }
    }
  }

  return matches.slice(0, 4);
}

/**
 * Construye una URL oficial de WhatsApp (`https://wa.me/...`) a partir de un teléfono.
 * Para números españoles estándar de 9 dígitos añade automáticamente el prefijo 34.
 */
export function buildWhatsAppUrl(phone?: string | null): string | null {
  if (!phone) return null;
  const cleaned = phone.trim().replace(/[^\d+]/g, '');
  if (!cleaned) return null;

  let normalized = cleaned;
  if (normalized.startsWith('00')) {
    normalized = `+${normalized.slice(2)}`;
  }

  if (normalized.startsWith('+')) {
    const digits = normalized.slice(1).replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15) return null;
    return `https://wa.me/${digits}`;
  }

  const digits = normalized.replace(/\D/g, '');
  if (digits.length === 9) {
    return `https://wa.me/34${digits}`;
  }
  if (digits.length >= 10 && digits.length <= 15) {
    return `https://wa.me/${digits}`;
  }
  return null;
}

/**
 * Calcula estadísticas operativas de los partes visibles de un cliente.
 */
export function computeCustomerStats(tasks: readonly Task[]): CustomerStats {
  let active = 0;
  let completed = 0;
  let cancelled = 0;
  let lastActivityAt: string | null = null;

  for (const t of tasks) {
    const st = normalizeTaskStatus(t.status);
    if (st === 'completed') completed += 1;
    else if (st === 'cancelled') cancelled += 1;
    else active += 1;

    const ts = t.completed_at || t.updated_at || t.created_at;
    if (ts && (!lastActivityAt || ts > lastActivityAt)) {
      lastActivityAt = ts;
    }
  }

  return {
    total: tasks.length,
    active,
    completed,
    cancelled,
    lastActivityAt,
  };
}

/**
 * Ordena clientes por nombre A–Z, más partes activos o más historial total.
 */
export function sortCustomers(
  customers: readonly Customer[],
  counts: Record<string, { total: number; active: number }>,
  sortBy: CustomerSortOption
): Customer[] {
  const list = [...customers];
  if (sortBy === 'name_asc') {
    return list.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }
  if (sortBy === 'active_desc') {
    return list.sort((a, b) => {
      const ca = counts[a.id] || { total: 0, active: 0 };
      const cb = counts[b.id] || { total: 0, active: 0 };
      if (cb.active !== ca.active) return cb.active - ca.active;
      if (cb.total !== ca.total) return cb.total - ca.total;
      return a.name.localeCompare(b.name, 'es');
    });
  }
  return list.sort((a, b) => {
    const ca = counts[a.id] || { total: 0, active: 0 };
    const cb = counts[b.id] || { total: 0, active: 0 };
    if (cb.total !== ca.total) return cb.total - ca.total;
    if (cb.active !== ca.active) return cb.active - ca.active;
    return a.name.localeCompare(b.name, 'es');
  });
}

export interface CustomerSearchResult {
  items: Customer[];
  totalMatches: number;
}

function compareByActivityAndName(
  a: Customer,
  b: Customer,
  counts?: Record<string, { total: number; active: number }>
): number {
  if (counts) {
    const ca = counts[a.id] || { total: 0, active: 0 };
    const cb = counts[b.id] || { total: 0, active: 0 };
    if (cb.active !== ca.active) return cb.active - ca.active;
    if (cb.total !== ca.total) return cb.total - ca.total;
  }
  return a.name.localeCompare(b.name, 'es');
}

function normalizeAlphanumericCompact(value?: string | null): string {
  if (!value) return '';
  return normalizeSearchText(value).replace(/[^a-z0-9]/g, '');
}

function extractDigits(value?: string | null): string {
  if (!value) return '';
  return value.replace(/\D/g, '');
}

/**
 * Busca clientes por nombre, CIF/NIF, ciudad, dirección, contacto, teléfono o email
 * ordenando los resultados por relevancia y actividad operativa.
 */
export function searchCustomers(
  customers: readonly Customer[],
  query: string,
  options?: {
    limit?: number;
    counts?: Record<string, { total: number; active: number }>;
  }
): CustomerSearchResult {
  const limit = Math.max(1, options?.limit ?? 12);
  const counts = options?.counts;
  const normQuery = normalizeSearchText(query);

  if (!normQuery) {
    const sorted = [...customers].sort((a, b) => compareByActivityAndName(a, b, counts));
    return {
      items: sorted.slice(0, limit),
      totalMatches: sorted.length,
    };
  }

  const tokens = normQuery.split(' ').filter(Boolean);
  const compactQuery = normalizeAlphanumericCompact(query);
  const queryDigits = extractDigits(query);

  const scored: Array<{ customer: Customer; score: number }> = [];

  for (const c of customers) {
    const normName = normalizeSearchText(c.name);
    const normTax = normalizeAlphanumericCompact(c.tax_id);
    const normCity = normalizeSearchText(c.city);
    const normAddress = normalizeSearchText(c.address);
    const normContact = normalizeSearchText(c.contact_name);
    const normEmail = normalizeSearchText(c.contact_email);
    const phoneDigits = extractDigits(c.contact_phone);
    const normPhone = normalizeSearchText(c.contact_phone);

    const combinedText = [
      normName,
      normalizeSearchText(c.tax_id),
      normTax,
      normCity,
      normAddress,
      normContact,
      normPhone,
      phoneDigits,
      normEmail,
    ]
      .filter(Boolean)
      .join(' ');

    const allTokensMatch = tokens.every((tok) => {
      if (combinedText.includes(tok)) return true;
      const compactTok = tok.replace(/[^a-z0-9]/g, '');
      if (compactTok.length >= 3 && (normTax.includes(compactTok) || phoneDigits.includes(compactTok))) {
        return true;
      }
      return false;
    });

    const compactMatch =
      compactQuery.length >= 3 &&
      (normTax.includes(compactQuery) ||
        (queryDigits.length >= 3 && phoneDigits.includes(queryDigits)));

    if (!allTokensMatch && !compactMatch) continue;

    let score = 25;
    if (normName.startsWith(normQuery)) {
      score = 100;
    } else if (normName.split(' ').some((word) => word.startsWith(normQuery))) {
      score = 80;
    } else if (normName.includes(normQuery)) {
      score = 65;
    } else if (compactQuery.length >= 3 && normTax.includes(compactQuery)) {
      score = 55;
    } else if (normCity.includes(normQuery) || normContact.includes(normQuery)) {
      score = 40;
    }

    scored.push({ customer: c, score });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return compareByActivityAndName(a.customer, b.customer, counts);
  });

  return {
    items: scored.slice(0, limit).map((s) => s.customer),
    totalMatches: scored.length,
  };
}

export interface DuplicateCustomerGroup {
  key: string;
  reason: 'tax_id' | 'name';
  label: string;
  customers: Customer[];
}

/**
 * Agrupa clientes posiblemente duplicados del directorio usando CIF/NIF exacto
 * o razón social normalizada coincidente / muy parecida.
 */
export function findPotentialDuplicateCustomerGroups(
  customers: readonly Customer[],
  options?: { includeInactive?: boolean }
): DuplicateCustomerGroup[] {
  const pool = options?.includeInactive
    ? [...customers]
    : customers.filter((c) => c.is_active);
  if (pool.length < 2) return [];

  const n = pool.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const edgeReason = new Map<number, 'tax_id' | 'name'>();

  const find = (x: number): number => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    let curr = x;
    while (parent[curr] !== r) {
      const next = parent[curr];
      parent[curr] = r;
      curr = next;
    }
    return r;
  };

  const union = (a: number, b: number, reason: 'tax_id' | 'name') => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) {
      parent[rb] = ra;
    }
    if (reason === 'tax_id' || !edgeReason.has(ra)) {
      edgeReason.set(ra, reason);
    }
  };

  const byTax = new Map<string, number[]>();
  const byName = new Map<string, number[]>();
  const normNames: string[] = new Array(n).fill('');

  for (let i = 0; i < n; i += 1) {
    const c = pool[i];
    const tax = normalizeTaxId(c.tax_id);
    if (tax.length >= 5) {
      const list = byTax.get(tax) || [];
      list.push(i);
      byTax.set(tax, list);
    }
    const name = normalizeCompanyNameForDuplicate(c.name);
    normNames[i] = name;
    if (name.length >= 3) {
      const list = byName.get(name) || [];
      list.push(i);
      byName.set(name, list);
    }
  }

  for (const groupIndices of byTax.values()) {
    for (let k = 1; k < groupIndices.length; k += 1) {
      union(groupIndices[0], groupIndices[k], 'tax_id');
    }
  }

  for (const groupIndices of byName.values()) {
    for (let k = 1; k < groupIndices.length; k += 1) {
      union(groupIndices[0], groupIndices[k], 'name');
    }
  }

  // Comparar variantes muy parecidas (p. ej. "Farmacia Central" vs "Farmacia Central Huelva")
  for (let i = 0; i < n; i += 1) {
    const ni = normNames[i];
    if (ni.length < 5) continue;
    for (let j = i + 1; j < n; j += 1) {
      const nj = normNames[j];
      if (nj.length < 5 || ni === nj) continue;
      if (find(i) === find(j)) continue;
      const shorter = ni.length <= nj.length ? ni : nj;
      const longer = ni.length <= nj.length ? nj : ni;
      if (
        shorter.length / longer.length >= 0.65 &&
        longer.startsWith(shorter)
      ) {
        union(i, j, 'name');
      }
    }
  }

  const components = new Map<number, number[]>();
  for (let i = 0; i < n; i += 1) {
    const root = find(i);
    const list = components.get(root) || [];
    list.push(i);
    components.set(root, list);
  }

  const groups: DuplicateCustomerGroup[] = [];
  for (const [root, indices] of components.entries()) {
    if (indices.length < 2) continue;
    const members = indices
      .map((idx) => pool[idx])
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
    const reason = edgeReason.get(root) || 'name';
    groups.push({
      key: `${reason}:${members[0].id}`,
      reason,
      label:
        reason === 'tax_id'
          ? `Mismo CIF / NIF (${members[0].tax_id?.trim() || 'Coincidente'})`
          : 'Razón social coincidente o muy parecida',
      customers: members,
    });
  }

  return groups.sort((a, b) => a.customers[0].name.localeCompare(b.customers[0].name, 'es'));
}

export function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * Genera un CSV UTF-8 con BOM y separador `;` listo para abrir en Excel.
 */
export function buildCustomersCsv(
  customers: readonly Customer[],
  counts: Record<string, { total: number; active: number }>
): string {
  const headers = [
    'Nombre',
    'CIF / NIF',
    'Estado',
    'Dirección',
    'Cód. Postal',
    'Ciudad',
    'Contacto',
    'Teléfono',
    'Email',
    'Partes Totales',
    'Partes Activos',
    'Notas',
  ];

  const rows = customers.map((c) => {
    const cCount = counts[c.id] || { total: 0, active: 0 };
    return [
      escapeCsvCell(c.name),
      escapeCsvCell(c.tax_id),
      escapeCsvCell(c.is_active ? 'Activo' : 'Desactivado'),
      escapeCsvCell(c.address),
      escapeCsvCell(c.postal_code),
      escapeCsvCell(c.city),
      escapeCsvCell(c.contact_name),
      escapeCsvCell(c.contact_phone),
      escapeCsvCell(c.contact_email),
      escapeCsvCell(cCount.total),
      escapeCsvCell(cCount.active),
      escapeCsvCell(c.notes),
    ].join(';');
  });

  return `\uFEFF${[headers.map(escapeCsvCell).join(';'), ...rows].join('\r\n')}`;
}
