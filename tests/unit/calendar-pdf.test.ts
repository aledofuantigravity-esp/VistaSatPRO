import { describe, expect, it } from 'vitest';
import { buildCalendarEvents } from '@/lib/calendar-helpers';
import {
  buildCalendarPdfFilename,
  generateCalendarPlanPDF,
} from '@/lib/calendar-pdf-generator';
import { extractPdfText } from './helpers/pdf-text';
import type { Task } from '@/types/database';

function makeCalendarTask(overrides: Partial<Task>): Task {
  return {
    id: overrides.id || 't-1',
    code: overrides.code || 'VS-2026-0200',
    task_type: overrides.task_type || 'installation',
    customer_id: 'c-1',
    site_contact_name: 'Carlos',
    site_contact_phone: '600000111',
    site_address: 'Av. Constitución 15',
    site_city: 'Sevilla',
    equipment_ref: 'Ricoh IM C4500',
    equipment_sn: 'SN-200',
    problem_desc: 'Revisión de rodillos',
    priority: 'high',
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
    scheduled_date: '2026-12-10T12:00:00.000Z',
    created_by: 'admin-1',
    created_at: '2026-12-01T08:00:00Z',
    updated_at: '2026-12-01T08:00:00Z',
    customer: {
      id: 'c-1',
      name: 'Clínica Sur',
      tax_id: null,
      address: 'Av. Constitución 15',
      city: 'Sevilla',
      postal_code: '41001',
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
      email: 't@test.com',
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

describe('calendar-pdf-generator', () => {
  it('genera nombre y PDF corporativo válido con instalaciones cerradas, albaranes y sugeridas', async () => {
    expect(buildCalendarPdfFilename('2026-12', 'Javier Ruiz')).toBe(
      'VistaSatPRO_calendario_2026_12_javier_ruiz.pdf'
    );
    expect(buildCalendarPdfFilename('2026-12', 'Todos los técnicos')).toBe(
      'VistaSatPRO_calendario_2026_12.pdf'
    );

    const tasks: Task[] = [
      makeCalendarTask({
        id: 'inst-1',
        code: 'VS-2026-0201',
        task_type: 'installation',
        scheduled_date: '2026-12-10T12:00:00.000Z',
        merchandise_checks: [
          { id: 'm1', delivery_note: 'ALB-CAL-88', status: 'done' },
        ],
      }),
      makeCalendarTask({
        id: 'rma-1',
        code: 'VS-2026-0202',
        task_type: 'rma_incident',
        scheduled_date: '2026-12-11T12:00:00.000Z',
      }),
    ];

    const todayKey = '2026-12-10';
    const events = buildCalendarEvents(tasks, { todayKey });
    const blob = generateCalendarPlanPDF({
      periodTitle: 'diciembre de 2026',
      periodSlug: '2026-12-01',
      categoryLabel: 'Todas',
      techLabel: 'Todos los técnicos',
      generatedBy: 'Laura Navarro',
      logoDataUrl: null,
      events,
      kpis: {
        installationsInPeriod: 1,
        installationsToday: 1,
        suggestedInPeriod: 1,
        unscheduledTotal: 0,
        overdueCount: 0,
      },
      todayKey,
      now: new Date('2026-12-10T09:00:00Z'),
    });

    expect(await blob.slice(0, 5).text()).toBe('%PDF-');
    const raw = await extractPdfText(blob);
    expect(raw).toContain('/BaseFont /Poppins');
    expect(raw).toContain('HOJA DE PLANIFICACI');
    expect(raw).toContain('VS-2026-0201');
    expect(raw).toContain('ALB-CAL-88');
    expect(raw).toContain('VS-2026-0202');
    expect(raw).toContain('SUGERIDA');
  });
});
