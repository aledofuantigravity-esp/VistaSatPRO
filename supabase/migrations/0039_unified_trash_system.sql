-- =============================================================================
-- VistaSatPRO — Migración 0039: Papelera General Unificada y Autopurga 30 días
-- Ejecutar en Supabase SQL Editor después de 0038_trash_auto_purge_30d.sql.
-- Es idempotente: puede ejecutarse de forma segura múltiples veces.
--
-- Objetivo:
--   1. Añadir borrado lógico (deleted_at, deleted_by, deletion_reason) a:
--      customers (+ deleted_department, archived_at), parts_catalog, equipments,
--      profiles, attachments y task_history (notas técnicas).
--   2. Convertir el índice único de equipments.normalized_serial en único parcial
--      (WHERE deleted_at IS NULL) para poder dar de alta un S/N nuevo si el anterior
--      está en la papelera y validar conflictos al restaurar.
--   3. Actualizar protect_task_history_audit() manteniendo compatibilidad con:
--      - purga controlada de papelera (app.allow_trash_purge)
--      - baja definitiva de usuarios (vistasat.deleting_user_id)
--      - edición y soft-delete/restauración de notas técnicas (note_added)
--   4. Añadir política UPDATE en attachments para enviar adjuntos a la papelera y
--      RPC purge_trashed_history_notes(UUID[]) restringida a service_role.
-- =============================================================================

-- ─── 1. COLUMNAS DE SOFT DELETE E ÍNDICES PARCIALES ──────────────────────────

-- 1.1 CUSTOMERS
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deleted_department TEXT,
  ADD COLUMN IF NOT EXISTS deletion_reason TEXT,
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

DO $$
DECLARE
  v_constraint TEXT;
BEGIN
  FOR v_constraint IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.customers'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%deleted_department%'
  LOOP
    EXECUTE format('ALTER TABLE public.customers DROP CONSTRAINT %I', v_constraint);
  END LOOP;
END $$;

ALTER TABLE public.customers
  ADD CONSTRAINT customers_deleted_department_check CHECK (
    deleted_department IS NULL OR deleted_department IN ('tech', 'project')
  );

CREATE INDEX IF NOT EXISTS idx_customers_active_list
  ON public.customers (name)
  WHERE deleted_at IS NULL AND archived_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_customers_trash
  ON public.customers (deleted_at DESC)
  WHERE deleted_at IS NOT NULL;

-- 1.2 PARTS_CATALOG
ALTER TABLE public.parts_catalog
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deletion_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_parts_catalog_trash
  ON public.parts_catalog (deleted_at DESC)
  WHERE deleted_at IS NOT NULL;

-- 1.3 EQUIPMENTS (índice único parcial sobre normalized_serial cuando está activo)
ALTER TABLE public.equipments
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deletion_reason TEXT;

DO $$
DECLARE
  v_con TEXT;
BEGIN
  FOR v_con IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.equipments'::regclass
      AND contype = 'u'
      AND pg_get_constraintdef(oid) LIKE '%normalized_serial%'
  LOOP
    EXECUTE format('ALTER TABLE public.equipments DROP CONSTRAINT %I', v_con);
  END LOOP;
END $$;

DROP INDEX IF EXISTS public.equipments_normalized_serial_key;

CREATE UNIQUE INDEX IF NOT EXISTS idx_equipments_normalized_serial_active
  ON public.equipments (normalized_serial)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_equipments_trash
  ON public.equipments (deleted_at DESC)
  WHERE deleted_at IS NOT NULL;

-- 1.4 PROFILES
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deletion_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_profiles_trash
  ON public.profiles (deleted_at DESC)
  WHERE deleted_at IS NOT NULL;

-- 1.5 ATTACHMENTS
ALTER TABLE public.attachments
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deletion_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_attachments_trash
  ON public.attachments (deleted_at DESC)
  WHERE deleted_at IS NOT NULL;

-- 1.6 TASK_HISTORY (notas técnicas)
ALTER TABLE public.task_history
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deletion_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_task_history_notes_trash
  ON public.task_history (deleted_at DESC)
  WHERE deleted_at IS NOT NULL AND event_type = 'note_added';

