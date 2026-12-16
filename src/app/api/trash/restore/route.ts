import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabaseAdminClient } from '@/lib/supabase/admin';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { captureMonitoringError } from '@/lib/monitoring';
import { checkRateLimit, getClientIp, rateLimitExceededResponse } from '@/lib/rate-limit';
import { restoreUnifiedTrashItem, TrashServiceError } from '@/lib/trash-purge-server';
import type { Department, UserRole } from '@/types/database';

export const dynamic = 'force-dynamic';

const restoreSchema = z.object({
  entityType: z.enum(['task', 'customer', 'equipment', 'part', 'user', 'attachment', 'note']),
  id: z.string().uuid('Identificador de elemento inválido'),
});

/**
 * POST /api/trash/restore
 * Restaura cualquier entidad desde la Papelera General respetando el alcance por rol
 * y comprobando integridad (p. ej. duplicados de S/N o parte padre en papelera).
 */
export async function POST(request: Request) {
  try {
    if (!isSupabaseConfigured()) {
      return NextResponse.json(
        { error: 'Servicio de autenticación no configurado.' },
        { status: 503 }
      );
    }

    const supabase = await getSupabaseServerClient();
    const supabaseAdmin = getSupabaseAdminClient();
    if (!supabase || !supabaseAdmin) {
      return NextResponse.json(
        { error: 'Servicio de base de datos no disponible.' },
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
      `unified-trash-restore:${user.id}:${getClientIp(request)}`,
      20,
      60_000
    );
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { data: profile, error: profErr } = await supabaseAdmin
      .from('profiles')
      .select('id, role, department, is_active')
      .eq('id', user.id)
      .single();

    if (profErr || !profile || profile.is_active === false) {
      return NextResponse.json({ error: 'Usuario inactivo o sin perfil válido.' }, { status: 403 });
    }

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
        role: profile.role as UserRole,
        department: (profile.department as Department | null) ?? null,
      },
      entityType,
      id
    );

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
