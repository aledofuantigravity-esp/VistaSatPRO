import { describe, expect, it } from 'vitest';
import {
  buildUnifiedTaskDatePatch,
  calculateBusinessDurationMs,
  calculateBusinessHours,
  calculateElapsedDaysAndHours,
  dateAndTimeToMadridIso,
  dateInputToEndOfMadridDayIso,
  dateInputToIso,
  formatDateOnlyEs,
  formatFullDayDateTime,
  getEffectiveClosedAt,
  getUnifiedTaskDateInputValue,
  normalizeOptionalTime,
  toDateInputValue,
} from '@/lib/task-dates';

describe('task-dates helpers', () => {
  it('formatea día de la semana, fecha y hora en español', () => {
    const out = formatFullDayDateTime('2026-11-28T10:15:00.000Z');
    expect(out).toMatch(/^[A-ZÁÉÍÓÚÑ].*28\/11\/2026 · \d{2}:\d{2}$/);
    expect(formatFullDayDateTime(null)).toBe('—');
    expect(formatFullDayDateTime('invalid-date')).toBe('—');
  });

  it('convierte y formatea solo fecha sin hora para instalaciones', () => {
    expect(dateInputToIso('')).toBeNull();
    expect(dateInputToIso('invalida')).toBeNull();
    expect(dateInputToIso('2027-02-20')).toBe('2027-02-20T12:00:00.000Z');

    expect(toDateInputValue(null)).toBe('');
    expect(toDateInputValue('fecha-mala')).toBe('');
    expect(toDateInputValue('2027-02-20T12:00:00.000Z')).toBe('2027-02-20');

    const onlyDate = formatDateOnlyEs('2027-02-20T12:00:00.000Z', 'full');
    expect(onlyDate).toContain('2027');
    expect(onlyDate).not.toMatch(/\d{1,2}:\d{2}/);
    expect(formatDateOnlyEs(null)).toBe('—');
  });

  it('calcula días y horas excluyendo fines de semana entre apertura y cierre', () => {
    // Viernes 20/11 10:00 CET -> lunes 23/11 15:30 CET: 14h (vie) + 15h 30m (lun) = 29h 30m (1d 5h)
    expect(
      calculateElapsedDaysAndHours('2026-11-20T09:00:00.000Z', '2026-11-23T14:30:00.000Z')
    ).toEqual({
      days: 1,
      hours: 5,
      minutes: 30,
      formatted: '1 día, 5 horas',
    });

    // Viernes 20/11 10:00 CET -> sábado 21/11 11:00 CET: solo cuentan las 14h del viernes
    expect(
      calculateElapsedDaysAndHours('2026-11-20T09:00:00.000Z', '2026-11-21T10:00:00.000Z')
    ).toEqual({
      days: 0,
      hours: 14,
      minutes: 0,
      formatted: '0 días, 14 horas',
    });

    // Mismo día laborable (viernes): 22 minutos exactos
    expect(
      calculateElapsedDaysAndHours('2026-11-20T09:00:00.000Z', '2026-11-20T09:22:00.000Z')
    ).toEqual({
      days: 0,
      hours: 0,
      minutes: 22,
      formatted: '0 días, 0 horas (22 min)',
    });
  });

  it('cubre intervalos solo laborables, solo fin de semana, múltiples fines de semana y cambio horario DST', () => {
    // Solo días laborables: martes 17/11 08:00Z -> jueves 19/11 12:15Z = 52h 15m (2d 4h)
    expect(
      calculateElapsedDaysAndHours('2026-11-17T08:00:00.000Z', '2026-11-19T12:15:00.000Z')
    ).toEqual({
      days: 2,
      hours: 4,
      minutes: 15,
      formatted: '2 días, 4 horas',
    });
    expect(
      calculateBusinessHours('2026-11-17T08:00:00.000Z', '2026-11-19T12:15:00.000Z')
    ).toBeCloseTo(52.25, 5);

    // Íntegramente dentro de fin de semana: sábado 21/11 -> domingo 22/11 = 0
    expect(
      calculateBusinessDurationMs('2026-11-21T10:00:00.000Z', '2026-11-22T18:00:00.000Z')
    ).toBe(0);
    expect(
      calculateBusinessHours('2026-11-21T10:00:00.000Z', '2026-11-22T18:00:00.000Z', 0.1)
    ).toBe(0);
    expect(
      calculateElapsedDaysAndHours('2026-11-21T10:00:00.000Z', '2026-11-22T18:00:00.000Z')
    ).toEqual({
      days: 0,
      hours: 0,
      minutes: 0,
      formatted: '0 días, 0 horas',
    });

    // Múltiples fines de semana: jueves 19/11 08:00Z -> miércoles 02/12 08:00Z (13d - 4d = 9d)
    expect(
      calculateElapsedDaysAndHours('2026-11-19T08:00:00.000Z', '2026-12-02T08:00:00.000Z')
    ).toEqual({
      days: 9,
      hours: 0,
      minutes: 0,
      formatted: '9 días, 0 horas',
    });

    // Cambio horario DST primavera (domingo 29/03/2026 CET -> CEST):
    // Viernes 27/03 09:00Z (10:00 CET) -> fin viernes (23:00Z) = 14h;
    // Lunes 30/03 00:00 CEST (29/03 22:00Z) -> 09:00Z (11:00 CEST) = 11h => 25h (1d 1h)
    expect(
      calculateElapsedDaysAndHours('2026-03-27T09:00:00.000Z', '2026-03-30T09:00:00.000Z')
    ).toEqual({
      days: 1,
      hours: 1,
      minutes: 0,
      formatted: '1 día, 1 hora',
    });
  });

  it('obtiene la fecha efectiva de cierre solo para partes cerrados', () => {
    expect(
      getEffectiveClosedAt({
        status: 'in_progress',
        completed_at: null,
        updated_at: '2026-11-28T01:00:00.000Z',
      })
    ).toBeNull();

    expect(
      getEffectiveClosedAt({
        status: 'completed',
        completed_at: '2026-11-28T02:00:00.000Z',
        updated_at: '2026-11-28T02:05:00.000Z',
      })
    ).toBe('2026-11-28T02:00:00.000Z');

    expect(
      getEffectiveClosedAt({
        status: 'completed',
        completed_at: null,
        updated_at: '2026-11-28T02:05:00.000Z',
      })
    ).toBe('2026-11-28T02:05:00.000Z');
  });

  it('normaliza hora opcional y unifica solo-fecha / hora Madrid CET y CEST', () => {
    expect(normalizeOptionalTime(null)).toBeNull();
    expect(normalizeOptionalTime('   ')).toBeNull();
    expect(normalizeOptionalTime('25:99')).toBeNull();
    expect(normalizeOptionalTime(' 09:30 ')).toBe('09:30');

    // Invierno (CET = UTC+1): 2026-12-09 23:59:59 Madrid = 22:59:59Z
    expect(dateInputToEndOfMadridDayIso('2026-12-09')).toBe('2026-12-09T22:59:59.000Z');
    // Verano (CEST = UTC+2): 2026-07-15 23:59:59 Madrid = 21:59:59Z
    expect(dateInputToEndOfMadridDayIso('2026-07-15')).toBe('2026-07-15T21:59:59.000Z');
    expect(dateInputToEndOfMadridDayIso('2026-02-30')).toBeNull();

    // Hora opcional en Madrid CET vs CEST vs null
    expect(dateAndTimeToMadridIso('2026-12-09', '09:30')).toBe('2026-12-09T08:30:00.000Z');
    expect(dateAndTimeToMadridIso('2026-07-15', '09:30')).toBe('2026-07-15T07:30:00.000Z');
    expect(dateAndTimeToMadridIso('2026-12-09', '')).toBe('2026-12-09T12:00:00.000Z');

    const patch = buildUnifiedTaskDatePatch('2026-12-15');
    expect(patch).toEqual({
      scheduled_date: '2026-12-15T12:00:00.000Z',
      due_date: '2026-12-15T22:59:59.000Z',
    });
    expect(buildUnifiedTaskDatePatch('')).toEqual({ scheduled_date: null, due_date: null });
    expect(getUnifiedTaskDateInputValue(patch)).toBe('2026-12-15');
  });
});
