import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuthenticatedApiProfile } from '@/lib/api-auth';
import { captureMonitoringError } from '@/lib/monitoring';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/rate-limit';
import { SECURITY_EVENT_META } from '@/lib/security-audit';
import { logSecurityEvent } from '@/lib/security-audit-server';

export const dynamic = 'force-dynamic';

const clientAuditSchema = z.object({
  eventType: z.enum([
    'session_login',
    'backup_exported',
    'backup_decrypted',
    'report_exported',
    'password_changed_self',
    'sessions_revoked_all',
  ]),
  summary: z.string().trim().min(2).max(300).optional(),
  targetType: z.string().trim().max(60).optional(),
  targetId: z.string().trim().max(120).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

/**
 * POST /api/security/audit
 * Registra en la tabla inmutable `security_audit_logs` eventos de seguridad iniciados desde
 * la sesión del navegador (login, exportaciones de backup/informes, revocación de sesiones, etc.).
 */
export async function POST(request: Request) {
  try {
    const auth = await requireAuthenticatedApiProfile(request);
    if (!auth.ok) return auth.response;

    const rl = await checkRateLimit(`sec-audit:${auth.user.id}:${auth.ip}`, 40, 60_000);
    if (!rl.allowed) return rateLimitExceededResponse(rl);

    const rawBody = await request.json().catch(() => null);
    const parsed = clientAuditSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Evento de auditoría no válido.' }, { status: 400 });
    }

    const { eventType, summary, targetType, targetId, metadata } = parsed.data;

    // Solo los administradores pueden exportar/descifrar backups globales
    if (
      (eventType === 'backup_exported' || eventType === 'backup_decrypted') &&
      auth.profile.role !== 'admin'
    ) {
      return NextResponse.json({ error: 'Evento reservado para Administrador.' }, { status: 403 });
    }

    const defaultSummary = `${SECURITY_EVENT_META[eventType].label} · ${auth.profile.full_name}`;

    await logSecurityEvent(auth.supabaseAdmin, {
      eventType,
      actor: auth.profile,
      targetType: targetType ?? null,
      targetId: targetId ?? null,
      summary: summary || defaultSummary,
      metadata: metadata ?? {},
      ipAddress: auth.ip,
      userAgent: auth.userAgent,
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    captureMonitoringError(error, { route: 'POST /api/security/audit' });
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
