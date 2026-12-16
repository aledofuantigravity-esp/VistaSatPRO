import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import {
  getNotificationReadReferenceMs,
  getReadNotificationCutoffIso,
  isReadNotificationExpired,
  NOTIFICATION_READ_RETENTION_DAYS,
} from '@/lib/notification-retention';
import { purgeExpiredReadNotifications } from '@/lib/notification-retention-server';

const MS_PER_DAY = 86_400_000;
const MS_PER_HOUR = 3_600_000;

describe('notification-retention helpers (retención de 15 días tras lectura)', () => {
  const nowMs = Date.UTC(2026, 11, 16, 12, 0, 0); // 16/12/2026 12:00:00 UTC

  it('calcula el instante de corte exacto a 15 días naturales', () => {
    expect(NOTIFICATION_READ_RETENTION_DAYS).toBe(15);
    const cutoff = getReadNotificationCutoffIso(NOTIFICATION_READ_RETENTION_DAYS, nowMs);
    expect(cutoff).toBe(new Date(nowMs - 15 * MS_PER_DAY).toISOString());
  });

  it('nunca marca como vencida una notificación sin leer aunque tenga 90 días', () => {
    const oldUnread = {
      is_read: false,
      read_at: null,
      created_at: new Date(nowMs - 90 * MS_PER_DAY).toISOString(),
    };
    expect(getNotificationReadReferenceMs(oldUnread)).toBeNull();
    expect(isReadNotificationExpired(oldUnread, nowMs)).toBe(false);
  });

  it('cuenta los 15 días desde read_at: caduca a los 15 días exactos pero no a los 14d 23h', () => {
    const exact15d = {
      is_read: true,
      created_at: new Date(nowMs - 20 * MS_PER_DAY).toISOString(),
      read_at: new Date(nowMs - 15 * MS_PER_DAY).toISOString(),
    };
    const almost15d = {
      is_read: true,
      created_at: new Date(nowMs - 30 * MS_PER_DAY).toISOString(),
      read_at: new Date(nowMs - (14 * MS_PER_DAY + 23 * MS_PER_HOUR)).toISOString(),
    };

    expect(isReadNotificationExpired(exact15d, nowMs)).toBe(true);
    expect(isReadNotificationExpired(almost15d, nowMs)).toBe(false);
  });

  it('conserva notificaciones creadas hace 30 días pero leídas hace solo 2 días (Opción 1.A)', () => {
    const createdLongAgoReadRecently = {
      is_read: true,
      created_at: new Date(nowMs - 30 * MS_PER_DAY).toISOString(),
      read_at: new Date(nowMs - 2 * MS_PER_DAY).toISOString(),
    };

    expect(isReadNotificationExpired(createdLongAgoReadRecently, nowMs)).toBe(false);
  });

  it('usa created_at como respaldo si read_at es null en una notificación ya leída', () => {
    const legacyExpired = {
      is_read: true,
      read_at: null,
      created_at: new Date(nowMs - 16 * MS_PER_DAY).toISOString(),
    };
    const legacyFresh = {
      is_read: true,
      read_at: null,
      created_at: new Date(nowMs - 10 * MS_PER_DAY).toISOString(),
    };

    expect(isReadNotificationExpired(legacyExpired, nowMs)).toBe(true);
    expect(isReadNotificationExpired(legacyFresh, nowMs)).toBe(false);
  });
});

describe('purgeExpiredReadNotifications (purga en servidor)', () => {
  it('elimina notificaciones leídas vencidas por read_at y por created_at (read_at null) y suma purgedCount', async () => {
    const nowMs = Date.UTC(2026, 11, 16, 12, 0, 0);
    const expectedCutoff = getReadNotificationCutoffIso(15, nowMs);

    interface RecordedCall {
      table: string;
      ops: Array<{ method: string; args: unknown[] }>;
    }
    const recordedCalls: RecordedCall[] = [];

    const mockSupabase = {
      from(table: string) {
        const call: RecordedCall = { table, ops: [] };
        recordedCalls.push(call);

        const builder = {
          delete() {
            call.ops.push({ method: 'delete', args: [] });
            return builder;
          },
          eq(col: string, val: unknown) {
            call.ops.push({ method: 'eq', args: [col, val] });
            return builder;
          },
          is(col: string, val: unknown) {
            call.ops.push({ method: 'is', args: [col, val] });
            return builder;
          },
          lte(col: string, val: unknown) {
            call.ops.push({ method: 'lte', args: [col, val] });
            return builder;
          },
          async select(cols: string) {
            call.ops.push({ method: 'select', args: [cols] });
            // Primera consulta: por read_at (3 borradas); segunda: read_at IS NULL (2 borradas)
            const hasIsNull = call.ops.some((op) => op.method === 'is');
            return {
              data: hasIsNull
                ? [{ id: 'n4' }, { id: 'n5' }]
                : [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }],
              error: null,
            };
          },
        };

        return builder;
      },
    } as unknown as SupabaseClient;

    const result = await purgeExpiredReadNotifications(mockSupabase, { nowMs });

    expect(result.retentionDays).toBe(15);
    expect(result.cutoffIso).toBe(expectedCutoff);
    expect(result.purgedCount).toBe(5);
    expect(recordedCalls).toHaveLength(2);

    // Consulta 1: read_at <= cutoff y is_read = true
    expect(recordedCalls[0].table).toBe('notifications');
    expect(recordedCalls[0].ops).toContainEqual({ method: 'eq', args: ['is_read', true] });
    expect(recordedCalls[0].ops).toContainEqual({
      method: 'lte',
      args: ['read_at', expectedCutoff],
    });

    // Consulta 2: read_at IS NULL y created_at <= cutoff y is_read = true
    expect(recordedCalls[1].table).toBe('notifications');
    expect(recordedCalls[1].ops).toContainEqual({ method: 'eq', args: ['is_read', true] });
    expect(recordedCalls[1].ops).toContainEqual({ method: 'is', args: ['read_at', null] });
    expect(recordedCalls[1].ops).toContainEqual({
      method: 'lte',
      args: ['created_at', expectedCutoff],
    });
  });

  it('propaga el error si Supabase devuelve fallo en alguna de las consultas', async () => {
    const failingSupabase = {
      from() {
        const builder = {
          delete: () => builder,
          eq: () => builder,
          is: () => builder,
          lte: () => builder,
          select: async () => ({
            data: null,
            error: { message: 'Error simulado de BD' },
          }),
        };
        return builder;
      },
    } as unknown as SupabaseClient;

    await expect(purgeExpiredReadNotifications(failingSupabase)).rejects.toThrow(
      'Error simulado de BD'
    );
  });
});
