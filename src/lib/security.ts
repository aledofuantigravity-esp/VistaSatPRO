/**
 * Utilidades isomórficas de seguridad y validación de entradas (cliente y servidor).
 */

export const MIN_PASSWORD_LENGTH = 10;

/**
 * Valida la fortaleza mínima de una contraseña para cuentas reales:
 * - Al menos 10 caracteres (máx. 128)
 * - Al menos una letra y un dígito
 */
export function validatePasswordStrength(password: string): {
  valid: boolean;
  error?: string;
} {
  if (!password || password.length < MIN_PASSWORD_LENGTH) {
    return {
      valid: false,
      error: `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`,
    };
  }
  if (password.length > 128) {
    return {
      valid: false,
      error: 'La contraseña no puede superar los 128 caracteres.',
    };
  }
  if (!/[a-zA-Z]/.test(password) || !/\d/.test(password)) {
    return {
      valid: false,
      error: 'La contraseña debe incluir al menos una letra y un número.',
    };
  }
  return { valid: true };
}

const PASSWORD_LETTERS_UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const PASSWORD_LETTERS_LOWER = 'abcdefghijkmnopqrstuvwxyz';
const PASSWORD_DIGITS = '23456789';
const PASSWORD_ALL = PASSWORD_LETTERS_UPPER + PASSWORD_LETTERS_LOWER + PASSWORD_DIGITS;

function randomIndex(max: number): number {
  const arr = new Uint32Array(1);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(arr);
    return arr[0] % max;
  }
  return Math.floor(Math.random() * max);
}

/**
 * Genera una contraseña aleatoria segura legible que cumple siempre
 * validatePasswordStrength() (mín. 10 caracteres, mayúsculas, minúsculas y dígitos).
 */
export function generateStrongPassword(length = 12): string {
  const safeLen = Math.max(MIN_PASSWORD_LENGTH, Math.min(32, Math.floor(length)));
  const chars: string[] = [
    PASSWORD_LETTERS_UPPER[randomIndex(PASSWORD_LETTERS_UPPER.length)],
    PASSWORD_LETTERS_LOWER[randomIndex(PASSWORD_LETTERS_LOWER.length)],
    PASSWORD_DIGITS[randomIndex(PASSWORD_DIGITS.length)],
  ];

  while (chars.length < safeLen) {
    chars.push(PASSWORD_ALL[randomIndex(PASSWORD_ALL.length)]);
  }

  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  return chars.join('');
}

/**
 * Extrae el timestamp de emisión (`iat`, en ms) del payload de un JWT de Supabase Auth.
 */
export function getJwtIssuedAtMs(token: string | null | undefined): number | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length < 2 || !parts[1]) return null;
  try {
    const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLen);
    const jsonStr =
      typeof atob === 'function'
        ? atob(padded)
        : Buffer.from(padded, 'base64').toString('utf8');
    const payload = JSON.parse(jsonStr) as { iat?: unknown };
    if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat)) {
      return null;
    }
    return payload.iat * 1000;
  } catch {
    return null;
  }
}

/**
 * Comprueba si un token emitido en `jwtIatMs` quedó revocado por `session_revoked_at`.
 * Usa 1500 ms de tolerancia porque el campo `iat` del JWT tiene resolución en segundos.
 */
export function isSessionRevokedByTimestamp(
  jwtIatMs: number | null | undefined,
  sessionRevokedAt: string | null | undefined
): boolean {
  if (!jwtIatMs || !sessionRevokedAt) return false;
  const revokedMs = Date.parse(sessionRevokedAt);
  if (!Number.isFinite(revokedMs)) return false;
  return revokedMs - jwtIatMs > 1500;
}

/**
 * Comprueba que una URL de destino sea segura (`https://`, `http://` local o `blob:`)
 * evitando esquemas peligrosos como `javascript:` o `vbscript:`.
 */
export function isSafePreviewUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('data:application/pdf') ||
    trimmed.startsWith('/')
  ) {
    return true;
  }
  return false;
}

/**
 * Resuelve los orígenes exactos HTTPS y WSS del proyecto Supabase configurado
 * para fijarlos en las directivas CSP (`img-src`, `connect-src`, `frame-src`).
 */
export function resolveSupabaseOriginsForCsp(supabaseUrl: string | undefined): {
  httpsOrigin: string;
  wssOrigin: string;
  isExact: boolean;
} {
  const fallback = {
    httpsOrigin: 'https://*.supabase.co',
    wssOrigin: 'wss://*.supabase.co',
    isExact: false,
  };
  if (!supabaseUrl) return fallback;
  const trimmed = supabaseUrl.trim();
  if (!trimmed || trimmed.includes('tu-proyecto.supabase.co')) return fallback;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return fallback;
    }
    const wsProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    return {
      httpsOrigin: parsed.origin,
      wssOrigin: `${wsProtocol}//${parsed.host}`,
      isExact: true,
    };
  } catch {
    return fallback;
  }
}
