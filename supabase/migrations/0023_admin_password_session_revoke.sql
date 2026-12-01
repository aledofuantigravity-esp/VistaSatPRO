-- =============================================================================
-- VistaSatPRO — Migración 0023: Cambio de contraseña Admin con cierre de sesión
-- Ejecutar en Supabase SQL Editor después de 0022_parts_catalog_insert_all_users.sql.
-- Es idempotente: puede ejecutarse de forma segura múltiples veces.
-- =============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS session_revoked_at TIMESTAMPTZ;

-- Revoca tokens de refresco y sesiones activas del usuario en Auth cuando el
-- Administrador restablece su contraseña (invocable solo desde service_role).
CREATE OR REPLACE FUNCTION public.revoke_user_auth_sessions(p_user_id UUID)
RETURNS void AS $$
BEGIN
  DELETE FROM auth.refresh_tokens WHERE user_id = p_user_id::text;
  DELETE FROM auth.sessions WHERE user_id = p_user_id;
EXCEPTION
  WHEN OTHERS THEN
    -- Si el rol de ejecución no tuviera permiso directo sobre schema auth,
    -- session_revoked_at en public.profiles seguirá forzando el cierre inmediato.
    NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth;

REVOKE ALL ON FUNCTION public.revoke_user_auth_sessions(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_user_auth_sessions(UUID) TO service_role;
