import { describe, expect, it } from 'vitest';
import {
  canDeleteTargetUser,
  canManageTargetUser,
  filterPartsByDepartmentScope,
  filterProfilesByDepartmentScope,
  filterTasksByDepartmentScope,
  getEffectiveDepartmentScope,
  getScopeDisplayLabel,
  getUserRoleDisplayLabel,
  matchesDepartmentScope,
  resolveDepartment,
} from '@/lib/departments';
import type { PartCatalogItem, Profile, Task } from '@/types/database';

function makeProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: 'u-1',
    email: 'user@vistasat.com',
    full_name: 'Usuario Demo',
    phone: null,
    avatar_url: null,
    role: 'technician',
    department: 'tech',
    notification_level: 'assigned_or_created',
    is_active: true,
    created_at: '2026-10-01T08:00:00.000Z',
    updated_at: '2026-10-01T08:00:00.000Z',
    ...overrides,
  };
}

describe('departments helpers', () => {
  it('normaliza valores de departamento y formatea etiquetas de rol', () => {
    expect(resolveDepartment('project')).toBe('project');
    expect(resolveDepartment('tech')).toBe('tech');
    expect(resolveDepartment(null)).toBe('tech');
    expect(resolveDepartment('otro')).toBe('tech');

    expect(getUserRoleDisplayLabel({ role: 'admin', department: null })).toBe('Administrador');
    expect(getUserRoleDisplayLabel({ role: 'coordinator', department: 'tech' })).toBe(
      'Coordinador Tech'
    );
    expect(getUserRoleDisplayLabel({ role: 'coordinator', department: 'project' })).toBe(
      'Coordinador Project'
    );
    expect(getUserRoleDisplayLabel({ role: 'technician', department: 'tech' })).toBe(
      'Técnico Tech'
    );
    expect(getUserRoleDisplayLabel({ role: 'technician', department: 'project' })).toBe(
      'Técnico Project'
    );
    expect(getScopeDisplayLabel('all')).toBe('Global (Tech + Project)');
    expect(getScopeDisplayLabel('tech')).toBe('Tech');
    expect(getScopeDisplayLabel('project')).toBe('Project');
  });

  it('determina ámbito efectivo para Admin (switcher) vs usuarios de departamento', () => {
    const admin = makeProfile({ id: 'admin-1', role: 'admin', department: null });
    const coordProj = makeProfile({ id: 'coord-p', role: 'coordinator', department: 'project' });
    const techTech = makeProfile({ id: 'tech-t', role: 'technician', department: 'tech' });

    expect(getEffectiveDepartmentScope(admin, 'all')).toBe('all');
    expect(getEffectiveDepartmentScope(admin, 'tech')).toBe('tech');
    expect(getEffectiveDepartmentScope(admin, 'project')).toBe('project');

    expect(getEffectiveDepartmentScope(coordProj, 'all')).toBe('project');
    expect(getEffectiveDepartmentScope(coordProj, 'tech')).toBe('project');
    expect(getEffectiveDepartmentScope(techTech, 'project')).toBe('tech');
  });

  it('filtra tareas, catálogo Productos/Servicios y perfiles según ámbito', () => {
    const tasks = [
      { id: 't1', department: 'tech' },
      { id: 't2', department: 'project' },
      { id: 't3', department: undefined },
    ] as Task[];

    expect(filterTasksByDepartmentScope(tasks, 'all').map((t) => t.id)).toEqual([
      't1',
      't2',
      't3',
    ]);
    expect(filterTasksByDepartmentScope(tasks, 'tech').map((t) => t.id)).toEqual(['t1', 't3']);
    expect(filterTasksByDepartmentScope(tasks, 'project').map((t) => t.id)).toEqual(['t2']);

    const parts = [
      { id: 'p1', name: 'Fusor Tech', department: 'tech' },
      { id: 'p2', name: 'Licencia Project', department: 'project' },
    ] as PartCatalogItem[];
    expect(filterPartsByDepartmentScope(parts, 'project').map((p) => p.id)).toEqual(['p2']);
    expect(matchesDepartmentScope('tech', 'all')).toBe(true);
    expect(matchesDepartmentScope('tech', 'project')).toBe(false);

    const profiles: Profile[] = [
      makeProfile({ id: 'a1', role: 'admin', department: null }),
      makeProfile({ id: 'c1', role: 'coordinator', department: 'tech' }),
      makeProfile({ id: 't1', role: 'technician', department: 'tech' }),
      makeProfile({ id: 't2', role: 'technician', department: 'project' }),
    ];

    expect(
      filterProfilesByDepartmentScope(profiles, 'all', { includeAdmins: true }).map((p) => p.id)
    ).toEqual(['a1', 'c1', 't1', 't2']);
    expect(
      filterProfilesByDepartmentScope(profiles, 'all', { includeAdmins: false }).map((p) => p.id)
    ).toEqual(['c1', 't1', 't2']);
    expect(
      filterProfilesByDepartmentScope(profiles, 'tech', { includeAdmins: true }).map((p) => p.id)
    ).toEqual(['c1', 't1']);
    expect(filterProfilesByDepartmentScope(profiles, 'project').map((p) => p.id)).toEqual([
      't2',
    ]);
  });

  it('aplica jerarquía de gestión de usuarios (Admin todo; Coordinador solo no-admin de su dpto)', () => {
    const admin = makeProfile({ id: 'a1', role: 'admin', department: null });
    const otherAdmin = makeProfile({ id: 'a2', role: 'admin', department: null });
    const coordTech = makeProfile({ id: 'c-t', role: 'coordinator', department: 'tech' });
    const coordTech2 = makeProfile({ id: 'c-t2', role: 'coordinator', department: 'tech' });
    const techTech = makeProfile({ id: 't-t', role: 'technician', department: 'tech' });
    const coordProj = makeProfile({ id: 'c-p', role: 'coordinator', department: 'project' });
    const techProj = makeProfile({ id: 't-p', role: 'technician', department: 'project' });

    expect(canManageTargetUser(admin, otherAdmin)).toBe(true);
    expect(canManageTargetUser(admin, techProj)).toBe(true);

    expect(canManageTargetUser(coordTech, techTech)).toBe(true);
    expect(canManageTargetUser(coordTech, coordTech2)).toBe(true);
    expect(canManageTargetUser(coordTech, admin)).toBe(false);
    expect(canManageTargetUser(coordTech, techProj)).toBe(false);
    expect(canManageTargetUser(coordTech, coordProj)).toBe(false);

    expect(canManageTargetUser(techTech, techTech)).toBe(false);
    expect(canManageTargetUser(techProj, coordProj)).toBe(false);
  });

  it('restringe la eliminación completa de usuarios únicamente al Administrador', () => {
    const admin = makeProfile({ id: 'a1', role: 'admin', department: null });
    const otherAdmin = makeProfile({ id: 'a2', role: 'admin', department: null });
    const coordTech = makeProfile({ id: 'c-t', role: 'coordinator', department: 'tech' });
    const techTech = makeProfile({ id: 't-t', role: 'technician', department: 'tech' });

    // Admin puede eliminar técnicos, coordinadores u otros admin si queda al menos 1 admin activo
    expect(canDeleteTargetUser(admin, techTech, 1)).toBe(true);
    expect(canDeleteTargetUser(admin, coordTech, 1)).toBe(true);
    expect(canDeleteTargetUser(admin, otherAdmin, 1)).toBe(true);

    // Nunca puede eliminarse a sí mismo ni al último admin activo
    expect(canDeleteTargetUser(admin, admin, 1)).toBe(false);
    expect(canDeleteTargetUser(admin, otherAdmin, 0)).toBe(false);

    // Coordinadores y técnicos nunca pueden eliminar cuentas por completo
    expect(canDeleteTargetUser(coordTech, techTech, 2)).toBe(false);
    expect(canDeleteTargetUser(techTech, coordTech, 2)).toBe(false);
  });
});
