-- =============================================================================
-- VistaSatPRO — Migración 0046: Borrado Lógico (Papelera General) para
--                               Envíos Directos de Consumibles y Piezas
-- Ejecutar en Supabase SQL Editor después de 0045_consumable_shipment_notifications.sql.
-- Es idempotente: puede ejecutarse de forma segura múltiples veces.
-- =============================================================================

-- ─── 1. COLUMNAS DE SOFT DELETE E ÍNDICES PARCIALES ──────────────────────────
ALTER TABLE public.equipment_consumable_shipments
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deletion_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_eq_consumable_shipments_active
  ON public.equipment_consumable_shipments (equipment_id, shipped_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_eq_consumable_shipments_trash
  ON public.equipment_consumable_shipments (deleted_at DESC)
  WHERE deleted_at IS NOT NULL;

-- ─── 2. POLÍTICAS RLS DE UPDATE (SOFT DELETE) Y DELETE (SOLO ADMIN) ──────────
-- NOTA: Se mantiene la política SELECT (eq_consumables_select_tech_admin) sin
-- filtrar deleted_at IS NULL para evitar errores en UPDATE ... RETURNING de PostgREST.

DROP POLICY IF EXISTS "eq_consumables_update_tech_admin" ON public.equipment_consumable_shipments;
CREATE POLICY "eq_consumables_update_tech_admin" ON public.equipment_consumable_shipments
  FOR UPDATE USING (
    public.is_admin()
    OR (public.is_coordinator() AND public.can_access_department('tech'))
    OR (
      public.is_active_user()
      AND public.can_access_department('tech')
      AND created_by = auth.uid()
    )
  )
  WITH CHECK (
    (
      public.is_admin()
      OR (public.is_coordinator() AND public.can_access_department('tech'))
      OR (
        public.is_active_user()
        AND public.can_access_department('tech')
        AND created_by = auth.uid()
      )
    )
    AND (
      deleted_by IS NULL
      OR deleted_by = auth.uid()
      OR public.is_admin()
    )
  );

DROP POLICY IF EXISTS "eq_consumables_delete_tech_admin" ON public.equipment_consumable_shipments;
CREATE POLICY "eq_consumables_delete_tech_admin" ON public.equipment_consumable_shipments
  FOR DELETE USING (
    public.is_admin()
  );
