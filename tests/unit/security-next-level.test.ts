import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifySameOriginRequest } from '@/lib/api-auth';
import {
  computeTrackingExpiresAt,
  isTrackingExpired,
  projectTaskToPublicTracking,
} from '@/lib/client-tracking';
import {
  decryptBackupEnvelope,
  encryptBackupJson,
} from '@/lib/encrypted-backup';
import { resolveSupabaseOriginsForCsp } from '@/lib/security';
import {
  SECURITY_EVENT_META,
  parseShortDeviceLabel,
} from '@/lib/security-audit';

describe('seguridad de siguiente nivel', () => {
  it('fija los orígenes exactos de Supabase para CSP y protege /equipment y /trash en proxy SSR', () => {
    const exact = resolveSupabaseOriginsForCsp('https://abcdefg.supabase.co');
    expect(exact).toEqual({
      httpsOrigin: 'https://abcdefg.supabase.co',
      wssOrigin: 'wss://abcdefg.supabase.co',
      isExact: true,
    });

    const fallback = resolveSupabaseOriginsForCsp('https://tu-proyecto.supabase.co');
    expect(fallback.isExact).toBe(false);
    expect(fallback.httpsOrigin).toBe('https://*.supabase.co');

    const proxySrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/proxy.ts'),
      'utf8'
    );
    expect(proxySrc).toContain("pathname.startsWith('/equipment')");
    expect(proxySrc).toContain("pathname.startsWith('/trash')");
  });

  it('valida Same-Origin anti-CSRF en peticiones mutables', () => {
    const getReq = new Request('https://app.vistasat.com/api/trash', { method: 'GET' });
    expect(verifySameOriginRequest(getReq).ok).toBe(true);

    const sameOriginPost = new Request('https://app.vistasat.com/api/trash/restore', {
      method: 'POST',
      headers: {
        host: 'app.vistasat.com',
        origin: 'https://app.vistasat.com',
        'sec-fetch-site': 'same-origin',
      },
    });
    expect(verifySameOriginRequest(sameOriginPost).ok).toBe(true);

    const crossSitePost = new Request('https://app.vistasat.com/api/trash/restore', {
      method: 'POST',
      headers: {
        host: 'app.vistasat.com',
        origin: 'https://app.vistasat.com',
        'sec-fetch-site': 'cross-site',
      },
    });
    expect(verifySameOriginRequest(crossSitePost).ok).toBe(false);

    const forgedOriginPost = new Request('https://app.vistasat.com/api/trash/restore', {
      method: 'POST',
      headers: {
        host: 'app.vistasat.com',
        origin: 'https://evil.example.com',
      },
    });
    expect(verifySameOriginRequest(forgedOriginPost).ok).toBe(false);
  });

  it('cifra y descifra copias de seguridad globales con AES-256-GCM y rechaza claves erróneas o manipulaciones', async () => {
    const sample = JSON.stringify({
      app: 'VistaSatPRO',
      counts: { tasks: 2 },
      customers: [{ id: 'c1', name: 'Cliente Test' }],
    });

    const envelope = await encryptBackupJson(sample, 'ClaveSegura!2026');
    expect(envelope.cipher).toBe('AES-256-GCM');
    expect(envelope.kdf).toBe('PBKDF2-SHA256');
    expect(envelope.ciphertext).not.toContain('Cliente Test');

    const decrypted = await decryptBackupEnvelope(envelope, 'ClaveSegura!2026');
    expect(decrypted).toBe(sample);

    await expect(decryptBackupEnvelope(envelope, 'ClaveIncorrecta')).rejects.toThrow();

    const tampered = {
      ...envelope,
      ciphertext: envelope.ciphertext.slice(0, -4) + 'AAAA',
    };
    await expect(decryptBackupEnvelope(tampered, 'ClaveSegura!2026')).rejects.toThrow();
  });

  it('aplica caducidad en enlaces públicos de seguimiento de cliente', () => {
    const now = new Date('2026-12-01T10:00:00.000Z');
    const in30Days = computeTrackingExpiresAt(30, now);
    expect(in30Days).toBe('2026-12-31T10:00:00.000Z');
    expect(computeTrackingExpiresAt(null, now)).toBeNull();

    expect(isTrackingExpired('2026-11-30T10:00:00.000Z', now)).toBe(true);
    expect(isTrackingExpired('2026-12-31T10:00:00.000Z', now)).toBe(false);
    expect(isTrackingExpired(null, now)).toBe(false);

    const expiredProjection = projectTaskToPublicTracking({
      code: 'VS-2026-0999',
      task_type: 'installation',
      status: 'assigned',
      created_at: '2026-11-01T10:00:00.000Z',
      updated_at: '2026-11-01T10:00:00.000Z',
      tracking_enabled: true,
      tracking_token: '0123456789abcdef0123456789abcdef0123456789abcdef',
      tracking_expires_at: '2020-01-01T00:00:00.000Z',
    });
    expect(expiredProjection).toBeNull();
  });

  it('formatea dispositivos User-Agent y define metadatos de auditoría de seguridad', () => {
    expect(
      parseShortDeviceLabel(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
      )
    ).toBe('Safari · iPhone');
    expect(SECURITY_EVENT_META.backup_exported.defaultSeverity).toBe('critical');
    expect(SECURITY_EVENT_META.session_login.defaultSeverity).toBe('info');
  });
});
