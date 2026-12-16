import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabaseAdminClient } from '@/lib/supabase/admin';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { captureMonitoringError } from '@/lib/monitoring';
import { checkRateLimit, getClientIp, rateLimitExceededResponse } from '@/lib/rate-limit';
import { timingSafeEqualSecret } from '@/lib/server-security';
import { formatBytesEs } from '@/lib/storage-monitor';
import { TRASH_RETENTION_DAYS } from '@/lib/trash-purge';
import {
  purgeAllExpiredTrash,
  purgeSingleTrashedEntity,
  TrashServiceError,
} from '@/lib/trash-purge-server';
import type { Department } from '@/types/database';

export const dynamic = 'force-dynamic';

const singlePurgeSchema = z.object({
  mode: z.literal('single'),
  entityType: z.enum(['task', 'customer', 'equipment', 'part', 'user', 'attachment', 'note']),
  id: z.string().uuid('Identificador inválido'),
});

/**
 * POST /api/admin/trash/purge
 * Modos:
 * 1) Por defecto (o `{ department }`): purga definitivamente todos los elementos de la Papelera General
 *    que superan 30 días naturales (partes + Storage, adjuntos, notas, parque, productos, clientes y usuarios).
 * 2) `{ mode: 'single', entityType, id }` (solo Admin autenticado): purga inmediatamente un único registro.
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

    let callerUserId: string | null = null;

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

      callerUserId = user.id;

      const rl = await checkRateLimit(
        `admin_trash_purge:${user.id}:${getClientIp(request)}`,
        15,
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

    let rawBody: unknown = null;
    try {
      rawBody = await request.json();
    } catch {
      rawBody = null;
    }

    if (
      rawBody &&
      typeof rawBody === 'object' &&
      (rawBody as { mode?: unknown }).mode === 'single'
    ) {
      if (!callerUserId) {
        return NextResponse.json(
          { error: 'La purga individual requiere sesión de Administrador.' },
          { status: 403 }
        );
      }
      const parsed = singlePurgeSchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || 'Parámetros de purga individual inválidos.' },
          { status: 400 }
        );
      }

      const res = await purgeSingleTrashedEntity(
        supabaseAdmin,
        callerUserId,
        parsed.data.entityType,
        parsed.data.id
      );
      return NextResponse.json({
        ok: true,
        mode: 'single',
        ...res,
        freedFormatted: formatBytesEs(res.freedBytes),
      });
    }

    let department: Department | 'all' = 'all';
    const maybeDept = (rawBody as { department?: unknown } | null)?.department;
    if (maybeDept === 'tech' || maybeDept === 'project') {
      department = maybeDept;
    }

    const result = await purgeAllExpiredTrash(supabaseAdmin, {
      retentionDays: TRASH_RETENTION_DAYS,
      department,
      actorId: callerUserId,
    });

    return NextResponse.json({
      ok: true,
      mode: 'expired',
      ...result,
      freedFormatted: formatBytesEs(result.freedBytes),
    });
  } catch (error) {
    if (error instanceof TrashServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    captureMonitoringError(error, { route: '/api/admin/trash/purge' });
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : 'Error al purgar elementos de la papelera.',
      },
      { status: 500 }
    );
  }
}
