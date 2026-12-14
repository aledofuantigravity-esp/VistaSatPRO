import { describe, expect, it } from 'vitest';
import {
  buildUserActivityItems,
  canViewUserActivity,
  filterUserActivityItems,
  summarizeUserActivity,
  type RawAttachmentActivityRow,
  type RawCommentActivityRow,
  type RawHistoryActivityRow,
} from '@/lib/user-activity';
import type { Profile } from '@/types/database';

const admin: Pick<Profile, 'id' | 'role' | 'department'> = {
  id: 'u-admin',
  role: 'admin',
  department: null,
};

const coordTechA: Pick<Profile, 'id' | 'role' | 'department'> = {
  id: 'u-coord-tech-1',
  role: 'coordinator',
  department: 'tech',
};

const coordTechB: Pick<Profile, 'id' | 'role' | 'department'> = {
  id: 'u-coord-tech-2',
  role: 'coordinator',
  department: 'tech',
};

const techTech: Pick<Profile, 'id' | 'role' | 'department'> = {
  id: 'u-tech-1',
  role: 'technician',
  department: 'tech',
};

const techProject: Pick<Profile, 'id' | 'role' | 'department'> = {
  id: 'u-proj-1',
  role: 'technician',
  department: 'project',
};

describe('user-activity', () => {
  it('aplica permisos estrictos por rol para ver fichas de actividad', () => {
    // Admin ve todas
    expect(canViewUserActivity(admin, admin)).toBe(true);
    expect(canViewUserActivity(admin, coordTechA)).toBe(true);
    expect(canViewUserActivity(admin, techTech)).toBe(true);
    expect(canViewUserActivity(admin, techProject)).toBe(true);

    // Coordinador Tech ve coordinadores y técnicos Tech (incluido él mismo), no Admin ni Project
    expect(canViewUserActivity(coordTechA, coordTechA)).toBe(true);
    expect(canViewUserActivity(coordTechA, coordTechB)).toBe(true);
    expect(canViewUserActivity(coordTechA, techTech)).toBe(true);
    expect(canViewUserActivity(coordTechA, admin)).toBe(false);
    expect(canViewUserActivity(coordTechA, techProject)).toBe(false);

    // Técnico solo ve su propio usuario
    expect(canViewUserActivity(techTech, techTech)).toBe(true);
    expect(canViewUserActivity(techTech, coordTechA)).toBe(false);
    expect(canViewUserActivity(techTech, admin)).toBe(false);
    expect(canViewUserActivity(techTech, techProject)).toBe(false);
    expect(canViewUserActivity(null, techTech)).toBe(false);
  });

  it('unifica fuentes, traduce acciones sin texto largo, deduplica adjuntos y limita a 20', () => {
    const baseTaskJoin = {
      id: 'task-10',
      code: 'VS-2026-0110',
      deleted_at: null,
      customer: { name: 'Clínica Ejemplo S.L.' },
    };

    const historyRows: RawHistoryActivityRow[] = [
      {
        id: 'h-close',
        task_id: 'task-10',
        event_type: 'status_changed',
        field_name: 'status',
        old_value: 'in_progress',
        new_value: 'completed',
        created_at: '2026-12-14T12:00:00.000Z',
        task: baseTaskJoin,
      },
      {
        id: 'h-dup-att',
        task_id: 'task-10',
        event_type: 'attachment_added',
        field_name: null,
        old_value: null,
        new_value: 'foto.jpg',
        created_at: '2026-12-14T11:30:01.000Z',
        task: baseTaskJoin,
      },
      {
        id: 'h-cxc',
        task_id: 'task-10',
        event_type: 'field_updated',
        field_name: 'meter_bw',
        old_value: '1000',
        new_value: '1500',
        created_at: '2026-12-14T11:00:00.000Z',
        task: baseTaskJoin,
      },
      {
        id: 'h-create',
        task_id: 'task-10',
        event_type: 'created',
        field_name: null,
        old_value: null,
        new_value: null,
        created_at: '2026-12-14T09:00:00.000Z',
        task: baseTaskJoin,
      },
    ];

    const commentRows: RawCommentActivityRow[] = [
      {
        id: 'c-1',
        task_id: 'task-10',
        created_at: '2026-12-14T11:45:00.000Z',
        task: [baseTaskJoin],
      },
    ];

    const attachmentRows: RawAttachmentActivityRow[] = [
      {
        id: 'a-1',
        task_id: 'task-10',
        attachment_kind: 'interest_document',
        created_at: '2026-12-14T11:30:00.000Z',
        task: baseTaskJoin,
      },
    ];

    const items = buildUserActivityItems({
      historyRows,
      commentRows,
      attachmentRows,
      limit: 20,
    });

    // h-dup-att (11:30:01) se deduplica con a-1 (11:30:00) -> 5 elementos reales
    expect(items).toHaveLength(5);
    expect(items.map((i) => i.actionLabel)).toEqual([
      'Cerró el parte',
      'Escribió en el chat',
      'Subió documento de interés',
      'Actualizó contadores CXC',
      'Creó el parte',
    ]);
    expect(items[0]).toMatchObject({
      category: 'closed',
      taskId: 'task-10',
      taskCode: 'VS-2026-0110',
      customerName: 'Clínica Ejemplo S.L.',
    });

    // Verifica filtros y resumen
    expect(filterUserActivityItems(items, 'status')).toHaveLength(1);
    expect(filterUserActivityItems(items, 'notes_chat')).toHaveLength(2);
    expect(filterUserActivityItems(items, 'created')).toHaveLength(1);
    expect(summarizeUserActivity(items)).toMatchObject({
      total: 5,
      created: 1,
      closed: 1,
      edited: 1,
      notesChat: 2,
    });

    // Verifica recorte estricto a 20 elementos
    const manyHistory: RawHistoryActivityRow[] = Array.from({ length: 28 }, (_, idx) => ({
      id: `h-${idx}`,
      task_id: 'task-10',
      event_type: 'note_added',
      field_name: 'technical_notes',
      old_value: null,
      new_value: null,
      created_at: new Date(Date.UTC(2026, 11, 14, 10, idx)).toISOString(),
      task: baseTaskJoin,
    }));
    const capped = buildUserActivityItems({
      historyRows: manyHistory,
      commentRows: [],
      attachmentRows: [],
      limit: 20,
    });
    expect(capped).toHaveLength(20);
    expect(capped[0].id).toBe('hist-h-27');
  });
});
