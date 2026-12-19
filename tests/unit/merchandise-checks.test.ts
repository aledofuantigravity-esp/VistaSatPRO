import { describe, expect, it } from 'vitest';
import {
  deriveLegacyMerchandiseSummary,
  getEffectiveMerchandiseChecks,
  getMerchandiseDeliveryNotes,
  normalizeMerchandiseChecks,
  validateMerchandiseCheckAction,
} from '@/lib/merchandise-checks';
import type { MerchandiseCheckItem } from '@/types/database';

describe('merchandise-checks helpers', () => {
  it('permite marcar Cotejo Realizado o No Realizado sin nº de albarán (recomendado pero opcional)', () => {
    const rows = [
      { id: 'c1', delivery_note: '   ' },
      { id: 'c2', delivery_note: 'ALB-100' },
    ];

    expect(validateMerchandiseCheckAction('   ', 'done', rows, 'c1')).toBeNull();
    expect(validateMerchandiseCheckAction('   ', 'not_done', rows, 'c1')).toBeNull();

    expect(deriveLegacyMerchandiseSummary([])).toMatchObject({
      done: null,
      label: 'SIN COTEJO',
      shortBadge: 'Sin cotejo',
      totalCount: 0,
    });
  });

  it('impide duplicar el mismo nº de albarán (case-insensitive) en el mismo parte', () => {
    const rows = [
      { id: 'c1', delivery_note: 'ALB-2026-01' },
      { id: 'c2', delivery_note: 'alb-2026-01' },
    ];

    expect(
      validateMerchandiseCheckAction('alb-2026-01', 'done', rows, 'c2')
    ).toBe('Este nº de albarán ya está registrado en otro cotejo de este parte.');

    expect(
      validateMerchandiseCheckAction('ALB-2026-02', 'done', rows, 'c2')
    ).toBeNull();
  });

  it('resume correctamente múltiples albaranes y deriva los campos legacy', () => {
    const allDone: MerchandiseCheckItem[] = [
      {
        id: '1',
        delivery_note: 'ALB-001',
        status: 'done',
        notes: 'Bultos OK',
        checked_at: '2026-12-01T09:00:00Z',
      },
      {
        id: '2',
        delivery_note: 'ALB-002',
        status: 'done',
        notes: null,
        checked_at: '2026-12-01T11:30:00Z',
      },
    ];
    const doneSummary = deriveLegacyMerchandiseSummary(allDone);
    expect(doneSummary.done).toBe(true);
    expect(doneSummary.label).toBe('REALIZADO (2)');
    expect(doneSummary.shortBadge).toBe('Cotejo OK (2)');
    expect(doneSummary.checkedAt).toBe('2026-12-01T11:30:00Z');
    expect(doneSummary.notes).toBe('[ALB-001] Bultos OK');
    expect(getMerchandiseDeliveryNotes({ merchandise_checks: allDone })).toEqual([
      'ALB-001',
      'ALB-002',
    ]);

    const partial = deriveLegacyMerchandiseSummary([
      allDone[0],
      { id: '3', delivery_note: 'ALB-003', status: 'pending' },
    ]);
    expect(partial.done).toBeNull();
    expect(partial.label).toBe('PARCIAL (1/2)');
    expect(partial.shortBadge).toBe('Cotejo 1/2');

    const withIncident = deriveLegacyMerchandiseSummary([
      allDone[0],
      { id: '4', delivery_note: '', status: 'not_done', notes: 'Falta tóner' },
    ]);
    expect(withIncident.done).toBe(false);
    expect(withIncident.label).toBe('CON INCIDENCIAS');
  });

  it('mantiene compatibilidad con partes antiguos sin merchandise_checks y descarta filas vacías', () => {
    expect(
      normalizeMerchandiseChecks([
        { id: 'empty', delivery_note: '  ', status: 'pending', notes: '' },
      ])
    ).toEqual([]);

    const legacy = getEffectiveMerchandiseChecks({
      merchandise_checks: [],
      merchandise_check_done: true,
      merchandise_check_notes: 'Revisado en almacén',
      merchandise_checked_at: '2026-11-28T10:00:00Z',
      merchandise_checked_by: 'user-1',
    });
    expect(legacy).toHaveLength(1);
    expect(legacy[0]).toMatchObject({
      id: 'legacy-merchandise-check',
      delivery_note: '',
      status: 'done',
      notes: 'Revisado en almacén',
    });
  });
});
