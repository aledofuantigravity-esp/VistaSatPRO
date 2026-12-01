import { describe, expect, it } from 'vitest';
import {
  generateStrongPassword,
  getJwtIssuedAtMs,
  isSafePreviewUrl,
  isSessionRevokedByTimestamp,
  validatePasswordStrength,
} from '@/lib/security';

function makeFakeJwtWithIat(iatSec: number): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString(
    'base64url'
  );
  const payload = Buffer.from(JSON.stringify({ sub: 'u-1', iat: iatSec })).toString(
    'base64url'
  );
  return `${header}.${payload}.sig`;
}

describe('security', () => {
  it('exige longitud mínima y combinación de letras y números', () => {
    expect(validatePasswordStrength('abc123').valid).toBe(false);
    expect(validatePasswordStrength('abcdefghijk').valid).toBe(false);
    expect(validatePasswordStrength('1234567890').valid).toBe(false);
    expect(validatePasswordStrength('Segura2026').valid).toBe(true);
  });

  it('genera contraseñas seguras aleatorias que cumplen siempre la política', () => {
    for (let i = 0; i < 10; i++) {
      const pass = generateStrongPassword(12);
      expect(pass).toHaveLength(12);
      expect(validatePasswordStrength(pass).valid).toBe(true);
    }
  });

  it('extrae iat de JWT y detecta sesiones revocadas por timestamp', () => {
    const iatSec = Math.floor(Date.parse('2026-12-01T10:00:00Z') / 1000);
    const token = makeFakeJwtWithIat(iatSec);
    const iatMs = getJwtIssuedAtMs(token);
    expect(iatMs).toBe(iatSec * 1000);

    // Revocado después de emitirse el token -> expulsa la sesión
    expect(isSessionRevokedByTimestamp(iatMs, '2026-12-01T10:00:10Z')).toBe(true);
    // Token emitido después de la revocación -> nueva sesión válida
    expect(isSessionRevokedByTimestamp(iatMs, '2026-12-01T09:55:00Z')).toBe(false);
    // Dentro de la tolerancia de 1.5s -> no expulsa login simultáneo
    expect(isSessionRevokedByTimestamp(iatMs, '2026-12-01T10:00:01Z')).toBe(false);
    expect(getJwtIssuedAtMs('token-invalido')).toBeNull();
  });

  it('filtra URLs inseguras y permite https, blob y rutas locales', () => {
    expect(isSafePreviewUrl('https://ejemplo.supabase.co/storage/v1/object/sign/x')).toBe(
      true
    );
    expect(isSafePreviewUrl('blob:https://vistasat.vercel.app/123')).toBe(true);
    expect(isSafePreviewUrl('data:application/pdf;base64,JVBERi0=')).toBe(true);
    expect(isSafePreviewUrl('javascript:alert(1)')).toBe(false);
    expect(isSafePreviewUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
  });
});
