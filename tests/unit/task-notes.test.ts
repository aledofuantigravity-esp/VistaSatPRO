import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  canEditTaskOperationalSections,
  extractTechnicalNotes,
  getLastResolutionAudit,
  isResolutionRequiredForClosure,
  validateTaskClosureRequirements,
} from '@/lib/task-notes';
import type { Profile, Task, TaskHistoryItem } from '@/types/database';

const techProfile: Profile = {
  id: 'u-tech',
  email: 'tech@test.com',
  full_name: 'Javier Ruiz',
  phone: null,
  avatar_url: null,
  role: 'technician',
  notification_level: 'all',
  is_active: true,
  created_at: '2026-01-01T09:00:00.000Z',
  updated_at: '2026-01-01T09:00:00.000Z',
};

const coordProfile: Profile = {
  ...techProfile,
  id: 'u-coord',
  email: 'coord@test.com',
  full_name: 'Laura Navarro',
  role: 'coordinator',
};

function buildTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    code: 'VS-2026-0001',
    task_type: 'rma_incident',
    customer_id: 'cust-1',
    site_contact_name: null,
    site_contact_phone: null,
    site_address: null,
    site_city: null,
    equipment_ref: 'Ricoh IM C3000',
    equipment_sn: 'SN-123',
    problem_desc: 'Avería test',
    priority: 'medium',
    status: 'in_progress',
    assigned_to: 'u-tech',
    assigned_at: '2026-01-01T09:15:00.000Z',
    resolution_notes: null,
    resolution: null,
    materials_used: [],
    client_signature_url: null,
    signer_name: null,
    pdf_url: null,
    completed_at: null,
    estimated_duration: null,
    created_by: 'u-coord',
    created_at: '2026-01-01T09:00:00.000Z',
    updated_at: '2026-01-01T09:15:00.000Z',
    ...overrides,
  };
}

