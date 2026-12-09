import { NextResponse } from 'next/server';
import { z } from 'zod';
import { resolveDepartment } from '@/lib/departments';
import { captureMonitoringError } from '@/lib/monitoring';
import { buildMorningDigestForRecipient, getMadridDateKey } from '@/lib/morning-digest';
import { evaluateMorningDigestDelivery } from '@/lib/notification-preferences';
import { checkRateLimit, getClientIp, rateLimitExceededResponse } from '@/lib/rate-limit';
import { timingSafeEqualSecret } from '@/lib/server-security';
import { getSupabaseAdminClient } from '@/lib/supabase/admin';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { sendWebPushBatch } from '@/lib/web-push-sender';
import type { Profile, Task } from '@/types/database';

export const dynamic = 'force-dynamic';

const manualDigestSchema = z.object({
  sendSelf: z.boolean().optional(),
  previewOnly: z.boolean().optional(),
});

const DIGEST_TASK_SELECT =
  'id, code, department, task_type, status, priority, assigned_to, created_by, deleted_at, due_date, scheduled_date, scheduled_time, scheduled_dates, suggested_dates, customer:customers(name), assignee:profiles!tasks_assigned_to_fkey(full_name)';

type DigestCandidateProfile = Pick<
  Profile,
  | 'id'
  | 'role'
  | 'department'
  | 'is_active'
  | 'notification_level'
  | 'notification_preferences'
>;

function getMadridDayStartIso(now: Date): string {
  const dateKey = getMadridDateKey(now);
  // Inicio amplio del día actual en UTC (-2h margen para cubrir CET/CEST limpio)
  const midnight = new Date(`${dateKey}T00:00:00.000Z`);
  midnight.setUTCHours(midnight.getUTCHours() - 2);
  return midnight.toISOString();
}

async function insertDigestNotificationsWithFallback(
  supabaseAdmin: NonNullable<ReturnType<typeof getSupabaseAdminClient>>,
  rows: Array<Record<string, unknown>>
): Promise<number> {
  if (rows.length === 0) return 0;

  const { error } = await supabaseAdmin.from('notifications').insert(rows);
  if (!error) return rows.length;

  // Fallback si la migración 0029 ('daily_digest') aún no está aplicada en Supabase
  if (error.code === '23514') {
    const fallbackRows = rows.map((r) => ({ ...r, type: 'sla_alert' }));
    const retry = await supabaseAdmin.from('notifications').insert(fallbackRows);
    if (!retry.error) return fallbackRows.length;
    captureMonitoringError(retry.error, {
      route: '/api/digest/morning',
      scope: 'batch_insert_fallback',
    });
    return 0;
  }

  captureMonitoringError(error, {
    route: '/api/digest/morning',
    scope: 'batch_insert',
  });
  return 0;
}

function isAuthorizedCronRequest(request: Request): {
  authorized: boolean;
  missingConfig: boolean;
} {
  const expectedSecret =
    process.env.CRON_SECRET || process.env.INTERNAL_WEBHOOK_SECRET;
  if (!expectedSecret) {
    return { authorized: false, missingConfig: true };
  }
  const provided =
    request.headers.get('x-webhook-secret') ||
    request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ||
    '';
  if (!provided) return { authorized: false, missingConfig: false };
  return {
    authorized: timingSafeEqualSecret(provided, expectedSecret),
    missingConfig: false,
  };
}

/**
 * Ejecución programada (08:00 h L-V) del Resumen Matutino para Admin y Coordinadores.
 */
async function runScheduledMorningDigest(request: Request) {
  try {
    const cronAuth = isAuthorizedCronRequest(request);
    if (cronAuth.missingConfig) {
      if (process.env.NODE_ENV === 'production') {
        return NextResponse.json(
          { error: 'CRON_SECRET / INTERNAL_WEBHOOK_SECRET no configurado en el servidor.' },
          { status: 503 }
        );
      }
    } else if (!cronAuth.authorized) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    }

    const supabaseAdmin = getSupabaseAdminClient();
    if (!supabaseAdmin) {
      return NextResponse.json(
        { error: 'Servicio de base de datos no configurado.' },
        { status: 503 }
      );
    }

    const now = new Date();

    const [{ data: activeTasks, error: tasksErr }, { data: activeProfiles }] =
      await Promise.all([
        supabaseAdmin
          .from('tasks')
          .select(DIGEST_TASK_SELECT)
          .is('deleted_at', null)
          .not('status', 'in', '("completed","cancelled")'),
        supabaseAdmin
          .from('profiles')
          .select(
            'id, role, department, is_active, notification_level, notification_preferences'
          )
          .eq('is_active', true),
      ]);

    if (tasksErr) throw new Error(tasksErr.message);

    const typedTasks = (activeTasks || []) as unknown as Task[];
    const typedProfiles = (activeProfiles || []) as DigestCandidateProfile[];
    const managers = typedProfiles.filter(
      (p) => p.role === 'admin' || p.role === 'coordinator'
    );

    if (managers.length === 0) {
      return NextResponse.json({ ok: true, checked: typedTasks.length, notified: 0, pushCount: 0 });
    }

    // Antiduplicado diario: omitir si ya se envió hoy un Resumen Matutino a ese destinatario
    const { data: sentTodayRows } = await supabaseAdmin
      .from('notifications')
      .select('recipient_id')
      .gte('created_at', getMadridDayStartIso(now))
      .ilike('title', 'Resumen Matutino%');

    const sentTodaySet = new Set(
      (sentTodayRows || []).map((r) => String(r.recipient_id))
    );

    let pushCount = 0;
    const inAppBatch: Array<Record<string, unknown>> = [];

    for (const manager of managers) {
      if (sentTodaySet.has(manager.id)) continue;

      const decision = evaluateMorningDigestDelivery({ recipient: manager, now });
      if (!decision.inApp && !decision.push) continue;

      const summary = buildMorningDigestForRecipient(typedTasks, manager, now);

      let pushSentForManager = false;
      if (decision.push) {
        const pushRes = await sendWebPushBatch({
          supabaseAdmin,
          userIds: [manager.id],
          payload: {
            title: summary.title,
            body: summary.body,
            taskId: null,
            type: 'daily_digest',
            url: summary.targetUrl,
          },
          scope: 'morning_digest',
          route: '/api/digest/morning',
        });
        pushCount += pushRes.pushCount;
        pushSentForManager = pushRes.pushedUserIds.has(manager.id);
      }

      if (decision.inApp) {
        const fallbackActor =
          typedProfiles.find((p) => p.id !== manager.id)?.id || null;
        if (fallbackActor) {
          inAppBatch.push({
            recipient_id: manager.id,
            actor_id: fallbackActor,
            task_id: null,
            type: 'daily_digest',
            title: summary.title,
            body: summary.body,
            push_sent: pushSentForManager,
          });
        }
      }
    }

    const notified = await insertDigestNotificationsWithFallback(
      supabaseAdmin,
      inAppBatch
    );

    return NextResponse.json({
      ok: true,
      dateKey: getMadridDateKey(now),
      checked: typedTasks.length,
      managersEvaluated: managers.length,
      notified,
      pushCount,
    });
  } catch (error) {
    captureMonitoringError(error, { route: '/api/digest/morning' });
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Error ejecutando el resumen matutino',
      },
      { status: 500 }
    );
  }
}

