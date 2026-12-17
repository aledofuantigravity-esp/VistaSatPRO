/**
 * Tipos, metadatos visuales y helpers isomórficos para el registro de auditoría de seguridad.
 */

export type SecurityAuditSeverity = 'info' | 'warning' | 'critical';

export type SecurityAuditEventType =
  | 'session_login'
  | 'sessions_revoked_all'
  | 'password_changed_self'
  | 'user_created'
  | 'user_password_changed'
  | 'user_role_changed'
  | 'user_deactivated'
  | 'user_reactivated'
  | 'user_deleted'
  | 'backup_exported'
  | 'backup_decrypted'
  | 'report_exported'
  | 'trash_restored'
  | 'trash_purged'
  | 'storage_cleanup'
  | 'tracking_link_generated'
  | 'tracking_link_regenerated'
  | 'tracking_link_disabled'
  | 'tracking_link_enabled'
  | 'tracking_expiry_updated';

export interface SecurityAuditLogRecord {
  id: string;
  created_at: string;
  event_type: SecurityAuditEventType | string;
  severity: SecurityAuditSeverity;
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
}

export const SECURITY_EVENT_META: Record<
  SecurityAuditEventType,
  { label: string; defaultSeverity: SecurityAuditSeverity }
> = {
  session_login: { label: 'Inicio de sesión', defaultSeverity: 'info' },
  sessions_revoked_all: { label: 'Cierre global de sesiones', defaultSeverity: 'warning' },
  password_changed_self: { label: 'Cambio de contraseña propio', defaultSeverity: 'warning' },
  user_created: { label: 'Alta de usuario', defaultSeverity: 'warning' },
  user_password_changed: { label: 'Cambio de contraseña a usuario', defaultSeverity: 'warning' },
  user_role_changed: { label: 'Cambio de rol / departamento', defaultSeverity: 'warning' },
  user_deactivated: { label: 'Desactivación de usuario', defaultSeverity: 'critical' },
  user_reactivated: { label: 'Reactivación de usuario', defaultSeverity: 'warning' },
  user_deleted: { label: 'Usuario enviado a papelera', defaultSeverity: 'critical' },
  backup_exported: { label: 'Exportación de Backup global', defaultSeverity: 'critical' },
  backup_decrypted: { label: 'Descifrado local de Backup', defaultSeverity: 'warning' },
  report_exported: { label: 'Exportación de informe', defaultSeverity: 'info' },
  trash_restored: { label: 'Restauración desde papelera', defaultSeverity: 'info' },
  trash_purged: { label: 'Purga definitiva de papelera', defaultSeverity: 'critical' },
  storage_cleanup: { label: 'Limpieza manual de Storage', defaultSeverity: 'critical' },
  tracking_link_generated: { label: 'Enlace cliente generado', defaultSeverity: 'info' },
  tracking_link_regenerated: { label: 'Enlace cliente regenerado', defaultSeverity: 'warning' },
  tracking_link_disabled: { label: 'Enlace cliente desactivado', defaultSeverity: 'info' },
  tracking_link_enabled: { label: 'Enlace cliente reactivado', defaultSeverity: 'info' },
  tracking_expiry_updated: { label: 'Caducidad de enlace modificada', defaultSeverity: 'info' },
};

/**
 * Resume un User-Agent en un texto corto legible (ej. "Chrome · Android" o "Safari · iPhone").
 */
export function parseShortDeviceLabel(userAgent: string | null | undefined): string {
  if (!userAgent) return 'Navegador desconocido';
  const ua = userAgent;

  let browser = 'Navegador';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua) && !/Chromium|Edg/i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome|Chromium/i.test(ua)) browser = 'Safari';
  else if (/curl/i.test(ua)) browser = 'curl';

  let os = 'Equipo';
  if (/iPhone/i.test(ua)) os = 'iPhone';
  else if (/iPad/i.test(ua)) os = 'iPad';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  return `${browser} · ${os}`;
}

/**
 * Notifica en segundo plano (best-effort) un evento de seguridad desde el navegador
 * hacia `/api/security/audit`. Nunca bloquea la acción principal si falla la red.
 */
export function recordClientSecurityEvent(input: {
  eventType:
    | 'session_login'
    | 'backup_exported'
    | 'backup_decrypted'
    | 'report_exported'
    | 'password_changed_self'
    | 'sessions_revoked_all';
  summary?: string;
  targetType?: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
}): void {
  if (typeof window === 'undefined') return;
  try {
    void fetch('/api/security/audit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify(input),
    }).catch(() => undefined);
  } catch {
    // Silencioso: nunca interrumpir flujo operativo por telemetría
  }
}
