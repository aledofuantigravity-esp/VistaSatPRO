import { normalizeTaskStatus, type Task } from '@/types/database';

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
    parts.push(prod.name);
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
    { label: 'Nº de serie', value: task.equipment_sn },
    {
      label: 'Repuesto',
      value: (task.materials_used || [])
        .map((m) => [m.name, m.ref].filter(Boolean).join(' · '))
        .join(', '),
    },
    {
      label: 'Producto a instalar',
      value: (task.installation_products || [])
        .map((p) => `${p.name} (x${p.qty})`)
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
  }

  return null;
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
    task.equipment_sn,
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
    ...(task.installation_products || []).map((p) => p.name),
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
