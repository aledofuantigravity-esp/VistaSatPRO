import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '@/lib/supabase/admin';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { captureMonitoringError } from '@/lib/monitoring';
import { checkRateLimit, getClientIp, rateLimitExceededResponse } from '@/lib/rate-limit';
import { timingSafeEqualSecret } from '@/lib/server-security';
import { formatBytesEs } from '@/lib/storage-monitor';
import { TRASH_RETENTION_DAYS } from '@/lib/trash-purge';
import { purgeExpiredTrashedTasks } from '@/lib/trash-purge-server';
import type { Department } from '@/types/database';

export const dynamic = 'force-dynamic';

/**
 * POST /api/admin/trash/purge
 * Purga definitivamente los partes que llevan más de 30 días en la papelera (`deleted_at`),
 * eliminando previamente sus adjuntos y firmas de Storage y ejecutando el RPC `purge_trashed_tasks`.
 * Acepta secreto cron (`CRON_SECRET` / `INTERNAL_WEBHOOK_SECRET`) o sesión activa de `admin`.
 */
export async function POST(request: Request) {
  try {
    const expectedSecret = process.env.CRON_SECRET || process.env.INTERNAL_WEBHOOK_SECRET;
    const providedSecret =
      request.headers.get('x-webhook-secret') ||
      request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ||
      '';

    const authorizedBySecret =
      Boolean(expectedSecret) &&
      Boolean(providedSecret) &&
      timingSafeEqualSecret(providedSecret, expectedSecret as string);

    if (!authorizedBySecret) {
      if (!isSupabaseConfigured()) {
        return NextResponse.json(
          { error: 'Servicio de autenticación no configurado.' },
          { status: 503 }
        );
      }

      const supabase = await getSupabaseServerClient();
      if (!supabase) {
        return NextResponse.json(
          { error: 'Servicio de autenticación no disponible.' },
          { status: 503 }
        );
      }
      const {
        data: { user },
        error: authErr,
      } = await supabase.auth.getUser();

      if (authErr || !user) {
        return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
      }

      const rl = await checkRateLimit(
        `admin_trash_purge:${user.id}:${getClientIp(request)}`,
        10,
        60_000
      );
      if (!rl.allowed) return rateLimitExceededResponse(rl);

      const { data: profile, error: profErr } = await supabase
        .from('profiles')
        .select('role, is_active')
        .eq('id', user.id)
        .single();

      if (profErr || !profile || profile.is_active === false || profile.role !== 'admin') {
        return NextResponse.json(
          { error: 'Solo los administradores pueden ejecutar la purga de la papelera.' },
          { status: 403 }
        );
      }
    }

    const supabaseAdmin = getSupabaseAdminClient();
    if (!supabaseAdmin) {
      return NextResponse.json(
        { error: 'Cliente administrativo de base de datos no configurado.' },
        { status: 503 }
      );
    }

    let department: Department | 'all' = 'all';
    try {
      const body = (await request.json()) as { department?: unknown } | null;
      if (body?.department === 'tech' || body?.department === 'project') {
        department = body.department;
      }
    } catch {
      // Cuerpo vacío o no JSON: usar 'all' por defecto
    }

    const result = await purgeExpiredTrashedTasks(supabaseAdmin, {
      retentionDays: TRASH_RETENTION_DAYS,
      department,
    });

    return NextResponse.json({
      ok: true,
      ...result,
      freedFormatted: formatBytesEs(result.freedBytes),
    });
  } catch (error) {
    captureMonitoringError(error, { route: '/api/admin/trash/purge' });
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : 'Error al purgar partes vencidos de la papelera.',
      },
      { status: 500 }
    );
  }
}
