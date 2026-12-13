import { describe, expect, it } from 'vitest';
import {
  computeDashboardMetrics,
  computeResolutionStatsByType,
  filterTasksByKpi,
  getScheduledInstallations,
  getStaleOpenTasks,
  getTaskInactivityDays,
  getUnscheduledInstallations,
  isTaskStale,
  sortOpenTasksByPriorityAndAge,
} from '@/lib/dashboard-helpers';
import type { Task } from '@/types/database';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    code: 'VS-2026-0001',
    task_type: 'rma_incident',
    customer_id: 'cust-1',
    site_contact_name: null,
    site_contact_phone: null,
    site_address: null,
    site_city: null,
    equipment_ref: 'Equipo test',
    equipment_sn: null,
    problem_desc: 'Avería test',
    priority: 'medium',
    status: 'pending',
    assigned_to: 'tech-1',
    assigned_at: null,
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
    created_at: '2026-11-20T10:00:00.000Z',
    updated_at: '2026-11-20T10:00:00.000Z',
    ...overrides,
  };
}

describe('dashboard-helpers', () => {
  it('ordena partes abiertos por prioridad y antigüedad de apertura', () => {
    const tasks: Task[] = [
      makeTask({ id: 'low-old', priority: 'low', created_at: '2026-11-10T08:00:00Z' }),
      makeTask({ id: 'high-new', priority: 'high', created_at: '2026-11-22T08:00:00Z' }),
      makeTask({ id: 'urgent-new', priority: 'urgent', created_at: '2026-11-21T08:00:00Z' }),
      makeTask({ id: 'high-old', priority: 'high', created_at: '2026-11-15T08:00:00Z' }),
      makeTask({ id: 'done', priority: 'urgent', status: 'completed' }),
    ];

    const sorted = sortOpenTasksByPriorityAndAge(tasks);
    expect(sorted.map((t) => t.id)).toEqual([
      'urgent-new',
      'high-old',
      'high-new',
      'low-old',
    ]);
  });

  it('separa y ordena instalaciones citadas y sin fecha correctamente', () => {
    const tasks: Task[] = [
      makeTask({
        id: 'inst-sched-late',
        task_type: 'installation',
        scheduled_date: '2026-12-05T10:00:00Z',
      }),
      makeTask({
        id: 'inst-sched-soon',
        task_type: 'installation',
        scheduled_date: '2026-12-01T09:00:00Z',
      }),
      makeTask({
        id: 'inst-unsched-new',
        task_type: 'installation',
        scheduled_date: null,
        created_at: '2026-11-25T10:00:00Z',
      }),
      makeTask({
        id: 'inst-unsched-old',
        task_type: 'installation',
        scheduled_date: null,
        created_at: '2026-11-18T10:00:00Z',
      }),
      makeTask({
        id: 'inst-completed',
        task_type: 'installation',
        status: 'completed',
        scheduled_date: '2026-11-29T10:00:00Z',
      }),
    ];

    expect(getScheduledInstallations(tasks).map((t) => t.id)).toEqual([
      'inst-sched-soon',
      'inst-sched-late',
    ]);
    expect(getUnscheduledInstallations(tasks).map((t) => t.id)).toEqual([
      'inst-unsched-old',
      'inst-unsched-new',
    ]);
  });

  it('calcula métricas globales de los 4 estados y tiempos medios por tipo', () => {
    const tasks: Task[] = [
      makeTask({ id: '1', status: 'pending', priority: 'urgent' }),
      makeTask({ id: '2', status: 'in_progress', priority: 'high' }),
      makeTask({
        id: '3',
        task_type: 'cxc_incident',
        status: 'completed',
        created_at: '2026-11-20T08:00:00Z',
        completed_at: '2026-11-20T12:00:00Z',
      }),
      makeTask({
        id: '4',
        task_type: 'installation',
        status: 'completed',
        created_at: '2026-11-20T08:00:00Z',
        completed_at: '2026-11-20T10:00:00Z',
      }),
      makeTask({ id: '5', status: 'cancelled' }),
    ];

    const metrics = computeDashboardMetrics(tasks);
    expect(metrics.total).toBe(5);
    expect(metrics.pendingCount).toBe(1);
    expect(metrics.inProgressCount).toBe(1);
    expect(metrics.completedCount).toBe(2);
    expect(metrics.activeCount).toBe(2);
    expect(metrics.urgentHighCount).toBe(2);
    expect(metrics.closeRate).toBe(40);
    expect(metrics.avgHours).toBe(3);

    const byType = computeResolutionStatsByType(tasks);
    expect(byType.global.count).toBe(2);
    expect(byType.global.avgHours).toBe(3);
    const cxc = byType.byType.find((b) => b.taskType === 'cxc_incident');
    const inst = byType.byType.find((b) => b.taskType === 'installation');
    expect(cxc?.avgHours).toBe(4);
    expect(inst?.avgHours).toBe(2);

    expect(filterTasksByKpi(tasks, 'pending').map((t) => t.id)).toEqual(['1']);
    expect(filterTasksByKpi(tasks, 'in_progress').map((t) => t.id)).toEqual(['2']);
  });

  it('excluye sábados y domingos en el cálculo de duración media en KPIs y por tipo', () => {
    // Viernes 20/11 22:00 CET (21:00Z) -> 2h del viernes; sábado y domingo = 0h; lunes 23/11 10:00 CET (09:00Z) -> 10h => 12h hábiles
    const weekendSpanTasks: Task[] = [
      makeTask({
        id: 'wk-1',
        task_type: 'installation',
        status: 'completed',
        created_at: '2026-11-20T21:00:00Z',
        completed_at: '2026-11-23T09:00:00Z',
      }),
    ];

    const metrics = computeDashboardMetrics(weekendSpanTasks);
    expect(metrics.avgHours).toBe(12);

    const byType = computeResolutionStatsByType(weekendSpanTasks);
    expect(byType.global.avgHours).toBe(12);
    expect(byType.byType.find((b) => b.taskType === 'installation')?.avgHours).toBe(12);
  });

  it('detecta partes estancados contando solo lunes a viernes (≥ 5 días laborables) y excluye citas futuras o cerrados', () => {
    const sundayNow = new Date('2026-12-13T10:00:00.000Z'); // Domingo
    const tasks: Task[] = [
      makeTask({
        id: 'stale-rma',
        status: 'pending',
        priority: 'high',
        updated_at: '2026-12-06T09:00:00.000Z', // Dom 06 -> Dom 13: L-V = 5 días laborables exactos
      }),
      makeTask({
        id: 'stale-unsched-inst',
        task_type: 'installation',
        status: 'pending',
        scheduled_dates: [],
        updated_at: '2026-12-04T08:00:00.000Z', // Vie 04 09:00 CET -> Vie 11 23:59 CET = 5d 15h laborables
      }),
      makeTask({
        id: 'future-sched-inst',
        task_type: 'installation',
        status: 'pending',
        scheduled_dates: ['2026-12-18'],
        updated_at: '2026-12-01T09:00:00.000Z', // Citada a futuro -> no estancada
      }),
      makeTask({
        id: 'fresh-monday-to-sunday',
        task_type: 'cxc_incident',
        status: 'in_progress',
        updated_at: '2026-12-07T09:00:00.000Z', // Lun 07 10:00 CET -> Dom 13 = 4 días laborables (6 naturales)
      }),
      makeTask({
        id: 'closed-old',
        status: 'completed',
        updated_at: '2026-11-01T09:00:00.000Z',
      }),
    ];

    expect(getTaskInactivityDays(tasks[0], sundayNow)).toBe(5);
    expect(getTaskInactivityDays(tasks[1], sundayNow)).toBe(5);
    expect(getTaskInactivityDays(tasks[3], sundayNow)).toBe(4);
    expect(isTaskStale(tasks[0], 5, sundayNow)).toBe(true);
    expect(isTaskStale(tasks[1], 5, sundayNow)).toBe(true);
    expect(isTaskStale(tasks[2], 5, sundayNow)).toBe(false);
    expect(isTaskStale(tasks[3], 5, sundayNow)).toBe(false);
    expect(isTaskStale(tasks[4], 5, sundayNow)).toBe(false);

    // Fin de semana completo: Viernes 11/12 10:00 CET -> Lunes 14/12 10:00 CET = solo 1 día laborable
    const mondayAfterWeekend = new Date('2026-12-14T09:00:00.000Z');
    const fridayTask = makeTask({
      id: 'fri-task',
      updated_at: '2026-12-11T09:00:00.000Z',
    });
    expect(getTaskInactivityDays(fridayTask, mondayAfterWeekend)).toBe(1);
    expect(isTaskStale(fridayTask, 5, mondayAfterWeekend)).toBe(false);

    const stale = getStaleOpenTasks(tasks, { thresholdDays: 5, now: sundayNow });
    expect(stale.map((t) => t.id)).toEqual(['stale-rma', 'stale-unsched-inst']);
  });
});
