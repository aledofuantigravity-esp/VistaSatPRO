import { describe, expect, it } from 'vitest';
import {
  computeDateRangeFromPreset,
  filterAndSortTasks,
  getScopedTasksForRole,
  mapLegacyTab,
  partitionTasksByTab,
  resolveInitialStateFromSearchParams,
  sortTasksForTab,
  type TaskListFilters,
} from '@/lib/task-list-helpers';
import type { Profile, Task } from '@/types/database';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: overrides.id || 't-1',
    code: overrides.code || 'VS-2026-0001',
    task_type: overrides.task_type || 'rma_incident',
    customer_id: overrides.customer_id || 'cust-1',
    site_contact_name: null,
    site_contact_phone: null,
    site_address: 'Calle Mayor, 1',
    site_city: 'Madrid',
    equipment_ref: 'Ricoh IM C3500',
    equipment_sn: 'SN-001',
    problem_desc: 'Avería de prueba',
    priority: overrides.priority || 'medium',
    status: overrides.status || 'pending',
    assigned_to: overrides.assigned_to !== undefined ? overrides.assigned_to : 'tech-1',
    assigned_at: '2026-11-20T09:00:00.000Z',
    resolution_notes: null,
    materials_used: [],
    client_signature_url: null,
    signer_name: null,
    pdf_url: null,
    completed_at: overrides.completed_at ?? null,
    estimated_duration: null,
    due_date: overrides.due_date ?? null,
    created_by: overrides.created_by || 'admin-1',
    created_at: overrides.created_at || '2026-11-20T09:00:00.000Z',
    updated_at: overrides.updated_at || '2026-11-20T09:00:00.000Z',
    deleted_at: overrides.deleted_at ?? null,
    deleted_by: overrides.deleted_by ?? null,
    deletion_reason: overrides.deletion_reason ?? null,
    customer: {
      id: overrides.customer_id || 'cust-1',
      name: overrides.customer?.name || 'Cliente Test',
      tax_id: null,
      address: null,
      city: 'Madrid',
      postal_code: null,
      country: 'ES',
      contact_name: null,
      contact_phone: null,
      contact_email: null,
      notes: null,
      is_active: true,
      created_by: null,
      created_at: '2026-11-01T00:00:00.000Z',
      updated_at: '2026-11-01T00:00:00.000Z',
    },
    ...overrides,
  };
}

const adminProfile: Pick<Profile, 'id' | 'role'> = {
  id: 'admin-1',
  role: 'admin',
};

const techProfile: Pick<Profile, 'id' | 'role'> = {
  id: 'tech-1',
  role: 'technician',
};

function defaultFilters(overrides: Partial<TaskListFilters> = {}): TaskListFilters {
  return {
    tab: 'open',
    typeFilter: 'all',
    statusFilter: 'all',
    priorityFilter: 'all',
    slaFilter: 'all',
    customerFilter: 'all',
    techFilter: 'all',
    dateFrom: '',
    dateTo: '',
    search: '',
    sortOption: 'default',
    kpiPreset: null,
    ...overrides,
  };
}

