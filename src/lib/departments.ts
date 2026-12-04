import {
  ROLE_LABELS,
  type AdminDepartmentScope,
  type Department,
  type Profile,
} from '@/types/database';

export type { AdminDepartmentScope, Department };

export const DEPARTMENT_META: Record<
  Department,
  {
    label: string;
    shortLabel: string;
    bgClass: string;
    textClass: string;
    solidClass: string;
    borderClass: string;
    badgeClass: string;
  }
> = {
  tech: {
    label: 'Tech',
    shortLabel: 'TECH',
    bgClass: 'bg-petrol/15',
    textClass: 'text-petrol',
    solidClass: 'bg-petrol text-white',
    borderClass: 'border-petrol/40',
    badgeClass: 'bg-navy/10 text-navy border-navy/30',
  },
  project: {
    label: 'Project',
    shortLabel: 'PROJECT',
    bgClass: 'bg-magenta/15',
    textClass: 'text-magenta',
    solidClass: 'bg-magenta text-white',
    borderClass: 'border-magenta/40',
    badgeClass: 'bg-magenta/10 text-magenta border-magenta/30',
  },
};

export const DEPARTMENT_ORDER: Department[] = ['tech', 'project'];

/**
 * Normaliza un valor de departamento a 'tech' o 'project' (por defecto 'tech').
 */
export function resolveDepartment(dept?: string | null): Department {
  return dept === 'project' ? 'project' : 'tech';
}

/**
 * Etiqueta legible de rol combinada con el departamento (ej. "Coordinador Tech").
 */
export function getUserRoleDisplayLabel(
  profile: Pick<Profile, 'role' | 'department'> | null | undefined
): string {
  if (!profile) return '';
  if (profile.role === 'admin') return ROLE_LABELS.admin;
  const deptLabel = DEPARTMENT_META[resolveDepartment(profile.department)].label;
  const baseRole =
    profile.role === 'coordinator' ? 'Coordinador' : 'Técnico';
  return `${baseRole} ${deptLabel}`;
}

/**
 * Etiqueta legible de ámbito activo.
 */
export function getScopeDisplayLabel(scope: AdminDepartmentScope): string {
  if (scope === 'tech') return 'Tech';
  if (scope === 'project') return 'Project';
  return 'Global (Tech + Project)';
}

/**
 * Determina el ámbito efectivo de datos para cualquier usuario autenticado:
 * - Admin: usa `adminScope` ('all' | 'tech' | 'project')
 * - Coordinador / Técnico: queda bloqueado a su propio departamento ('tech' | 'project')
 */
export function getEffectiveDepartmentScope(
  profile: Pick<Profile, 'role' | 'department'> | null | undefined,
  adminScope: AdminDepartmentScope = 'all'
): AdminDepartmentScope {
  if (!profile) return 'tech';
  if (profile.role === 'admin') return adminScope;
  return resolveDepartment(profile.department);
}

/**
 * Comprueba si un registro con `dept` pertenece al ámbito activo.
 */
export function matchesDepartmentScope(
  dept: string | null | undefined,
  scope: AdminDepartmentScope
): boolean {
  if (scope === 'all') return true;
  return resolveDepartment(dept) === scope;
}

export function filterTasksByDepartmentScope<
  T extends { department?: string | null }
>(items: T[], scope: AdminDepartmentScope): T[] {
  if (scope === 'all') return items;
  return items.filter((item) => resolveDepartment(item.department) === scope);
}

export function filterPartsByDepartmentScope<
  T extends { department?: string | null }
>(items: T[], scope: AdminDepartmentScope): T[] {
  if (scope === 'all') return items;
  return items.filter((item) => resolveDepartment(item.department) === scope);
}

/**
 * Filtra perfiles según ámbito:
 * - Si scope === 'all' devuelve todos (incluidos admins si `includeAdmins` es true).
 * - Si scope === 'tech' o 'project' incluye usuarios no-admin de ese departamento
 *   (y opcionalmente admins si `includeAdmins === true`).
 */
export function filterProfilesByDepartmentScope<
  T extends Pick<Profile, 'role' | 'department'>
>(
  profiles: T[],
  scope: AdminDepartmentScope,
  options?: { includeAdmins?: boolean }
): T[] {
  const includeAdmins = Boolean(options?.includeAdmins);
  return profiles.filter((p) => {
    if (p.role === 'admin') {
      return scope === 'all' && includeAdmins;
    }
    if (scope === 'all') return true;
    return resolveDepartment(p.department) === scope;
  });
}

/**
 * Indica si un usuario actor tiene permiso para gestionar (ver/editar/clave/alertas)
 * al usuario objetivo:
 * - Administrador: puede gestionar a todos.
 * - Coordinador: solo usuarios no-admin de su mismo departamento.
 * - Técnico: ninguno.
 */
export function canManageTargetUser(
  actor: Pick<Profile, 'role' | 'department'>,
  target: Pick<Profile, 'role' | 'department'>
): boolean {
  if (actor.role === 'admin') return true;
  if (actor.role !== 'coordinator') return false;
  if (target.role === 'admin') return false;
  return resolveDepartment(actor.department) === resolveDepartment(target.department);
}

/**
 * Indica si el actor puede eliminar por completo al usuario objetivo:
 * - Solo un Administrador puede eliminar usuarios.
 * - Nunca puede eliminarse a sí mismo.
 * - Si el objetivo es Administrador, debe quedar al menos otro Administrador activo.
 */
export function canDeleteTargetUser(
  actor: Pick<Profile, 'id' | 'role'>,
  target: Pick<Profile, 'id' | 'role'>,
  otherActiveAdminCount = 1
): boolean {
  if (actor.role !== 'admin') return false;
  if (actor.id === target.id) return false;
  if (target.role === 'admin' && otherActiveAdminCount < 1) return false;
  return true;
}
