import type { SupabaseClient } from '@supabase/supabase-js';
import { getClientIp } from '@/lib/rate-limit';
import {
  SECURITY_EVENT_META,
  type SecurityAuditEventType,
  type SecurityAuditSeverity,
} from '@/lib/security-audit';

export interface LogSecurityEventInput {
  eventType: SecurityAuditEventType;
  severity?: SecurityAuditSeverity;
  actor?: {
    id?: string | null;
    full_name?: string | null;
    email?: string | null;
    role?: string | null;
  } | null;
  targetType?: string | null;
  targetId?: string | null;
  summary: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
  userAgent?: string | null;
  request?: Request;
}

/**
 * Inserta un registro inmutable en `public.security_audit_logs` usando `supabaseAdmin`.
 * Tolerante a migración pendiente (`42P01` / `PGRST205`): nunca rompe la operación principal.
 */
export async function logSecurityEvent(
  supabaseAdmin: SupabaseClient | null | undefined,
  input: LogSecurityEventInput
): Promise<void> {
  if (!supabaseAdmin) return;

  try {
    const severity =
      input.severity ??
      SECURITY_EVENT_META[input.eventType]?.defaultSeverity ??
      'info';

    const ipAddress =
      input.ipAddress ??
      (input.request ? getClientIp(input.request) : null);
    const userAgent =
      input.userAgent ??
      (input.request ? input.request.headers.get('user-agent') : null);

    const { error } = await supabaseAdmin.from('security_audit_logs').insert({
      event_type: input.eventType,
      severity,
      actor_id: input.actor?.id ?? null,
      actor_name: input.actor?.full_name ?? null,
      actor_email: input.actor?.email ?? null,
      actor_role: input.actor?.role ?? null,
      target_type: input.targetType ?? null,
      target_id: input.targetId ?? null,
      summary: input.summary.slice(0, 400),
      metadata: input.metadata ?? {},
      ip_address: ipAddress ? ipAddress.slice(0, 120) : null,
      user_agent: userAgent ? userAgent.slice(0, 300) : null,
    });

    if (error && error.code !== '42P01' && error.code !== 'PGRST205') {
      console.warn('[security-audit] No se pudo insertar log:', error.message);
    }
  } catch {
    // Best-effort: nunca interrumpir la operación principal
  }
}
