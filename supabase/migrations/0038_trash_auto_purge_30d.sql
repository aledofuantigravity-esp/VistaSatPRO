-- 0038_trash_auto_purge_30d.sql
-- Permite el borrado físico definitivo EXCLUSIVAMENTE de partes que estén en la papelera
-- (deleted_at IS NOT NULL) mediante la función RPC purge_trashed_tasks ejecutada por service_role.

CREATE OR REPLACE FUNCTION public.prevent_physical_task_delete()
RETURNS TRIGGER AS $$
BEGIN
  IF current_setting('app.allow_trash_purge', true) = 'true' AND OLD.deleted_at IS NOT NULL THEN
    RETURN OLD;
  END IF;

  RAISE EXCEPTION 'El borrado fisico de partes esta prohibido. Use soft delete (deleted_at) o purge_trashed_tasks sobre partes en papelera.';
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.protect_task_history_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Permitir el borrado en cascada exclusivamente durante la purga controlada de la papelera
  IF current_setting('app.allow_trash_purge', true) = 'true' AND TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  IF OLD.event_type <> 'note_added' THEN
    RAISE EXCEPTION 'Solo se pueden editar o eliminar notas tecnicas del historial';
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.event_type <> 'note_added' THEN
    RAISE EXCEPTION 'No se puede cambiar el tipo de evento de una nota';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.purge_trashed_tasks(p_task_ids UUID[])
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted_count INT := 0;
BEGIN
  IF p_task_ids IS NULL OR COALESCE(array_length(p_task_ids, 1), 0) = 0 THEN
    RETURN 0;
  END IF;

  PERFORM set_config('app.allow_trash_purge', 'true', true);

  DELETE FROM public.tasks
  WHERE id = ANY(p_task_ids)
    AND deleted_at IS NOT NULL;

  GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

  PERFORM set_config('app.allow_trash_purge', 'false', true);

  RETURN v_deleted_count;
EXCEPTION WHEN OTHERS THEN
  PERFORM set_config('app.allow_trash_purge', 'false', true);
  RAISE;
END;
$$;

REVOKE ALL ON FUNCTION public.purge_trashed_tasks(UUID[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.purge_trashed_tasks(UUID[]) FROM anon;
REVOKE ALL ON FUNCTION public.purge_trashed_tasks(UUID[]) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.purge_trashed_tasks(UUID[]) TO service_role;
