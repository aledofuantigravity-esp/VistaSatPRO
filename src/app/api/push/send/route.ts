import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabaseAdminClient } from '@/lib/supabase/admin';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';
import { captureMonitoringError } from '@/lib/monitoring';
import { DEPARTMENT_META, resolveDepartment } from '@/lib/departments';
import { evaluateUserNotificationDelivery } from '@/lib/notification-preferences';
import { formatActorDisplayName, truncateNotificationText } from '@/lib/task-notification-summary';
import { sendWebPushBatch } from '@/lib/web-push-sender';
import type { Department, Profile, TaskPriority, TaskType, UserRole } from '@/types/database';

const pushPayloadSchema = z.union([
  z.object({
    testSelf: z.literal(true),
  }),
  z.object({
    testSelf: z.literal(false).optional(),
    taskId: z.string().uuid(),
    type: z.enum([
      'task_created',
      'task_assigned',
      'task_updated',
      'status_changed',
      'priority_changed',
      'comment_added',
      'reassigned',
      'sla_alert',
    ]),
    title: z.string().trim().min(1).max(120),
    body: z.string().trim().min(1).max(300),
    isNewTask: z.boolean().optional(),
    previousDepartment: z.enum(['tech', 'project']).optional(),
    mentionedUserIds: z.array(z.string().uuid()).max(10).optional(),
  }),
]);

/**
 * POST /api/push/send
 * Dispara notificaciones in-app + Web Push VAPID en paralelo a destinatarios legítimos.
 * Requiere sesión JWT activa y deriva actorId exclusivamente del servidor.
 */
