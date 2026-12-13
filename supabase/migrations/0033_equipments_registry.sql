-- =============================================================================
-- VistaSatPRO — Migración 0033: Registro de Parque de Equipos (CXC y RMA)
-- Ejecutar en Supabase SQL Editor después de 0032_cxc_external_machine.sql.
-- Es idempotente: puede ejecutarse de forma segura múltiples veces.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.equipments (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  serial_number     TEXT NOT NULL CHECK (char_length(btrim(serial_number)) >= 3 AND char_length(serial_number) <= 100),
  normalized_serial TEXT NOT NULL UNIQUE,
  model             TEXT NOT NULL CHECK (char_length(btrim(model)) > 0 AND char_length(model) <= 180),
  customer_id       UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  department        TEXT NOT NULL DEFAULT 'tech' CHECK (department IN ('tech')),
  location          TEXT CHECK (location IS NULL OR char_length(location) <= 160),
  notes             TEXT,
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'workshop', 'retired')),
  created_by        UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_equipments_customer ON public.equipments (customer_id);
CREATE INDEX IF NOT EXISTS idx_equipments_status ON public.equipments (status);
CREATE INDEX IF NOT EXISTS idx_equipments_model ON public.equipments (model);

ALTER TABLE public.equipments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "equipments_select_tech_admin" ON public.equipments;
CREATE POLICY "equipments_select_tech_admin" ON public.equipments
  FOR SELECT USING (
    public.is_active_user()
    AND public.can_access_department('tech')
  );

DROP POLICY IF EXISTS "equipments_insert_tech_admin" ON public.equipments;
CREATE POLICY "equipments_insert_tech_admin" ON public.equipments
  FOR INSERT WITH CHECK (
    public.is_active_user()
    AND public.can_access_department('tech')
    AND (created_by IS NULL OR created_by = auth.uid())
  );

DROP POLICY IF EXISTS "equipments_update_coord_admin" ON public.equipments;
CREATE POLICY "equipments_update_coord_admin" ON public.equipments
  FOR UPDATE USING (
    public.is_admin()
    OR (public.is_coordinator() AND public.can_access_department('tech'))
  )
  WITH CHECK (
    public.is_admin()
    OR (public.is_coordinator() AND public.can_access_department('tech'))
  );

DROP POLICY IF EXISTS "equipments_delete_coord_admin" ON public.equipments;
CREATE POLICY "equipments_delete_coord_admin" ON public.equipments
  FOR DELETE USING (
    public.is_admin()
    OR (public.is_coordinator() AND public.can_access_department('tech'))
  );

-- Backfill idempotente: crea fichas iniciales solo para equipos con Nº de Serie en CXC y RMA
-- (excluye Tareas, Instalaciones/Montajes y Máquinas externas).
INSERT INTO public.equipments (
  serial_number,
  normalized_serial,
  model,
  customer_id,
  department,
  status,
  created_by
)
SELECT DISTINCT ON (upper(regexp_replace(btrim(t.equipment_sn), '[^A-Za-z0-9]', '', 'g')))
  btrim(t.equipment_sn) AS serial_number,
  upper(regexp_replace(btrim(t.equipment_sn), '[^A-Za-z0-9]', '', 'g')) AS normalized_serial,
  COALESCE(NULLIF(btrim(t.equipment_ref), ''), 'Equipo sin modelo') AS model,
  t.customer_id,
  'tech' AS department,
  'active' AS status,
  t.created_by
FROM public.tasks t
WHERE t.deleted_at IS NULL
  AND t.task_type IN ('cxc_incident', 'rma_incident')
  AND COALESCE(t.is_external_machine, FALSE) = FALSE
  AND t.equipment_sn IS NOT NULL
  AND char_length(regexp_replace(btrim(t.equipment_sn), '[^A-Za-z0-9]', '', 'g')) >= 3
ORDER BY
  upper(regexp_replace(btrim(t.equipment_sn), '[^A-Za-z0-9]', '', 'g')),
  t.created_at DESC
ON CONFLICT (normalized_serial) DO NOTHING;
