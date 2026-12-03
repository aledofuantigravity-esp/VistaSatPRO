import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabaseAdminClient } from '@/lib/supabase/admin';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { checkRateLimit, getClientIp, rateLimitExceededResponse } from '@/lib/rate-limit';
import { captureMonitoringError } from '@/lib/monitoring';
import { canManageTargetUser } from '@/lib/departments';
import { sendWebPushBatch } from '@/lib/web-push-sender';
import type { Department, UserRole } from '@/types/database';

async function requireTeamManagerSession(targetId?: string) {
  const supabaseServer = await getSupabaseServerClient();
  const supabaseAdmin = getSupabaseAdminClient();
  if (!supabaseServer || !supabaseAdmin) {
    return {
      error: NextResponse.json(
        { error: 'Supabase Admin no configurado en el servidor' },
        { status: 503 }
      ),
    };
  }

  const {
    data: { user },
  } = await supabaseServer.auth.getUser();
  if (!user) {
    return { error: NextResponse.json({ error: 'No autenticado' }, { status: 401 }) };
  }

  const { data: callerProfile } = await supabaseAdmin
    .from('profiles')
    .select('role, department, is_active')
    .eq('id', user.id)
    .single();

  const allowedRole =
    callerProfile?.is_active &&
    (callerProfile.role === 'admin' || callerProfile.role === 'coordinator');

  if (!callerProfile || !allowedRole) {
    return {
      error: NextResponse.json(
        { error: 'Solo un Administrador o Coordinador activo puede gestionar dispositivos Push.' },
        { status: 403 }
      ),
    };
  }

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

  return { supabaseAdmin };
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
    const rl = await checkRateLimit(`admin-push-get:${getClientIp(request)}`, 30, 60_000);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { id: targetId } = await params;
    const auth = await requireTeamManagerSession(targetId);
    if ('error' in auth && auth.error) return auth.error;

    const { data, error } = await auth.supabaseAdmin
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
    const rl = await checkRateLimit(`admin-push-post:${getClientIp(request)}`, 10, 60_000);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { id: targetId } = await params;
    const auth = await requireTeamManagerSession(targetId);
    if ('error' in auth && auth.error) return auth.error;

    const { pushCount } = await sendWebPushBatch({
      supabaseAdmin: auth.supabaseAdmin,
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
    const rl = await checkRateLimit(`admin-push-del:${getClientIp(request)}`, 20, 60_000);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { id: targetId } = await params;
    const auth = await requireTeamManagerSession(targetId);
    if ('error' in auth && auth.error) return auth.error;

    const raw = await request.json();
    const parsed = deleteSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Suscripción inválida' }, { status: 400 });
    }

    const { error } = await auth.supabaseAdmin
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
