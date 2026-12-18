import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { buildMorningDigestForRecipient } from '@/lib/morning-digest';
import {
  buildDefaultNotificationPreferencesForRole,
  evaluateMorningDigestDelivery,
  evaluateUserNotificationDelivery,
  getDefaultNotificationPreferences,
  isPushSnoozed,
} from '@/lib/notification-preferences';
import {
  computeSnoozeUntilIso,
  filterNotificationsByCategoryAndSearch,
  groupNotificationsByDate,
  groupNotificationsByTask,
  isMentionNotification,
  NOTIFICATION_TYPE_META,
} from '@/lib/notification-ui';
import {
  runProactiveOperationalAlerts,
  type ProactiveAlertProfile,
} from '@/lib/proactive-alerts-server';
import type { AppNotification, Task } from '@/types/database';

function makeNotification(overrides: Partial<AppNotification> = {}): AppNotification {
  return {
    id: 'n-1',
    recipient_id: 'u-1',
    actor_id: 'u-2',
    task_id: 't-1',
    type: 'task_updated',
    title: 'Actualización en parte VS-2026-0010',
    body: 'Se actualizó el parte.',
    is_read: false,
    push_sent: true,
    created_at: '2026-12-16T10:00:00.000Z',
    read_at: null,
    task: {
      id: 't-1',
      code: 'VS-2026-0010',
      department: 'tech',
      priority: 'medium',
      task_type: 'rma_incident',
      status: 'in_progress',
      customer: { name: 'Colegio Vista Alegre' },
    },
    ...overrides,
  };
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 't-1',
    code: 'VS-2026-0100',
    department: 'tech',
    task_type: 'installation',
    customer_id: 'c-1',
    site_contact_name: null,
    site_contact_phone: null,
    site_address: null,
    site_city: null,
    equipment_ref: 'Monitor Maxhub 75',
    equipment_sn: 'SN-REINC-001',
    problem_desc: 'Revisión',
    priority: 'medium',
    status: 'in_progress',
    assigned_to: 'tech-1',
    assigned_at: null,
    resolution_notes: null,
    materials_used: [],
    client_signature_url: null,
    signer_name: null,
    pdf_url: null,
    completed_at: null,
    estimated_duration: null,
    created_by: 'coord-1',
    created_at: '2026-12-01T09:00:00.000Z',
    updated_at: '2026-12-01T09:00:00.000Z',
    customer: {
      id: 'c-1',
      name: 'Colegio Vista Alegre',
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
      created_at: '2026-12-01T09:00:00.000Z',
      updated_at: '2026-12-01T09:00:00.000Z',
    },
    ...overrides,
  };
}

