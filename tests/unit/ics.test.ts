import { describe, expect, it } from 'vitest';
import {
  detectInstallationConflicts,
  escapeIcsText,
  generateInstallationIcs,
} from '@/lib/ics';
import type { Task } from '@/types/database';

function makeInstall(overrides: Partial<Task> = {}): Task {
  return {
    id: 'inst-1',
    code: 'VS-2026-0099',
    task_type: 'installation',
    customer_id: 'cust-1',
    site_contact_name: 'Carlos',
    site_contact_phone: '600111222',
    site_address: 'Calle Mayor, 10',
    site_city: 'Madrid',
    equipment_ref: 'Ricoh IM C3500',
    equipment_sn: null,
    problem_desc: 'Instalación completa, línea 2',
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
    estimated_duration: 120,
    scheduled_date: '2026-12-10T09:00:00.000Z',
    created_by: 'coord-1',
    created_at: '2026-11-25T10:00:00.000Z',
    updated_at: '2026-11-25T10:00:00.000Z',
    customer: {
      id: 'cust-1',
      name: 'Clínica Norte',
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
      created_at: '2026-11-01T10:00:00.000Z',
      updated_at: '2026-11-01T10:00:00.000Z',
    },
    ...overrides,
  };
}

describe('ics & conflict detection', () => {
  it('genera un evento iCalendar RFC 5545 válido escapando comas y saltos', () => {
    expect(escapeIcsText('A, B; C\nD')).toBe('A\\, B\\; C\\nD');
    const ics = generateInstallationIcs(makeInstall());
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('BEGIN:VEVENT');
    expect(ics).toContain('SUMMARY:Instalación VS-2026-0099 — Clínica Norte');
    expect(ics).toContain('DTSTART:20261210T090000Z');
    expect(ics).toContain('DTEND:20261210T110000Z');
    expect(ics).toContain('END:VCALENDAR');
  });

  it('detecta solapamientos únicamente para el mismo técnico', () => {
    const a = makeInstall({
      id: 'a',
      code: 'A',
      assigned_to: 'tech-1',
      scheduled_date: '2026-12-10T09:00:00.000Z',
      estimated_duration: 120,
    });
    const b = makeInstall({
      id: 'b',
      code: 'B',
      assigned_to: 'tech-1',
      scheduled_date: '2026-12-10T10:00:00.000Z', // Solapa con A (09:00-11:00)
      estimated_duration: 90,
    });
    const c = makeInstall({
      id: 'c',
      code: 'C',
      assigned_to: 'tech-2', // Técnico distinto, no hay conflicto
      scheduled_date: '2026-12-10T09:30:00.000Z',
    });

    const conflicts = detectInstallationConflicts([a, b, c]);
    expect(conflicts.has('a')).toBe(true);
    expect(conflicts.has('b')).toBe(true);
    expect(conflicts.has('c')).toBe(false);
  });

  it('genera VEVENT VALUE=DATE agrupando tramos consecutivos en multi-día y detecta conflictos en días posteriores', () => {
    const multi = makeInstall({
      id: 'm-1',
      code: 'VS-2026-0200',
      scheduled_date: '2026-12-12T12:00:00.000Z',
      scheduled_dates: [
        '2026-12-12',
        '2026-12-13',
        '2026-12-14',
        '2026-12-18',
      ],
    });
    const ics = generateInstallationIcs(multi);
    expect(ics).toContain('DTSTART;VALUE=DATE:20261212');
    expect(ics).toContain('DTEND;VALUE=DATE:20261215');
    expect(ics).toContain('DTSTART;VALUE=DATE:20261218');
    expect(ics).toContain('DTEND;VALUE=DATE:20261219');
    expect(ics).toContain('Tramo 1/2 · 4 días');

    const overlappingFourthDay = makeInstall({
      id: 'm-2',
      code: 'VS-2026-0201',
      assigned_to: 'tech-1',
      scheduled_date: '2026-12-18T12:00:00.000Z',
      scheduled_dates: ['2026-12-18', '2026-12-19'],
    });
    const conflicts = detectInstallationConflicts([multi, overlappingFourthDay]);
    expect(conflicts.has('m-1')).toBe(true);
    expect(conflicts.has('m-2')).toBe(true);
  });

  it('usa SUMMARY con Montaje cuando department es project', () => {
    const projInstall = makeInstall({
      id: 'p-ics-1',
      code: 'VS-2026-0888',
      department: 'project',
    });
    const ics = generateInstallationIcs(projInstall);
    expect(ics).toContain('SUMMARY:Montaje VS-2026-0888');
    expect(ics).not.toContain('SUMMARY:Instalación VS-2026-0888');
  });

  it('exporta día completo sin hora opcional y cita horaria exacta cuando scheduled_time está informada', () => {
    const dayOnly = makeInstall({
      id: 'ics-day-only',
      code: 'VS-2026-0901',
      scheduled_dates: ['2026-12-10'],
      scheduled_date: '2026-12-10T12:00:00.000Z',
      scheduled_time: null,
    });
    const dayOnlyIcs = generateInstallationIcs(dayOnly);
    expect(dayOnlyIcs).toContain('DTSTART;VALUE=DATE:20261210');
    expect(dayOnlyIcs).toContain('DTEND;VALUE=DATE:20261211');

    const timed = makeInstall({
      id: 'ics-timed',
      code: 'VS-2026-0902',
      assigned_to: 'tech-1',
      scheduled_dates: ['2026-12-10'],
      scheduled_date: '2026-12-10T08:30:00.000Z',
      scheduled_time: '09:30',
      estimated_duration: 60,
    });
    const timedIcs = generateInstallationIcs(timed);
    expect(timedIcs).toContain('DTSTART:20261210T083000Z');
    expect(timedIcs).toContain('DTEND:20261210T093000Z');
    expect(timedIcs).toContain('Hora prevista: 09:30');

    const laterNoOverlap = makeInstall({
      id: 'ics-later',
      code: 'VS-2026-0903',
      assigned_to: 'tech-1',
      scheduled_dates: ['2026-12-10'],
      scheduled_date: '2026-12-10T15:00:00.000Z',
      scheduled_time: '16:00',
      estimated_duration: 60,
    });
    const noOverlap = detectInstallationConflicts([timed, laterNoOverlap]);
    expect(noOverlap.has('ics-timed')).toBe(false);
    expect(noOverlap.has('ics-later')).toBe(false);
  });
});
