import type {
  MerchandiseCheckItem,
  MerchandiseCheckStatus,
  Task,
} from '@/types/database';

function sanitizeStatus(status: string | undefined | null): MerchandiseCheckStatus {
  if (status === 'done' || status === 'not_done') return status;
  return 'pending';
}

/**
 * Normaliza la colección de cotejos de mercancía, limpiando textos y descartando
 * filas pendientes sin albarán ni observaciones.
 */
export function normalizeMerchandiseChecks(
  raw: MerchandiseCheckItem[] | null | undefined
): MerchandiseCheckItem[] {
  if (!Array.isArray(raw)) return [];

  const result: MerchandiseCheckItem[] = [];
  raw.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const deliveryNote = String(item.delivery_note || '').trim();
    const notes = item.notes ? String(item.notes).trim() : null;
    const status = sanitizeStatus(item.status);

    // Descartar borradores vacíos que aún no tienen estado ni datos
    if (status === 'pending' && !deliveryNote && !notes) {
      return;
    }

    result.push({
      id: String(item.id || `merch-check-${idx + 1}`),
      delivery_note: deliveryNote,
      status,
      notes: notes || null,
      checked_at: item.checked_at || null,
      checked_by: item.checked_by || null,
      checked_by_name: item.checked_by_name ? String(item.checked_by_name).trim() : null,
    });
  });

  return result;
}

/**
 * Devuelve la lista efectiva de cotejos de un parte, manteniendo compatibilidad
 * con partes antiguos que solo guardaban `merchandise_check_done` / `merchandise_check_notes`.
 */
export function getEffectiveMerchandiseChecks(
  task: Pick<
    Task,
    | 'merchandise_checks'
    | 'merchandise_check_done'
    | 'merchandise_check_notes'
    | 'merchandise_checked_at'
    | 'merchandise_checked_by'
  >
): MerchandiseCheckItem[] {
  const normalized = normalizeMerchandiseChecks(task.merchandise_checks);
  if (normalized.length > 0) {
    return normalized;
  }

  const hasLegacyStatus =
    task.merchandise_check_done === true || task.merchandise_check_done === false;
  const legacyNotes = task.merchandise_check_notes?.trim() || null;

  if (!hasLegacyStatus && !legacyNotes) {
    return [];
  }

  return [
    {
      id: 'legacy-merchandise-check',
      delivery_note: '',
      status:
        task.merchandise_check_done === true
          ? 'done'
          : task.merchandise_check_done === false
          ? 'not_done'
          : 'pending',
      notes: legacyNotes,
      checked_at: task.merchandise_checked_at || null,
      checked_by: task.merchandise_checked_by || null,
      checked_by_name: null,
    },
  ];
}

/**
 * Valida la acción de marcar un cotejo como realizado o no realizado.
 * El nº de albarán es obligatorio únicamente al marcar "Cotejo Realizado",
 * y se evita duplicar albaranes ya añadidos en el mismo parte.
 */
export function validateMerchandiseCheckAction(
  deliveryNote: string,
  nextStatus: 'done' | 'not_done',
  allItems: Array<{ id: string; delivery_note: string }>,
  currentId: string
): string | null {
  const cleanNote = deliveryNote.trim();

  if (nextStatus === 'done' && !cleanNote) {
    return 'Debes indicar el nº de albarán antes de marcar el cotejo como realizado.';
  }

  if (cleanNote) {
    const cleanLower = cleanNote.toLowerCase();
    const duplicate = allItems.some(
      (other) =>
        other.id !== currentId &&
        other.delivery_note.trim().toLowerCase() === cleanLower
    );
    if (duplicate) {
      return 'Este nº de albarán ya está registrado en otro cotejo de este parte.';
    }
  }

  return null;
}

export interface LegacyMerchandiseSummary {
  done: boolean | null;
  notes: string | null;
  checkedAt: string | null;
  doneCount: number;
  notDoneCount: number;
  pendingCount: number;
  totalCount: number;
  label: string;
  shortBadge: string;
}

/**
 * Resume múltiples cotejos en los campos agregados legacy y etiquetas de estado.
 */
export function deriveLegacyMerchandiseSummary(
  checks: MerchandiseCheckItem[]
): LegacyMerchandiseSummary {
  const effective = normalizeMerchandiseChecks(checks);
  const totalCount = effective.length;
  const doneCount = effective.filter((c) => c.status === 'done').length;
  const notDoneCount = effective.filter((c) => c.status === 'not_done').length;
  const pendingCount = effective.filter((c) => c.status === 'pending').length;

  let done: boolean | null = null;
  let label = 'PENDIENTE';
  let shortBadge = 'Cotejo pend.';

  if (notDoneCount > 0) {
    done = false;
    label = totalCount > 1 && doneCount > 0 ? 'CON INCIDENCIAS' : 'NO REALIZADO';
    shortBadge = totalCount > 1 ? `Cotejo incid. (${notDoneCount}/${totalCount})` : 'Cotejo incid.';
  } else if (totalCount > 0 && doneCount === totalCount) {
    done = true;
    label = totalCount > 1 ? `REALIZADO (${totalCount})` : 'REALIZADO';
    shortBadge = totalCount > 1 ? `Cotejo OK (${totalCount})` : 'Cotejo OK';
  } else if (doneCount > 0) {
    done = null;
    label = `PARCIAL (${doneCount}/${totalCount})`;
    shortBadge = `Cotejo ${doneCount}/${totalCount}`;
  }

  const timestamps = effective
    .map((c) => c.checked_at)
    .filter((ts): ts is string => Boolean(ts && Number.isFinite(Date.parse(ts))))
    .sort((a, b) => Date.parse(b) - Date.parse(a));

  const notesList = effective
    .filter((c) => Boolean(c.notes?.trim()))
    .map((c) =>
      c.delivery_note ? `[${c.delivery_note}] ${c.notes!.trim()}` : c.notes!.trim()
    );

  return {
    done,
    notes: notesList.length > 0 ? notesList.join(' · ') : null,
    checkedAt: timestamps[0] || null,
    doneCount,
    notDoneCount,
    pendingCount,
    totalCount,
    label,
    shortBadge,
  };
}

/**
 * Devuelve la lista única y ordenada de números de albarán registrados en los cotejos.
 */
export function getMerchandiseDeliveryNotes(
  task: Pick<Task, 'merchandise_checks'>
): string[] {
  const seen = new Set<string>();
  const notes: string[] = [];
  for (const item of normalizeMerchandiseChecks(task.merchandise_checks)) {
    if (!item.delivery_note) continue;
    const key = item.delivery_note.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      notes.push(item.delivery_note);
    }
  }
  return notes;
}

export function getMerchandiseCheckStatusLabel(status: MerchandiseCheckStatus): string {
  if (status === 'done') return 'Realizado';
  if (status === 'not_done') return 'No realizado';
  return 'Pendiente';
}
