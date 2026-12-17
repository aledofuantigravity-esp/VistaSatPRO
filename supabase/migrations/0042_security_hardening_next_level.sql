-- =============================================================================
-- VistaSatPRO — Migración 0042: Seguridad Empresarial (Auditoría Inmutable,
-- Caducidad/Visitas en Enlaces de Cliente y Rate Limiting Distribuido)
-- Ejecutar en Supabase SQL Editor después de 0041_enhanced_task_audit.sql.
-- Es idempotente: puede ejecutarse de forma segura múltiples veces.
-- =============================================================================

-- ─── 1. REGISTRO INMUTABLE DE AUDITORÍA DE SEGURIDAD ──────────────────────────
CREATE TABLE IF NOT EXISTS public.security_audit_logs (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  event_type   TEXT NOT NULL CHECK (char_length(btrim(event_type)) > 0 AND char_length(event_type) <= 80),
  severity     TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical')),
  actor_id     UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_name   TEXT,
  actor_email  TEXT,
  actor_role   TEXT,
  target_type  TEXT,
  target_id    TEXT,
  summary      TEXT NOT NULL CHECK (char_length(btrim(summary)) > 0 AND char_length(summary) <= 400),
  metadata     JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address   TEXT,
  user_agent   TEXT
);

CREATE INDEX IF NOT EXISTS idx_security_audit_created_at
  ON public.security_audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_security_audit_event_created
  ON public.security_audit_logs (event_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_security_audit_actor_created
  ON public.security_audit_logs (actor_id, created_at DESC);

ALTER TABLE public.security_audit_logs ENABLE ROW LEVEL SECURITY;

-- Solo los Administradores activos pueden leer el registro de seguridad.
-- No se definen políticas INSERT / UPDATE / DELETE para usuarios: la escritura
-- se realiza únicamente desde el servidor con service_role y el log es inmutable.
DROP POLICY IF EXISTS "security_audit_logs_select_admin" ON public.security_audit_logs;
CREATE POLICY "security_audit_logs_select_admin" ON public.security_audit_logs
  FOR SELECT USING (public.is_admin());

-- ─── 2. CADUCIDAD Y TRAZABILIDAD EN ENLACES DE SEGUIMIENTO DE CLIENTE ─────────
ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS tracking_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS tracking_views_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tracking_last_viewed_at TIMESTAMPTZ;

-- Rellenar caducidad inicial (30 días desde creación/actualización) en enlaces activos existentes sin fecha
UPDATE public.tasks
SET tracking_expires_at = COALESCE(tracking_created_at, updated_at, now()) + INTERVAL '30 days'
WHERE tracking_token IS NOT NULL
  AND tracking_enabled = true
  AND tracking_expires_at IS NULL;

-- ─── 3. RATE LIMITING DISTRIBUIDO ATÓMICO EN POSTGRESQL ──────────────────────
CREATE TABLE IF NOT EXISTS public.rate_limit_buckets (
  key        TEXT PRIMARY KEY,
  count      INTEGER NOT NULL,
  reset_at   TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_buckets_reset_at
  ON public.rate_limit_buckets (reset_at);

ALTER TABLE public.rate_limit_buckets ENABLE ROW LEVEL SECURITY;
-- Sin políticas públicas: acceso exclusivo vía función SECURITY DEFINER desde service_role

CREATE OR REPLACE FUNCTION public.consume_rate_limit(
  p_key TEXT,
  p_limit INTEGER,
  p_window_sec INTEGER
)
RETURNS TABLE(allowed BOOLEAN, current_count INTEGER, retry_after_sec INTEGER) AS $$
DECLARE
  v_now TIMESTAMPTZ := clock_timestamp();
  v_reset_at TIMESTAMPTZ := v_now + make_interval(secs => GREATEST(1, p_window_sec));
  v_count INTEGER;
  v_stored_reset TIMESTAMPTZ;
BEGIN
  -- Limpieza ocasional acotada de cubetas caducadas (~2% de las llamadas)
  IF random() < 0.02 THEN
    DELETE FROM public.rate_limit_buckets WHERE reset_at < v_now;
  END IF;

  INSERT INTO public.rate_limit_buckets AS b (key, count, reset_at)
  VALUES (p_key, 1, v_reset_at)
  ON CONFLICT (key) DO UPDATE
    SET count = CASE
          WHEN b.reset_at <= v_now THEN 1
          ELSE b.count + 1
        END,
        reset_at = CASE
          WHEN b.reset_at <= v_now THEN v_reset_at
          ELSE b.reset_at
        END
  RETURNING b.count, b.reset_at INTO v_count, v_stored_reset;

  RETURN QUERY SELECT
    (v_count <= p_limit) AS allowed,
    v_count AS current_count,
    CASE
      WHEN v_count <= p_limit THEN 0
      ELSE GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_stored_reset - v_now)))::INTEGER)
    END AS retry_after_sec;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.consume_rate_limit(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_rate_limit(TEXT, INTEGER, INTEGER) TO service_role;