describe('notification-ui helpers (filtros, menciones, agrupación y snooze)', () => {
  it('detecta menciones @ y filtra por categoría y búsqueda normalizada sin tildes', () => {
    const items: AppNotification[] = [
      makeNotification({
        id: 'n-mention',
        type: 'comment_added',
        title: 'Te mencionaron en VS-2026-0010',
        body: '@Felipe revisa el equipo antes de las 12h',
      }),
      makeNotification({
        id: 'n-chat',
        type: 'comment_added',
        title: 'Nuevo comentario en VS-2026-0010',
        body: 'El cliente llamó para confirmar',
      }),
      makeNotification({
        id: 'n-sla',
        type: 'sla_alert',
        title: 'Alerta Plazo Vencido: VS-2026-0025',
        body: 'Clinica Sol — vencido',
        is_read: true,
        task: {
          id: 't-25',
          code: 'VS-2026-0025',
          department: 'tech',
          customer: { name: 'Clínica Sol' },
        },
      }),
    ];

    expect(isMentionNotification(items[0])).toBe(true);
    expect(isMentionNotification(items[1])).toBe(false);

    const mentions = filterNotificationsByCategoryAndSearch(items, {
      category: 'mentions',
      search: '',
    });
    expect(mentions.map((i) => i.id)).toEqual(['n-mention']);

    const searchByCustomerNoAccent = filterNotificationsByCategoryAndSearch(items, {
      category: 'all',
      search: 'clinica sol',
    });
    expect(searchByCustomerNoAccent.map((i) => i.id)).toEqual(['n-sla']);
  });

  it('agrupa cronológicamente en Hoy / Ayer / Últimos 7 días / Anteriores', () => {
    const now = new Date('2026-12-16T12:00:00.000Z');
    const items: AppNotification[] = [
      makeNotification({ id: 'today', created_at: '2026-12-16T09:00:00.000Z' }),
      makeNotification({ id: 'yesterday', created_at: '2026-12-15T15:00:00.000Z' }),
      makeNotification({ id: 'week', created_at: '2026-12-12T10:00:00.000Z' }),
      makeNotification({ id: 'older', created_at: '2026-11-25T10:00:00.000Z' }),
    ];

    const buckets = groupNotificationsByDate(items, now);
    expect(buckets.map((b) => [b.key, b.items.map((x) => x.id)])).toEqual([
      ['today', ['today']],
      ['yesterday', ['yesterday']],
      ['this_week', ['week']],
      ['older', ['older']],
    ]);
  });

  it('agrupa múltiples notificaciones del mismo parte y conserva el contador sin leer', () => {
    const items: AppNotification[] = [
      makeNotification({
        id: 'a1',
        task_id: 't-10',
        type: 'comment_added',
        title: 'Te mencionaron en VS-2026-0010',
        is_read: false,
        created_at: '2026-12-16T11:00:00.000Z',
      }),
      makeNotification({
        id: 'a2',
        task_id: 't-10',
        type: 'status_changed',
        is_read: true,
        created_at: '2026-12-16T09:00:00.000Z',
      }),
      makeNotification({
        id: 'b1',
        task_id: null,
        type: 'daily_digest',
        is_read: false,
        created_at: '2026-12-16T08:00:00.000Z',
      }),
    ];

    const groups = groupNotificationsByTask(items);
    expect(groups).toHaveLength(2);
    expect(groups[0].taskId).toBe('t-10');
    expect(groups[0].items).toHaveLength(2);
    expect(groups[0].unreadCount).toBe(1);
    expect(groups[0].hasMention).toBe(true);
    expect(groups[1].taskId).toBeNull();
  });

  it('calcula correctamente la pausa Push (1h, 4h y mañana 08:00 en Europe/Madrid)', () => {
    const now = new Date('2026-12-16T15:00:00.000Z');
    expect(computeSnoozeUntilIso('1h', now)).toBe('2026-12-16T16:00:00.000Z');
    expect(computeSnoozeUntilIso('4h', now)).toBe('2026-12-16T19:00:00.000Z');

    const tomorrow8am = computeSnoozeUntilIso('tomorrow_8am', now);
    const madridFormatted = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Madrid',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(tomorrow8am));
    expect(madridFormatted).toBe('17/12/2026, 08:00');
  });

  it('soporta notificaciones consumable_shipped en metadata, categoría Actualizaciones y búsqueda por S/N o modelo', () => {
    expect(NOTIFICATION_TYPE_META.consumable_shipped.label).toBe('Consumible');

    const shipmentNotif = makeNotification({
      id: 'n-ship',
      task_id: null,
      equipment_id: 'eq-99',
      type: 'consumable_shipped',
      title: 'Envío de consumible · Sharp MX-4051 (S/N 08000404100)',
      body: 'Felipe registró envío para Colegio Inmaculada: Tóner Negro ×2 · Alb. ALB-2026-550',
      equipment: {
        id: 'eq-99',
        serial_number: '08000404100',
        model: 'Sharp MX-4051',
        customer: { name: 'Colegio Inmaculada' },
      },
    });

    const inUpdates = filterNotificationsByCategoryAndSearch([shipmentNotif], {
      category: 'updates',
      search: '',
    });
    expect(inUpdates.map((n) => n.id)).toEqual(['n-ship']);

    const bySerial = filterNotificationsByCategoryAndSearch([shipmentNotif], {
      category: 'all',
      search: '08000404100',
    });
    expect(bySerial.map((n) => n.id)).toEqual(['n-ship']);

    const byAlbaran = filterNotificationsByCategoryAndSearch([shipmentNotif], {
      category: 'all',
      search: 'ALB-2026-550',
    });
    expect(byAlbaran.map((n) => n.id)).toEqual(['n-ship']);
  });
});

