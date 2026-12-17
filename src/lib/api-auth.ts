import { NextResponse } from 'next/server';
import type { User } from '@supabase/supabase-js';
import { getClientIp } from '@/lib/rate-limit';
import { getJwtIssuedAtMs, isSessionRevokedByTimestamp } from '@/lib/security';
import { getSupabaseAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import type { Department, UserRole } from '@/types/database';

const MUTATING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

export interface AuthenticatedApiProfile {
  id: string;
  full_name: string;
  email: string;
  role: UserRole;
  department: Department | null;
  is_active: boolean;
  session_revoked_at: string | null;
}

export type ApiAuthResult =
  | { ok: false; response: NextResponse }
  | {
      ok: true;
      user: User;
      profile: AuthenticatedApiProfile;
      supabaseServer: NonNullable<Awaited<ReturnType<typeof getSupabaseServerClient>>>;
      supabaseAdmin: NonNullable<ReturnType<typeof getSupabaseAdminClient>>;
      ip: string;
      userAgent: string;
    };

/**
 * Defensa en profundidad anti-CSRF para peticiones mutables autenticadas por cookie:
 * valida `Sec-Fetch-Site` y que `Origin` (si viene informado) pertenezca al mismo host/app.
 */
export function verifySameOriginRequest(request: Request): { ok: true } | { ok: false; reason: string } {
  const method = request.method.toUpperCase();
  if (!MUTATING_METHODS.has(method)) {
    return { ok: true };
  }

  const fetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase();
  if (fetchSite === 'cross-site') {
    return { ok: false, reason: 'Origen externo (cross-site) no permitido.' };
  }

  const originHeader = request.headers.get('origin')?.trim();
  if (!originHeader || originHeader === 'null') {
    return { ok: true };
  }

  let originHost = '';
  try {
    originHost = new URL(originHeader).host.toLowerCase();
  } catch {
    return { ok: false, reason: 'Cabecera Origin no válida.' };
  }

  const allowedHosts = new Set<string>();
  const xForwardedHost = request.headers.get('x-forwarded-host');
  const hostHeader = request.headers.get('host');
  for (const candidate of [xForwardedHost, hostHeader]) {
    if (!candidate) continue;
    candidate
      .split(',')
      .map((part) => part.trim().toLowerCase())
      .filter(Boolean)
      .forEach((h) => allowedHosts.add(h));
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (appUrl) {
    try {
      allowedHosts.add(new URL(appUrl).host.toLowerCase());
    } catch {
      // Ignorar URL pública malformada
    }
  }

  if (allowedHosts.size > 0 && !allowedHosts.has(originHost)) {
    return { ok: false, reason: 'El origen de la petición no coincide con el dominio autorizado.' };
  }

  return { ok: true };
}

/**
 * Guardia centralizado para rutas API protegidas por sesión:
 * - Valida origen Same-Origin en mutaciones (POST/PATCH/PUT/DELETE).
 * - Verifica usuario en Supabase Auth (`getUser()`).
 * - Comprueba estado activo (`is_active`) y revocación de sesión (`session_revoked_at`).
 * - Aplica control de roles opcional (`allowedRoles`).
 */
export async function requireAuthenticatedApiProfile(
  request: Request,
  options?: {
    allowedRoles?: UserRole[];
    verifyOrigin?: boolean;
    headers?: HeadersInit;
  }
): Promise<ApiAuthResult> {
  const responseHeaders = options?.headers;

  if (options?.verifyOrigin !== false) {
    const originCheck = verifySameOriginRequest(request);
    if (!originCheck.ok) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: originCheck.reason },
          { status: 403, headers: responseHeaders }
        ),
      };
    }
  }

  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Servicio de autenticación no configurado.' },
        { status: 503, headers: responseHeaders }
      ),
    };
  }

  const supabaseServer = await getSupabaseServerClient();
  const supabaseAdmin = getSupabaseAdminClient();
  if (!supabaseServer || !supabaseAdmin) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Servicio de base de datos no disponible en el servidor.' },
        { status: 503, headers: responseHeaders }
      ),
    };
  }

  const {
    data: { user },
    error: authErr,
  } = await supabaseServer.auth.getUser();

  if (authErr || !user) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'No autenticado' },
        { status: 401, headers: responseHeaders }
      ),
    };
  }

  let profileRow: {
    id: string;
    full_name?: string | null;
    email?: string | null;
    role?: string | null;
    department?: string | null;
    is_active?: boolean | null;
    session_revoked_at?: string | null;
  } | null = null;

  const { data: profData, error: profErr } = await supabaseAdmin
    .from('profiles')
    .select('id, full_name, email, role, department, is_active, session_revoked_at')
    .eq('id', user.id)
    .single();

  if (profErr?.code === '42703') {
    const { data: legacyProf } = await supabaseAdmin
      .from('profiles')
      .select('id, full_name, email, role, is_active')
      .eq('id', user.id)
      .single();
    profileRow = legacyProf;
  } else if (!profErr) {
    profileRow = profData;
  }

  if (!profileRow || profileRow.is_active === false) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Cuenta desactivada o sin perfil activo.' },
        { status: 403, headers: responseHeaders }
      ),
    };
  }

  if (profileRow.session_revoked_at) {
    const {
      data: { session },
    } = await supabaseServer.auth.getSession();
    const iatMs = getJwtIssuedAtMs(session?.access_token);
    if (isSessionRevokedByTimestamp(iatMs, profileRow.session_revoked_at)) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: 'Sesión revocada por cambio de contraseña. Inicia sesión de nuevo.' },
          { status: 401, headers: responseHeaders }
        ),
      };
    }
  }

  const normalizedRole = (profileRow.role || 'technician') as UserRole;
  if (options?.allowedRoles && !options.allowedRoles.includes(normalizedRole)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'No tienes permisos suficientes para realizar esta operación.' },
        { status: 403, headers: responseHeaders }
      ),
    };
  }

  const profile: AuthenticatedApiProfile = {
    id: profileRow.id,
    full_name: profileRow.full_name || user.email || 'Usuario',
    email: profileRow.email || user.email || '',
    role: normalizedRole,
    department:
      profileRow.department === 'tech' || profileRow.department === 'project'
        ? profileRow.department
        : null,
    is_active: true,
    session_revoked_at: profileRow.session_revoked_at ?? null,
  };

  return {
    ok: true,
    user,
    profile,
    supabaseServer,
    supabaseAdmin,
    ip: getClientIp(request),
    userAgent: request.headers.get('user-agent') || '',
  };
}