-- ─── 2. POLÍTICA RLS UPDATE EN ATTACHMENTS PARA SOFT DELETE ──────────────────
DROP POLICY IF EXISTS "attachments_update_soft_delete" ON public.attachments;
CREATE POLICY "attachments_update_soft_delete" ON public.attachments
  FOR UPDATE
  USING (
    public.is_active_user()
    AND (
      public.is_admin()
      OR EXISTS (
        SELECT 1 FROM public.tasks t
        WHERE t.id = attachments.task_id
          AND t.deleted_at IS NULL
          AND public.can_access_department(t.department)
          AND (public.is_coordinator() OR uploaded_by = auth.uid())
      )
    )
  )
  WITH CHECK (
    public.is_active_user()
    AND (
      public.is_admin()
      OR EXISTS (
        SELECT 1 FROM public.tasks t
        WHERE t.id = attachments.task_id
          AND t.deleted_at IS NULL
          AND public.can_access_department(t.department)
          AND (public.is_coordinator() OR uploaded_by = auth.uid())
      )
    )
  );

-- ─── 3. FUNCIÓN UNIFICADA protect_task_history_audit() ───────────────────────
CREATE OR REPLACE FUNCTION public.protect_task_history_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleting_user TEXT := NULLIF(current_setting('vistasat.deleting_user_id', true), '');
BEGIN
  -- 1) Purga controlada desde service_role (partes o notas vencidas en papelera)
  IF current_setting('app.allow_trash_purge', true) = 'true' AND TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  -- 2) Desvinculación de actor_id durante la baja definitiva de un usuario tras 30 días
  IF TG_OP = 'UPDATE'
     AND auth.uid() IS NULL
     AND v_deleting_user IS NOT NULL
     AND OLD.actor_id::TEXT = v_deleting_user
     AND NEW.actor_id IS NULL
     AND NEW.id IS NOT DISTINCT FROM OLD.id
     AND NEW.task_id IS NOT DISTINCT FROM OLD.task_id
     AND NEW.event_type IS NOT DISTINCT FROM OLD.event_type
     AND NEW.field_name IS NOT DISTINCT FROM OLD.field_name
     AND NEW.old_value IS NOT DISTINCT FROM OLD.old_value
     AND NEW.new_value IS NOT DISTINCT FROM OLD.new_value
     AND NEW.note IS NOT DISTINCT FROM OLD.note
     AND NEW.created_at IS NOT DISTINCT FROM OLD.created_at THEN
    RETURN NEW;
  END IF;

  -- 3) El resto de eventos del historial son estrictamente inmutables
  IF OLD.event_type <> 'note_added' THEN
    RAISE EXCEPTION 'Solo se pueden editar o eliminar notas tecnicas del historial';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.task_id IS DISTINCT FROM OLD.task_id
       OR NEW.actor_id IS DISTINCT FROM OLD.actor_id
       OR NEW.event_type IS DISTINCT FROM OLD.event_type
       OR NEW.field_name IS DISTINCT FROM OLD.field_name
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'No pueden alterarse los metadatos de auditoria de una nota tecnica.';
    END IF;

    IF COALESCE(btrim(NEW.note), '') = '' THEN
      RAISE EXCEPTION 'La nota tecnica no puede quedar vacia.';
    END IF;

    NEW.note := btrim(NEW.note);
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$$;

-- ─── 4. RPC DE PURGA FÍSICA PARA NOTAS TÉCNICAS EN PAPELERA ──────────────────
CREATE OR REPLACE FUNCTION public.purge_trashed_history_notes(p_note_ids UUID[])
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted_count INT := 0;
BEGIN
  IF p_note_ids IS NULL OR COALESCE(array_length(p_note_ids, 1), 0) = 0 THEN
    RETURN 0;
  END IF;

  PERFORM set_config('app.allow_trash_purge', 'true', true);

  DELETE FROM public.task_history
  WHERE id = ANY(p_note_ids)
    AND event_type = 'note_added'
    AND deleted_at IS NOT NULL;

  GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

  PERFORM set_config('app.allow_trash_purge', 'false', true);

  RETURN v_deleted_count;
EXCEPTION WHEN OTHERS THEN
  PERFORM set_config('app.allow_trash_purge', 'false', true);
  RAISE;
END;
$$;

REVOKE ALL ON FUNCTION public.purge_trashed_history_notes(UUID[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.purge_trashed_history_notes(UUID[]) FROM anon;
REVOKE ALL ON FUNCTION public.purge_trashed_history_notes(UUID[]) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.purge_trashed_history_notes(UUID[]) TO service_role;
