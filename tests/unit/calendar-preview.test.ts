import { describe, expect, it } from 'vitest';
import {
  buildPreviewItemFromTask,
  computePopoverPosition,
  formatPreviewDayHeading,
} from '@/lib/calendar-preview';
import type { Profile, Task } from '@/types/database';

const techUser: Profile = {
  id: 'tech-1',
  email: 'felipe@vistalegre.com',
  full_name: 'Felipe García',
  phone: null,
  avatar_url: null,
  role: 'technician',
  department: 'project',
  notification_level: 'all',
  is_active: true,
  created_at: '2026-10-01T08:00:00.000Z',
  updated_at: '2026-10-01T08:00:00.000Z',
};

function makeBaseTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    code: 'VS-2026-0024',
    task_type: 'installation',
    department: 'tech',
    customer_id: 'cust-1',
    site_contact_name: 'Ana',
    site_contact_phone: '600000000',
    site_address: 'C/ Mayor 1',
    site_city: 'Madrid',
    equipment_ref: 'Pantalla LED 75"',
    equipment_sn: null,
    problem_desc: 'Montaje aula principal',
    priority: 'medium',
    status: 'pending',
    assigned_to: techUser.id,
    assigned_at: null,
    resolution_notes: null,
    materials_used: [],
    client_signature_url: null,
    signer_name: null,
    pdf_url: null,
    completed_at: null,
    estimated_duration: null,
    created_by: 'admin-1',
    created_at: '2026-12-01T08:00:00.000Z',
    updated_at: '2026-12-01T08:00:00.000Z',
    customer: {
      id: 'cust-1',
      name: 'Colegio San José',
      tax_id: null,
      address: 'C/ Mayor 1',
      city: 'Aldea Quintana',
      postal_code: null,
      country: 'ES',
      contact_name: null,
      contact_phone: null,
      contact_email: null,
      notes: null,
      is_active: true,
      created_by: null,
      created_at: '2026-10-01T08:00:00.000Z',
      updated_at: '2026-10-01T08:00:00.000Z',
    },
    assignee: techUser,
    ...overrides,
  };
}

describe('calendar-preview helpers', () => {
  it('posiciona el popover centrado debajo y lo ajusta en bordes y zona inferior', () => {
    const viewport = { width: 1200, height: 800 };

    // Celda centrada con espacio abajo
    const center = computePopoverPosition(
      { top: 200, bottom: 300, left: 500, right: 650, width: 150, height: 100 },
      viewport
    );
    expect(center.placement).toBe('bottom');
    expect(center.top).toBe(306);
    expect(center.left).toBe(575 - 170);

    // Columna izquierda (Lunes) -> clamp a margin=10
    const leftEdge = computePopoverPosition(
      { top: 200, bottom: 300, left: 20, right: 140, width: 120, height: 100 },
      viewport
    );
    expect(leftEdge.left).toBe(10);

    // Columna derecha (Domingo) -> clamp sin salir por derecha
    const rightEdge = computePopoverPosition(
      { top: 200, bottom: 300, left: 1060, right: 1180, width: 120, height: 100 },
      viewport
    );
    expect(rightEdge.left).toBe(1200 - 340 - 10);

    // Fila inferior sin hueco abajo -> cambia arriba (top)
    const bottomRow = computePopoverPosition(
      { top: 680, bottom: 770, left: 400, right: 550, width: 150, height: 90 },
      viewport
    );
    expect(bottomRow.placement).toBe('top');
  });

  it('formatea la fecha del día capitalizada en español', () => {
    expect(formatPreviewDayHeading('2026-12-09')).toBe('Miércoles, 9 de diciembre');
  });

  it('construye resúmenes diferenciados para Tech, Project multi-día, RMA unificada y fecha límite sin hora', () => {
    const techInst = makeBaseTask({
      department: 'tech',
      site_city: null,
      scheduled_time: '09:30',
    });
    const p1 = buildPreviewItemFromTask({
      id: 'ev-1',
      task: techInst,
      kind: 'installation_closed',
    });
    expect(p1.kindBadgeLabel).toBe('Instalación programada');
    expect(p1.timeLabel).toBe('09:30');
    expect(p1.city).toBe('Aldea Quintana');
    expect(p1.summaryLine).toBe('Pantalla LED 75"');

    const projInst = makeBaseTask({ department: 'project' });
    const p2 = buildPreviewItemFromTask({
      id: 'ev-2',
      task: projInst,
      kind: 'installation_closed',
      dayIndex: 2,
      totalDays: 3,
    });
    expect(p2.kindBadgeLabel).toBe('Montaje · Día 2/3');
    expect(p2.timeLabel).toBeUndefined();

    const projSug = buildPreviewItemFromTask({
      id: 'ev-3',
      task: projInst,
      kind: 'installation_suggested',
    });
    expect(projSug.kindBadgeLabel).toBe('Montaje sugerido');

    const rmaTask = makeBaseTask({
      task_type: 'rma_incident',
      department: 'tech',
      equipment_ref: null,
      problem_desc: 'Atasco en unidad fusora',
    });
    const p4 = buildPreviewItemFromTask({
      id: 'ev-4',
      task: rmaTask,
      kind: 'task_suggested',
    });
    expect(p4.kindBadgeLabel).toBe('RMA · Objetivo / Límite');
    expect(p4.summaryLine).toBe('Atasco en unidad fusora');

    const p5 = buildPreviewItemFromTask({
      id: 'ev-5',
      task: rmaTask,
      kind: 'sla_due',
      timeLabel: '10:00',
    });
    expect(p5.kindBadgeLabel).toBe('Fecha límite');
    expect(p5.timeLabel).toBeUndefined();

    const completedInst = makeBaseTask({
      status: 'completed',
      priority: 'urgent',
    });
    const p6 = buildPreviewItemFromTask({
      id: 'ev-6',
      task: completedInst,
      kind: 'installation_closed',
      isOverdue: true,
      hasConflict: true,
    });
    expect(p6.isCompleted).toBe(true);
    expect(p6.isOverdue).toBe(false);
    expect(p6.hasConflict).toBe(false);
  });
});