describe('task-notes helpers', () => {
  it('extrae notas de historial ordenadas de más reciente a primera con autor y fecha', () => {
    const task = buildTask();
    const history: TaskHistoryItem[] = [
      {
        id: 'h-1',
        task_id: 'task-1',
        actor_id: 'u-tech',
        event_type: 'note_added',
        field_name: 'technical_notes',
        old_value: null,
        new_value: null,
        note: 'Primera revisión en equipo',
        metadata: {},
        created_at: '2026-01-01T10:00:00.000Z',
        actor: techProfile,
      },
      {
        id: 'h-status',
        task_id: 'task-1',
        actor_id: 'u-tech',
        event_type: 'status_changed',
        field_name: 'status',
        old_value: 'pending',
        new_value: 'in_progress',
        note: null,
        metadata: {},
        created_at: '2026-01-01T10:05:00.000Z',
        actor: techProfile,
      },
      {
        id: 'h-2',
        task_id: 'task-1',
        actor_id: 'u-coord',
        event_type: 'note_added',
        field_name: 'technical_notes',
        old_value: null,
        new_value: null,
        note: 'Solicitado fusor de repuesto',
        metadata: {},
        created_at: '2026-01-01T11:30:00.000Z',
        actor: coordProfile,
      },
    ];

    const notes = extractTechnicalNotes(task, history, [
      {
        id: 'off-1',
        text: 'Nota tomada offline en sótano',
        authorName: 'Javier Ruiz',
        createdAt: '2026-01-01T12:00:00.000Z',
        pendingSync: true,
      },
    ]);

    expect(notes).toHaveLength(3);
    expect(notes[0]).toMatchObject({
      text: 'Nota tomada offline en sótano',
      authorName: 'Javier Ruiz',
      pendingSync: true,
    });
    expect(notes[1]).toMatchObject({
      text: 'Solicitado fusor de repuesto',
      authorName: 'Laura Navarro',
    });
    expect(notes[2]).toMatchObject({
      text: 'Primera revisión en equipo',
      authorName: 'Javier Ruiz',
    });
  });

  it('usa resolution_notes como respaldo legacy si aún no existen note_added en historial', () => {
    const task = buildTask({
      resolution_notes: 'Nota heredada anterior',
      assignee: techProfile,
    });
    const notes = extractTechnicalNotes(task, []);
    expect(notes).toHaveLength(1);
    expect(notes[0].text).toBe('Nota heredada anterior');
    expect(notes[0].authorName).toBe('Javier Ruiz');
    expect(notes[0].legacy).toBe(true);
  });

  it('exige resolución en RMA, CXC y Tareas, pero NO en Instalaciones', () => {
    expect(isResolutionRequiredForClosure('rma_incident')).toBe(true);
    expect(isResolutionRequiredForClosure('cxc_incident')).toBe(true);
    expect(isResolutionRequiredForClosure('task')).toBe(true);
    expect(isResolutionRequiredForClosure('installation')).toBe(false);

    expect(validateTaskClosureRequirements(buildTask({ task_type: 'rma_incident' }))).toMatch(
      /obligatorio indicar la resolución/i
    );
    expect(validateTaskClosureRequirements(buildTask({ task_type: 'task' }), '   ')).toMatch(
      /obligatorio indicar la resolución/i
    );
    expect(
      validateTaskClosureRequirements(
        buildTask({ task_type: 'cxc_incident', equipment_sn: null, is_external_machine: false }),
        'Reparado'
      )
    ).toMatch(/Nº de Serie/i);
    // CXC normal con S/N y sin copias permite el cierre (las copias son recomendadas, no bloqueantes)
    expect(
      validateTaskClosureRequirements(
        buildTask({
          task_type: 'cxc_incident',
          equipment_sn: 'SN-OK',
          meter_bw: null,
          meter_color: null,
          is_external_machine: false,
        }),
        'Ajustado alimentador'
      )
    ).toBeNull();
    // CXC de Máquina externa permite el cierre sin Nº de Serie ni copias (solo requiere resolución)
    expect(
      validateTaskClosureRequirements(
        buildTask({
          task_type: 'cxc_incident',
          equipment_sn: null,
          meter_bw: null,
          meter_color: null,
          is_external_machine: true,
        }),
        'Revisión completada en máquina externa'
      )
    ).toBeNull();
    expect(
      validateTaskClosureRequirements(
        buildTask({
          task_type: 'cxc_incident',
          equipment_sn: null,
          is_external_machine: true,
        }),
        '   '
      )
    ).toMatch(/obligatorio indicar la resolución/i);
    expect(
      validateTaskClosureRequirements(
        buildTask({ task_type: 'cxc_incident', equipment_sn: 'SN-OK' }),
        ''
      )
    ).toMatch(/obligatorio indicar la resolución/i);
    expect(
      validateTaskClosureRequirements(
        buildTask({ task_type: 'rma_incident' }),
        'Sustituida placa base y verificado arranque'
      )
    ).toBeNull();
    expect(
      validateTaskClosureRequirements(buildTask({ task_type: 'installation', resolution: null }))
    ).toBeNull();
  });

  it('devuelve auditoría de resolución desde historial o campos del parte', () => {
    const task = buildTask({
      resolution: 'Equipo reparado',
      resolution_updated_at: '2026-01-01T12:10:00.000Z',
      resolution_updater: coordProfile,
    });
    const history: TaskHistoryItem[] = [
      {
        id: 'h-res',
        task_id: 'task-1',
        actor_id: 'u-tech',
        event_type: 'field_updated',
        field_name: 'resolution',
        old_value: null,
        new_value: 'Equipo reparado',
        note: 'Resolución registrada: Equipo reparado',
        metadata: {},
        created_at: '2026-01-01T12:15:00.000Z',
        actor: techProfile,
      },
    ];
    expect(getLastResolutionAudit(task, history)).toEqual({
      authorName: 'Javier Ruiz',
      updatedAt: '2026-01-01T12:15:00.000Z',
    });
    expect(getLastResolutionAudit(task, [])).toEqual({
      authorName: 'Laura Navarro',
      updatedAt: '2026-01-01T12:10:00.000Z',
    });
  });

  it('extrae metadatos de edición (editedAt y editedByName) en notas técnicas', () => {
    const task = buildTask();
    const history: TaskHistoryItem[] = [
      {
        id: 'h-edited',
        task_id: 'task-1',
        actor_id: 'u-tech',
        event_type: 'note_added',
        field_name: 'technical_notes',
        old_value: null,
        new_value: null,
        note: 'Nota corregida',
        metadata: {
          edited_at: '2026-01-01T13:00:00.000Z',
          edited_by: 'u-admin',
          edited_by_name: 'Admin VistaSat',
        },
        created_at: '2026-01-01T10:00:00.000Z',
        actor: techProfile,
      },
    ];

    const notes = extractTechnicalNotes(task, history);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      id: 'h-edited',
      text: 'Nota corregida',
      editedAt: '2026-01-01T13:00:00.000Z',
      editedByName: 'Admin VistaSat',
    });
  });

  it('permite edición operativa a admin, coordinador del mismo departamento, técnico asignado y creador', () => {
    const adminProfile: Profile = {
      ...techProfile,
      id: 'u-admin',
      role: 'admin',
      department: null,
      full_name: 'Administrador',
    };
    const otherTechProfile: Profile = {
      ...techProfile,
      id: 'u-other-tech',
      role: 'technician',
      department: 'tech',
      full_name: 'Otro Técnico',
    };
    const sameDeptNewCoordProfile: Profile = {
      ...coordProfile,
      id: 'u-new-coord-tech',
      role: 'coordinator',
      department: 'tech',
      full_name: 'Nuevo Coordinador Tech',
    };
    const otherDeptCoordProfile: Profile = {
      ...coordProfile,
      id: 'u-coord-project',
      role: 'coordinator',
      department: 'project',
      full_name: 'Coordinador Project',
    };

    const task = buildTask({
      department: 'tech',
      task_type: 'rma_incident',
      assigned_to: 'u-tech',
      created_by: 'u-coord',
      deleted_at: null,
    });

    expect(canEditTaskOperationalSections(task, adminProfile)).toBe(true);
    expect(canEditTaskOperationalSections(task, techProfile)).toBe(true);
    expect(canEditTaskOperationalSections(task, coordProfile)).toBe(true);
    // Un coordinador recién incorporado hereda todos los partes previos de su departamento
    expect(canEditTaskOperationalSections(task, sameDeptNewCoordProfile)).toBe(true);
    // Pero nunca de otro departamento distinto
    expect(canEditTaskOperationalSections(task, otherDeptCoordProfile)).toBe(false);
    expect(canEditTaskOperationalSections(task, otherTechProfile)).toBe(false);
    expect(canEditTaskOperationalSections(task, null)).toBe(false);

    // En Project, un coordinador de Project sí hereda Montajes y Tareas previos de Project
    const projectInstall = buildTask({
      department: 'project',
      task_type: 'installation',
      assigned_to: 'u-proj-tech',
      created_by: 'u-old-proj-coord',
      deleted_at: null,
    });
    expect(canEditTaskOperationalSections(projectInstall, otherDeptCoordProfile)).toBe(true);
    expect(canEditTaskOperationalSections(projectInstall, sameDeptNewCoordProfile)).toBe(false);

    const deletedTask = buildTask({ deleted_at: '2026-01-02T09:00:00.000Z' });
    expect(canEditTaskOperationalSections(deletedTask, adminProfile)).toBe(false);
    expect(canEditTaskOperationalSections(deletedTask, techProfile)).toBe(false);
    expect(canEditTaskOperationalSections(deletedTask, sameDeptNewCoordProfile)).toBe(false);
  });

  it('conserva nombre real y rol admin en notas técnicas y auditoría de resolución', () => {
    const adminProfile: Profile = {
      ...techProfile,
      id: 'u-admin-1',
      email: 'admin@test.com',
      full_name: 'Carlos Mendoza',
      role: 'admin',
    };
    const task = buildTask({
      id: 'task-adm',
      resolution: 'Sustituido módulo principal.',
      resolution_updated_at: '2026-02-01T11:00:00.000Z',
    });
    const history: TaskHistoryItem[] = [
      {
        id: 'h-note-adm',
        task_id: 'task-adm',
        actor_id: 'u-admin-1',
        event_type: 'note_added',
        field_name: 'technical_notes',
        old_value: null,
        new_value: null,
        note: 'Verificado por administración',
        metadata: {},
        created_at: '2026-02-01T10:30:00.000Z',
        actor: adminProfile,
      },
      {
        id: 'h-res-adm',
        task_id: 'task-adm',
        actor_id: 'u-admin-1',
        event_type: 'field_updated',
        field_name: 'resolution',
        old_value: null,
        new_value: 'Sustituido módulo principal.',
        note: 'Resolución actualizada.',
        metadata: {},
        created_at: '2026-02-01T11:00:00.000Z',
        actor: adminProfile,
      },
    ];

    const notes = extractTechnicalNotes(task, history);
    expect(notes).toHaveLength(1);
    expect(notes[0].authorName).toBe('Carlos Mendoza');
    expect(notes[0].authorRole).toBe('admin');

    const audit = getLastResolutionAudit(task, history);
    expect(audit?.authorName).toBe('Carlos Mendoza (Admin)');
  });

  it('evita consultas PostgREST ambiguas actor:profiles(...) sin FK explícita en task_history', () => {
    const tasksServicePath = path.resolve(
      process.cwd(),
      'src/lib/services/tasks.ts'
    );
    const src = fs.readFileSync(tasksServicePath, 'utf8');
    // Tras la migración 0039, task_history tiene FK actor_id y deleted_by hacia profiles,
    // por lo que actor:profiles( sin !task_history_actor_id_fkey falla con PGRST201.
    expect(src).not.toMatch(/actor:profiles\(/);
    expect(src).toContain('actor:profiles!task_history_actor_id_fkey(');
  });

  it('exige resolución obligatoria al cerrar partes project_incident', () => {
    expect(isResolutionRequiredForClosure('project_incident')).toBe(true);
    const blocked = validateTaskClosureRequirements(
      buildTask({ task_type: 'project_incident', department: 'project', resolution: '' }),
      ''
    );
    expect(blocked).toContain('obligatorio');

    const ok = validateTaskClosureRequirements(
      buildTask({
        task_type: 'project_incident',
        department: 'project',
        resolution: 'Sustituida pata regulable.',
      })
    );
    expect(ok).toBeNull();
  });
});