describe('snooze y resumen matutino personalizado para técnicos', () => {
  it('pausa Web Push cuando push_snoozed_until es futuro salvo excepción urgente', () => {
    const now = new Date('2026-12-16T12:00:00.000Z');
    const prefs = getDefaultNotificationPreferences('technician', 'assigned_or_created');
    prefs.push_snoozed_until = '2026-12-16T16:00:00.000Z';

    expect(isPushSnoozed(prefs.push_snoozed_until, now)).toBe(true);

    const recipient = {
      id: 'tech-1',
      role: 'technician' as const,
      department: 'tech' as const,
      is_active: true,
      notification_level: 'assigned_or_created' as const,
      notification_preferences: prefs,
    };

    const normalRes = evaluateUserNotificationDelivery({
      recipient,
      actorId: 'coord-1',
      task: {
        department: 'tech',
        assigned_to: 'tech-1',
        created_by: 'coord-1',
        priority: 'medium',
        task_type: 'rma_incident',
      },
      eventType: 'comment_added',
      now,
    });
    expect(normalRes).toEqual({ inApp: true, push: false });

    const urgentRes = evaluateUserNotificationDelivery({
      recipient,
      actorId: 'coord-1',
      task: {
        department: 'tech',
        assigned_to: 'tech-1',
        created_by: 'coord-1',
        priority: 'urgent',
        task_type: 'rma_incident',
      },
      eventType: 'priority_changed',
      now,
    });
    expect(urgentRes).toEqual({ inApp: true, push: true });
  });

  it('permite Resumen Matutino a un técnico si se le habilita morning_digest y filtra solo sus partes asignados', () => {
    const nowMorning = new Date('2026-12-16T07:00:00.000Z');
    const techPrefs = buildDefaultNotificationPreferencesForRole('technician', 'tech');
    techPrefs.morning_digest = { in_app: true, push: true };

    expect(
      evaluateMorningDigestDelivery({
        recipient: {
          id: 'tech-1',
          role: 'technician',
          is_active: true,
          notification_level: 'assigned_or_created',
          notification_preferences: techPrefs,
        },
        now: nowMorning,
      })
    ).toEqual({ inApp: true, push: true });

    const summary = buildMorningDigestForRecipient(
      [
        makeTask({
          id: 'mine',
          code: 'VS-2026-0111',
          assigned_to: 'tech-1',
          scheduled_dates: ['2026-12-16'],
        }),
        makeTask({
          id: 'other',
          code: 'VS-2026-0222',
          assigned_to: 'tech-2',
          scheduled_dates: ['2026-12-16'],
        }),
      ],
      { id: 'tech-1', role: 'technician', department: 'tech' },
      nowMorning
    );

    expect(summary.totalOpen).toBe(1);
    expect(summary.installationsTodayCount).toBe(1);
    expect(summary.title).toContain('Resumen Matutino · Mi Agenda');
    expect(summary.body).toContain('VS-2026-0111');
    expect(summary.body).not.toContain('VS-2026-0222');
  });
});

