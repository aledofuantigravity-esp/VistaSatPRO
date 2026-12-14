import {
  areSerialsLikelySameMachine,
  getSerialCanonicalRoot,
  normalizeSerialNumber,
} from '@/lib/equipment-history';
import {
  normalizeTaskStatus,
  type Customer,
  type Equipment,
  type PartCatalogItem,
  type Profile,
  type Task,
} from '@/types/database';

export interface TaskMatchContext {
  label: string;
  snippet: string;
}

/**
 * Normaliza un texto para búsquedas insensibles a mayúsculas, tildes y espacios múltiples.
 */
export function normalizeSearchText(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Divide la consulta en tokens normalizados (máx. 6 términos).
 */
export function tokenizeSearchQuery(query: string): string[] {
  const norm = normalizeSearchText(query);
  if (!norm) return [];
  return norm.split(' ').filter(Boolean).slice(0, 6);
}

/**
 * Comprueba si todos los términos de la consulta aparecen en el texto objetivo.
 */
export function matchesAllTokens(
  haystack: string | null | undefined,
  query: string
): boolean {
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0) return true;
  const normalizedHaystack = normalizeSearchText(haystack);
  if (!normalizedHaystack) return false;
  return tokens.every((tok) => normalizedHaystack.includes(tok));
}

/**
 * Elimina comodines y separadores de PostgREST para evitar errores en `.or(...)` / `.ilike.`.
 */
