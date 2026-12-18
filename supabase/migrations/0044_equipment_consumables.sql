-- =============================================================================
-- VistaSatPRO — Migración 0044: Clasificación CXC/Reparación en Parque
--                               y Registro de Envíos Directos de Consumibles
-- Ejecutar en Supabase SQL Editor después de 0043_project_incidents.sql.
-- Es idempotente: puede ejecutarse de forma segura múltiples veces.
-- =============================================================================

-- ─── 1. CLASIFICACIÓN DE EQUIPO ('cxc' vs 'repair') EN PUBLIC.EQUIPMENTS ───────
ALTER TABLE public.equipments
  ADD COLUMN IF NOT EXISTS equipment_type TEXT NOT NULL DEFAULT 'cxc';

DO $$
DECLARE
  v_constraint_name TEXT;
BEGIN
  FOR v_constraint_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.equipments'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%equipment_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.equipments DROP CONSTRAINT %I', v_constraint_name);
  END LOOP;
END $$;

ALTER TABLE public.equipments
  ADD CONSTRAINT equipments_equipment_type_check
  CHECK (equipment_type IN ('cxc', 'repair'));

CREATE INDEX IF NOT EXISTS idx_equipments_type ON public.equipments (equipment_type);

-- Backfill idempotente: marcar como 'repair' solo los equipos que tengan partes
-- rma_incident activos y ningún parte cxc_incident activo (no máquina externa).
UPDATE public.equipments e
SET equipment_type = 'repair'
WHERE e.deleted_at IS NULL
  AND EXISTS (
    SELECT 1 FROM public.tasks t
    WHERE t.deleted_at IS NULL
      AND t.task_type = 'rma_incident'
      AND t.equipment_sn IS NOT NULL
      AND upper(regexp_replace(btrim(t.equipment_sn), '[^A-Za-z0-9]', '', 'g')) = e.normalized_serial
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.tasks t
    WHERE t.deleted_at IS NULL
      AND t.task_type = 'cxc_incident'
      AND COALESCE(t.is_external_machine, FALSE) = FALSE
      AND t.equipment_sn IS NOT NULL
      AND upper(regexp_replace(btrim(t.equipment_sn), '[^A-Za-z0-9]', '', 'g')) = e.normalized_serial
  );

-- ─── 2. TABLA DE ENVÍOS DIRECTOS DE CONSUMIBLES Y PIEZAS ─────────────────────
CREATE TABLE IF NOT EXISTS public.equipment_consumable_shipments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  equipment_id    UUID NOT NULL REFERENCES public.equipments(id) ON DELETE CASCADE,
  customer_id     UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  customer_name   TEXT,
  items           JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (
                    jsonb_typeof(items) = 'array' AND jsonb_array_length(items) > 0
                  ),
  delivery_note   TEXT CHECK (delivery_note IS NULL OR char_length(delivery_note) <= 120),
  meter_bw        INTEGER CHECK (meter_bw IS NULL OR meter_bw >= 0),
  meter_color     INTEGER CHECK (meter_color IS NULL OR meter_color >= 0),
  notes           TEXT,
  shipped_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by      UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_by_name TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_eq_consumable_shipments_eq_date
  ON public.equipment_consumable_shipments (equipment_id, shipped_at DESC);

ALTER TABLE public.equipment_consumable_shipments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "eq_consumables_select_tech_admin" ON public.equipment_consumable_shipments;
CREATE POLICY "eq_consumables_select_tech_admin" ON public.equipment_consumable_shipments
  FOR SELECT USING (
    public.is_active_user()
    AND public.can_access_department('tech')
  );

DROP POLICY IF EXISTS "eq_consumables_insert_tech_admin" ON public.equipment_consumable_shipments;
CREATE POLICY "eq_consumables_insert_tech_admin" ON public.equipment_consumable_shipments
  FOR INSERT WITH CHECK (
    public.is_active_user()
    AND public.can_access_department('tech')
    AND (created_by IS NULL OR created_by = auth.uid())
  );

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
    public.is_admin()
    OR (public.is_coordinator() AND public.can_access_department('tech'))
    OR (
      public.is_active_user()
      AND public.can_access_department('tech')
      AND created_by = auth.uid()
    )
  );

DROP POLICY IF EXISTS "eq_consumables_delete_tech_admin" ON public.equipment_consumable_shipments;
CREATE POLICY "eq_consumables_delete_tech_admin" ON public.equipment_consumable_shipments
  FOR DELETE USING (
    public.is_admin()
    OR (public.is_coordinator() AND public.can_access_department('tech'))
    OR (
      public.is_active_user()
      AND public.can_access_department('tech')
      AND created_by = auth.uid()
    )
  );
