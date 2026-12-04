import { describe, expect, it } from 'vitest';
import {
  expandDateRange,
  formatInstallationDatesSummary,
  getEffectiveInstallationScheduledDates,
  getEffectiveInstallationSuggestedDates,
  getInstallationScheduleStatus,
  getInstallationSortDateKey,
  groupConsecutiveDateRanges,
  normalizeDateKeys,
} from '@/lib/installation-dates';
import type { Task } from '@/types/database';

function makeInstallTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'inst-1',
    code: 'VS-2026-0100',
    task_type: 'installation',
    customer_id: 'cust-1',
    site_contact_name: null,
    site_contact_phone: null,
    site_address: null,
    site_city: null,
    equipment_ref: null,
    equipment_sn: null,
    problem_desc: '',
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
    scheduled_date: null,
    created_by: 'admin-1',
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
    ...overrides,
  };
}

describe('installation-dates', () => {
  it('normaliza, deduplica, ordena y soporta más de 3 días sin límite', () => {
    const input = [
      '2026-12-18',
      '2026-12-12',
      'invalid-date',
      '2026-02-30',
      '2026-12-14',
      '2026-12-12',
      '2026-12-15',
      '2026-12-20',
      '2026-12-21',
    ];
    expect(normalizeDateKeys(input)).toEqual([
      '2026-12-12',
      '2026-12-14',
      '2026-12-15',
      '2026-12-18',
      '2026-12-20',
      '2026-12-21',
    ]);
  });

  it('expande rangos largos (10+ días) y permite excluir fines de semana', () => {
    const fullRange = expandDateRange('2026-12-07', '2026-12-18');
    expect(fullRange).toHaveLength(12);
    expect(fullRange[0]).toBe('2026-12-07');
    expect(fullRange[11]).toBe('2026-12-18');

    const workdaysOnly = expandDateRange('2026-12-11', '2026-12-15', {
      excludeWeekends: true,
    });
    // 11 vie, 12 sab (fuera), 13 dom (fuera), 14 lun, 15 mar
    expect(workdaysOnly).toEqual(['2026-12-11', '2026-12-14', '2026-12-15']);
  });

  it('agrupa bloques consecutivos y formatea resúmenes legibles', () => {
    const mixed = [
      '2026-12-12',
      '2026-12-13',
      '2026-12-14',
      '2026-12-18',
      '2026-12-19',
    ];
    const blocks = groupConsecutiveDateRanges(mixed);
    expect(blocks).toEqual([
      {
        start: '2026-12-12',
        end: '2026-12-14',
        days: ['2026-12-12', '2026-12-13', '2026-12-14'],
      },
      {
        start: '2026-12-18',
        end: '2026-12-19',
        days: ['2026-12-18', '2026-12-19'],
      },
    ]);

    expect(formatInstallationDatesSummary([], 'medium')).toBe('Pendiente de acordar');
    expect(
      formatInstallationDatesSummary(['2026-12-12', '2026-12-13', '2026-12-14'], 'full')
    ).toContain('Del 12 al 14 de diciembre de 2026 (3 días)');
    expect(formatInstallationDatesSummary(mixed, 'short')).toContain('(5 días)');
  });

  it('hace fallback a scheduled_date legado y respeta task_type = installation', () => {
    const legacy = makeInstallTask({
      scheduled_date: '2026-12-10T12:00:00.000Z',
    });
    expect(getEffectiveInstallationScheduledDates(legacy)).toEqual(['2026-12-10']);

    const rma = makeInstallTask({
      task_type: 'rma_incident',
      scheduled_date: '2026-12-10T12:00:00.000Z',
      scheduled_dates: ['2026-12-10', '2026-12-11'],
      suggested_dates: ['2026-12-15'],
    });
    expect(getEffectiveInstallationScheduledDates(rma)).toEqual([]);
    expect(getEffectiveInstallationSuggestedDates(rma)).toEqual([]);
  });

  it('calcula estado multi-día: en curso hoy, en hueco intermedio, futuro y pasado solo al vencer el último día', () => {
    const days = ['2026-12-12', '2026-12-14', '2026-12-15', '2026-12-16'];

    const before = getInstallationScheduleStatus(days, '2026-12-11');
    expect(before.isPast).toBe(false);
    expect(before.isTomorrow).toBe(true);
    expect(before.nextRelevantDateKey).toBe('2026-12-12');

    const dayOne = getInstallationScheduleStatus(days, '2026-12-12');
    expect(dayOne.isPast).toBe(false);
    expect(dayOne.isToday).toBe(true);
    expect(dayOne.activeDayIndex).toBe(1);
    expect(dayOne.label).toBe('Hoy · Día 1/4');

    const gapDay = getInstallationScheduleStatus(days, '2026-12-13');
    expect(gapDay.isPast).toBe(false);
    expect(gapDay.nextRelevantDateKey).toBe('2026-12-14');
    expect(gapDay.label).toContain('En curso');

    const lastDay = getInstallationScheduleStatus(days, '2026-12-16');
    expect(lastDay.isPast).toBe(false);
    expect(lastDay.label).toBe('Hoy · Día 4/4');

    const overdue = getInstallationScheduleStatus(days, '2026-12-17');
    expect(overdue.isPast).toBe(true);
    expect(overdue.label).toBe('Fecha pasada');

    const task = makeInstallTask({ scheduled_dates: days });
    expect(getInstallationSortDateKey(task, '2026-12-13')).toBe('2026-12-14');
  });
});