describe('task-list-helpers', () => {
  it('filtra por rol: técnico solo ve sus asignadas (nunca sin asignar) y admin ve todas sin discriminar usuario', () => {
    const tasks: Task[] = [
      makeTask({ id: 't-tech1', assigned_to: 'tech-1' }),
      makeTask({ id: 't-tech2', assigned_to: 'tech-2' }),
      makeTask({ id: 't-unassigned', assigned_to: null }),
      makeTask({
        id: 't-del-other',
        assigned_to: 'tech-2',
        created_by: 'admin-1',
        deleted_by: 'admin-1',
        deleted_at: '2026-11-25T10:00:00.000Z',
      }),
      makeTask({
        id: 't-del-own',
        assigned_to: 'tech-1',
        deleted_by: 'admin-1',
        deleted_at: '2026-11-26T10:00:00.000Z',
      }),
    ];

    const techScoped = getScopedTasksForRole(tasks, techProfile);
    expect(techScoped.active.map((t) => t.id)).toEqual(['t-tech1']);
    expect(techScoped.trash.map((t) => t.id)).toEqual(['t-del-own']);

    const adminScoped = getScopedTasksForRole(tasks, adminProfile);
    expect(adminScoped.active.map((t) => t.id)).toEqual(['t-tech1', 't-tech2', 't-unassigned']);
    expect(adminScoped.trash.map((t) => t.id)).toEqual(['t-del-other', 't-del-own']);
  });

  it('separa abiertas, cerradas, canceladas y papelera sin mezclar estados', () => {
    const tasks: Task[] = [
      makeTask({ id: 'o-1', status: 'pending' }),
      makeTask({ id: 'o-2', status: 'in_progress' }),
      makeTask({ id: 'c-1', status: 'completed' }),
      makeTask({ id: 'x-1', status: 'cancelled' }),
      makeTask({ id: 'tr-1', status: 'pending', deleted_at: '2026-11-26T09:00:00.000Z' }),
    ];

    const part = partitionTasksByTab(tasks, techProfile);
    expect(part.open.map((t) => t.id)).toEqual(['o-1', 'o-2']);
    expect(part.closed.map((t) => t.id)).toEqual(['c-1']);
    expect(part.cancelled.map((t) => t.id)).toEqual(['x-1']);
    expect(part.trash.map((t) => t.id)).toEqual(['tr-1']);
  });

  it('ordena abiertas por prioridad (Urgente -> Baja) y luego de más antigua a más nueva', () => {
    const tasks: Task[] = [
      makeTask({
        id: 'med-new',
        priority: 'medium',
        created_at: '2026-11-25T10:00:00.000Z',
      }),
      makeTask({
        id: 'urg-new',
        priority: 'urgent',
        created_at: '2026-11-26T10:00:00.000Z',
      }),
      makeTask({
        id: 'urg-old',
        priority: 'urgent',
        created_at: '2026-11-18T08:00:00.000Z',
      }),
      makeTask({
        id: 'low-old',
        priority: 'low',
        created_at: '2026-11-10T08:00:00.000Z',
      }),
      makeTask({
        id: 'high-1',
        priority: 'high',
        created_at: '2026-11-21T08:00:00.000Z',
      }),
    ];

    const sorted = sortTasksForTab(tasks, 'open');
    expect(sorted.map((t) => t.id)).toEqual([
      'urg-old',
      'urg-new',
      'high-1',
      'med-new',
      'low-old',
    ]);
  });

  it('ordena cerradas, canceladas y papelera de más reciente a más antigua según su fecha propia', () => {
    const closed = sortTasksForTab(
      [
        makeTask({
          id: 'c-old',
          status: 'completed',
          completed_at: '2026-11-10T10:00:00.000Z',
        }),
        makeTask({
          id: 'c-mid',
          status: 'completed',
          completed_at: null,
          updated_at: '2026-11-15T12:00:00.000Z',
        }),
        makeTask({
          id: 'c-new',
          status: 'completed',
          completed_at: '2026-11-27T18:00:00.000Z',
        }),
      ],
      'closed'
    );
    expect(closed.map((t) => t.id)).toEqual(['c-new', 'c-mid', 'c-old']);

    const cancelled = sortTasksForTab(
      [
        makeTask({ id: 'x-old', status: 'cancelled', updated_at: '2026-11-11T10:00:00.000Z' }),
        makeTask({ id: 'x-new', status: 'cancelled', updated_at: '2026-11-28T09:00:00.000Z' }),
      ],
      'cancelled'
    );
    expect(cancelled.map((t) => t.id)).toEqual(['x-new', 'x-old']);

    const trash = sortTasksForTab(
      [
        makeTask({ id: 'tr-oldest', deleted_at: '2026-11-01T10:00:00.000Z' }),
        makeTask({ id: 'tr-latest', deleted_at: '2026-11-28T11:30:00.000Z' }),
        makeTask({ id: 'tr-mid', deleted_at: '2026-11-14T10:00:00.000Z' }),
      ],
      'trash'
    );
    expect(trash.map((t) => t.id)).toEqual(['tr-latest', 'tr-mid', 'tr-oldest']);
  });

  it('aplica filtros combinados de cliente, tipo, SLA, fecha contextual y búsqueda', () => {
    const tasks: Task[] = [
      makeTask({
        id: 'match',
        code: 'VS-2026-0100',
        task_type: 'cxc_incident',
        customer_id: 'cust-a',
        status: 'in_progress',
        priority: 'high',
        due_date: '2020-01-01T10:00:00.000Z', // overdue
        created_at: '2026-11-24T09:00:00.000Z',
        equipment_sn: 'SN-MATCH-99',
      }),
      makeTask({
        id: 'other-cust',
        task_type: 'cxc_incident',
        customer_id: 'cust-b',
        status: 'in_progress',
        priority: 'high',
        due_date: '2020-01-01T10:00:00.000Z',
        created_at: '2026-11-24T09:00:00.000Z',
      }),
      makeTask({
        id: 'closed-cxc',
        task_type: 'cxc_incident',
        customer_id: 'cust-a',
        status: 'completed',
        completed_at: '2026-11-27T12:00:00.000Z',
        created_at: '2026-11-10T09:00:00.000Z',
      }),
    ];

    const part = partitionTasksByTab(tasks, adminProfile);
    const resOpen = filterAndSortTasks(
      part,
      defaultFilters({
        tab: 'open',
        typeFilter: 'cxc_incident',
        customerFilter: 'cust-a',
        slaFilter: 'overdue',
        dateFrom: '2026-11-20',
        dateTo: '2026-11-28',
        search: 'sn-match',
      }),
      true
    );
    expect(resOpen.map((t) => t.id)).toEqual(['match']);

    // En Cerradas el filtro de fecha evalúa completed_at, no created_at
    const resClosed = filterAndSortTasks(
      part,
      defaultFilters({
        tab: 'closed',
        dateFrom: '2026-11-26',
        dateTo: '2026-11-28',
      }),
      true
    );
    expect(resClosed.map((t) => t.id)).toEqual(['closed-cxc']);
  });

  it('resuelve parámetros URL, favoritos antiguos y atajos de fecha correctamente', () => {
    expect(resolveInitialStateFromSearchParams(new URLSearchParams('preset=completed'))).toEqual({
      tab: 'closed',
      statusFilter: 'all',
      slaFilter: 'all',
      kpiPreset: 'completed',
    });
    expect(resolveInitialStateFromSearchParams(new URLSearchParams('filter=overdue'))).toEqual({
      tab: 'open',
      statusFilter: 'all',
      slaFilter: 'overdue',
      kpiPreset: null,
    });
    expect(resolveInitialStateFromSearchParams(new URLSearchParams('filter=trash')).tab).toBe(
      'trash'
    );
    expect(resolveInitialStateFromSearchParams(new URLSearchParams('filter=unassigned')).tab).toBe(
      'open'
    );
    expect(resolveInitialStateFromSearchParams(new URLSearchParams('stale=1'))).toEqual({
      tab: 'open',
      statusFilter: 'all',
      slaFilter: 'all',
      kpiPreset: null,
      staleOnly: true,
    });

    const stalePart = partitionTasksByTab(
      [
        makeTask({
          id: 't-stale',
          updated_at: '2020-01-01T00:00:00.000Z',
        }),
        makeTask({
          id: 't-fresh',
          updated_at: new Date().toISOString(),
        }),
      ],
      adminProfile
    );
    expect(
      filterAndSortTasks(stalePart, defaultFilters({ staleOnly: true }), true).map((t) => t.id)
    ).toEqual(['t-stale']);

    expect(mapLegacyTab('mine')).toBe('open');
    expect(mapLegacyTab('all')).toBe('open');
    expect(mapLegacyTab('closed')).toBe('closed');
    expect(mapLegacyTab('cancelled')).toBe('cancelled');
    expect(mapLegacyTab('trash')).toBe('trash');

    const range7d = computeDateRangeFromPreset('7d', new Date(2026, 10, 28));
    expect(range7d).toEqual({ dateFrom: '2026-11-22', dateTo: '2026-11-28' });
  });
});
