import { NextResponse } from 'next/server';
import { z } from 'zod';
import { captureMonitoringError } from '@/lib/monitoring';
import { normalizeNotificationPreferences } from '@/lib/notification-preferences';
import { computeSnoozeUntilIso } from '@/lib/notification-ui';
import { checkRateLimit, getClientIp, rateLimitExceededResponse } from '@/lib/rate-limit';
import { getSupabaseAdminClient } from '@/lib/supabase/admin';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import type { NotificationLevel, NotificationPreferences, UserRole } from '@/types/database';

export const dynamic = 'force-dynamic';

const snoozeSchema = z.object({
  preset: z.enum(['1h', '4h', 'tomorrow_8am', 'off']),
});

/**
 * POST /api/notifications/snooze
 * Pausa o reanuda temporalmente las notificaciones Web Push («No molestar») del propio usuario.
 * Utiliza `supabaseAdmin` para respetar el trigger SQL 0009 sin permitir alterar otras preferencias.
 */
export async function POST(request: Request) {
  try {
    const rl = await checkRateLimit(`notif-snooze:${getClientIp(request)}`, 20, 60_000);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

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

    const rawBody = await request.json().catch(() => null);
    const parsed = snoozeSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Parámetro de pausa inválido.' },
        { status: 400 }
      );
    }

    const { data: profile, error: profErr } = await supabaseAdmin
      .from('profiles')
      .select('id, role, is_active, notification_level, notification_preferences')
      .eq('id', authUser.id)
      .single();

    if (profErr || !profile || profile.is_active === false) {
      return NextResponse.json(
        { error: 'Perfil no encontrado o inactivo.' },
        { status: 403 }
      );
    }

    const normalized = normalizeNotificationPreferences(
      profile.notification_preferences as Partial<NotificationPreferences> | null,
      (profile.role || 'technician') as UserRole,
      (profile.notification_level || 'assigned_or_created') as NotificationLevel
    );

    const nextSnoozeUntil =
      parsed.data.preset === 'off'
        ? null
        : computeSnoozeUntilIso(parsed.data.preset, new Date());

    const updatedPrefs: NotificationPreferences = {
      ...normalized,
      push_snoozed_until: nextSnoozeUntil,
    };

    const { error: updateErr } = await supabaseAdmin
      .from('profiles')
      .update({
        notification_preferences: updatedPrefs,
        updated_at: new Date().toISOString(),
      })
      .eq('id', authUser.id);

    if (updateErr) {
      throw new Error(updateErr.message);
    }

    return NextResponse.json({
      ok: true,
      pushSnoozedUntil: nextSnoozeUntil,
    });
  } catch (error) {
    captureMonitoringError(error, { route: '/api/notifications/snooze' });
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'No se pudo actualizar la pausa de notificaciones Push.',
      },
      { status: 500 }
    );
  }
}
