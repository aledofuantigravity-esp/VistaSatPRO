import { describe, expect, it } from 'vitest';
import {
  buildDefaultNotificationPreferencesForRole,
  evaluateConsumableShipmentNotificationDelivery,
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

  it('asigna a nuevos coordinadores scope all con todos los avisos de su departamento y bloqueo RMA/CXC en Project', () => {
    const newCoordTechPrefs = buildDefaultNotificationPreferencesForRole('coordinator', 'tech');
    expect(newCoordTechPrefs.scope).toBe('all');
    expect(newCoordTechPrefs.allow_user_override).toBe(true);
    expect(newCoordTechPrefs.task_types).toEqual({
      installation: true,
      rma_incident: true,
      cxc_incident: true,
      project_incident: false,
      task: true,
    });

    const newCoordProjectPrefs = buildDefaultNotificationPreferencesForRole('coordinator', 'project');
    expect(newCoordProjectPrefs.scope).toBe('all');
    expect(newCoordProjectPrefs.allow_user_override).toBe(true);
    expect(newCoordProjectPrefs.task_types).toEqual({
      installation: true,
      rma_incident: false,
      cxc_incident: false,
      project_incident: true,
      task: true,
    });

    const newTechPrefs = buildDefaultNotificationPreferencesForRole('technician', 'tech');
    expect(newTechPrefs.scope).toBe('assigned_or_created');
    expect(newTechPrefs.allow_user_override).toBe(false);

    // El nuevo coordinador recibe avisos de partes antiguos creados y asignados a terceros en su dpto.
    const oldTaskDecision = evaluateUserNotificationDelivery({
      recipient: {
        id: 'new-coord-proj',
        role: 'coordinator',
        department: 'project',
        is_active: true,
        notification_level: 'all',
        notification_preferences: newCoordProjectPrefs,
      },
      actorId: 'tech-proj-1',
      task: {
        department: 'project',
        assigned_to: 'tech-proj-1',
        created_by: 'old-coord-proj',
        priority: 'medium',
        task_type: 'installation',
      },
      eventType: 'status_changed',
    });
    expect(oldTaskDecision).toEqual({ inApp: true, push: true });

    // Aunque se forzara RMA en un coordinador de Project, nunca recibe notificaciones RMA/CXC
    const blockedRmaDecision = evaluateUserNotificationDelivery({
      recipient: {
        id: 'new-coord-proj',
        role: 'coordinator',
        department: 'project',
        is_active: true,
        notification_level: 'all',
        notification_preferences: newCoordTechPrefs,
      },
      actorId: 'tech-proj-1',
      task: {
        department: 'project',
        assigned_to: 'tech-proj-1',
        created_by: 'old-coord-proj',
        priority: 'urgent',
        task_type: 'rma_incident',
      },
      eventType: 'task_created',
    });
    expect(blockedRmaDecision).toEqual({ inApp: false, push: false });
  });

  it('notifica al Coordinador del departamento cuando un Administrador modifica o adjunta en un parte (y nunca al otro dpto)', () => {
    const coordTech = {
      id: 'coord-tech',
      role: 'coordinator' as const,
      department: 'tech' as const,
      is_active: true,
      notification_level: 'all' as const,
      notification_preferences: buildDefaultNotificationPreferencesForRole('coordinator', 'tech'),
    };
    const coordProj = {
      id: 'coord-proj',
      role: 'coordinator' as const,
      department: 'project' as const,
      is_active: true,
      notification_level: 'all' as const,
      notification_preferences: buildDefaultNotificationPreferencesForRole(
        'coordinator',
        'project'
      ),
    };

    const adminUploadOnTechInstall = {
      department: 'tech' as const,
      assigned_to: 'tech-1',
      created_by: 'other-user',
      priority: 'medium' as const,
      task_type: 'installation' as const,
    };

    expect(
      evaluateUserNotificationDelivery({
        recipient: coordTech,
        actorId: 'admin-1',
        task: adminUploadOnTechInstall,
        eventType: 'task_updated',
      })
    ).toEqual({ inApp: true, push: true });

    expect(
      evaluateUserNotificationDelivery({
        recipient: coordProj,
        actorId: 'admin-1',
        task: adminUploadOnTechInstall,
        eventType: 'task_updated',
      })
    ).toEqual({ inApp: false, push: false });

    const adminUploadOnProjectMontaje = {
      department: 'project' as const,
      assigned_to: 'tech-proj-1',
      created_by: 'admin-1',
      priority: 'medium' as const,
      task_type: 'installation' as const,
    };

    expect(
      evaluateUserNotificationDelivery({
        recipient: coordProj,
        actorId: 'admin-1',
        task: adminUploadOnProjectMontaje,
        eventType: 'task_updated',
      })
    ).toEqual({ inApp: true, push: true });

    expect(
      evaluateUserNotificationDelivery({
        recipient: coordTech,
        actorId: 'admin-1',
        task: adminUploadOnProjectMontaje,
        eventType: 'task_updated',
      })
    ).toEqual({ inApp: false, push: false });
  });

  it('notifica envíos de consumibles a todos los usuarios activos de Tech + Admin excepto al actor', () => {
    const admin = {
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
      notification_preferences: buildDefaultNotificationPreferencesForRole('coordinator', 'tech'),
    };
    const techTech = {
      id: 'tech-tech',
      role: 'technician' as const,
      department: 'tech' as const,
      is_active: true,
      notification_level: 'assigned_or_created' as const,
      notification_preferences: buildDefaultNotificationPreferencesForRole('technician', 'tech'),
    };
    const coordProj = {
      id: 'coord-proj',
      role: 'coordinator' as const,
      department: 'project' as const,
      is_active: true,
      notification_level: 'all' as const,
      notification_preferences: buildDefaultNotificationPreferencesForRole('coordinator', 'project'),
    };
    const techProj = {
      id: 'tech-proj',
      role: 'technician' as const,
      department: 'project' as const,
      is_active: true,
      notification_level: 'assigned_or_created' as const,
      notification_preferences: buildDefaultNotificationPreferencesForRole('technician', 'project'),
    };

    // Cuando un técnico Tech registra un envío, lo reciben Admin, Coord Tech y demás Técnicos Tech (nunca él mismo ni Project)
    expect(
      evaluateConsumableShipmentNotificationDelivery({
        recipient: admin,
        actorId: techTech.id,
      })
    ).toEqual({ inApp: true, push: true });
    expect(
      evaluateConsumableShipmentNotificationDelivery({
        recipient: coordTech,
        actorId: techTech.id,
      })
    ).toEqual({ inApp: true, push: true });
    expect(
      evaluateConsumableShipmentNotificationDelivery({
        recipient: { ...techTech, id: 'tech-tech-2' },
        actorId: techTech.id,
      })
    ).toEqual({ inApp: true, push: true });
    expect(
      evaluateConsumableShipmentNotificationDelivery({
        recipient: techTech,
        actorId: techTech.id,
      })
    ).toEqual({ inApp: false, push: false });
    expect(
      evaluateConsumableShipmentNotificationDelivery({
        recipient: coordProj,
        actorId: techTech.id,
      })
    ).toEqual({ inApp: false, push: false });
    expect(
      evaluateConsumableShipmentNotificationDelivery({
        recipient: techProj,
        actorId: techTech.id,
      })
    ).toEqual({ inApp: false, push: false });

    // Respeta pausa Push (No molestar) e inactivos
    const snoozedTech = {
      ...techTech,
      id: 'tech-snoozed',
      notification_preferences: {
        ...techTech.notification_preferences,
        push_snoozed_until: '2099-01-01T12:00:00.000Z',
      },
    };
    expect(
      evaluateConsumableShipmentNotificationDelivery({
        recipient: snoozedTech,
        actorId: techTech.id,
        now: new Date('2026-12-18T12:00:00.000Z'),
      })
    ).toEqual({ inApp: true, push: false });
    expect(
      evaluateConsumableShipmentNotificationDelivery({
        recipient: { ...coordTech, is_active: false },
        actorId: techTech.id,
      })
    ).toEqual({ inApp: false, push: false });
  });
});
