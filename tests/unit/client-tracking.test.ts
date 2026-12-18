import { describe, expect, it } from 'vitest';
import {
  buildClientTrackingUrl,
  buildPublicInstallationIcs,
  buildSyntheticTaskForClientPdf,
  buildTrackingWhatsAppUrl,
  getPublicStatusPresentation,
  isTrackableTaskType,
  isValidTrackingToken,
  projectTaskToPublicTracking,
  type RawTaskForPublicTracking,
} from '@/lib/client-tracking';

const VALID_TOKEN = 'a'.repeat(48);

function makeRawTask(
  overrides: Partial<RawTaskForPublicTracking> & Record<string, unknown> = {}
): RawTaskForPublicTracking & Record<string, unknown> {
  return {
    code: 'VS-2026-0142',
    department: 'tech',
    task_type: 'installation',
    status: 'in_progress',
    problem_desc: 'Instalación de pantalla interactiva 75 pulgadas en aula 3.',
    equipment_ref: 'Panel Maxhub 75',
    equipment_sn: 'SN-LEGACY-99',
    installation_products: [
      { id: 'p1', name: 'Panel Maxhub 75"', qty: 1, serial_number: 'MH75-001' },
      { id: 'p2', name: 'Barra videoconferencia', qty: 1, serial_number: null },
    ],
    scheduled_date: '2026-12-21',
    scheduled_dates: ['2026-12-21', '2026-12-22'],
    suggested_dates: ['2026-12-23'],
    scheduled_time: '09:30',
    created_at: '2026-12-10T08:00:00.000Z',
    updated_at: '2026-12-15T10:00:00.000Z',
    completed_at: null,
    resolution: 'Resolución interna aún en borrador',
    resolution_notes: null,
    client_signature_url: 'signatures/secret-path.png',
    signer_name: 'Carlos Ruiz',
    site_city: 'Huelva',
    tracking_enabled: true,
    tracking_token: VALID_TOKEN,
    deleted_at: null,
    customer: { name: 'Colegio Ejemplo', city: 'Huelva' },
    assignee: {
      full_name: 'Felipe Técnico',
      phone: '+34 600 111 222',
      email: 'felipe@vistalegre.com',
    },
    // Campos internos que jamás deben aparecer en el payload público
    id: 'secret-uuid',
    customer_id: 'secret-cust-id',
    tax_id: 'B12345678',
    assigned_to: 'secret-tech-id',
    materials_used: [{ id: 'm1', name: 'Cable secreto', qty: 2 }],
    crm_delivery_note: 'ALB-INTERNO-999',
    merchandise_checks: [{ id: 'mc1', delivery_note: 'ALB-1', status: 'done' }],
    ...overrides,
  };
}

