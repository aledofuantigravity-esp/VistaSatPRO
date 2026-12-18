import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuthenticatedApiProfile, type AuthenticatedApiProfile } from '@/lib/api-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/admin';
import { captureMonitoringError } from '@/lib/monitoring';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';
import { logSecurityEvent } from '@/lib/security-audit-server';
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
  entityType: z.enum(['task', 'customer', 'equipment', 'shipment', 'part', 'user', 'attachment', 'note']),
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
    let callerProfile: AuthenticatedApiProfile | null = null;
    let callerIp: string | null = null;
    let callerUserAgent: string | null = null;

    if (!authorizedBySecret) {
      const auth = await requireAuthenticatedApiProfile(request, {
        allowedRoles: ['admin'],
      });
      if (!auth.ok) return auth.response;

      const rl = await checkRateLimit(
        `admin_trash_purge:${auth.user.id}:${auth.ip}`,
        15,
        60_000
      );
      if (!rl.allowed) return rateLimitExceededResponse(rl);

      callerUserId = auth.user.id;
      callerProfile = auth.profile;
      callerIp = auth.ip;
      callerUserAgent = auth.userAgent;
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
      await logSecurityEvent(supabaseAdmin, {
        eventType: 'trash_purged',
        actor: callerProfile,
        targetType: parsed.data.entityType,
        targetId: parsed.data.id,
        summary: `Elemento purgado definitivamente de papelera (${parsed.data.entityType}) · ${formatBytesEs(res.freedBytes)}`,
        metadata: { mode: 'single', entityType: parsed.data.entityType, freedBytes: res.freedBytes },
        ipAddress: callerIp,
        userAgent: callerUserAgent,
      });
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

    await logSecurityEvent(supabaseAdmin, {
      eventType: 'trash_purged',
      actor: callerProfile ?? { id: null, full_name: 'Sistema (Cron)', role: 'system' },
      targetType: 'trash',
      summary: `Purga automática/manual de papelera caducada (${department}): ${result.purgedCount} elemento(s) · ${formatBytesEs(result.freedBytes)}`,
      metadata: { mode: 'expired', department, purgedCount: result.purgedCount, freedBytes: result.freedBytes },
      ipAddress: callerIp,
      userAgent: callerUserAgent,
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
