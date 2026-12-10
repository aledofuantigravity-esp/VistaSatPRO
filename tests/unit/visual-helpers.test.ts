import { describe, expect, it } from 'vitest';
import {
  getAvatarToneClass,
  getUserInitials,
} from '@/components/ui/UserAvatar';
import { DEPARTMENT_META } from '@/lib/departments';
import { getMultiDayChipContinuity } from '@/lib/installation-dates';

describe('DEPARTMENT_META (fidelidad Vistalegre Opción B)', () => {
  it('asigna ciruela (#5E3654 / plum) a Tech y petróleo (#004876 / petrol) a Project', () => {
    expect(DEPARTMENT_META.tech.textClass).toBe('text-plum');
    expect(DEPARTMENT_META.tech.solidClass).toContain('bg-plum');
    expect(DEPARTMENT_META.tech.badgeClass).toContain('text-plum');

    expect(DEPARTMENT_META.project.textClass).toBe('text-petrol');
    expect(DEPARTMENT_META.project.solidClass).toContain('bg-petrol');
    expect(DEPARTMENT_META.project.badgeClass).toContain('text-petrol');
  });
});

describe('UserAvatar helpers', () => {
  it('calcula iniciales correctamente para nombres simples, compuestos y vacíos', () => {
    expect(getUserInitials('Felipe García López')).toBe('FL');
    expect(getUserInitials('María Pérez')).toBe('MP');
    expect(getUserInitials('Ana')).toBe('AN');
    expect(getUserInitials('  Carlos   Ruiz  ')).toBe('CR');
    expect(getUserInitials('')).toBe('?');
    expect(getUserInitials(null)).toBe('?');
  });

  it('asigna un tono determinista exclusivo de la paleta Vistalegre', () => {
    const allowed = new Set([
      'bg-navy text-white',
      'bg-petrol text-white',
      'bg-plum text-white',
      'bg-burgundy text-white',
      'bg-magenta text-white',
    ]);
    const toneA = getAvatarToneClass('Felipe García');
    const toneB = getAvatarToneClass('  felipe garcía  ');
    expect(toneA).toBe(toneB);
    expect(allowed.has(toneA)).toBe(true);
    expect(allowed.has(getAvatarToneClass(null))).toBe(true);
  });
});

describe('getMultiDayChipContinuity', () => {
  it('no conecta eventos de un solo día', () => {
    expect(getMultiDayChipContinuity('2026-12-10', ['2026-12-10'], 3)).toEqual({
      connectsPrev: false,
      connectsNext: false,
    });
  });

  it('conecta días consecutivos dentro de la misma semana', () => {
    const days = ['2026-12-08', '2026-12-09', '2026-12-10']; // Mar (1), Mié (2), Jue (3)
    expect(getMultiDayChipContinuity('2026-12-08', days, 1)).toEqual({
      connectsPrev: false,
      connectsNext: true,
    });
    expect(getMultiDayChipContinuity('2026-12-09', days, 2)).toEqual({
      connectsPrev: true,
      connectsNext: true,
    });
    expect(getMultiDayChipContinuity('2026-12-10', days, 3)).toEqual({
      connectsPrev: true,
      connectsNext: false,
    });
  });

  it('corta la continuidad en cambio de semana (domingo col 6 y lunes col 0)', () => {
    const days = ['2026-12-12', '2026-12-13', '2026-12-14']; // Sáb (5), Dom (6), Lun (0)
    expect(getMultiDayChipContinuity('2026-12-12', days, 5)).toEqual({
      connectsPrev: false,
      connectsNext: true,
    });
    expect(getMultiDayChipContinuity('2026-12-13', days, 6)).toEqual({
      connectsPrev: true,
      connectsNext: false,
    });
    expect(getMultiDayChipContinuity('2026-12-14', days, 0)).toEqual({
      connectsPrev: false,
      connectsNext: false,
    });
  });

  it('no conecta días salteados no consecutivos', () => {
    const days = ['2026-12-08', '2026-12-10', '2026-12-12'];
    expect(getMultiDayChipContinuity('2026-12-10', days, 3)).toEqual({
      connectsPrev: false,
      connectsNext: false,
    });
  });
});
