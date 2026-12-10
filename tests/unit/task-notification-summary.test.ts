import { describe, expect, it } from 'vitest';
import {
  describeTaskFieldChanges,
  formatActorDisplayName,
  truncateNotificationText,
} from '@/lib/task-notification-summary';

describe('task-notification-summary', () => {
  it('formatea el actor añadiendo (Admin) únicamente para administradores', () => {
    expect(formatActorDisplayName({ full_name: 'Carlos Mendoza', role: 'admin' })).toBe(
      'Carlos Mendoza (Admin)'
    );
    expect(
      formatActorDisplayName({ full_name: 'Laura Navarro', role: 'coordinator' })
    ).toBe('Laura Navarro');
    expect(formatActorDisplayName({ full_name: 'Felipe García', role: 'technician' })).toBe(
      'Felipe García'
    );
    expect(formatActorDisplayName({ full_name: '   ', role: 'admin' })).toBe(
      'Usuario (Admin)'
    );
  });

  it('recorta textos respetando el máximo de /api/push/send', () => {
    expect(truncateNotificationText('Texto corto', 120)).toBe('Texto corto');
    const longText = 'A'.repeat(350);
    const trimmed = truncateNotificationText(longText, 300);
    expect(trimmed).toHaveLength(300);
    expect(trimmed.endsWith('...')).toBe(true);
  });

  it('describe cambios concretos en español y elige el eventType prioritario', () => {
    const fechasYHora = describeTaskFieldChanges(
      {
        scheduled_dates: ['2026-12-15'],
        scheduled_time: '09:30',
        priority: 'urgent',
      },
      { department: 'project' }
    );
    expect(fechasYHora.eventType).toBe('priority_changed');
    expect(fechasYHora.summary).toBe('prioridad, fechas acordadas y hora prevista (09:30)');

    const reasignado = describeTaskFieldChanges({
      assigned_to: 'tech-2',
      due_date: '2026-12-20T22:59:59.000Z',
    });
    expect(reasignado.eventType).toBe('reassigned');
    expect(reasignado.summary).toBe('técnico asignado y fecha límite / objetivo');

    const traslado = describeTaskFieldChanges({
      department: 'project',
      installation_products: [{ id: '1', name: 'Pantalla', qty: 1 }],
    });
    expect(traslado.eventType).toBe('task_updated');
    expect(traslado.summary).toBe('departamento a Project y productos a montar');

    const muchos = describeTaskFieldChanges({
      equipment_ref: 'Ricoh',
      equipment_sn: 'SN-1',
      problem_desc: 'Detalle',
      resolution: 'Arreglado',
      materials_used: [],
    });
    expect(muchos.summary).toContain('(+2 más)');
  });
});