describe('client-tracking', () => {
  it('permite installation, rma_incident, cxc_incident y project_incident; bloquea task', () => {
    expect(isTrackableTaskType('installation')).toBe(true);
    expect(isTrackableTaskType('rma_incident')).toBe(true);
    expect(isTrackableTaskType('cxc_incident')).toBe(true);
    expect(isTrackableTaskType('project_incident')).toBe(true);
    expect(isTrackableTaskType('task')).toBe(false);
    expect(isTrackableTaskType(null)).toBe(false);
    expect(isTrackableTaskType('other')).toBe(false);
  });

  it('valida tokens hexadecimales seguros de 32 a 64 caracteres', () => {
    expect(isValidTrackingToken('a'.repeat(48))).toBe(true);
    expect(isValidTrackingToken('0123456789abcdef'.repeat(2))).toBe(true);
    expect(isValidTrackingToken('short')).toBe(false);
    expect(isValidTrackingToken('Z'.repeat(48))).toBe(false);
    expect(isValidTrackingToken('')).toBe(false);
  });

  it('rechaza partes tipo task, en papelera, desactivados o sin token válido', () => {
    expect(projectTaskToPublicTracking(makeRawTask({ task_type: 'task' }))).toBeNull();
    expect(
      projectTaskToPublicTracking(makeRawTask({ deleted_at: '2026-12-15T12:00:00Z' }))
    ).toBeNull();
    expect(projectTaskToPublicTracking(makeRawTask({ tracking_enabled: false }))).toBeNull();
    expect(projectTaskToPublicTracking(makeRawTask({ tracking_token: 'invalid' }))).toBeNull();
  });

  it('proyecta whitelist estricta sin filtrar datos internos de la empresa', () => {
    const projected = projectTaskToPublicTracking(makeRawTask());
    expect(projected).not.toBeNull();
    if (!projected) return;

    expect(projected.code).toBe('VS-2026-0142');
    expect(projected.customer_name).toBe('Colegio Ejemplo');
    expect(projected.scheduled_dates).toEqual(['2026-12-21', '2026-12-22']);
    expect(projected.scheduled_time).toBe('09:30');
    expect(projected.installation_products).toHaveLength(2);
    expect(projected.technician_name).toBe('Felipe Técnico');
    expect(projected.technician_phone).toBe('+34 600 111 222');
    expect(projected.technician_email).toBe('felipe@vistalegre.com');

    // Mientras no esté completado no expone borrador de resolución ni los campos internos
    expect(projected.resolution).toBeNull();

    const keys = Object.keys(projected);
    for (const forbidden of [
      'id',
      'customer_id',
      'tax_id',
      'assigned_to',
      'materials_used',
      'crm_delivery_note',
      'merchandise_checks',
      'client_signature_url',
      'tracking_token',
      'priority',
      'due_date',
    ]) {
      expect(keys).not.toContain(forbidden);
    }
  });

  it('muestra resolución final solo cuando el parte está completado', () => {
    const completed = projectTaskToPublicTracking(
      makeRawTask({
        task_type: 'cxc_incident',
        status: 'completed',
        completed_at: '2026-12-15T15:00:00.000Z',
        resolution: 'Sustituido tambor y calibrada lectura.',
      })
    );
    expect(completed?.resolution).toBe('Sustituido tambor y calibrada lectura.');
    expect(completed?.equipment_ref).toBe('Panel Maxhub 75');
    expect(completed?.equipment_sn).toBe('SN-LEGACY-99');
    expect(completed?.is_signed).toBe(true);
    expect(completed?.signer_name).toBe('Carlos Ruiz');
  });

  it('genera URL pública y enlace de WhatsApp con fechas destacadas (sin email)', () => {
    const url = buildClientTrackingUrl('https://sat.ejemplo.com/', VALID_TOKEN);
    expect(url).toBe(`https://sat.ejemplo.com/seguimiento/${VALID_TOKEN}`);

    const wa = buildTrackingWhatsAppUrl({
      trackingUrl: url,
      code: 'VS-2026-0142',
      taskType: 'installation',
      department: 'tech',
      customerName: 'Colegio Ejemplo',
      status: 'in_progress',
      scheduledDates: ['2026-12-21'],
      scheduledTime: '09:30',
    });

    expect(wa.startsWith('https://wa.me/?text=')).toBe(true);
    const decoded = decodeURIComponent(wa.replace('https://wa.me/?text=', ''));
    expect(decoded).toContain('VS-2026-0142');
    expect(decoded).toContain('21/12/2026 a las 09:30 h');
    expect(decoded).toContain(url);
  });

  it('genera archivo .ics público para instalaciones con fechas acordadas y soporta PDF sintético', () => {
    const payload = projectTaskToPublicTracking(makeRawTask())!;
    const ics = buildPublicInstallationIcs(payload);
    expect(ics).not.toBeNull();
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('UID:vistasat-VS-2026-0142-seg-1@vistalegre');
    expect(ics).toContain('DTSTART;VALUE=DATE:20261221');
    expect(ics).toContain('felipe@vistalegre.com');
    expect(ics).not.toContain('tech@vistalegre.com');
    expect(ics).not.toContain('ALB-INTERNO-999');

    const statusMeta = getPublicStatusPresentation('cancelled', 'rma_incident', 'tech');
    expect(statusMeta.isBlocked).toBe(true);
    expect(statusMeta.label).toBe('Anulado / Cancelado');

    const pdfTask = buildSyntheticTaskForClientPdf(payload);
    expect(pdfTask.code).toBe('VS-2026-0142');
    expect(pdfTask.assignee?.email).toBe('felipe@vistalegre.com');
    expect(pdfTask.materials_used).toEqual([]);
    expect(pdfTask.client_signature_url).toBeNull();

    const projectIncident = projectTaskToPublicTracking(
      makeRawTask({
        department: 'project',
        task_type: 'project_incident',
        installation_products: [
          { id: 'm1', name: 'Mesa dirección roble', qty: 1, serial_number: 'IGNORED-SN' },
          { id: 'm2', name: 'Cajonera 3 cajones', qty: 2 },
        ],
      })
    );
    expect(projectIncident).not.toBeNull();
    expect(projectIncident?.installation_products).toEqual([
      { id: 'm1', name: 'Mesa dirección roble', qty: 1, serial_number: null },
      { id: 'm2', name: 'Cajonera 3 cajones', qty: 2, serial_number: null },
    ]);
    expect(projectIncident?.equipment_sn).toBeNull();
    expect(
      getPublicStatusPresentation('in_progress', 'project_incident', 'project').description
    ).toContain('tu incidencia de mobiliario');
  });
});
