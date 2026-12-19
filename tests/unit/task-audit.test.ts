import { describe, expect, it } from 'vitest';
import { formatHistoryEventForPdf } from '@/lib/pdf-helpers';
import {
  buildProfileNameLookup,
  filterTaskAuditEvents,
  formatTaskAuditEvent,
  isRemovalAuditEvent,
  resolveAuditUserLabel,
} from '@/lib/task-audit';
import type { Profile, TaskHistoryItem } from '@/types/database';

function makeProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'felipe@vistalegre.com',
    full_name: 'Felipe Técnico',
    phone: null,
    avatar_url: null,
    role: 'technician',
    department: 'tech',
    notification_level: 'assigned_or_created',
    is_active: true,
    created_at: '2026-12-01T09:00:00.000Z',
    updated_at: '2026-12-01T09:00:00.000Z',
    ...overrides,
  };
}

function makeHistoryItem(overrides: Partial<TaskHistoryItem> = {}): TaskHistoryItem {
  return {
    id: 'h-1',
    task_id: 't-1',
    actor_id: '22222222-2222-4222-8222-222222222222',
    event_type: 'field_updated',
    field_name: null,
    old_value: null,
    new_value: null,
    note: null,
    metadata: {},
    created_at: '2026-12-17T10:00:00.000Z',
    ...overrides,
  };
}

describe('task-audit helpers (formato unificado en español y resolución de nombres)', () => {
  const felipeId = '11111111-1111-4111-8111-111111111111';
  const carlosId = '22222222-2222-4222-8222-222222222222';
  const unknownUuid = '99999999-9999-4999-8999-999999999999';

  const lookup = buildProfileNameLookup([
    makeProfile({ id: felipeId, full_name: 'Felipe' }),
    makeProfile({ id: carlosId, full_name: 'Carlos', role: 'coordinator' }),
  ]);

  it('resuelve UUIDs de técnicos a nombres reales y evita UUIDs crudos en asignaciones y PDF', () => {
    expect(resolveAuditUserLabel(felipeId, lookup)).toBe('Felipe');
    expect(resolveAuditUserLabel(unknownUuid, lookup)).toBe('Técnico anterior');

    const assignedEv = makeHistoryItem({
      event_type: 'assigned',
      field_name: 'assigned_to',
      old_value: null,
      new_value: felipeId,
    });
    const formattedAssigned = formatTaskAuditEvent(assignedEv, lookup);
    expect(formattedAssigned.badgeLabel).toBe('Asignación');
    expect(formattedAssigned.summary).toBe('Asignado a Felipe');
    expect(formattedAssigned.diff).toEqual({ from: 'Sin asignar', to: 'Felipe' });

    const reassignedEv = makeHistoryItem({
      event_type: 'reassigned',
      field_name: 'assigned_to',
      old_value: carlosId,
      new_value: felipeId,
    });
    const formattedReassigned = formatTaskAuditEvent(reassignedEv, lookup);
    expect(formattedReassigned.summary).toBe('Reasignado: Carlos → Felipe');
    expect(formatHistoryEventForPdf(reassignedEv, lookup).text).toBe(
      'Reasignado: Carlos -> Felipe'
    );

    const legacyUnknownEv = makeHistoryItem({
      event_type: 'assigned',
      new_value: unknownUuid,
    });
    expect(formatTaskAuditEvent(legacyUnknownEv, lookup).summary).toBe(
      'Asignado a Técnico anterior'
    );
  });

  it('traduce correctamente eventos de enlace cliente, departamento, CXC externa y restauraciones', () => {
    const deptEv = formatTaskAuditEvent(
      makeHistoryItem({
        field_name: 'department',
        old_value: 'tech',
        new_value: 'project',
      }),
      lookup
    );
    expect(deptEv.badgeLabel).toBe('Departamento');
    expect(deptEv.category).toBe('status_assignment');
    expect(deptEv.diff).toEqual({ from: 'Tech', to: 'Project' });

    const typeEv = formatTaskAuditEvent(
      makeHistoryItem({
        field_name: 'task_type',
        old_value: 'cxc_incident',
        new_value: 'rma_incident',
        note: 'Tipo de parte modificado: Incidencia CXC → Incidencia RMA',
      }),
      lookup
    );
    expect(typeEv.badgeLabel).toBe('Tipo de parte');
    expect(typeEv.category).toBe('edits');
    expect(typeEv.tone).toBe('magenta');
    expect(typeEv.diff).toEqual({ from: 'Incidencia CXC', to: 'Incidencia RMA' });
    expect(typeEv.isRemoval).toBe(false);

    const trackingDisabled = makeHistoryItem({
      field_name: 'client_tracking',
      old_value: 'enabled',
      new_value: 'disabled',
      note: 'Enlace público de seguimiento desactivado',
    });
    const trackingFormatted = formatTaskAuditEvent(trackingDisabled, lookup);
    expect(trackingFormatted.badgeLabel).toBe('Enlace cliente');
    expect(trackingFormatted.category).toBe('signature_links');
    expect(trackingFormatted.tone).toBe('danger');
    expect(trackingFormatted.isRemoval).toBe(true);

    const externalEv = formatTaskAuditEvent(
      makeHistoryItem({
        field_name: 'is_external_machine',
        old_value: 'false',
        new_value: 'true',
      }),
      lookup
    );
    expect(externalEv.badgeLabel).toBe('Parque CXC');
    expect(externalEv.summary).toContain('Máquina externa');

    const restoredEv = formatTaskAuditEvent(
      makeHistoryItem({
        event_type: 'restored',
        field_name: 'attachments',
        note: 'Adjunto restaurado desde la papelera: foto_averia.jpg',
      }),
      lookup
    );
    expect(restoredEv.badgeLabel).toBe('Restaurado');
    expect(restoredEv.category).toBe('trash');
    expect(restoredEv.tone).toBe('success');
  });

  it('detecta eliminaciones y filtra eventos por categoría, visibilidad de notas y búsqueda', () => {
    const events: TaskHistoryItem[] = [
      makeHistoryItem({
        id: '1',
        event_type: 'status_changed',
        old_value: 'pending',
        new_value: 'in_progress',
      }),
      makeHistoryItem({
        id: '2',
        event_type: 'note_added',
        field_name: 'technical_notes',
        note: 'Maxhub Wireless Box WB-05 con contraseña',
        actor: makeProfile({ id: felipeId, full_name: 'Felipe' }),
      }),
      makeHistoryItem({
        id: '3',
        event_type: 'field_updated',
        field_name: 'attachments',
        note: 'Adjunto eliminado: foto.png',
      }),
      makeHistoryItem({
        id: '4',
        event_type: 'signature_captured',
        new_value: 'María López',
      }),
    ];

    expect(isRemovalAuditEvent(events[2])).toBe(true);
    expect(isRemovalAuditEvent(events[0])).toBe(false);

    expect(
      filterTaskAuditEvents(events, {
        category: 'all',
        search: '',
        includeNotes: false,
        profileLookup: lookup,
      }).map((e) => e.id)
    ).toEqual(['1', '3', '4']);

    expect(
      filterTaskAuditEvents(events, {
        category: 'signature_links',
        search: 'maria lopez',
        includeNotes: true,
        profileLookup: lookup,
      }).map((e) => e.id)
    ).toEqual(['4']);

    expect(
      filterTaskAuditEvents(events, {
        category: 'trash',
        search: '',
        includeNotes: true,
        profileLookup: lookup,
      }).map((e) => e.id)
    ).toEqual(['3']);
  });
});
