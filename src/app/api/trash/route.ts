import { NextResponse } from 'next/server';
import { requireAuthenticatedApiProfile } from '@/lib/api-auth';
import { captureMonitoringError } from '@/lib/monitoring';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';
import { listUnifiedTrashForViewer } from '@/lib/trash-purge-server';
import type { AdminDepartmentScope } from '@/types/database';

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
    const auth = await requireAuthenticatedApiProfile(request);
    if (!auth.ok) return auth.response;

    const rl = await checkRateLimit(
      `unified-trash-get:${auth.user.id}:${auth.ip}`,
      30,
      60_000
    );
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { profile, supabaseAdmin } = auth;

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
        role: profile.role,
        department: profile.department,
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