export function sanitizePostgrestPattern(raw: string): string {
  return raw.replace(/[%_(),*"'\\]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Construye el texto completo indexable de un parte de trabajo incluyendo
 * las columnas y colecciones recientes (albarán CRM, resolución, repuestos,
 * productos a instalar, contacto en sitio, firmante, cotejo y papelera).
 */
export function buildTaskSearchHaystack(task: Task): string {
  const parts: Array<string | null | undefined> = [
    task.code,
    task.customer?.name,
    task.customer?.city,
    task.customer?.tax_id,
    task.equipment_ref,
    task.equipment_sn,
    task.problem_desc,
    task.resolution,
    task.resolution_notes,
    task.crm_delivery_note,
    task.site_address,
    task.site_city,
    task.site_contact_name,
    task.site_contact_phone,
    task.signer_name,
    task.merchandise_check_notes,
    task.deletion_reason,
    task.assignee?.full_name,
    task.deleter?.full_name,
  ];

  for (const mat of task.materials_used || []) {
    parts.push(mat.name, mat.ref);
  }

  for (const prod of task.installation_products || []) {
    parts.push(prod.name, prod.serial_number);
  }

  for (const check of task.merchandise_checks || []) {
    parts.push(check.delivery_note, check.notes);
  }

  return parts.filter(Boolean).join(' ');
}

/**
 * Genera un extracto breve alrededor de la primera coincidencia de la búsqueda.
 */
export function buildSnippetAroundMatch(
  text: string | null | undefined,
  query: string,
  maxLen = 110
): string {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxLen) return clean;

  const tokens = tokenizeSearchQuery(query);
  const normClean = normalizeSearchText(clean);
  let matchIdx = -1;
  for (const tok of tokens) {
    const idx = normClean.indexOf(tok);
    if (idx !== -1 && (matchIdx === -1 || idx < matchIdx)) {
      matchIdx = idx;
    }
  }

  if (matchIdx <= 20) {
    return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
  }

  const start = Math.max(0, matchIdx - 28);
  const slice = clean.slice(start, start + maxLen - 2).trim();
  return `${start > 0 ? '…' : ''}${slice}${start + maxLen - 2 < clean.length ? '…' : ''}`;
}

/**
 * Identifica en qué campo secundario se encontró la coincidencia de un parte
 * para ofrecer contexto inmediato en Búsqueda Global.
 */
export function detectTaskMatchContext(
  task: Task,
  query: string
): TaskMatchContext | null {
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0) return null;

  const fieldChecks: Array<{ label: string; value: string | null | undefined }> = [
    {
      label: 'Albarán cotejo',
      value: (task.merchandise_checks || [])
        .map((c) => c.delivery_note)
        .filter(Boolean)
        .join(', '),
    },
    { label: 'Albarán CRM', value: task.crm_delivery_note },
    {
      label: 'Nº de serie',
      value: [
        task.equipment_sn,
        ...(task.installation_products || []).map((p) => p.serial_number),
      ]
        .filter(Boolean)
        .join(', '),
    },
    {
      label: 'Repuesto',
      value: (task.materials_used || [])
        .map((m) => [m.name, m.ref].filter(Boolean).join(' · '))
        .join(', '),
    },
    {
      label: 'Producto a instalar',
      value: (task.installation_products || [])
        .map((p) =>
          p.serial_number
            ? `${p.name} (S/N ${p.serial_number} · x${p.qty})`
            : `${p.name} (x${p.qty})`
        )
        .join(', '),
    },
    { label: 'Resolución', value: task.resolution || task.resolution_notes },
    {
      label: 'Contacto',
      value: [task.site_contact_name, task.site_contact_phone, task.signer_name]
        .filter(Boolean)
        .join(' · '),
    },
    {
      label: 'Cotejo',
      value: [
        task.merchandise_check_notes,
        ...(task.merchandise_checks || []).map((c) => c.notes),
      ]
        .filter(Boolean)
        .join(' · '),
    },
    { label: 'Motivo papelera', value: task.deletion_reason },
  ];

  // Buscar coincidencia completa primero y, si la query abarca varios campos, al menos 1 token
  for (const entry of fieldChecks) {
    if (!entry.value?.trim()) continue;
    const normVal = normalizeSearchText(entry.value);
    if (tokens.every((t) => normVal.includes(t)) || tokens.some((t) => normVal.includes(t))) {
      return {
        label: entry.label,
        snippet: buildSnippetAroundMatch(entry.value, query, 95),
      };
    }
    if (entry.label === 'Nº de serie') {
      const compactQ = normalizeSerialNumber(query);
      const normSn = normalizeSerialNumber(entry.value);
      if (
        areSerialsLikelySameMachine(entry.value, query).match ||
        (compactQ.length >= 3 && normSn.includes(compactQ))
      ) {
        return {
          label: entry.label,
          snippet: entry.value.trim(),
        };
      }
    }
  }

  return null;
}

/**
 * Comprueba si un parte coincide con la búsqueda de usuario, tolerando tildes,
 * múltiples palabras y variaciones habituales del Nº de Serie (guiones/espacios/ceros).
 */
export function matchesTaskQuery(task: Task, query: string): boolean {
  if (matchesAllTokens(buildTaskSearchHaystack(task), query)) {
    return true;
  }
  const sn = task.equipment_sn?.trim();
  if (!sn) return false;

  if (areSerialsLikelySameMachine(sn, query).match) {
    return true;
  }

  const compactQuery = normalizeSerialNumber(query);
  const normSn = normalizeSerialNumber(sn);
  if (compactQuery.length >= 3 && normSn.includes(compactQuery)) {
    return true;
  }

  const queryRoot = getSerialCanonicalRoot(query);
  const snRoot = getSerialCanonicalRoot(sn);
  if (queryRoot.length >= 6 && snRoot.length >= 6 && snRoot.includes(queryRoot)) {
    return true;
  }

  return false;
}

/**
 * Calcula una puntuación de relevancia para priorizar coincidencias exactas o
 * de prefijo en identificadores clave (código, S/N, albarán CRM) y partes abiertos.
 */
export function scoreTaskSearchRelevance(task: Task, query: string): number {
  const cleanQuery = normalizeSearchText(query);
  if (!cleanQuery) return 0;
  const tokens = tokenizeSearchQuery(query);
  let score = 0;

  const keyIdentifiers = [
    task.code,
    task.crm_delivery_note,
    ...(task.merchandise_checks || []).map((c) => c.delivery_note),
  ]
    .map(normalizeSearchText)
    .filter(Boolean);

  for (const idVal of keyIdentifiers) {
    if (idVal === cleanQuery) {
      score += 1000;
    } else if (idVal.startsWith(cleanQuery)) {
      score += 600;
    } else if (idVal.includes(cleanQuery) || tokens.every((t) => idVal.includes(t))) {
      score += 400;
    }
  }

  // Coincidencia de Nº de Serie en el parte o productos a instalar (con tolerancia a 00 / 0 inicial / guiones)
  const allTaskSerials = [
    task.equipment_sn,
    ...(task.installation_products || []).map((p) => p.serial_number),
  ].filter((sn): sn is string => Boolean(sn?.trim()));

  if (allTaskSerials.length > 0) {
    const compactQ = normalizeSerialNumber(query);
    let bestSerialScore = 0;
    for (const rawSn of allTaskSerials) {
      const normSn = normalizeSerialNumber(rawSn);
      const zeroCheck = areSerialsLikelySameMachine(rawSn, query);
      if (zeroCheck.match && zeroCheck.reason === 'exact') {
        bestSerialScore = Math.max(bestSerialScore, 1000);
      } else if (zeroCheck.match) {
        bestSerialScore = Math.max(bestSerialScore, 850);
      } else if (compactQ.length >= 3 && normSn.startsWith(compactQ)) {
        bestSerialScore = Math.max(bestSerialScore, 600);
      } else if (compactQ.length >= 3 && normSn.includes(compactQ)) {
        bestSerialScore = Math.max(bestSerialScore, 420);
      }
    }
    score += bestSerialScore;
  }

  const primaryText = [task.customer?.name, task.equipment_ref]
    .map(normalizeSearchText)
    .filter(Boolean)
    .join(' ');
  if (primaryText && tokens.every((t) => primaryText.includes(t))) {
    score += 200;
  }

  const secondaryText = [
    task.resolution,
    task.resolution_notes,
    ...(task.materials_used || []).flatMap((m) => [m.name, m.ref]),
    ...(task.installation_products || []).flatMap((p) => [p.name, p.serial_number]),
  ]
    .map(normalizeSearchText)
    .filter(Boolean)
    .join(' ');
  if (secondaryText && tokens.every((t) => secondaryText.includes(t))) {
    score += 120;
  }

  const bodyText = [
    task.problem_desc,
    task.site_address,
    task.site_city,
    task.site_contact_name,
    task.site_contact_phone,
    task.signer_name,
  ]
    .map(normalizeSearchText)
    .filter(Boolean)
    .join(' ');
  if (bodyText && tokens.every((t) => bodyText.includes(t))) {
    score += 60;
  }

  const normalizedStatus = normalizeTaskStatus(task.status);
  if (task.deleted_at) {
    score -= 200;
  } else if (normalizedStatus !== 'completed' && normalizedStatus !== 'cancelled') {
    score += 40;
  }

  return score;
}

/**
 * Ordena los partes coincidentes por relevancia descendente y, en caso de empate,
 * por fecha de creación más reciente primero.
 */
export function sortTasksBySearchRelevance(tasks: Task[], query: string): Task[] {
  return [...tasks].sort((a, b) => {
    const scoreDiff = scoreTaskSearchRelevance(b, query) - scoreTaskSearchRelevance(a, query);
    if (scoreDiff !== 0) return scoreDiff;
    return (b.created_at || '').localeCompare(a.created_at || '');
  });
}

export interface EquipmentSearchMatch {
  equipment: Equipment;
  score: number;
  zeroMatchLabel?: string;
}

/**
 * Calcula la relevancia de una ficha de Parque / Reparaciones para la consulta dada,
 * tolerando tildes, modelo, cliente, ubicación y variaciones de S/N (`00` / `0` inicial / guiones).
 */
export function scoreEquipmentSearchRelevance(
  eq: Equipment,
  query: string
): { score: number; zeroMatchLabel?: string } {
  const cleanQuery = normalizeSearchText(query);
  const tokens = tokenizeSearchQuery(query);
  if (!cleanQuery || tokens.length === 0) return { score: 0 };

  const compactQuery = normalizeSerialNumber(query);
  const queryRoot = getSerialCanonicalRoot(query);
  const normSn = eq.normalized_serial || normalizeSerialNumber(eq.serial_number);
  const eqRoot = getSerialCanonicalRoot(normSn);
  const normModel = normalizeSearchText(eq.model);

  let score = 0;
  let zeroMatchLabel: string | undefined;

  if (compactQuery.length >= 2 && normSn) {
    const zeroCheck =
      compactQuery.length >= 3
        ? areSerialsLikelySameMachine(eq.serial_number, query)
        : { match: false, reason: null };

    if (zeroCheck.match && zeroCheck.reason === 'exact') {
      score += 1200;
    } else if (zeroCheck.match && zeroCheck.reason === 'trailing_zeros') {
      score += 1020;
      zeroMatchLabel = 'Coincide con/sin 00';
    } else if (zeroCheck.match && zeroCheck.reason === 'leading_zeros') {
      score += 1000;
      zeroMatchLabel = 'Sin 0 inicial';
    } else if (zeroCheck.match && zeroCheck.reason === 'zeros_variation') {
      score += 980;
      zeroMatchLabel = 'Variación de ceros';
    } else if (
      normSn.startsWith(compactQuery) ||
      (queryRoot.length >= 3 && eqRoot.startsWith(queryRoot))
    ) {
      score += 780;
    } else if (
      normSn.includes(compactQuery) ||
      (queryRoot.length >= 6 && eqRoot.includes(queryRoot)) ||
      (compactQuery.length >= 5 && eqRoot.length >= 6 && compactQuery.includes(eqRoot))
    ) {
      score += 600;
    }
  }

  if (normModel === cleanQuery) {
    score += 950;
  } else if (normModel.startsWith(cleanQuery)) {
    score += 700;
  } else if (tokens.every((tok) => normModel.includes(tok))) {
    score += 520;
  }

  const fullHaystack = [
    eq.model,
    eq.serial_number,
    normSn,
    eq.customer?.name,
    eq.customer?.city,
    eq.location,
    eq.notes,
  ]
    .filter(Boolean)
    .join(' ');

  const allTokensInText = matchesAllTokens(fullHaystack, query);
  if (allTokensInText) {
    score += 300;
  } else if (tokens.length > 1) {
    // Si tiene múltiples tokens, también permitir coincidencia si cubre modelo/cliente + raíz de S/N
    const matchedNonSerial = tokens.every((tok) => {
      const compactTok = normalizeSerialNumber(tok);
      if (compactTok.length >= 2 && normSn.includes(compactTok)) return true;
      return normalizeSearchText(fullHaystack).includes(tok);
    });
    if (matchedNonSerial) {
      score += 280;
    }
  }

  if (score === 0) return { score: 0 };

  if (eq.status === 'active') score += 25;
  else if (eq.status === 'retired') score -= 30;

  return { score, zeroMatchLabel };
}

/**
 * Busca y ordena fichas de Parque / Reparaciones por relevancia.
 */
export function searchEquipmentsLocally(
  equipments: readonly Equipment[],
  query: string,
  limit = 8
): EquipmentSearchMatch[] {
  const hits: EquipmentSearchMatch[] = [];
  for (const eq of equipments) {
    const { score, zeroMatchLabel } = scoreEquipmentSearchRelevance(eq, query);
    if (score > 0) {
      hits.push({ equipment: eq, score, zeroMatchLabel });
    }
  }
  return hits
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.equipment.model.localeCompare(b.equipment.model, 'es');
    })
    .slice(0, limit);
}

