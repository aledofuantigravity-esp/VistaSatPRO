-- =============================================================================
-- VistaSatPRO — Migración 0022: Permitir a todos los usuarios activos crear repuestos
-- Ejecutar en Supabase SQL Editor después de 0013_storage_delete_and_parts_catalog.sql.
-- Es idempotente: puede ejecutarse de forma segura múltiples veces.
-- =============================================================================

DROP POLICY IF EXISTS "parts_catalog_write_coord" ON public.parts_catalog;

DROP POLICY IF EXISTS "parts_catalog_insert_auth" ON public.parts_catalog;
CREATE POLICY "parts_catalog_insert_auth" ON public.parts_catalog
  FOR INSERT WITH CHECK (
    public.is_active_user()
    AND (created_by IS NULL OR created_by = auth.uid())
  );

DROP POLICY IF EXISTS "parts_catalog_update_coord" ON public.parts_catalog;
CREATE POLICY "parts_catalog_update_coord" ON public.parts_catalog
  FOR UPDATE USING (public.is_coordinator_or_admin())
  WITH CHECK (public.is_coordinator_or_admin());

DROP POLICY IF EXISTS "parts_catalog_delete_coord" ON public.parts_catalog;
CREATE POLICY "parts_catalog_delete_coord" ON public.parts_catalog
  FOR DELETE USING (public.is_coordinator_or_admin());
