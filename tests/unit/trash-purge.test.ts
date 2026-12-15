import { describe, expect, it } from 'vitest';
import {
  getTrashCutoffIso,
  getTrashExpirationInfo,
  isTaskExpiredInTrash,
  TRASH_RETENTION_DAYS,
  TRASH_URGENT_WARNING_DAYS,
} from '@/lib/trash-purge';

const MS_PER_DAY = 86_400_000;

describe('trash-purge helpers (retención de 30 días naturales)', () => {
  const nowMs = Date.UTC(2026, 3, 15, 10, 0, 0); // 15/04/2026 10:00:00 UTC

  it('calcula el instante de corte exacto a 30 días naturales', () => {
    const cutoff = getTrashCutoffIso(TRASH_RETENTION_DAYS, nowMs);
    expect(cutoff).toBe(new Date(nowMs - 30 * MS_PER_DAY).toISOString());
  });

  it('no marca como vencido un parte con 29 días en papelera', () => {
    const deletedAt = new Date(nowMs - 29 * MS_PER_DAY).toISOString();
    expect(isTaskExpiredInTrash(deletedAt, nowMs)).toBe(false);

    const info = getTrashExpirationInfo(deletedAt, nowMs);
    expect(info.isExpired).toBe(false);
    expect(info.isUrgent).toBe(true);
    expect(info.daysRemaining).toBe(1);
    expect(info.label).toBe('Se borra mañana (1 día)');
  });

  it('marca como vencido exactamente a los 30 días y a los 30 días + 1 ms', () => {
    const deletedExact30d = new Date(nowMs - 30 * MS_PER_DAY).toISOString();
    const deletedOver30d = new Date(nowMs - 30 * MS_PER_DAY - 1).toISOString();

    expect(isTaskExpiredInTrash(deletedExact30d, nowMs)).toBe(true);
    expect(isTaskExpiredInTrash(deletedOver30d, nowMs)).toBe(true);

    const info = getTrashExpirationInfo(deletedOver30d, nowMs);
    expect(info.isExpired).toBe(true);
    expect(info.isUrgent).toBe(true);
    expect(info.daysRemaining).toBe(0);
    expect(info.shortLabel).toBe('Vencido');
    expect(info.label).toBe('Pendiente de borrado definitivo');
  });

  it('formatea correctamente menos de 24 horas restantes', () => {
    const deletedAt = new Date(nowMs - (30 * MS_PER_DAY - 5 * 3_600_000)).toISOString();
    const info = getTrashExpirationInfo(deletedAt, nowMs);

    expect(info.isExpired).toBe(false);
    expect(info.isUrgent).toBe(true);
    expect(info.daysRemaining).toBe(0);
    expect(info.hoursRemaining).toBe(5);
    expect(info.shortLabel).toBe('5h');
    expect(info.label).toBe('Se borra en 5 h');

    const lessThanHour = new Date(nowMs - (30 * MS_PER_DAY - 1_800_000)).toISOString();
    expect(getTrashExpirationInfo(lessThanHour, nowMs).label).toBe('Se borra en menos de 1 h');
  });

  it('distingue entre aviso urgente (<= 7 días) y no urgente (> 7 días)', () => {
    const deletedUrgent = new Date(
      nowMs - (TRASH_RETENTION_DAYS - TRASH_URGENT_WARNING_DAYS) * MS_PER_DAY
    ).toISOString();
    const urgentInfo = getTrashExpirationInfo(deletedUrgent, nowMs);
    expect(urgentInfo.daysRemaining).toBe(7);
    expect(urgentInfo.isUrgent).toBe(true);
    expect(urgentInfo.label).toBe('Se borra en 7 días');

    const deletedNormal = new Date(nowMs - 10 * MS_PER_DAY).toISOString();
    const normalInfo = getTrashExpirationInfo(deletedNormal, nowMs);
    expect(normalInfo.daysRemaining).toBe(20);
    expect(normalInfo.isUrgent).toBe(false);
    expect(normalInfo.shortLabel).toBe('20d');
    expect(normalInfo.label).toBe('Se borra en 20 días');
  });

  it('maneja de forma segura fechas nulas o inválidas', () => {
    expect(isTaskExpiredInTrash(null, nowMs)).toBe(false);
    expect(isTaskExpiredInTrash(undefined, nowMs)).toBe(false);
    expect(isTaskExpiredInTrash('fecha-invalida', nowMs)).toBe(false);

    const nullInfo = getTrashExpirationInfo(null, nowMs);
    expect(nullInfo.isExpired).toBe(false);
    expect(nullInfo.daysRemaining).toBe(30);
    expect(nullInfo.expiresAtIso).toBeNull();

    const invalidInfo = getTrashExpirationInfo('no-es-fecha', nowMs);
    expect(invalidInfo.isExpired).toBe(false);
    expect(invalidInfo.daysRemaining).toBe(30);
    expect(invalidInfo.expiresAtIso).toBeNull();
  });
});
