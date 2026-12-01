import { describe, expect, it } from 'vitest';
import {
  buildAgendaGroups,
  buildCalendarEvents,
  buildCalendarGridDays,
  computeCalendarPeriodKpis,
  getOverduePlannedEvents,
  getUnscheduledOpenTasks,
} from '@/lib/calendar-helpers';
import type { Task } from '@/types/database';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: overrides.id || 't-1',
    code: overrides.code || 'VS-2026-0001',
    task_type: overrides.task_type || 'rma_incident',
    customer_id: 'c-1',
    site_contact_name: null,
    site_contact_phone: null,
    site_address: 'Calle Mayor 1',
    site_city: 'Madrid',
    equipment_ref: 'Ricoh IM C3500',
    equipment_sn: 'SN-1',
    problem_desc: 'Revisión general',
    priority: 'medium',
    status: 'pending',
    assigned_to: 'tech-1',
    assigned_at: '2026-12-01T08:00:00Z',
    resolution_notes: null,
    materials_used: [],
    client_signature_url: null,
    signer_name: null,
    pdf_url: null,
    completed_at: null,
    estimated_duration: null,
    due_date: null,
    scheduled_date: null,
    created_by: 'admin-1',
    created_at: '2026-12-01T08:00:00Z',
    updated_at: '2026-12-01T08:00:00Z',
    customer: {
      id: 'c-1',
      name: 'Hotel Sol',
      tax_id: null,
      address: 'Calle Mayor 1',
      city: 'Madrid',
      postal_code: '28001',
      country: 'ES',
      contact_name: null,
      contact_phone: null,
      contact_email: null,
      notes: null,
      is_active: true,
      created_by: null,
      created_at: '2026-12-01T08:00:00Z',
      updated_at: '2026-12-01T08:00:00Z',
    },
    assignee: {
      id: 'tech-1',
      email: 'tech@test.com',
      full_name: 'Javier Ruiz',
      phone: null,
      avatar_url: null,
      role: 'technician',
      notification_level: 'all',
      is_active: true,
      created_at: '2026-12-01T08:00:00Z',
      updated_at: '2026-12-01T08:00:00Z',
    },
    ...overrides,
  };
}

describe('calendar-helpers', () => {
  const todayKey = '2026-12-10';

  const sampleTasks: Task[] = [
    makeTask({
      id: 'inst-closed',
      code: 'VS-2026-0010',
      task_type: 'installation',
      scheduled_date: '2026-12-10T12:00:00.000Z',
      priority: 'high',
    }),
    makeTask({
      id: 'rma-suggested',
      code: 'VS-2026-0011',
      task_type: 'rma_incident',
      scheduled_date: '2026-12-11T12:00:00.000Z',
      assigned_to: 'tech-2',
      priority: 'urgent',
    }),
    makeTask({
      id: 'cxc-overdue',
      code: 'VS-2026-0012',
      task_type: 'cxc_incident',
      scheduled_date: '2026-12-08T12:00:00.000Z',
      due_date: '2026-12-12T17:00:00.000Z',
    }),
    makeTask({
      id: 'inst-unsched',
      code: 'VS-2026-0013',
      task_type: 'installation',
      scheduled_date: null,
      priority: 'urgent',
    }),
    makeTask({
      id: 'task-unsched',
      code: 'VS-2026-0014',
      task_type: 'task',
      scheduled_date: null,
    }),
    makeTask({
      id: 'completed-inst',
      code: 'VS-2026-0015',
      task_type: 'installation',
      scheduled_date: '2026-12-10T12:00:00.000Z',
      status: 'completed',
    }),
    makeTask({
      id: 'deleted-task',
      code: 'VS-2026-0016',
      task_type: 'rma_incident',
      scheduled_date: '2026-12-10T12:00:00.000Z',
      deleted_at: '2026-12-09T10:00:00Z',
    }),
  ];

  it('distingue instalaciones con fecha cerrada y tareas con fecha sugerida excluyendo papelera y completadas', () => {
    const events = buildCalendarEvents(sampleTasks, { todayKey });
    expect(events.map((e) => `${e.task.code}:${e.kind}`)).toEqual([
      'VS-2026-0012:task_suggested',
      'VS-2026-0010:installation_closed',
      'VS-2026-0011:task_suggested',
    ]);

    const onlyInst = buildCalendarEvents(sampleTasks, {
      category: 'installations',
      todayKey,
    });
    expect(onlyInst.map((e) => e.task.code)).toEqual(['VS-2026-0010']);

    const withCompletedAndSla = buildCalendarEvents(sampleTasks, {
      showCompleted: true,
      showSla: true,
      todayKey,
    });
    expect(withCompletedAndSla.some((e) => e.task.code === 'VS-2026-0015')).toBe(true);
    expect(
      withCompletedAndSla.some(
        (e) => e.task.code === 'VS-2026-0012' && e.kind === 'sla_due'
      )
    ).toBe(true);
  });

  it('detecta fechas pasadas abiertas y agrupa la vista Agenda correctamente', () => {
    const events = buildCalendarEvents(sampleTasks, { todayKey });
    const overdue = getOverduePlannedEvents(events, todayKey);
    expect(overdue.map((e) => e.task.code)).toEqual(['VS-2026-0012']);

    const groups = buildAgendaGroups(events, todayKey);
    expect(groups.map((g) => g.key)).toEqual(['overdue', '2026-12-10', '2026-12-11']);
    expect(groups[0].isOverdue).toBe(true);
    expect(groups[1].isToday).toBe(true);
    expect(groups[2].isTomorrow).toBe(true);
  });

  it('separa partes abiertos sin planificar y calcula KPIs del período', () => {
    const unsched = getUnscheduledOpenTasks(sampleTasks);
    expect(unsched.installations.map((t) => t.code)).toEqual(['VS-2026-0013']);
    expect(unsched.otherTasks.map((t) => t.code)).toEqual(['VS-2026-0014']);

    const events = buildCalendarEvents(sampleTasks, { todayKey });
    const kpis = computeCalendarPeriodKpis(
      events,
      unsched.installations.length + unsched.otherTasks.length,
      '2026-12-01',
      '2026-12-31',
      todayKey
    );
    expect(kpis).toEqual({
      installationsInPeriod: 1,
      installationsToday: 1,
      suggestedInPeriod: 2,
      unscheduledTotal: 2,
      overdueCount: 1,
    });

    expect(buildCalendarGridDays(new Date('2026-12-10T12:00:00Z'), 'month')).toHaveLength(42);
    expect(buildCalendarGridDays(new Date('2026-12-10T12:00:00Z'), 'week')).toHaveLength(7);
  });
});
