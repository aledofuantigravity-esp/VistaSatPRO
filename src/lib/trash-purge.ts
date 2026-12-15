export const TRASH_RETENTION_DAYS = 30;
export const TRASH_URGENT_WARNING_DAYS = 7;

const MS_PER_DAY = 86_400_000;

export interface TrashExpirationInfo {
  isExpired: boolean;
  isUrgent: boolean;
  daysRemaining: number;
  hoursRemaining: number;
  label: string;
  shortLabel: string;
  expiresAtIso: string | null;
}

/**
 * Calcula el instante ISO límite de corte: cualquier parte con deleted_at <= cutoff
 * ha superado los 30 días naturales en la papelera y debe purgarse.
 */
export function getTrashCutoffIso(
  retentionDays: number = TRASH_RETENTION_DAYS,
  nowMs: number = Date.now()
): string {
  return new Date(nowMs - retentionDays * MS_PER_DAY).toISOString();
}

/**
 * Indica si una fecha deleted_at ya ha alcanzado o superado el límite de retención (30 días exactos).
 */
export function isTaskExpiredInTrash(
  deletedAt: string | null | undefined,
  nowMs: number = Date.now(),
  retentionDays: number = TRASH_RETENTION_DAYS
): boolean {
  if (!deletedAt) return false;
  const deletedMs = Date.parse(deletedAt);
  if (Number.isNaN(deletedMs)) return false;
  const expiresAtMs = deletedMs + retentionDays * MS_PER_DAY;
  return expiresAtMs <= nowMs;
}

/**
 * Devuelve el estado de cuenta atrás de un parte en la papelera para mostrarlo en la UI.
 */
export function getTrashExpirationInfo(
  deletedAt: string | null | undefined,
  nowMs: number = Date.now(),
  retentionDays: number = TRASH_RETENTION_DAYS
): TrashExpirationInfo {
  if (!deletedAt) {
    return {
      isExpired: false,
      isUrgent: false,
      daysRemaining: retentionDays,
      hoursRemaining: retentionDays * 24,
      label: `Se borra en ${retentionDays} días`,
      shortLabel: `${retentionDays}d`,
      expiresAtIso: null,
    };
  }

  const deletedMs = Date.parse(deletedAt);
  if (Number.isNaN(deletedMs)) {
    return {
      isExpired: false,
      isUrgent: false,
      daysRemaining: retentionDays,
      hoursRemaining: retentionDays * 24,
      label: `Se borra en ${retentionDays} días`,
      shortLabel: `${retentionDays}d`,
      expiresAtIso: null,
    };
  }

  const expiresAtMs = deletedMs + retentionDays * MS_PER_DAY;
  const remainingMs = expiresAtMs - nowMs;
  const expiresAtIso = new Date(expiresAtMs).toISOString();

  if (remainingMs <= 0) {
    return {
      isExpired: true,
      isUrgent: true,
      daysRemaining: 0,
      hoursRemaining: 0,
      label: 'Pendiente de borrado definitivo',
      shortLabel: 'Vencido',
      expiresAtIso,
    };
  }

  const hoursRemaining = Math.max(1, Math.ceil(remainingMs / 3_600_000));
  if (remainingMs < MS_PER_DAY) {
    const label =
      hoursRemaining === 1
        ? 'Se borra en menos de 1 h'
        : `Se borra en ${hoursRemaining} h`;
    return {
      isExpired: false,
      isUrgent: true,
      daysRemaining: 0,
      hoursRemaining,
      label,
      shortLabel: `${hoursRemaining}h`,
      expiresAtIso,
    };
  }

  const daysRemaining = Math.ceil(remainingMs / MS_PER_DAY);
  const isUrgent = daysRemaining <= TRASH_URGENT_WARNING_DAYS;
  const label =
    daysRemaining === 1
      ? 'Se borra mañana (1 día)'
      : `Se borra en ${daysRemaining} días`;

  return {
    isExpired: false,
    isUrgent,
    daysRemaining,
    hoursRemaining,
    label,
    shortLabel: `${daysRemaining}d`,
    expiresAtIso,
  };
}
