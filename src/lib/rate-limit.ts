import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '@/lib/supabase/admin';

interface BucketEntry {
  count: number;
  resetAt: number;
}

declare global {
  var __vistasatRateLimitStore: Map<string, BucketEntry> | undefined;
  var __vistasatPgRateLimitUnavailableUntil: number | undefined;
}

const store = globalThis.__vistasatRateLimitStore ?? new Map<string, BucketEntry>();
if (!globalThis.__vistasatRateLimitStore) {
  globalThis.__vistasatRateLimitStore = store;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSec: number;
}

/**
 * Extrae la IP de cliente de forma segura a partir de las cabeceras proxy (Vercel / Reverse Proxy).
 */
export function getClientIp(request: Request): string {
  const xff = request.headers.get('x-forwarded-for');
  if (xff) {
    return xff.split(',')[0].trim();
  }
  return request.headers.get('x-real-ip')?.trim() || 'unknown';
}

/**
 * Aplica limitación de peticiones en ventana fija por clave (ruta + IP/usuario).
 * Soporta limpieza periódica para evitar fugas de memoria y Upstash Redis REST opcional.
 */
export async function checkRateLimit(
  key: string,
  limit: number,
  windowMs = 60_000
): Promise<RateLimitResult> {
  const upstashUrl = process.env.UPSTASH_REDIS_REST_URL;
  const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  const windowSec = Math.max(1, Math.ceil(windowMs / 1000));

  // Camino 1 (opcional): Upstash Redis REST distribuido
  if (upstashUrl && upstashToken) {
    try {
      const redisKey = `rl:${key}`;
      const res = await fetch(`${upstashUrl}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${upstashToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([
          ['INCR', redisKey],
          ['EXPIRE', redisKey, windowSec, 'NX'],
          ['TTL', redisKey],
        ]),
      });
      if (res.ok) {
        const results = (await res.json()) as Array<{ result?: number }>;
        const count = Number(results[0]?.result ?? 1);
        const ttl = Math.max(1, Number(results[2]?.result ?? windowSec));
        return {
          allowed: count <= limit,
          limit,
          remaining: Math.max(0, limit - count),
          retryAfterSec: count <= limit ? 0 : ttl,
        };
      }
    } catch {
      // Fallback al siguiente almacén si Upstash falla
    }
  }

  // Camino 2: PostgreSQL atómico en Supabase (`consume_rate_limit` de migración 0042)
  const pgBlockedUntil = globalThis.__vistasatPgRateLimitUnavailableUntil ?? 0;
  if (Date.now() >= pgBlockedUntil) {
    const supabaseAdmin = getSupabaseAdminClient();
    if (supabaseAdmin) {
      try {
        const { data, error } = await supabaseAdmin.rpc('consume_rate_limit', {
          p_key: key,
          p_limit: limit,
          p_window_sec: windowSec,
        });
        if (!error && Array.isArray(data) && data.length > 0) {
          const row = data[0] as {
            allowed?: boolean;
            current_count?: number;
            retry_after_sec?: number;
          };
          const count = Number(row.current_count ?? 1);
          const allowed = Boolean(row.allowed);
          const retryAfterSec = allowed ? 0 : Math.max(1, Number(row.retry_after_sec ?? 1));
          return {
            allowed,
            limit,
            remaining: Math.max(0, limit - count),
            retryAfterSec,
          };
        }
        if (error && (error.code === '42883' || error.code === 'PGRST202' || error.code === '42P01')) {
          // Migración 0042 aún no ejecutada: evitar reintentar en cada petición durante 5 minutos
          globalThis.__vistasatPgRateLimitUnavailableUntil = Date.now() + 5 * 60_000;
        }
      } catch {
        // Fallback silencioso a memoria local
      }
    }
  }

  const now = Date.now();
  if (store.size > 2000) {
    for (const [k, entry] of store.entries()) {
      if (entry.resetAt <= now) store.delete(k);
    }
  }

  const current = store.get(key);
  if (!current || current.resetAt <= now) {
    store.set(key, { count: 1, resetAt: now + windowMs });
    return {
      allowed: true,
      limit,
      remaining: Math.max(0, limit - 1),
      retryAfterSec: 0,
    };
  }

  current.count += 1;
  store.set(key, current);

  const allowed = current.count <= limit;
  return {
    allowed,
    limit,
    remaining: Math.max(0, limit - current.count),
    retryAfterSec: allowed ? 0 : Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
  };
}

/**
 * Construye respuesta HTTP 429 estándar con cabecera Retry-After.
 */
export function rateLimitExceededResponse(result: RateLimitResult): NextResponse {
  return NextResponse.json(
    {
      error: `Demasiadas peticiones. Inténtalo de nuevo en ${result.retryAfterSec} segundos.`,
    },
    {
      status: 429,
      headers: {
        'Retry-After': String(result.retryAfterSec),
        'X-RateLimit-Limit': String(result.limit),
        'X-RateLimit-Remaining': String(result.remaining),
      },
    }
  );
}