export async function POST(request: Request) {
  try {
    const supabaseAdmin = getSupabaseAdminClient();
    const supabaseServer = await getSupabaseServerClient();

    if (!supabaseAdmin || !supabaseServer) {
      return NextResponse.json(
        { error: 'Servicio de base de datos no configurado.' },
        { status: 503 }
      );
    }

    // 1. Autenticación obligatoria en TODAS las llamadas
    const {
      data: { user: authUser },
    } = await supabaseServer.auth.getUser();

    if (!authUser) {
      return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
    }

    // Límite por usuario autenticado (evita bloqueos por IP compartida en oficina o acciones en lote)
    const rl = await checkRateLimit(`push:user:${authUser.id}`, 60, 60_000);
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl);
    }

    const { data: callerProfile } = await supabaseAdmin
      .from('profiles')
      .select('id, full_name, role, department, is_active')
      .eq('id', authUser.id)
      .single();

    if (!callerProfile || !callerProfile.is_active) {
      return NextResponse.json({ error: 'Cuenta desactivada o sin perfil' }, { status: 403 });
    }

    const rawBody = await request.json();
    const parsed = pushPayloadSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Payload de notificación inválido' }, { status: 400 });
    }

    // 2. Modo prueba de Push hacia los dispositivos del propio usuario
    if ('testSelf' in parsed.data && parsed.data.testSelf === true) {
      const { pushCount } = await sendWebPushBatch({
        supabaseAdmin,
        userIds: [authUser.id],
        payload: {
          title: 'VistaSatPRO — Prueba Push Real',
          body: 'Las notificaciones Push en segundo plano funcionan correctamente.',
          taskId: null,
          type: 'generic',
        },
        scope: 'testSelf',
        route: '/api/push/send',
      });
      return NextResponse.json({ ok: true, pushCount });
    }

    const { taskId, type, title, body, isNewTask, previousDepartment } = parsed.data as {
      taskId: string;
      type:
        | 'task_created'
        | 'task_assigned'
        | 'task_updated'
        | 'status_changed'
        | 'priority_changed'
        | 'comment_added'
        | 'reassigned'
        | 'sla_alert';
      title: string;
      body: string;
      isNewTask?: boolean;
      previousDepartment?: Department;
      mentionedUserIds?: string[];
    };

    // Derivar actorId exclusivamente de la sesión verificada
    const actorId = authUser.id;

    const { data: task } = await supabaseAdmin
      .from('tasks')
      .select('id, code, department, assigned_to, created_by, deleted_by, status, priority, task_type')
      .eq('id', taskId)
      .single();

    if (!task) {
      return NextResponse.json({ error: 'Parte no encontrado' }, { status: 404 });
    }

    const taskDepartment = resolveDepartment((task as { department?: string | null }).department);

    // 3. Verificar autorización del actor sobre el parte (respetando departamento)
    const isCallerAdmin = callerProfile.role === 'admin';
    const isSameDepartment =
      resolveDepartment((callerProfile as { department?: string | null }).department) === taskDepartment;
    const isCoordSameDept = callerProfile.role === 'coordinator' && isSameDepartment;
    const hasTaskAccess =
      isCallerAdmin ||
      isCoordSameDept ||
      (isSameDepartment &&
        (task.assigned_to === actorId ||
          task.created_by === actorId ||
          task.deleted_by === actorId ||
          (task.assigned_to === null && task.status === 'pending')));

    if (!hasTaskAccess) {
      return NextResponse.json(
        { error: 'Sin permisos para notificar sobre este parte' },
        { status: 403 }
      );
    }

    // 4. Evaluar destinatarios en memoria según preferencias granulares y departamento
    const { data: candidateProfiles } = await supabaseAdmin
      .from('profiles')
      .select('id, role, department, is_active, notification_level, notification_preferences')
      .eq('is_active', true);

    const now = new Date();
    const typedCandidateProfiles = (candidateProfiles || []) as Array<
      Pick<
        Profile,
        'id' | 'role' | 'department' | 'is_active' | 'notification_level' | 'notification_preferences'
      >
    >;

    const validMentionSet = new Set<string>();
    if (
      type === 'comment_added' &&
      parsed.data &&
      'mentionedUserIds' in parsed.data &&
      parsed.data.mentionedUserIds &&
      parsed.data.mentionedUserIds.length > 0
    ) {
      const requested = new Set(parsed.data.mentionedUserIds);
      for (const candidate of typedCandidateProfiles) {
        if (!requested.has(candidate.id)) continue;
        if (!candidate.is_active || candidate.id === actorId) continue;
        if (candidate.notification_level === 'none') continue;
        if (
          candidate.role !== 'admin' &&
          resolveDepartment(candidate.department) !== taskDepartment
        ) {
          continue;
        }
        validMentionSet.add(candidate.id);
      }
    }

    const pushTargetUserIds: string[] = [];
    const inAppRecipientIds: string[] = [];

    for (const candidate of typedCandidateProfiles) {
      // Los usuarios mencionados reciben una alerta directa prioritaria (evitamos duplicar)
      if (validMentionSet.has(candidate.id)) continue;

      const decision = evaluateUserNotificationDelivery({
        recipient: candidate,
        actorId,
        task: {
          department: taskDepartment as Department,
          assigned_to: task.assigned_to,
          created_by: task.created_by,
          priority: (task.priority || 'medium') as TaskPriority,
          task_type: ((task as { task_type?: string }).task_type ||
            'rma_incident') as TaskType,
        },
        eventType: type,
        isNewTask,
        now,
      });

      if (decision.push) pushTargetUserIds.push(candidate.id);
      if (decision.inApp) inAppRecipientIds.push(candidate.id);
    }

    // 5. Envío paralelo de todos los Web Push en una única ronda
    const { pushCount, pushedUserIds } = await sendWebPushBatch({
      supabaseAdmin,
      userIds: pushTargetUserIds,
      payload: {
        title,
        body,
        taskId,
        type,
        priority: task.priority || 'medium',
      },
      scope: 'delivery',
      route: '/api/push/send',
    });

    // 5b. Envío directo prioritario a los usuarios mencionados con @Nombre
    let mentionPushCount = 0;
    const validMentionIds = Array.from(validMentionSet);
    const mentionTitle = truncateNotificationText(
      `Te mencionaron en ${(task as { code?: string | null }).code || 'parte'}`,
      120
    );
    let mentionPushedIds = new Set<string>();
    if (validMentionIds.length > 0) {
      const mentionPushRes = await sendWebPushBatch({
        supabaseAdmin,
        userIds: validMentionIds,
        payload: {
          title: mentionTitle,
          body,
          taskId,
          type: 'comment_added',
          isMention: true,
          priority: task.priority || 'medium',
        },
        scope: 'mention',
        route: '/api/push/send',
      });
      mentionPushCount = mentionPushRes.pushCount;
      mentionPushedIds = mentionPushRes.pushedUserIds;
    }

    // 6. Inserción en lote de notificaciones in-app (generales + menciones)
    let inAppCount = 0;
    const combinedInAppRows = [
      ...inAppRecipientIds.map((recipientId) => ({
        recipient_id: recipientId,
        actor_id: actorId,
        task_id: taskId,
        type,
        title,
        body,
        push_sent: pushedUserIds.has(recipientId),
      })),
      ...validMentionIds.map((recipientId) => ({
        recipient_id: recipientId,
        actor_id: actorId,
        task_id: taskId,
        type: 'comment_added' as const,
        title: mentionTitle,
        body,
        push_sent: mentionPushedIds.has(recipientId),
      })),
    ];

    if (combinedInAppRows.length > 0) {
      const { error: insertErr } = await supabaseAdmin
        .from('notifications')
        .insert(combinedInAppRows);
      if (!insertErr) {
        inAppCount = combinedInAppRows.length;
      } else {
        captureMonitoringError(insertErr, { route: '/api/push/send', scope: 'batch_insert' });
      }
    }

    // 7. Si un Administrador trasladó el parte entre departamentos, avisar también al Coordinador de origen
    let prevDeptPushCount = 0;
    if (
      isCallerAdmin &&
      previousDepartment &&
      previousDepartment !== taskDepartment
    ) {
      const originPushIds: string[] = [];
      const originInAppIds: string[] = [];
      const typedCandidates = typedCandidateProfiles;

      for (const candidate of typedCandidates) {
        if (candidate.role !== 'coordinator') continue;
        if (resolveDepartment(candidate.department) !== previousDepartment) continue;

        const decision = evaluateUserNotificationDelivery({
          recipient: candidate,
          actorId,
          task: {
            department: previousDepartment,
            assigned_to: null,
            created_by: null,
            priority: (task.priority || 'medium') as TaskPriority,
            task_type: ((task as { task_type?: string }).task_type ||
              'rma_incident') as TaskType,
          },
          eventType: 'task_updated',
          now,
        });

        if (decision.push) originPushIds.push(candidate.id);
        if (decision.inApp) originInAppIds.push(candidate.id);
      }

      const actorDisplay = formatActorDisplayName({
        full_name: (callerProfile as { full_name?: string | null }).full_name,
        role: callerProfile.role as UserRole,
      });
      const originLabel = DEPARTMENT_META[previousDepartment].label;
      const destLabel = DEPARTMENT_META[taskDepartment].label;
      const taskCode = (task as { code?: string | null }).code || 'parte';
      const transferTitle = truncateNotificationText(
        `Parte ${taskCode} trasladado a ${destLabel}`,
        120
      );
      const transferBody = truncateNotificationText(
        `${actorDisplay} movió el parte ${taskCode} de ${originLabel} a ${destLabel}.`,
        300
      );

      const originPushRes = await sendWebPushBatch({
        supabaseAdmin,
        userIds: originPushIds,
        payload: {
          title: transferTitle,
          body: transferBody,
          taskId: null,
          type: 'task_updated',
        },
        scope: 'transfer_origin',
        route: '/api/push/send',
      });
      prevDeptPushCount = originPushRes.pushCount;

      if (originInAppIds.length > 0) {
        const originRows = originInAppIds.map((recipientId) => ({
          recipient_id: recipientId,
          actor_id: actorId,
          task_id: null,
          type: 'task_updated',
          title: transferTitle,
          body: transferBody,
          push_sent: originPushRes.pushedUserIds.has(recipientId),
        }));
        const { error: originErr } = await supabaseAdmin
          .from('notifications')
          .insert(originRows);
        if (!originErr) {
          inAppCount += originRows.length;
        } else {
          captureMonitoringError(originErr, {
            route: '/api/push/send',
            scope: 'transfer_origin_insert',
          });
        }
      }
    }

    return NextResponse.json({
      ok: true,
      recipients: inAppCount,
      pushCount: pushCount + mentionPushCount + prevDeptPushCount,
    });
  } catch (error) {
    captureMonitoringError(error, { route: '/api/push/send' });
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Error enviando notificación' },
      { status: 500 }
    );
  }
}
