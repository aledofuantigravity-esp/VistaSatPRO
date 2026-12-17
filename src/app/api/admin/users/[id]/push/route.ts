import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuthenticatedApiProfile } from '@/lib/api-auth';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';
import { captureMonitoringError } from '@/lib/monitoring';
import { canManageTargetUser } from '@/lib/departments';
import { sendWebPushBatch } from '@/lib/web-push-sender';
import type { Department, UserRole } from '@/types/database';

async function requireTeamManagerSession(request: Request, targetId?: string) {
  const auth = await requireAuthenticatedApiProfile(request, {
    allowedRoles: ['admin', 'coordinator'],
  });
  if (!auth.ok) {
    return { error: auth.response };
  }

  const { supabaseAdmin, profile: callerProfile } = auth;

  if (targetId && callerProfile.role === 'coordinator') {
    const { data: targetProf } = await supabaseAdmin
      .from('profiles')
      .select('role, department')
      .eq('id', targetId)
      .single();
    if (
      !targetProf ||
      !canManageTargetUser(
        {
          role: callerProfile.role as UserRole,
          department: (callerProfile.department as Department | null) ?? null,
        },
        {
          role: targetProf.role as UserRole,
          department: (targetProf.department as Department | null) ?? null,
        }
      )
    ) {
      return {
        error: NextResponse.json(
          { error: 'Solo puedes gestionar dispositivos de usuarios no-admin de tu departamento.' },
          { status: 403 }
        ),
      };
    }
  }

  return { supabaseAdmin, auth };
}

/**
 * GET /api/admin/users/[id]/push
 * Lista las suscripciones Push activas del usuario indicado.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: targetId } = await params;
    const session = await requireTeamManagerSession(request, targetId);
    if ('error' in session && session.error) return session.error;

    const rl = await checkRateLimit(`admin-push-get:${session.auth.user.id}:${session.auth.ip}`, 30, 60_000);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { data, error } = await session.supabaseAdmin
      .from('push_subscriptions')
      .select('id, user_id, device_label, user_agent, is_active, created_at, last_used_at')
      .eq('user_id', targetId)
      .eq('is_active', true)
      .order('created_at', { ascending: false });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return NextResponse.json({ subscriptions: data || [] });
  } catch (error) {
    captureMonitoringError(error, { route: 'GET /api/admin/users/[id]/push' });
    return NextResponse.json({ error: 'Error consultando dispositivos' }, { status: 500 });
  }
}

/**
 * POST /api/admin/users/[id]/push
 * Envía un Push de prueba real a los dispositivos activos del usuario.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: targetId } = await params;
    const session = await requireTeamManagerSession(request, targetId);
    if ('error' in session && session.error) return session.error;

    const rl = await checkRateLimit(`admin-push-post:${session.auth.user.id}:${session.auth.ip}`, 10, 60_000);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { pushCount } = await sendWebPushBatch({
      supabaseAdmin: session.supabaseAdmin,
      userIds: [targetId],
      payload: {
        title: 'VistaSatPRO — Prueba de Administrador',
        body: 'Tu dispositivo está recibiendo correctamente notificaciones Push del equipo.',
        taskId: null,
        type: 'generic',
      },
      scope: 'admin_test_user',
      route: 'POST /api/admin/users/[id]/push',
    });

    return NextResponse.json({ ok: true, sent: pushCount });
  } catch (error) {
    captureMonitoringError(error, { route: 'POST /api/admin/users/[id]/push' });
    return NextResponse.json({ error: 'Error enviando Push de prueba' }, { status: 500 });
  }
}

const deleteSchema = z.object({
  subId: z.string().uuid('Identificador de dispositivo inválido'),
});

/**
 * DELETE /api/admin/users/[id]/push
 * Desactiva una suscripción Push concreta del usuario.
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: targetId } = await params;
    const session = await requireTeamManagerSession(request, targetId);
    if ('error' in session && session.error) return session.error;

    const rl = await checkRateLimit(`admin-push-del:${session.auth.user.id}:${session.auth.ip}`, 20, 60_000);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const raw = await request.json();
    const parsed = deleteSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Suscripción inválida' }, { status: 400 });
    }

    const { error } = await session.supabaseAdmin
      .from('push_subscriptions')
      .update({ is_active: false })
      .eq('id', parsed.data.subId)
      .eq('user_id', targetId);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    captureMonitoringError(error, { route: 'DELETE /api/admin/users/[id]/push' });
    return NextResponse.json({ error: 'Error revocando dispositivo' }, { status: 500 });
  }
}
