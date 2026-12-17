import { NextResponse } from 'next/server';
import { requireAuthenticatedApiProfile } from '@/lib/api-auth';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';

/**
 * POST /api/presence
 * Actualiza el estado en línea y última conexión (`is_online`, `last_seen_at`)
 * del usuario autenticado. Soporta navigator.sendBeacon al cerrar la pestaña.
 */
export async function POST(request: Request) {
  try {
    const auth = await requireAuthenticatedApiProfile(request);
    if (!auth.ok) return auth.response;

    const rl = await checkRateLimit(`presence:${auth.user.id}:${auth.ip}`, 60, 60_000);
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl);
    }

    let isOnline = true;
    try {
      const body = (await request.json()) as { is_online?: boolean };
      if (typeof body.is_online === 'boolean') {
        isOnline = body.is_online;
      }
    } catch {
      // keepalive / body vacío
    }

    await auth.supabaseAdmin
      .from('profiles')
      .update({
        is_online: isOnline,
        last_seen_at: new Date().toISOString(),
      })
      .eq('id', auth.user.id)
      .eq('is_active', true);

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
