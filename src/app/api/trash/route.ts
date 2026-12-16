import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '@/lib/supabase/admin';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { captureMonitoringError } from '@/lib/monitoring';
import { checkRateLimit, getClientIp, rateLimitExceededResponse } from '@/lib/rate-limit';
import { listUnifiedTrashForViewer } from '@/lib/trash-purge-server';
import type { AdminDepartmentScope, Department, UserRole } from '@/types/database';

export const dynamic = 'force-dynamic';

/**
 * GET /api/trash?scope=all|tech|project
 * Devuelve los elementos de la Papelera General filtrados estrictamente según rol:
 * - Admin: global (o acotado por ?scope=tech|project).
 * - Coordinador: solo su departamento (sin usuarios eliminados).
 * - Técnico: únicamente los elementos eliminados por él mismo (`deleted_by = auth.uid()`).
 */
export async function GET(request: Request) {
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
      `unified-trash-get:${user.id}:${getClientIp(request)}`,
      30,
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

    const { searchParams } = new URL(request.url);
    const scopeParam = searchParams.get('scope');
    const adminScope: AdminDepartmentScope =
      profile.role === 'admin' && (scopeParam === 'tech' || scopeParam === 'project')
        ? scopeParam
        : 'all';

    const result = await listUnifiedTrashForViewer(
      supabaseAdmin,
      {
        id: profile.id,
        role: profile.role as UserRole,
        department: (profile.department as Department | null) ?? null,
      },
      { adminScope }
    );

    return NextResponse.json({
      items: result.items,
      countsByType: result.countsByType,
      expiredCount: result.expiredCount,
      total: result.items.length,
      migrationPending: result.migrationPending,
    });
  } catch (error) {
    captureMonitoringError(error, { route: '/api/trash:GET' });
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : 'Error al consultar la papelera general.',
      },
      { status: 500 }
    );
  }
}
