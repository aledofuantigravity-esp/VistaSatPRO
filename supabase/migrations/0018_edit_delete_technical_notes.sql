-- =============================================================================
-- VistaSatPRO — Migración 0018: Edición y eliminación controlada de notas técnicas
-- Ejecutar en Supabase SQL Editor después de 0017_notifications_delete_own.sql.
-- Es idempotente: puede ejecutarse de forma segura múltiples veces.
--
-- Objetivo:
--   1. Eliminar las reglas heredadas (no_update_task_history / no_delete_task_history)
--      que descartaban silenciosamente cualquier UPDATE/DELETE sobre task_history.
--   2. Proteger mediante trigger el resto del historial de auditoría (solo las
--      entradas con event_type = 'note_added' pueden editarse o eliminarse).
--   3. Habilitar políticas RLS FOR UPDATE y FOR DELETE limitadas exclusivamente a:
--      - Administradores (current_user_role() = 'admin')
--      - El técnico asignado al parte (tasks.assigned_to = auth.uid())
--      - El creador del parte (tasks.created_by = auth.uid())
--      siempre que el parte no esté eliminado en papelera (deleted_at IS NULL).
-- =============================================================================

-- ─── 1. ELIMINAR REGLAS QUE BLOQUEABAN CUALQUIER UPDATE/DELETE EN TASK_HISTORY ─
DROP RULE IF EXISTS no_update_task_history ON public.task_history;
DROP RULE IF EXISTS no_delete_task_history ON public.task_history;

-- ─── 2. TRIGGER DE PROTECCIÓN DE AUDITORÍA INMUTABLE ───────────────────────────
CREATE OR REPLACE FUNCTION public.protect_task_history_audit()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.event_type <> 'note_added' THEN
    RAISE EXCEPTION 'El historial de auditoría es inmutable y solo pueden editarse o eliminarse notas técnicas.';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.task_id IS DISTINCT FROM OLD.task_id
       OR NEW.actor_id IS DISTINCT FROM OLD.actor_id
       OR NEW.event_type IS DISTINCT FROM OLD.event_type
       OR NEW.field_name IS DISTINCT FROM OLD.field_name
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'No pueden alterarse los metadatos de auditoría de una nota técnica.';
    END IF;

    IF COALESCE(btrim(NEW.note), '') = '' THEN
      RAISE EXCEPTION 'La nota técnica no puede quedar vacía.';
    END IF;

    NEW.note := btrim(NEW.note);
    RETURN NEW;
  END IF;

  RETURN OLD;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_protect_task_history_audit ON public.task_history;
CREATE TRIGGER trg_protect_task_history_audit
  BEFORE UPDATE OR DELETE ON public.task_history
  FOR EACH ROW EXECUTE FUNCTION public.protect_task_history_audit();

-- ─── 3. POLÍTICAS RLS DE EDICIÓN Y BORRADO SOLO PARA NOTAS TÉCNICAS ──────────
DROP POLICY IF EXISTS "history_update_notes_rbac" ON public.task_history;
CREATE POLICY "history_update_notes_rbac" ON public.task_history
  FOR UPDATE
  USING (
    public.is_active_user()
    AND event_type = 'note_added'
    AND EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = task_history.task_id
        AND t.deleted_at IS NULL
        AND (
          public.current_user_role() = 'admin'
          OR t.assigned_to = auth.uid()
          OR t.created_by = auth.uid()
        )
    )
  )
  WITH CHECK (
    public.is_active_user()
    AND event_type = 'note_added'
    AND EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = task_history.task_id
        AND t.deleted_at IS NULL
        AND (
          public.current_user_role() = 'admin'
          OR t.assigned_to = auth.uid()
          OR t.created_by = auth.uid()
        )
    )
  );

DROP POLICY IF EXISTS "history_delete_notes_rbac" ON public.task_history;
CREATE POLICY "history_delete_notes_rbac" ON public.task_history
  FOR DELETE
  USING (
    public.is_active_user()
    AND event_type = 'note_added'
    AND EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = task_history.task_id
        AND t.deleted_at IS NULL
        AND (
          public.current_user_role() = 'admin'
          OR t.assigned_to = auth.uid()
          OR t.created_by = auth.uid()
        )
    )
  );
