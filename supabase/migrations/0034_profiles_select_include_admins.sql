-- =============================================================================
-- VistaSatPRO — Migración 0034: Permitir leer nombres de Administradores en registros
-- Ejecutar en Supabase SQL Editor. Es idempotente.
-- Motivo: La migración 0024 añadía `AND role <> 'admin'` en `profiles_select`,
-- impidiendo que Coordinadores y Técnicos vieran el nombre del Administrador
-- en historial de auditoría, comentarios, notas técnicas, creador o papelera.
-- =============================================================================

DROP POLICY IF EXISTS "profiles_select" ON public.profiles;
CREATE POLICY "profiles_select" ON public.profiles
  FOR SELECT USING (
    auth.uid() = id
    OR public.is_admin()
    OR (
      public.is_active_user()
      AND (
        role = 'admin'
        OR department = public.current_user_department()
      )
    )
  );