describe('runProactiveOperationalAlerts (alertas proactivas)', () => {
  it('genera recordatorio 24h de instalación con estado del cotejo, resumen estancados y alerta de equipo reincidente', async () => {
    const now = new Date('2026-12-16T07:00:00.000Z'); // 16 dic -> mañana 2026-12-17
    const insertedBatches: Array<Array<Record<string, unknown>>> = [];

    const openTasksMock = [
      // Instalación mañana asignada a tech-1 sin cotejo completado
      makeTask({
        id: 'inst-tomorrow',
        code: 'VS-2026-0301',
        department: 'tech',
        task_type: 'installation',
        assigned_to: 'tech-1',
        scheduled_dates: ['2026-12-17'],
        scheduled_time: '10:00',
        merchandise_checks: [],
        updated_at: '2026-12-15T12:00:00.000Z',
      }),
      // Parte Tech estancado (+10 días laborables)
      makeTask({
        id: 'stale-1',
        code: 'VS-2026-0050',
        department: 'tech',
        task_type: 'rma_incident',
        assigned_to: 'tech-1',
        created_at: '2026-11-10T09:00:00.000Z',
        updated_at: '2026-11-12T09:00:00.000Z',
      }),
    ];

    const recentIncidentsMock = [
      {
        id: 'inc-1',
        code: 'VS-2026-0010',
        department: 'tech',
        equipment_sn: 'SN-REINC-777',
        equipment_ref: 'Impresora Bizhub C250i',
        created_by: 'coord-1',
        assigned_to: 'tech-1',
        created_at: '2026-10-01T09:00:00.000Z',
        updated_at: '2026-10-01T09:00:00.000Z',
        customer: { name: 'Cliente Reincidente' },
      },
      {
        id: 'inc-2',
        code: 'VS-2026-0040',
        department: 'tech',
        equipment_sn: 'SN-REINC-777',
        equipment_ref: 'Impresora Bizhub C250i',
        created_by: 'coord-1',
        assigned_to: 'tech-1',
        created_at: '2026-11-15T09:00:00.000Z',
        updated_at: '2026-11-15T09:00:00.000Z',
        customer: { name: 'Cliente Reincidente' },
      },
      {
        id: 'inc-3',
        code: 'VS-2026-0310',
        department: 'tech',
        equipment_sn: 'SN-REINC-777',
        equipment_ref: 'Impresora Bizhub C250i',
        created_by: 'coord-1',
        assigned_to: 'tech-1',
        created_at: '2026-12-16T05:00:00.000Z',
        updated_at: '2026-12-16T06:00:00.000Z',
        customer: { name: 'Cliente Reincidente' },
      },
    ];

    const mockSupabase = {
      from(table: string) {
        let isIncidentQuery = false;
        const builder = {
          select() {
            return builder;
          },
          is() {
            return builder;
          },
          not() {
            return builder;
          },
          in() {
            return builder;
          },
          eq() {
            return builder;
          },
          ilike() {
            return Promise.resolve({ data: [], error: null });
          },
          gte() {
            if (table === 'tasks') {
              isIncidentQuery = true;
            }
            return builder;
          },
          insert(rows: Array<Record<string, unknown>>) {
            insertedBatches.push(rows);
            return Promise.resolve({ error: null });
          },
          then(resolve: (value: { data: unknown; error: null }) => void) {
            if (table === 'tasks') {
              resolve({
                data: isIncidentQuery ? recentIncidentsMock : openTasksMock,
                error: null,
              });
              return;
            }
            resolve({ data: [], error: null });
          },
        };
        return builder;
      },
    } as unknown as SupabaseClient;

    const profiles: ProactiveAlertProfile[] = [
      {
        id: 'tech-1',
        role: 'technician',
        department: 'tech',
        is_active: true,
        notification_level: 'assigned_or_created',
        notification_preferences: getDefaultNotificationPreferences(
          'technician',
          'assigned_or_created'
        ),
      },
      {
        id: 'coord-1',
        role: 'coordinator',
        department: 'tech',
        is_active: true,
        notification_level: 'all',
        notification_preferences: getDefaultNotificationPreferences('coordinator', 'all'),
      },
    ];

    const summary = await runProactiveOperationalAlerts(mockSupabase, profiles, now);

    expect(summary.installationRemindersSent).toBe(1);
    expect(summary.staleDigestsSent).toBe(1);
    expect(summary.reincidentAlertsSent).toBe(1);
    expect(insertedBatches).toHaveLength(1);
    expect(insertedBatches[0]).toHaveLength(3);

    const titles = insertedBatches[0].map((r) => String(r.title));
    const bodies = insertedBatches[0].map((r) => String(r.body));
    expect(titles.some((t) => t.includes('Recordatorio instalación mañana: VS-2026-0301'))).toBe(true);
    expect(bodies.some((b) => b.includes('Cotejo de mercancía pendiente'))).toBe(true);
    expect(titles.some((t) => t.includes('Partes estancados (Tech):'))).toBe(true);
    expect(titles.some((t) => t.includes('Alerta equipo reincidente: S/N SN-REINC-777'))).toBe(true);
  });
});