/**
 * Calcula la relevancia de un cliente para la consulta dada (insensible a tildes).
 */
export function scoreCustomerSearchRelevance(customer: Customer, query: string): number {
  const cleanQuery = normalizeSearchText(query);
  const tokens = tokenizeSearchQuery(query);
  if (!cleanQuery || tokens.length === 0) return 0;

  const normName = normalizeSearchText(customer.name);
  const normTax = normalizeSearchText(customer.tax_id);
  const haystack = [
    customer.name,
    customer.tax_id,
    customer.address,
    customer.city,
    customer.postal_code,
    customer.contact_name,
    customer.contact_phone,
    customer.contact_email,
    customer.notes,
  ]
    .filter(Boolean)
    .join(' ');

  if (!matchesAllTokens(haystack, query)) return 0;

  let score = 240;
  if (normName === cleanQuery || (normTax && normTax === cleanQuery)) {
    score = 1150;
  } else if (normName.startsWith(cleanQuery) || (normTax && normTax.startsWith(cleanQuery))) {
    score = 800;
  } else if (tokens.every((tok) => normName.includes(tok))) {
    score = 550;
  }

  if (customer.is_active) score += 30;
  else score -= 30;

  return score;
}

/**
 * Busca y ordena clientes localmente (insensible a tildes, multipalabra y por relevancia).
 */
