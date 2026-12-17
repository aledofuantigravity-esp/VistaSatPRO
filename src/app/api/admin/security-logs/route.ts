import { NextResponse } from 'next/server';
import { requireAuthenticatedApiProfile } from '@/lib/api-auth';
import { captureMonitoringError } from '@/lib/monitoring';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/security-logs
 * Exclusivo para Administradores activos: consulta los últimos 150 eventos del registro
 * inmutable `security_audit_logs` con filtros opcionales `eventType`, `severity` y `q`.
 */
export async function GET(request: Request) {
  try {
    const auth = await requireAuthenticatedApiProfile(request, {
      allowedRoles: ['admin'],
    });
    if (!auth.ok) return auth.response;

    const rl = await checkRateLimit(`sec-logs-get:${auth.user.id}:${auth.ip}`, 30, 60_000);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const { searchParams } = new URL(request.url);
    const eventType = searchParams.get('eventType')?.trim() || '';
    const severity = searchParams.get('severity')?.trim() || '';
    const queryText = searchParams.get('q')?.trim().toLowerCase() || '';

    let query = auth.supabaseAdmin
      .from('security_audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(150);

    if (eventType && eventType !== 'all') {
      query = query.eq('event_type', eventType);
    }
    if (severity === 'info' || severity === 'warning' || severity === 'critical') {
      query = query.eq('severity', severity);
    }

    const { data, error } = await query;

    if (error) {
      if (error.code === '42P01' || error.code === 'PGRST205') {
        return NextResponse.json({
          logs: [],
          migrationPending: true,
        });
      }
      throw new Error(error.message);
    }

    let rows = (data || []) as Array<{
      id: string;
      created_at: string;
      event_type: string;
      severity: 'info' | 'warning' | 'critical';
      actor_id: string | null;
      actor_name: string | null;
      actor_email: string | null;
      actor_role: string | null;
      target_type: string | null;
      target_id: string | null;
      summary: string;
      metadata: Record<string, unknown> | null;
      ip_address: string | null;
      user_agent: string | null;
    }>;

    if (queryText) {
      rows = rows.filter((r) => {
        const haystack = [
          r.summary,
          r.actor_name,
          r.actor_email,
          r.ip_address,
          r.user_agent,
          r.event_type,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return haystack.includes(queryText);
      });
    }

    return NextResponse.json({
      logs: rows,
      migrationPending: false,
    });
  } catch (error) {
    captureMonitoringError(error, { route: 'GET /api/admin/security-logs' });
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'No se pudo consultar el registro de seguridad.',
      },
      { status: 500 }
    );
  }
}
