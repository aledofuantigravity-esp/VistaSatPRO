import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuthenticatedApiProfile } from '@/lib/api-auth';
import { captureMonitoringError } from '@/lib/monitoring';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';
import { logSecurityEvent } from '@/lib/security-audit-server';
import { restoreUnifiedTrashItem, TrashServiceError } from '@/lib/trash-purge-server';

export const dynamic = 'force-dynamic';

const restoreSchema = z.object({
  entityType: z.enum(['task', 'customer', 'equipment', 'shipment', 'part', 'user', 'attachment', 'note']),
  id: z.string().uuid('Identificador de elemento inválido'),
});

/**
 * POST /api/trash/restore
 * Restaura cualquier entidad desde la Papelera General respetando el alcance por rol
 * y comprobando integridad (p. ej. duplicados de S/N o parte padre en papelera).
 */
export async function POST(request: Request) {
  try {
    const auth = await requireAuthenticatedApiProfile(request);
    if (!auth.ok) return auth.response;

    const rl = await checkRateLimit(
      `unified-trash-restore:${auth.user.id}:${auth.ip}`,
      20,
      60_000
    );
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { profile, supabaseAdmin } = auth;

    const body = await request.json().catch(() => null);
    const parsed = restoreSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Parámetros de restauración inválidos.' },
        { status: 400 }
      );
    }

    const { entityType, id } = parsed.data;
    const { label } = await restoreUnifiedTrashItem(
      supabaseAdmin,
      {
        id: profile.id,
        role: profile.role,
        department: profile.department,
      },
      entityType,
      id
    );

    await logSecurityEvent(supabaseAdmin, {
      eventType: 'trash_restored',
      actor: profile,
      targetType: entityType,
      targetId: id,
      summary: `Restaurado desde papelera (${entityType}): ${label}`,
      metadata: { entityType, label },
      ipAddress: auth.ip,
      userAgent: auth.userAgent,
    });

    return NextResponse.json({
      ok: true,
      entityType,
      id,
      label,
    });
  } catch (error) {
    if (error instanceof TrashServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    captureMonitoringError(error, { route: '/api/trash/restore:POST' });
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : 'Error al restaurar el elemento de la papelera.',
      },
      { status: 500 }
    );
  }
}
