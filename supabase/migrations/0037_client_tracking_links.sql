-- =============================================================================
-- VistaSatPRO — Migración 0037: Enlaces seguros de seguimiento para cliente
-- Ejecutar en Supabase SQL Editor. Es idempotente.
-- Reglas de diseño:
--   1. Solo se activa bajo demanda cuando un usuario genera el enlace.
--   2. Excluye estrictamente partes internos tipo 'task'.
--   3. Sin acceso público directo a la tabla desde navegador; servido vía API.
-- =============================================================================

ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS tracking_token TEXT,
  ADD COLUMN IF NOT EXISTS tracking_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS tracking_created_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS tracking_created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_tracking_token
  ON public.tasks (tracking_token)
  WHERE tracking_token IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_tasks_no_tracking_on_task'
  ) THEN
    ALTER TABLE public.tasks
      ADD CONSTRAINT chk_tasks_no_tracking_on_task
      CHECK (
        NOT (
          task_type = 'task'
          AND (tracking_enabled = true OR tracking_token IS NOT NULL)
        )
      );
  END IF;
END $$;
