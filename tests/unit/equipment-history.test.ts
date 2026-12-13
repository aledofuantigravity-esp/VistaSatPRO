import { describe, expect, it } from 'vitest';
import {
  buildEquipmentHistory,
  normalizeSerialNumber,
} from '@/lib/equipment-history';
import type { Task } from '@/types/database';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: overrides.id || 't-1',
    code: overrides.code || 'VS-2026-0001',
    department: 'tech',
    task_type: overrides.task_type || 'cxc_incident',
    customer_id: 'c-1',
    site_contact_name: null,
    site_contact_phone: null,
    site_address: null,
    site_city: 'Huelva',
    equipment_ref: overrides.equipment_ref ?? 'Ricoh IM C3500',
    equipment_sn: overrides.equipment_sn ?? 'SN-9001',
    problem_desc: overrides.problem_desc || 'Revisión de equipo',
    priority: 'medium',
    status: overrides.status || 'completed',
    assigned_to: 'tech-1',
    assigned_at: null,
    resolution_notes: null,
    materials_used: overrides.materials_used || [],
    meter_bw: overrides.meter_bw ?? null,
    meter_color: overrides.meter_color ?? null,
    client_signature_url: null,
    signer_name: null,
    pdf_url: null,
    completed_at: overrides.completed_at ?? null,
    estimated_duration: null,
    created_by: 'admin-1',
    created_at: overrides.created_at || '2026-11-01T10:00:00.000Z',
    updated_at: overrides.updated_at || '2026-11-01T10:00:00.000Z',
    deleted_at: overrides.deleted_at ?? null,
    customer: {
      id: 'c-1',
      name: 'Empresa Ejemplo S.L.',
      tax_id: null,
      address: null,
      city: 'Huelva',
      postal_code: null,
      country: 'ES',
      contact_name: null,
      contact_phone: null,
      contact_email: null,
      notes: null,
      is_active: true,
      created_by: null,
      created_at: '2026-10-01T00:00:00.000Z',
      updated_at: '2026-10-01T00:00:00.000Z',
    },
    ...overrides,
  };
}

describe('equipment-history', () => {
  it('normaliza números de serie ignorando espacios, guiones y mayúsculas', () => {
    expect(normalizeSerialNumber(' sn-90 01/a ')).toBe('SN9001A');
    expect(normalizeSerialNumber(null)).toBe('');
  });

  it('construye historial por S/N con evolución de contadores, deltas, materiales y reincidencia', () => {
    const now = new Date('2026-12-13T10:00:00.000Z');
    const tasks: Task[] = [
      makeTask({
        id: 't-old-cxc',
        code: 'VS-2026-0010',
        task_type: 'cxc_incident',
        equipment_sn: 'sn 9001',
        meter_bw: 10000,
        meter_color: 2000,
        materials_used: [{ id: 'm1', name: 'Tóner Negro', ref: 'TN-1', qty: 1 }],
        status: 'completed',
        created_at: '2026-11-10T09:00:00.000Z',
        completed_at: '2026-11-10T12:00:00.000Z',
      }),
      makeTask({
        id: 't-new-cxc',
        code: 'VS-2026-0050',
        task_type: 'cxc_incident',
        equipment_sn: 'SN-9001',
        meter_bw: 12500,
        meter_color: 2700,
        materials_used: [{ id: 'm2', name: 'Rodillo Fusor', qty: 2 }],
        status: 'pending',
        created_at: '2026-12-10T09:00:00.000Z',
      }),
      makeTask({
        id: 't-deleted',
        code: 'VS-2026-0099',
        equipment_sn: 'SN-9001',
        deleted_at: '2026-12-11T09:00:00.000Z',
      }),
      makeTask({
        id: 't-other-sn',
        code: 'VS-2026-0077',
        equipment_sn: 'OTRO-88',
      }),
    ];

    const summary = buildEquipmentHistory('SN-9001', tasks, now);
    expect(summary.totalTasks).toBe(2);
    expect(summary.openTasks).toBe(1);
    expect(summary.completedTasks).toBe(1);
    expect(summary.recentIncidents60d).toBe(2);
    expect(summary.isRecurrent).toBe(true);
    expect(summary.latestModel).toBe('Ricoh IM C3500');
    expect(summary.latestCustomerName).toBe('Empresa Ejemplo S.L.');
    expect(summary.tasks.map((t) => t.id)).toEqual(['t-new-cxc', 't-old-cxc']);

    // Más reciente primero, con variación +3200 respecto al primer parte (12000 -> 15200)
    expect(summary.meterHistory).toHaveLength(2);
    expect(summary.meterHistory[0]).toMatchObject({
      taskId: 't-new-cxc',
      total: 15200,
      deltaTotal: 3200,
    });
    expect(summary.meterHistory[1]).toMatchObject({
      taskId: 't-old-cxc',
      total: 12000,
      deltaTotal: null,
    });

    expect(summary.materialsHistory).toHaveLength(2);
    expect(summary.materialsHistory[0].name).toBe('Rodillo Fusor');
    expect(summary.materialsHistory[0].qty).toBe(2);
  });
});
