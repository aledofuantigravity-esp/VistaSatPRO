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

  it('soporta instalaciones multi-día (>3 días) y fechas sugeridas visibles hasta confirmar acordadas', () => {
    const multiInst = makeTask({
      id: 'inst-5days',
      code: 'VS-2026-0050',
      task_type: 'installation',
      scheduled_dates: [
        '2026-12-09',
        '2026-12-10',
        '2026-12-11',
        '2026-12-14',
        '2026-12-15',
      ],
      suggested_dates: ['2026-12-08'],
    });
    const suggOnlyInst = makeTask({
      id: 'inst-sugg',
      code: 'VS-2026-0051',
      task_type: 'installation',
      scheduled_date: null,
      scheduled_dates: [],
      suggested_dates: ['2026-12-12', '2026-12-13'],
    });

    const events = buildCalendarEvents([multiInst, suggOnlyInst], { todayKey });
    const closedEvents = events.filter((e) => e.task.id === 'inst-5days');
    expect(closedEvents).toHaveLength(5);
    expect(closedEvents.map((e) => `${e.dayIndex}/${e.totalDays}`)).toEqual([
      '1/5',
      '2/5',
      '3/5',
      '4/5',
      '5/5',
    ]);
    // Aunque empezó el 09 y todayKey es 10, NO está atrasada porque sigue hasta el 15
    expect(closedEvents.every((e) => !e.isOverdue)).toBe(true);
    expect(getOverduePlannedEvents(events, todayKey)).toEqual([]);

    const suggEvents = events.filter((e) => e.task.id === 'inst-sugg');
    expect(suggEvents.map((e) => e.kind)).toEqual([
      'installation_suggested',
      'installation_suggested',
    ]);

    // La instalación solo con sugeridas sigue pendiente de fecha acordada
    const unsched = getUnscheduledOpenTasks([multiInst, suggOnlyInst]);
    expect(unsched.installations.map((t) => t.code)).toEqual(['VS-2026-0051']);

    // KPIs cuentan partes únicos, no días multiplicados
    const kpis = computeCalendarPeriodKpis(
      events,
      unsched.installations.length,
      '2026-12-01',
      '2026-12-31',
      todayKey
    );
    expect(kpis).toEqual({
      installationsInPeriod: 1,
      installationsToday: 1,
      suggestedInPeriod: 1,
      unscheduledTotal: 1,
      overdueCount: 0,
    });
  });

  it('marca atrasada una instalación multi-día solo tras vencer su último día sin duplicar filas', () => {
    const lateInst = makeTask({
      id: 'inst-late',
      code: 'VS-2026-0060',
      task_type: 'installation',
      scheduled_dates: ['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08'],
    });
    const events = buildCalendarEvents([lateInst], { todayKey });
    const overdue = getOverduePlannedEvents(events, todayKey);
    expect(overdue).toHaveLength(1);
    expect(overdue[0].dateKey).toBe('2026-12-08');
  });

  it('desduplica fecha unificada vs sla_due en RMA/CXC/Tarea, ignora SLA en instalaciones y conserva hora opcional', () => {
    const unifiedRma = makeTask({
      id: 'rma-uni',
      code: 'VS-2026-0070',
      task_type: 'rma_incident',
      scheduled_date: '2026-12-11T12:00:00.000Z',
      due_date: '2026-12-11T22:59:59.000Z',
    });
    const timedInst = makeTask({
      id: 'inst-time',
      code: 'VS-2026-0071',
      task_type: 'installation',
      scheduled_dates: ['2026-12-11'],
      scheduled_time: '09:30',
      due_date: '2026-12-11T18:00:00.000Z',
    });

    const events = buildCalendarEvents([unifiedRma, timedInst], {
      showSla: true,
      todayKey,
    });

    // Solo debe existir un evento para VS-2026-0070 y otro para VS-2026-0071
    expect(events.filter((e) => e.task.code === 'VS-2026-0070')).toHaveLength(1);
    const instEv = events.filter((e) => e.task.code === 'VS-2026-0071');
    expect(instEv).toHaveLength(1);
    expect(instEv[0].timeLabel).toBe('09:30');
  });

  it('conserva eventos completados de meses pasados sin marcarlos atrasados y prioriza pendientes antes que completados', () => {
    const pastCompletedInst = makeTask({
      id: 'past-done',
      code: 'VS-2026-0080',
      task_type: 'installation',
      scheduled_dates: ['2026-11-15'],
      status: 'completed',
      priority: 'urgent',
    });
    const todayCompleted = makeTask({
      id: 'today-done',
      code: 'VS-2026-0081',
      task_type: 'installation',
      scheduled_dates: [todayKey],
      status: 'completed',
    });
    const todayPending = makeTask({
      id: 'today-open',
      code: 'VS-2026-0082',
      task_type: 'rma_incident',
      scheduled_date: `${todayKey}T12:00:00.000Z`,
      status: 'pending',
    });
    const tomorrowOpen = makeTask({
      id: 'tomorrow-open',
      code: 'VS-2026-0083',
      task_type: 'installation',
      scheduled_dates: ['2026-12-11'],
      status: 'pending',
    });

    const events = buildCalendarEvents(
      [todayCompleted, todayPending, pastCompletedInst, tomorrowOpen],
      { showCompleted: true, todayKey }
    );

    const pastEv = events.find((e) => e.task.code === 'VS-2026-0080');
    expect(pastEv).toBeDefined();
    expect(pastEv?.dateKey).toBe('2026-11-15');
    expect(pastEv?.isCompleted).toBe(true);
    expect(pastEv?.isOverdue).toBe(false);
    expect(getOverduePlannedEvents(events, todayKey)).toEqual([]);

    // En el mismo día, el parte pendiente aparece antes que el completado
    const sameDayCodes = events
      .filter((e) => e.dateKey === todayKey)
      .map((e) => e.task.code);
    expect(sameDayCodes).toEqual(['VS-2026-0082', 'VS-2026-0081']);

    // En la vista Agenda, Hoy y próximos días aparecen antes que los días pasados finalizados
    const groups = buildAgendaGroups(events, todayKey);
    expect(groups.map((g) => g.key)).toEqual([
      todayKey,
      '2026-12-11',
      '2026-11-15',
    ]);
  });
});