export async function GET(request: Request) {
  return runScheduledMorningDigest(request);
}

/**
 * POST /api/digest/morning
 * - Con header de Cron: dispara el resumen diario programado.
 * - Con sesión JWT de Admin o Coordinador ({ sendSelf: true } o { previewOnly: true }):
 *   genera su resumen real al instante y opcionalmente se lo envía a su campana + Push.
 */
export async function POST(request: Request) {
  const cronAuth = isAuthorizedCronRequest(request);
  if (cronAuth.authorized) {
    return runScheduledMorningDigest(request);
  }

  try {
    const rl = await checkRateLimit(`digest-self:${getClientIp(request)}`, 10, 60_000);
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl);
    }

    const supabaseServer = await getSupabaseServerClient();
    const supabaseAdmin = getSupabaseAdminClient();
    if (!supabaseServer || !supabaseAdmin) {
      return NextResponse.json(
        { error: 'Servicio de base de datos no configurado.' },
        { status: 503 }
      );
    }

    const {
      data: { user: authUser },
    } = await supabaseServer.auth.getUser();
    if (!authUser) {
      return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
    }

    const { data: callerProfile } = await supabaseAdmin
      .from('profiles')
      .select('id, role, department, is_active')
      .eq('id', authUser.id)
      .single();

    if (
      !callerProfile ||
      !callerProfile.is_active ||
      (callerProfile.role !== 'admin' && callerProfile.role !== 'coordinator')
    ) {
      return NextResponse.json(
        { error: 'Solo Administradores y Coordinadores pueden solicitar el Resumen Matutino.' },
        { status: 403 }
      );
    }

    const rawBody = await request.json().catch(() => ({}));
    const parsed = manualDigestSchema.safeParse(rawBody);
    const bodyOpts = parsed.success ? parsed.data : { sendSelf: true };

    const [{ data: activeTasks, error: tasksErr }, { data: otherProfiles }] =
      await Promise.all([
        supabaseAdmin
          .from('tasks')
          .select(DIGEST_TASK_SELECT)
          .is('deleted_at', null)
          .not('status', 'in', '("completed","cancelled")'),
        supabaseAdmin
          .from('profiles')
          .select('id')
          .eq('is_active', true)
          .neq('id', authUser.id)
          .limit(1),
      ]);

    if (tasksErr) throw new Error(tasksErr.message);

    const now = new Date();
    const typedTasks = (activeTasks || []) as unknown as Task[];
    const recipient = {
      role: callerProfile.role as Profile['role'],
      department:
        callerProfile.role === 'admin'
          ? null
          : resolveDepartment(callerProfile.department),
    };
    const summary = buildMorningDigestForRecipient(typedTasks, recipient, now);

    if (bodyOpts.previewOnly) {
      return NextResponse.json({ ok: true, summary });
    }

    const pushRes = await sendWebPushBatch({
      supabaseAdmin,
      userIds: [authUser.id],
      payload: {
        title: summary.title,
        body: summary.body,
        taskId: null,
        type: 'daily_digest',
        url: summary.targetUrl,
      },
      scope: 'morning_digest_manual',
      route: '/api/digest/morning',
    });

    const fallbackActorId = otherProfiles?.[0]?.id;
    let inAppSent = 0;
    if (fallbackActorId) {
      inAppSent = await insertDigestNotificationsWithFallback(supabaseAdmin, [
        {
          recipient_id: authUser.id,
          actor_id: fallbackActorId,
          task_id: null,
          type: 'daily_digest',
          title: summary.title,
          body: summary.body,
          push_sent: pushRes.pushedUserIds.has(authUser.id),
        },
      ]);
    }

    return NextResponse.json({
      ok: true,
      summary,
      pushCount: pushRes.pushCount,
      inAppSent,
    });
  } catch (error) {
    captureMonitoringError(error, { route: '/api/digest/morning', scope: 'manual' });
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'No se pudo generar el resumen matutino',
      },
      { status: 500 }
    );
  }
}
