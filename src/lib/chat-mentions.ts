import { resolveDepartment } from '@/lib/departments';
import { normalizeSearchText } from '@/lib/search-helpers';
import type { Department, Profile } from '@/types/database';

export interface ActiveMentionQuery {
  query: string;
  startIndex: number;
  endIndex: number;
}

export interface MentionSegment {
  text: string;
  isMention: boolean;
}

/**
 * Detecta si el cursor está escribiendo una mención `@nombre` activa
 * (requiere inicio de línea o espacio/paréntesis antes de `@` para ignorar correos).
 */
export function extractActiveMentionQuery(
  text: string,
  cursorPos: number
): ActiveMentionQuery | null {
  if (cursorPos < 1 || cursorPos > text.length) return null;
  const beforeCursor = text.slice(0, cursorPos);
  const atIndex = beforeCursor.lastIndexOf('@');
  if (atIndex === -1) return null;

  if (atIndex > 0) {
    const prevChar = beforeCursor[atIndex - 1];
    if (!/[\s(]/.test(prevChar)) return null;
  }

  const fragment = beforeCursor.slice(atIndex + 1);
  if (/[\n\r@]/.test(fragment) || fragment.length > 40) return null;

  return {
    query: fragment,
    startIndex: atIndex,
    endIndex: cursorPos,
  };
}

/**
 * Filtra candidatos válidos para mencionar en el chat de un parte:
 * usuarios activos distintos al autor que sean Administradores o del mismo departamento.
 */
export function filterMentionCandidates<
  T extends Pick<Profile, 'id' | 'full_name' | 'role' | 'department' | 'is_active'>
>(
  profiles: readonly T[],
  query: string,
  options: { currentUserId: string; taskDepartment: Department; limit?: number }
): T[] {
  const limit = Math.max(1, options.limit ?? 6);
  const normQuery = normalizeSearchText(query);

  return profiles
    .filter((p) => {
      if (!p.is_active || p.id === options.currentUserId) return false;
      if (p.role !== 'admin' && resolveDepartment(p.department) !== options.taskDepartment) {
        return false;
      }
      if (!normQuery) return true;
      return normalizeSearchText(p.full_name).includes(normQuery);
    })
    .sort((a, b) => a.full_name.localeCompare(b.full_name, 'es'))
    .slice(0, limit);
}

/**
 * Inserta `@Nombre Completo ` sustituyendo la mención parcial en curso.
 */
export function insertMentionIntoText(
  text: string,
  startIndex: number,
  endIndex: number,
  fullName: string
): { nextText: string; nextCursor: number } {
  const cleanName = fullName.trim();
  const inserted = `@${cleanName} `;
  const nextText = `${text.slice(0, startIndex)}${inserted}${text.slice(endIndex)}`;
  return {
    nextText,
    nextCursor: startIndex + inserted.length,
  };
}

/**
 * Extrae los IDs de usuarios mencionados realmente presentes como `@Nombre` en el mensaje final.
 */
export function extractMentionedUserIds(
  text: string,
  candidates: readonly Pick<Profile, 'id' | 'full_name'>[]
): string[] {
  const normText = normalizeSearchText(text);
  if (!normText || !text.includes('@')) return [];

  let searchable = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  const matchedIds: string[] = [];
  const seen = new Set<string>();
  const sortedCandidates = [...candidates].sort(
    (a, b) => (b.full_name?.length || 0) - (a.full_name?.length || 0)
  );

  for (const c of sortedCandidates) {
    const normName = normalizeSearchText(c.full_name);
    if (!normName || seen.has(c.id)) continue;

    const targetPattern = `@${normName}`;
    let searchFrom = 0;
    while (searchFrom < searchable.length) {
      const idx = searchable.indexOf(targetPattern, searchFrom);
      if (idx === -1) break;
      const beforeChar = idx > 0 ? searchable[idx - 1] : '';
      const afterChar = searchable[idx + targetPattern.length];
      const validBefore = idx === 0 || /[\s(]/.test(beforeChar);
      const validAfter = !afterChar || /[\s.,;:!?)]/.test(afterChar);
      if (validBefore && validAfter) {
        seen.add(c.id);
        matchedIds.push(c.id);
        // Enmascarar la mención ya consumida para evitar falsos matches de prefijos más cortos (ej. @Ana dentro de @Ana Pérez)
        searchable =
          searchable.slice(0, idx) +
          ' '.repeat(targetPattern.length) +
          searchable.slice(idx + targetPattern.length);
        break;
      }
      searchFrom = idx + targetPattern.length;
    }
    if (matchedIds.length >= 10) break;
  }

  return matchedIds;
}

/**
 * Divide un texto de comentario en fragmentos para resaltar `@Nombre` en las burbujas.
 */
export function splitCommentByMentions(
  text: string,
  knownNames: readonly string[]
): MentionSegment[] {
  if (!text.includes('@')) return [{ text, isMention: false }];

  const cleanNames = Array.from(
    new Set(knownNames.map((n) => n.trim()).filter((n) => n.length >= 2))
  ).sort((a, b) => b.length - a.length);

  if (cleanNames.length === 0) {
    return [{ text, isMention: false }];
  }

  const escaped = cleanNames.map((n) =>
    n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  );
  const regex = new RegExp(`(@(?:${escaped.join('|')}))(?=$|[\\s.,;:!?)])`, 'gi');

  const segments: MentionSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: text.slice(lastIndex, match.index), isMention: false });
    }
    segments.push({ text: match[0], isMention: true });
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), isMention: false });
  }

  return segments.length > 0 ? segments : [{ text, isMention: false }];
}
