import { describe, expect, it } from 'vitest';
import { getSlaStatus, toDatetimeLocalValue } from '@/lib/sla';
import { buildUnifiedTaskDatePatch } from '@/lib/task-dates';

describe('sla', () => {
  it('devuelve null para instalaciones, partes cerrados, cancelados o sin due_date', () => {
    expect(getSlaStatus({ due_date: null, status: 'pending' })).toBeNull();
    expect(
      getSlaStatus({
        task_type: 'installation',
        due_date: new Date(Date.now() - 3600_000).toISOString(),
        status: 'pending',
      })
    ).toBeNull();
    expect(
      getSlaStatus({
        due_date: new Date(Date.now() - 3600_000).toISOString(),
        status: 'completed',
      })
    ).toBeNull();
    expect(
      getSlaStatus({
        due_date: new Date(Date.now() - 3600_000).toISOString(),
        status: 'cancelled',
      })
    ).toBeNull();
  });

  it('detecta estados overdue, due_today y upcoming mostrando solo fecha sin hora', () => {
    const past = new Date(Date.now() - 2 * 3600_000).toISOString();
    const overdue = getSlaStatus({ task_type: 'rma_incident', due_date: past, status: 'pending' });
    expect(overdue?.state).toBe('overdue');
    expect(overdue?.label).toMatch(/^VENCIDO \(\d{1,2}\/\d{1,2}\)$/);

    const todayParts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Madrid',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const todayKey = `${todayParts.find((p) => p.type === 'year')?.value}-${todayParts.find((p) => p.type === 'month')?.value}-${todayParts.find((p) => p.type === 'day')?.value}`;
    const dueToday = getSlaStatus({
      task_type: 'task',
      due_date: buildUnifiedTaskDatePatch(todayKey).due_date,
      status: 'pending',
    });
    expect(dueToday?.state).toBe('due_today');
    expect(dueToday?.label).toBe('VENCE HOY');

    const futureDays = new Date(Date.now() + 72 * 3600_000).toISOString();
    const upcoming = getSlaStatus({
      task_type: 'cxc_incident',
      due_date: futureDays,
      status: 'in_progress',
    });
    expect(upcoming?.state).toBe('upcoming');
    expect(upcoming?.label).toMatch(/^Límite: \d{1,2}\/\d{1,2}$/);
  });

  it('formatea a datetime-local de forma segura', () => {
    expect(toDatetimeLocalValue(null)).toBe('');
    expect(toDatetimeLocalValue('fecha-invalida')).toBe('');
    const formatted = toDatetimeLocalValue('2026-12-01T14:30:00.000Z');
    expect(formatted).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  });
});
