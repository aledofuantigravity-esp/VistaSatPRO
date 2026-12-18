import { resolveDepartment } from '@/lib/departments';
import {
  TASK_TYPE_META,
  type AdminDepartmentScope,
  type Department,
  type TaskType,
  type UserRole,
} from '@/types/database';

export const TRASH_RETENTION_DAYS = 30;
export const TRASH_URGENT_WARNING_DAYS = 7;

const MS_PER_DAY = 86_400_000;

export type TrashEntityType =
  | 'task'
  | 'customer'
  | 'equipment'
  | 'shipment'
  | 'part'
  | 'user'
  | 'attachment'
  | 'note';

export const TRASH_ENTITY_META: Record<
  TrashEntityType,
  { label: string; pluralLabel: string; badgeClass: string }
> = {
  task: {
    label: 'Parte',
    pluralLabel: 'Partes',
    badgeClass: 'bg-navy/10 text-navy border-navy/25',
  },
  customer: {
    label: 'Cliente',
    pluralLabel: 'Clientes',
    badgeClass: 'bg-petrol/15 text-petrol border-petrol/30',
  },
  equipment: {
    label: 'Equipo',
    pluralLabel: 'Parque',
    badgeClass: 'bg-magenta/10 text-magenta border-magenta/25',
  },
  shipment: {
    label: 'Envío consumible',
    pluralLabel: 'Envíos consumibles',
    badgeClass: 'bg-cyan-50 text-cyan-800 border-cyan-200',
  },
  part: {
    label: 'Producto / Servicio',
    pluralLabel: 'Productos',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  user: {
    label: 'Usuario',
    pluralLabel: 'Usuarios',
    badgeClass: 'bg-violet-50 text-violet-800 border-violet-200',
  },
  attachment: {
    label: 'Adjunto',
    pluralLabel: 'Adjuntos',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  note: {
    label: 'Nota técnica',
    pluralLabel: 'Notas',
    badgeClass: 'bg-slate-100 text-charcoal border-border',
  },
};

export interface UnifiedTrashItem {
  id: string;
  entityType: TrashEntityType;
  title: string;
  subtitle: string | null;
  meta: string | null;
  department: Department | null;
  deletedAt: string;
  deletedBy: string | null;
  deletedByName: string;
  deletionReason: string | null;
  parentTaskId?: string | null;
  parentTaskCode?: string | null;
  parentEquipmentId?: string | null;
  taskType?: TaskType | null;
  fileSize?: number | null;
  hasHistoricalTasks?: boolean;
}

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
 * Calcula el instante ISO límite de corte: cualquier registro con deleted_at <= cutoff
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
 * Devuelve el estado de cuenta atrás de un elemento en la papelera para mostrarlo en la UI.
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

/**
 * Evalúa si un usuario puede ver y restaurar un elemento de la Papelera General:
 * - Admin: ve todo (opcionalmente acotado por selector global/tech/project).
 * - Coordinador: ve únicamente elementos de su departamento y nunca usuarios eliminados.
 * - Técnico: ve únicamente los elementos que haya eliminado él mismo (`deletedBy === viewer.id`).
 */
export function canViewerSeeTrashItem(
  viewer: { id: string; role: UserRole; department?: Department | null },
  item: Pick<UnifiedTrashItem, 'entityType' | 'department' | 'deletedBy'>,
  adminScope: AdminDepartmentScope = 'all'
): boolean {
  if (viewer.role === 'admin') {
    if (adminScope === 'tech' || adminScope === 'project') {
      return item.department === adminScope || item.department === null;
    }
    return true;
  }

  if (viewer.role === 'coordinator') {
    if (item.entityType === 'user') return false;
    const coordDept = resolveDepartment(viewer.department);
    return item.department === coordDept;
  }

  return Boolean(item.deletedBy && item.deletedBy === viewer.id);
}

function normalizeSearchToken(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function filterAndSortUnifiedTrash(
  items: readonly UnifiedTrashItem[],
  options: {
    typeFilter: TrashEntityType | 'all';
    search: string;
    sort: 'newest_deleted' | 'expiring_soon';
  }
): UnifiedTrashItem[] {
  const tokens = normalizeSearchToken(options.search)
    .split(/\s+/)
    .filter(Boolean);

  const filtered = items.filter((item) => {
    if (options.typeFilter !== 'all' && item.entityType !== options.typeFilter) {
      return false;
    }
    if (tokens.length === 0) return true;
    const taskTypeHints = item.taskType
      ? [
          TASK_TYPE_META[item.taskType]?.label ?? '',
          TASK_TYPE_META[item.taskType]?.shortLabel ?? '',
          item.taskType === 'installation' && item.department === 'project' ? 'montaje' : '',
        ]
      : [];
    const haystack = normalizeSearchToken(
      [
        item.title,
        item.subtitle ?? '',
        item.meta ?? '',
        item.deletedByName,
        item.deletionReason ?? '',
        item.parentTaskCode ?? '',
        TRASH_ENTITY_META[item.entityType].label,
        ...taskTypeHints,
      ].join(' ')
    );
    return tokens.every((tok) => haystack.includes(tok));
  });

  return [...filtered].sort((a, b) => {
    const aMs = Date.parse(a.deletedAt) || 0;
    const bMs = Date.parse(b.deletedAt) || 0;
    if (options.sort === 'expiring_soon') {
      // Más antiguos en papelera primero (caducan antes)
      return aMs - bMs;
    }
    return bMs - aMs;
  });
}