export function searchCustomersLocally(
  customers: readonly Customer[],
  query: string,
  limit = 8
): Customer[] {
  return customers
    .map((c) => ({ customer: c, score: scoreCustomerSearchRelevance(c, query) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.customer.name.localeCompare(b.customer.name, 'es');
    })
    .slice(0, limit)
    .map((item) => item.customer);
}

/**
 * Calcula la relevancia de un producto / servicio del catálogo (insensible a tildes).
 */
export function scorePartCatalogSearchRelevance(
  part: PartCatalogItem,
  query: string
): number {
  const cleanQuery = normalizeSearchText(query);
  const tokens = tokenizeSearchQuery(query);
  if (!cleanQuery || tokens.length === 0) return 0;

  const haystack = [part.name, part.ref, part.category, part.notes]
    .filter(Boolean)
    .join(' ');
  if (!matchesAllTokens(haystack, query)) return 0;

  const normName = normalizeSearchText(part.name);
  const normRef = normalizeSearchText(part.ref);

  let score = 240;
  if (normName === cleanQuery || (normRef && normRef === cleanQuery)) {
    score = 1100;
  } else if (normName.startsWith(cleanQuery) || (normRef && normRef.startsWith(cleanQuery))) {
    score = 720;
  } else if (
    tokens.every((tok) => normName.includes(tok) || (normRef && normRef.includes(tok)))
  ) {
    score = 480;
  }

  if (part.is_active) score += 25;
  else score -= 25;

  return score;
}

/**
 * Busca y ordena productos / servicios del catálogo localmente.
 */
export function searchPartsLocally(
  parts: readonly PartCatalogItem[],
  query: string,
  limit = 8
): PartCatalogItem[] {
  return parts
    .map((part) => ({ part, score: scorePartCatalogSearchRelevance(part, query) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.part.name.localeCompare(b.part.name, 'es');
    })
    .slice(0, limit)
    .map((item) => item.part);
}

/**
 * Calcula la relevancia de un usuario / miembro de plantilla (insensible a tildes).
 */
export function scoreProfileSearchRelevance(profile: Profile, query: string): number {
  const cleanQuery = normalizeSearchText(query);
  const tokens = tokenizeSearchQuery(query);
  if (!cleanQuery || tokens.length === 0) return 0;

  const haystack = [profile.full_name, profile.email, profile.phone]
    .filter(Boolean)
    .join(' ');
  if (!matchesAllTokens(haystack, query)) return 0;

  const normName = normalizeSearchText(profile.full_name);
  const normEmail = normalizeSearchText(profile.email);

  let score = 300;
  if (normName === cleanQuery || normEmail === cleanQuery) {
    score = 1000;
  } else if (normName.startsWith(cleanQuery) || normEmail.startsWith(cleanQuery)) {
    score = 650;
  }

  if (profile.is_active) score += 20;
  else score -= 20;

  return score;
}

/**
 * Busca y ordena usuarios localmente por relevancia.
 */
export function searchProfilesLocally(
  profiles: readonly Profile[],
  query: string,
  limit = 6
): Profile[] {
  return profiles
    .map((profile) => ({ profile, score: scoreProfileSearchRelevance(profile, query) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.profile.full_name.localeCompare(b.profile.full_name, 'es');
    })
    .slice(0, limit)
    .map((item) => item.profile);
}

export type GlobalSearchGroupKey =
  | 'Partes'
  | 'Parque / Reparaciones'
  | 'Clientes'
  | 'Productos / Servicios'
  | 'Notas y Chat'
  | 'Documentos'
  | 'Usuarios';

/**
 * Ordena los grupos de resultados según la puntuación más alta de coincidencia dentro de cada grupo,
 * manteniendo el orden natural en empates.
 */
export function orderSearchGroupsByRelevance(
  groups: readonly GlobalSearchGroupKey[],
  topScoreByGroup: Partial<Record<GlobalSearchGroupKey, number>>
): GlobalSearchGroupKey[] {
  const indexMap = new Map<GlobalSearchGroupKey, number>();
  groups.forEach((g, idx) => indexMap.set(g, idx));

  return [...groups].sort((a, b) => {
    const scoreDiff = (topScoreByGroup[b] ?? 0) - (topScoreByGroup[a] ?? 0);
    if (scoreDiff !== 0) return scoreDiff;
    return (indexMap.get(a) ?? 0) - (indexMap.get(b) ?? 0);
  });
}
