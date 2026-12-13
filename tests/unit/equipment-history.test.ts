import { describe, expect, it } from 'vitest';
import {
  buildEquipmentDirectoryRows,
  buildEquipmentHistory,
  buildEquipmentsCsv,
  isEquipmentTrackedTask,
  normalizeSerialNumber,
  searchEquipmentRows,
  sortEquipmentRows,
} from '@/lib/equipment-history';
import { generateEquipmentHistoryPdfDoc } from '@/lib/equipment-pdf';
import { extractPdfText } from './helpers/pdf-text';
import type { Equipment, Profile, Task } from '@/types/database';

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

  it('descarta estrictamente Tareas, Instalaciones/Montajes y Máquinas externas CXC', () => {
    const tasks: Task[] = [
      makeTask({
        id: 'cxc-valid',
        code: 'VS-2026-0001',
        task_type: 'cxc_incident',
        equipment_sn: 'SN-VALIDO',
        is_external_machine: false,
      }),
      makeTask({
        id: 'rma-valid',
        code: 'VS-2026-0002',
        task_type: 'rma_incident',
        equipment_sn: 'SN-VALIDO',
      }),
      makeTask({
        id: 'cxc-ext',
        code: 'VS-2026-0003',
        task_type: 'cxc_incident',
        equipment_sn: 'SN-VALIDO',
        is_external_machine: true,
      }),
      makeTask({
        id: 'inst-ignored',
        code: 'VS-2026-0004',
        task_type: 'installation',
        equipment_sn: 'SN-VALIDO',
      }),
      makeTask({
        id: 'task-ignored',
        code: 'VS-2026-0005',
        task_type: 'task',
        equipment_sn: 'SN-VALIDO',
      }),
    ];

    expect(tasks.filter(isEquipmentTrackedTask).map((t) => t.id)).toEqual([
      'cxc-valid',
      'rma-valid',
    ]);
    const hist = buildEquipmentHistory('SN-VALIDO', tasks);
    expect(hist.tasks.map((t) => t.id)).toEqual(['cxc-valid', 'rma-valid']);
  });

  it('construye directorio, busca sin tildes, ordena, exporta CSV y genera Historial PDF con Poppins', async () => {
    const equipments: Equipment[] = [
      {
        id: 'eq-1',
        serial_number: '08000404100',
        normalized_serial: '08000404100',
        model: 'Sharp MX-4051',
        customer_id: 'c-1',
        department: 'tech',
        location: 'Secretaría',
        notes: 'IP fija 192.168.1.50',
        status: 'active',
        created_by: 'admin-1',
        created_at: '2026-11-01T10:00:00.000Z',
        updated_at: '2026-11-01T10:00:00.000Z',
        customer: makeTask().customer,
      },
      {
        id: 'eq-2',
        serial_number: '=BAD-SN',
        normalized_serial: 'BADSN',
        model: 'Brother HL-2370DN',
        customer_id: 'c-1',
        department: 'tech',
        location: 'Conserjería',
        notes: null,
        status: 'workshop',
        created_by: 'admin-1',
        created_at: '2026-10-01T10:00:00.000Z',
        updated_at: '2026-10-01T10:00:00.000Z',
        customer: makeTask().customer,
      },
    ];

    const tasks: Task[] = [
      makeTask({
        id: 't-eq-1',
        code: 'VS-2026-0019',
        task_type: 'cxc_incident',
        equipment_sn: '08000404100',
        equipment_ref: 'Sharp MX-4051',
        meter_bw: 10000,
        meter_color: 2500,
        created_at: '2026-12-10T10:00:00.000Z',
        updated_at: '2026-12-10T10:00:00.000Z',
      }),
    ];

    const rows = buildEquipmentDirectoryRows(equipments, tasks, new Date('2026-12-13T10:00:00Z'));
    expect(rows).toHaveLength(2);
    expect(rows[0].latestMeterTotal).toBe(12500);

    expect(searchEquipmentRows(rows, 'secretaria').map((r) => r.equipment.id)).toEqual(['eq-1']);
    expect(sortEquipmentRows(rows, 'model_asc').map((r) => r.equipment.id)).toEqual([
      'eq-2',
      'eq-1',
    ]);
    expect(sortEquipmentRows(rows, 'meter_desc').map((r) => r.equipment.id)).toEqual([
      'eq-1',
      'eq-2',
    ]);

    const csv = buildEquipmentsCsv(rows);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"\'=BAD-SN"');

    const doc = generateEquipmentHistoryPdfDoc({
      equipment: equipments[0],
      history: rows[0].history,
      viewer: { full_name: 'Admin', role: 'admin', department: null } as Pick<
        Profile,
        'full_name' | 'role' | 'department'
      >,
      now: new Date('2026-12-13T10:00:00.000Z'),
    });

    const bytes = new Uint8Array(doc.output('arraybuffer'));
    const rawPdf = new TextDecoder('latin1').decode(bytes);
    expect(rawPdf).toContain('/BaseFont /Poppins');
    const extracted = await extractPdfText(bytes);
    expect(extracted).toContain('Sharp MX-4051');
    expect(extracted).toContain('08000404100');
  });
});
