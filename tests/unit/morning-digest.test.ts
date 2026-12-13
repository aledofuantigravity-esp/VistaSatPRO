import { describe, expect, it } from 'vitest';
import {
  buildMorningDigestForRecipient,
  getMadridDateKey,
} from '@/lib/morning-digest';
import {
  buildDefaultNotificationPreferencesForRole,
  evaluateMorningDigestDelivery,
} from '@/lib/notification-preferences';
import type { Task } from '@/types/database';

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
    created_by: 'admin-1',
    created_at: '2026-12-01T09:00:00.000Z',
    updated_at: '2026-12-01T09:00:00.000Z',
    customer: {
      id: 'c-1',
      name: 'Colegio San José',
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

describe('morning-digest y evaluador 08:00', () => {
  // 2026-12-09 07:00 UTC -> 08:00 CET en Madrid
  const nowMorning = new Date('2026-12-09T07:00:00.000Z');
  const todayKey = getMadridDateKey(nowMorning);

  const sampleTasks: Task[] = [
    // Instalación Tech multi-día incluyendo hoy + hora opcional (no genera SLA)
    makeTask({
      id: 't-tech-inst',
      code: 'VS-2026-0010',
      department: 'tech',
      task_type: 'installation',
      scheduled_dates: ['2026-12-08', todayKey, '2026-12-10'],
      scheduled_time: '09:30',
      due_date: '2026-12-08T18:00:00.000Z',
      priority: 'urgent',
    }),
    // RMA Tech con fecha límite hoy (unificada con scheduled_date, no duplica en sugeridas) y sin asignar
    makeTask({
      id: 't-tech-rma',
      code: 'VS-2026-0011',
      department: 'tech',
      task_type: 'rma_incident',
      assigned_to: null,
      scheduled_date: '2026-12-09T12:00:00.000Z',
      due_date: '2026-12-09T22:59:59.000Z',
    }),
    // CXC Tech con fecha límite vencida ayer
    makeTask({
      id: 't-tech-cxc-overdue',
      code: 'VS-2026-0012',
      department: 'tech',
      task_type: 'cxc_incident',
      scheduled_date: '2026-12-08T12:00:00.000Z',
      due_date: '2026-12-08T22:59:59.000Z',
    }),
    // Montaje Project programado para hoy
    makeTask({
      id: 't-proj-inst',
      code: 'VS-2026-0020',
      department: 'project',
      task_type: 'installation',
      scheduled_dates: [todayKey],
      customer: {
        id: 'c-2',
        name: 'Ayuntamiento Norte',
        tax_id: null,
        address: null,
        city: null,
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
    }),
    // Montaje Project sin fecha acordada pero sugerida para hoy
    makeTask({
      id: 't-proj-sugg',
      code: 'VS-2026-0021',
      department: 'project',
      task_type: 'installation',
      scheduled_date: null,
      scheduled_dates: [],
      suggested_dates: [todayKey],
    }),
    // Parte cerrado que no debe contar
    makeTask({
      id: 't-done',
      code: 'VS-2026-0099',
      department: 'project',
      status: 'completed',
      scheduled_dates: [todayKey],
    }),
  ];

  it('resume métricas globales para Administrador con vocabulario Instalaciones/Montajes', () => {
    const summary = buildMorningDigestForRecipient(
      sampleTasks,
      { role: 'admin', department: null },
      nowMorning
    );

    expect(summary.dateKey).toBe('2026-12-09');
    expect(summary.scope).toBe('all');
    expect(summary.totalOpen).toBe(5);
    expect(summary.installationsTodayCount).toBe(2);
    expect(summary.installationsTodayPreview[0]).toContain('09:30');
    expect(summary.suggestedTodayCount).toBe(1);
    expect(summary.slaOverdueCount).toBe(1);
    expect(summary.slaDueTodayCount).toBe(1);
    expect(summary.unscheduledInstallationsCount).toBe(1);
    expect(summary.urgentOpenCount).toBe(1);
    expect(summary.unassignedOpenCount).toBe(1);
    expect(summary.title).toContain('(Global)');
    expect(summary.body).toContain('instalaciones/montajes hoy');
    expect(summary.targetUrl).toBe('/calendar');
  });

  it('aisla y adapta vocabulario para Coordinador Project vs Coordinador Tech', () => {
    const projSummary = buildMorningDigestForRecipient(
      sampleTasks,
      { role: 'coordinator', department: 'project' },
      nowMorning
    );
    expect(projSummary.scope).toBe('project');
    expect(projSummary.totalOpen).toBe(2);
    expect(projSummary.installationsTodayCount).toBe(1);
    expect(projSummary.suggestedTodayCount).toBe(1);
    expect(projSummary.slaOverdueCount).toBe(0);
    expect(projSummary.slaDueTodayCount).toBe(0);
    expect(projSummary.unscheduledInstallationsCount).toBe(1);
    expect(projSummary.title).toContain('Resumen Matutino Project');
    expect(projSummary.body).toContain('1 montaje hoy');
    expect(projSummary.body).toContain('1 montaje sin fecha');

    const techSummary = buildMorningDigestForRecipient(
      sampleTasks,
      { role: 'coordinator', department: 'tech' },
      nowMorning
    );
    expect(techSummary.scope).toBe('tech');
    expect(techSummary.totalOpen).toBe(3);
    expect(techSummary.installationsTodayCount).toBe(1);
    expect(techSummary.slaOverdueCount).toBe(1);
    expect(techSummary.slaDueTodayCount).toBe(1);
    expect(techSummary.title).toContain('Resumen Matutino Tech');
    expect(techSummary.body).toContain('1 instalación hoy');
  });

  it('genera mensaje limpio cuando no hay citas ni alertas y apunta al dashboard', () => {
    const emptyDay = buildMorningDigestForRecipient(
      [
        makeTask({
          id: 'only-open-task',
          department: 'tech',
          task_type: 'task',
          priority: 'low',
          due_date: null,
          created_at: '2026-12-08T09:00:00.000Z',
          updated_at: '2026-12-08T10:00:00.000Z',
        }),
      ],
      { role: 'coordinator', department: 'tech' },
      nowMorning
    );
    expect(emptyDay.staleOpenCount).toBe(0);
    expect(emptyDay.body).toContain('Sin citas, alertas SLA ni partes urgentes');
    expect(emptyDay.targetUrl).toBe('/dashboard');

    const staleDay = buildMorningDigestForRecipient(
      [
        makeTask({
          id: 'stale-open-task',
          department: 'tech',
          task_type: 'rma_incident',
          priority: 'medium',
          created_at: '2026-12-01T09:00:00.000Z',
          updated_at: '2026-12-01T09:00:00.000Z',
        }),
      ],
      { role: 'coordinator', department: 'tech' },
      nowMorning
    );
    expect(staleDay.staleOpenCount).toBe(1);
    expect(staleDay.body).toContain('1 parte sin actividad (+5d)');
  });

  it('evalúa permisos de entrega: solo Admin/Coordinador activos y respeta toggles/DND', () => {
    const techPrefs = buildDefaultNotificationPreferencesForRole('technician', 'tech');
    expect(
      evaluateMorningDigestDelivery({
        recipient: {
          id: 'u-tech',
          role: 'technician',
          is_active: true,
          notification_level: 'all',
          notification_preferences: techPrefs,
        },
        now: nowMorning,
      })
    ).toEqual({ inApp: false, push: false });

    const coordPrefs = buildDefaultNotificationPreferencesForRole('coordinator', 'project');
    expect(
      evaluateMorningDigestDelivery({
        recipient: {
          id: 'u-coord',
          role: 'coordinator',
          is_active: true,
          notification_level: 'all',
          notification_preferences: coordPrefs,
        },
        now: nowMorning,
      })
    ).toEqual({ inApp: true, push: true });

    // Respetar toggle morning_digest.push = false
    coordPrefs.morning_digest = { in_app: true, push: false };
    expect(
      evaluateMorningDigestDelivery({
        recipient: {
          id: 'u-coord',
          role: 'coordinator',
          is_active: true,
          notification_level: 'all',
          notification_preferences: coordPrefs,
        },
        now: nowMorning,
      })
    ).toEqual({ inApp: true, push: false });

    // Horario silencioso bloquea Push pero mantiene In-App
    coordPrefs.morning_digest = { in_app: true, push: true };
    coordPrefs.quiet_hours = {
      enabled: true,
      start: '21:00',
      end: '09:00',
      allow_urgent_override: true,
    };
    expect(
      evaluateMorningDigestDelivery({
        recipient: {
          id: 'u-coord',
          role: 'coordinator',
          is_active: true,
          notification_level: 'all',
          notification_preferences: coordPrefs,
        },
        now: nowMorning,
      })
    ).toEqual({ inApp: true, push: false });
  });
});
