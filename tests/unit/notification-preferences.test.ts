import { describe, expect, it } from 'vitest';
import {
  evaluateUserNotificationDelivery,
  getDefaultNotificationPreferences,
} from '@/lib/notification-preferences';

describe('notification-preferences', () => {
  it('mantiene Push e In-App activos por defecto en los 7 eventos', () => {
    const prefs = getDefaultNotificationPreferences('technician', 'assigned_or_created');
    expect(prefs.in_app_enabled).toBe(true);
    expect(prefs.push_enabled).toBe(true);
    for (const toggle of Object.values(prefs.events)) {
      expect(toggle.in_app).toBe(true);
      expect(toggle.push).toBe(true);
    }
  });

  it('nunca autonotifica al actor ni notifica a usuarios desactivados', () => {
    const recipient = {
      id: 'user-1',
      role: 'admin' as const,
      is_active: true,
      notification_level: 'all' as const,
      notification_preferences: getDefaultNotificationPreferences('admin', 'all'),
    };

    const selfDecision = evaluateUserNotificationDelivery({
      recipient,
      actorId: 'user-1',
      task: {
        assigned_to: 'user-1',
        created_by: 'user-1',
        priority: 'urgent',
        task_type: 'rma_incident',
      },
      eventType: 'status_changed',
    });
    expect(selfDecision).toEqual({ inApp: false, push: false });

    const inactiveDecision = evaluateUserNotificationDelivery({
      recipient: { ...recipient, is_active: false },
      actorId: 'user-2',
      task: {
        assigned_to: 'user-1',
        created_by: 'user-2',
        priority: 'urgent',
        task_type: 'rma_incident',
      },
      eventType: 'status_changed',
    });
    expect(inactiveDecision).toEqual({ inApp: false, push: false });
  });

  it('respeta horas silenciosas salvo excepción urgente', () => {
    const prefs = getDefaultNotificationPreferences('coordinator', 'all');
    prefs.quiet_hours = {
      enabled: true,
      start: '22:00',
      end: '07:00',
      allow_urgent_override: true,
    };
    const recipient = {
      id: 'coord-1',
      role: 'coordinator' as const,
      is_active: true,
      notification_level: 'all' as const,
      notification_preferences: prefs,
    };

    // 02:30 CET/Madrid -> 01:30 UTC en invierno
    const nightDate = new Date('2026-11-28T01:30:00.000Z');

    const mediumAtNight = evaluateUserNotificationDelivery({
      recipient,
      actorId: 'tech-1',
      task: {
        assigned_to: 'tech-1',
        created_by: 'coord-1',
        priority: 'medium',
        task_type: 'rma_incident',
      },
      eventType: 'comment_added',
      now: nightDate,
    });
    expect(mediumAtNight).toEqual({ inApp: true, push: false });

    const urgentAtNight = evaluateUserNotificationDelivery({
      recipient,
      actorId: 'tech-1',
      task: {
        assigned_to: 'tech-1',
        created_by: 'coord-1',
        priority: 'urgent',
        task_type: 'rma_incident',
      },
      eventType: 'comment_added',
      now: nightDate,
    });
    expect(urgentAtNight).toEqual({ inApp: true, push: true });
  });

  it('aisla estrictamente avisos e-mail/in-app/Push entre Tech y Project excepto para Administrador', () => {
    const adminRecipient = {
      id: 'admin-1',
      role: 'admin' as const,
      department: null,
      is_active: true,
      notification_level: 'all' as const,
      notification_preferences: getDefaultNotificationPreferences('admin', 'all'),
    };
    const coordTech = {
      id: 'coord-tech',
      role: 'coordinator' as const,
      department: 'tech' as const,
      is_active: true,
      notification_level: 'all' as const,
      notification_preferences: getDefaultNotificationPreferences('coordinator', 'all'),
    };
    const techProject = {
      id: 'tech-proj',
      role: 'technician' as const,
      department: 'project' as const,
      is_active: true,
      notification_level: 'all' as const,
      notification_preferences: getDefaultNotificationPreferences('technician', 'all'),
    };

    const projectTask = {
      assigned_to: 'tech-proj',
      created_by: 'coord-proj',
      priority: 'high' as const,
      task_type: 'installation' as const,
      department: 'project' as const,
    };

    // Admin recibe notificaciones de Project aunque su department sea null
    expect(
      evaluateUserNotificationDelivery({
        recipient: adminRecipient,
        actorId: 'coord-proj',
        task: projectTask,
        eventType: 'task_created',
      })
    ).toEqual({ inApp: true, push: true });

    // Coordinador Tech NUNCA recibe avisos de partes Project aunque tenga level 'all'
    expect(
      evaluateUserNotificationDelivery({
        recipient: coordTech,
        actorId: 'coord-proj',
        task: projectTask,
        eventType: 'task_created',
      })
    ).toEqual({ inApp: false, push: false });

    // Técnico Project sí recibe de parte Project, pero nunca de parte Tech
    expect(
      evaluateUserNotificationDelivery({
        recipient: techProject,
        actorId: 'coord-proj',
        task: projectTask,
        eventType: 'task_assigned',
      })
    ).toEqual({ inApp: true, push: true });

    expect(
      evaluateUserNotificationDelivery({
        recipient: techProject,
        actorId: 'coord-tech',
        task: {
          ...projectTask,
          assigned_to: 'tech-tech',
          department: 'tech',
        },
        eventType: 'task_created',
      })
    ).toEqual({ inApp: false, push: false });
  });
});
