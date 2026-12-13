import { describe, expect, it } from 'vitest';
import {
  buildAdminBackupFilename,
  buildAdminGlobalBackupPayload,
} from '@/lib/admin-backup';
import type { Profile, Task } from '@/types/database';

describe('admin-backup', () => {
  const adminProfile: Pick<Profile, 'id' | 'full_name' | 'email' | 'role'> = {
    id: 'adm-1',
    full_name: 'Administrador Principal',
    email: 'admin@ejemplo.invalid',
    role: 'admin',
  };

  const coordProfile: Pick<Profile, 'id' | 'full_name' | 'email' | 'role'> = {
    id: 'coord-1',
    full_name: 'Coordinador Tech',
    email: 'coord@ejemplo.invalid',
    role: 'coordinator',
  };

  it('genera payload de backup completo con conteos exactos y restringido a admin', () => {
    const now = new Date('2026-12-13T15:30:00.000Z');
    expect(buildAdminBackupFilename(now)).toBe('VistaSatPRO_backup_2026-12-13.json');

    const fakeTasks = [
      { id: 't1', deleted_at: null } as unknown as Task,
      { id: 't2', deleted_at: '2026-12-10T10:00:00Z' } as unknown as Task,
    ];

    const payload = buildAdminGlobalBackupPayload(
      adminProfile,
      {
        tasks: fakeTasks,
        customers: [],
        equipments: [],
        partsCatalog: [],
        profiles: [],
      },
      now
    );

    expect(payload.app).toBe('VistaSatPRO');
    expect(payload.schemaVersion).toBe(1);
    expect(payload.exportedAt).toBe('2026-12-13T15:30:00.000Z');
    expect(payload.counts).toEqual({
      tasks: 2,
      activeTasks: 1,
      deletedTasks: 1,
      customers: 0,
      equipments: 0,
      partsCatalog: 0,
      profiles: 0,
    });

    expect(() =>
      buildAdminGlobalBackupPayload(coordProfile, {
        tasks: [],
        customers: [],
        equipments: [],
        partsCatalog: [],
        profiles: [],
      })
    ).toThrow(/administradores/i);
  });
});
