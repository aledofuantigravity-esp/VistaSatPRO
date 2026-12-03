-- =============================================================================
-- VistaSatPRO — Migración 0025: Eliminación completa de usuarios por Administrador
-- Ejecutar en Supabase SQL Editor después de 0024_departments_tech_project.sql.
-- Es idempotente: puede ejecutarse múltiples veces de forma segura.
--
-- Objetivo:
--   1. Permitir eliminar cuentas de usuario por completo (auth.users + profiles)
--      preservando íntegros los partes, historial, comentarios, adjuntos y clientes
--      mediante claves foráneas ON DELETE SET NULL y columnas nullable.
--   2. Adaptar protect_task_history_audit() y log_task_changes() para que la
--      limpieza controlada durante la baja de usuario conserve la inmutabilidad.
--   3. Exponer la RPC segura prepare_delete_user(p_target_id, p_actor_id, p_reassign_to)
--      ejecutable únicamente desde backend service_role para reasignar partes abiertos
--      y preparar la eliminación definitiva en Supabase Auth.
-- =============================================================================

-- ─── 1. CLAVES FORÁNEAS SEGURAS (ON DELETE SET NULL) ─────────────────────────
ALTER TABLE public.customers ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE public.tasks ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE public.task_history ALTER COLUMN actor_id DROP NOT NULL;
ALTER TABLE public.attachments ALTER COLUMN uploaded_by DROP NOT NULL;
ALTER TABLE public.task_comments ALTER COLUMN author_id DROP NOT NULL;
ALTER TABLE public.notifications ALTER COLUMN actor_id DROP NOT NULL;

DO $$
DECLARE
  v_fk RECORD;
  v_targets TEXT[][] := ARRAY[
    ARRAY['customers', 'created_by'],
    ARRAY['tasks', 'created_by'],
    ARRAY['tasks', 'assigned_to'],
    ARRAY['tasks', 'deleted_by'],
    ARRAY['tasks', 'merchandise_checked_by'],
    ARRAY['tasks', 'resolution_updated_by'],
    ARRAY['task_history', 'actor_id'],
    ARRAY['attachments', 'uploaded_by'],
    ARRAY['task_comments', 'author_id'],
    ARRAY['notifications', 'actor_id'],
    ARRAY['parts_catalog', 'created_by']
  ];
  v_pair TEXT[];
BEGIN
  FOREACH v_pair SLICE 1 IN ARRAY v_targets
  LOOP
    FOR v_fk IN
      SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class tbl ON tbl.oid = c.conrelid
      JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
      JOIN pg_attribute att ON att.attrelid = c.conrelid AND att.attnum = ANY(c.conkey)
      WHERE ns.nspname = 'public'
        AND tbl.relname = v_pair[1]
        AND att.attname = v_pair[2]
        AND c.contype = 'f'
        AND c.confrelid = 'public.profiles'::regclass
    LOOP
      EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', v_pair[1], v_fk.conname);
    END LOOP;

    IF EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = v_pair[1]
        AND column_name = v_pair[2]
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES public.profiles(id) ON DELETE SET NULL',
        v_pair[1],
        v_pair[1] || '_' || v_pair[2] || '_fkey',
        v_pair[2]
      );
    END IF;
  END LOOP;
END $$;

-- ─── 2. PROTECCIÓN DE AUDITORÍA COMPATIBLE CON BAJA DE USUARIO ────────────────
CREATE OR REPLACE FUNCTION public.protect_task_history_audit()
RETURNS TRIGGER AS $$
DECLARE
  v_deleting_user TEXT := NULLIF(current_setting('vistasat.deleting_user_id', true), '');
BEGIN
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

-- ─── 3. ACTUALIZAR TRIGGER log_task_changes() PARA BAJA DE USUARIO ─────────────
CREATE OR REPLACE FUNCTION public.log_task_changes()
RETURNS TRIGGER AS $$
DECLARE
  v_deleting_user TEXT := NULLIF(current_setting('vistasat.deleting_user_id', true), '');
  v_actor_override TEXT := NULLIF(current_setting('vistasat.actor_override_id', true), '');
  v_actor UUID;
  v_old_customer TEXT;
  v_new_customer TEXT;
BEGIN
  -- Limpieza controlada de referencias al eliminar una cuenta de usuario
  IF auth.uid() IS NULL
     AND v_deleting_user IS NOT NULL
     AND NEW.code IS NOT DISTINCT FROM OLD.code
     AND NEW.created_at IS NOT DISTINCT FROM OLD.created_at
     AND NEW.task_type IS NOT DISTINCT FROM OLD.task_type
     AND NEW.status IS NOT DISTINCT FROM OLD.status
     AND NEW.customer_id IS NOT DISTINCT FROM OLD.customer_id
     AND NEW.problem_desc IS NOT DISTINCT FROM OLD.problem_desc
     AND NEW.priority IS NOT DISTINCT FROM OLD.priority
     AND (
       NEW.assigned_to IS NOT DISTINCT FROM OLD.assigned_to
       OR (OLD.assigned_to::TEXT = v_deleting_user AND NEW.assigned_to IS NULL)
     ) THEN
    RETURN NEW;
  END IF;

  v_actor := COALESCE(auth.uid(), v_actor_override::UUID, NEW.deleted_by, NEW.created_by);

  -- Metadatos estructurales inmutables en cualquier rol
  IF NEW.code IS DISTINCT FROM OLD.code
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'El código correlativo y los metadatos de creación del parte son inmutables.';
  END IF;

  -- El tipo de tarea no debe mutarse una vez creado el parte
  IF NEW.task_type IS DISTINCT FROM OLD.task_type THEN
    RAISE EXCEPTION 'El tipo de tarea del parte no puede modificarse una vez creado.';
  END IF;

  -- Sanitización básica de URL de firma digital (solo ruta de bucket, HTTPS o PNG/JPEG/WEBP base64)
  IF NEW.client_signature_url IS NOT NULL
     AND NEW.client_signature_url !~ '^(https://|data:image/(png|jpeg|webp);base64,|[a-zA-Z0-9_-]+/)' THEN
    RAISE EXCEPTION 'Formato de firma digital no permitido.';
  END IF;

  -- En Incidencia CXC, el nº de serie es obligatorio al cerrar (completar)
  IF NEW.task_type = 'cxc_incident'
     AND NEW.deleted_at IS NULL
     AND NEW.status = 'completed'
     AND (NEW.equipment_sn IS NULL OR btrim(NEW.equipment_sn) = '') THEN
    RAISE EXCEPTION 'Para cerrar una Incidencia CXC es obligatorio indicar el nº de serie.';
  END IF;

  -- En RMA, CXC y Tareas (todo excepto Instalación), la resolución es obligatoria al cerrar
  IF COALESCE(NEW.task_type, 'rma_incident') <> 'installation'
     AND NEW.deleted_at IS NULL
     AND NEW.status = 'completed'
     AND (
       OLD.status IS DISTINCT FROM 'completed'
       OR (OLD.resolution IS NOT NULL AND btrim(OLD.resolution) <> '')
     )
     AND (NEW.resolution IS NULL OR btrim(NEW.resolution) = '') THEN
    RAISE EXCEPTION 'Para cerrar este parte es obligatorio indicar la resolución del problema.';
  END IF;

  -- Restricciones adicionales para el rol Técnico por API directa
  IF auth.uid() IS NOT NULL AND public.current_user_role() = 'technician' THEN
    IF OLD.assigned_to IS NOT NULL
       AND OLD.assigned_to IS DISTINCT FROM auth.uid()
       AND NEW.assigned_to IS DISTINCT FROM OLD.assigned_to THEN
      RAISE EXCEPTION 'Un técnico no puede reasignar un parte ya asignado a otro técnico.';
    END IF;
    IF NEW.due_date IS DISTINCT FROM OLD.due_date THEN
      RAISE EXCEPTION 'Solo un coordinador o administrador puede modificar la fecha límite (SLA).';
    END IF;
  END IF;

  IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
    NEW.deleted_by := COALESCE(auth.uid(), NEW.deleted_by, v_actor);
    INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
    VALUES (
      NEW.id,
      v_actor,
      'deleted',
      'deleted_at',
      NULL,
      NEW.deleted_at::TEXT,
      CASE
        WHEN NEW.deletion_reason IS NOT NULL AND btrim(NEW.deletion_reason) <> ''
          THEN 'Tarea enviada a la papelera. Motivo: ' || btrim(NEW.deletion_reason)
        ELSE 'Tarea enviada a la papelera'
      END
    );
  END IF;

  IF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL THEN
    NEW.deleted_by := NULL;
    NEW.deletion_reason := NULL;
    INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
    VALUES (
      NEW.id,
      v_actor,
      'restored',
      'deleted_at',
      OLD.deleted_at::TEXT,
      NULL,
      'Tarea restaurada desde la papelera'
    );
  END IF;

  IF OLD.customer_id IS DISTINCT FROM NEW.customer_id THEN
    SELECT name INTO v_old_customer FROM public.customers WHERE id = OLD.customer_id;
    SELECT name INTO v_new_customer FROM public.customers WHERE id = NEW.customer_id;
    INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
    VALUES (
      NEW.id, v_actor, 'field_updated', 'customer_id',
      COALESCE(v_old_customer, OLD.customer_id::TEXT),
      COALESCE(v_new_customer, NEW.customer_id::TEXT),
      'Cliente actualizado: ' || COALESCE(v_old_customer, '—') || ' → ' || COALESCE(v_new_customer, '—')
    );
  END IF;

  IF OLD.equipment_ref IS DISTINCT FROM NEW.equipment_ref THEN
    INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
    VALUES (
      NEW.id, v_actor, 'field_updated', 'equipment_ref',
      OLD.equipment_ref, NEW.equipment_ref,
      'Equipo actualizado: ' || COALESCE(OLD.equipment_ref, '—') || ' → ' || COALESCE(NEW.equipment_ref, '—')
    );
  END IF;

  IF OLD.equipment_sn IS DISTINCT FROM NEW.equipment_sn THEN
    INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
    VALUES (
      NEW.id, v_actor, 'field_updated', 'equipment_sn',
      OLD.equipment_sn, NEW.equipment_sn,
      'Nº de serie actualizado: ' || COALESCE(OLD.equipment_sn, '—') || ' → ' || COALESCE(NEW.equipment_sn, '—')
    );
  END IF;

  IF OLD.problem_desc IS DISTINCT FROM NEW.problem_desc THEN
    INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
    VALUES (
      NEW.id, v_actor, 'field_updated', 'problem_desc',
      OLD.problem_desc, NEW.problem_desc,
      'Descripción modificada'
    );
  END IF;

  IF OLD.scheduled_date IS DISTINCT FROM NEW.scheduled_date THEN
    INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
    VALUES (
      NEW.id, v_actor, 'field_updated', 'scheduled_date',
      OLD.scheduled_date::TEXT, NEW.scheduled_date::TEXT,
      CASE
        WHEN NEW.scheduled_date IS NULL THEN 'Fecha acordada de instalación eliminada'
        ELSE 'Fecha acordada de instalación: ' || to_char(NEW.scheduled_date AT TIME ZONE 'Europe/Madrid', 'DD/MM/YYYY HH24:MI')
      END
    );
  END IF;

  IF OLD.merchandise_check_done IS DISTINCT FROM NEW.merchandise_check_done THEN
    NEW.merchandise_checked_at := now();
    NEW.merchandise_checked_by := v_actor;
    INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
    VALUES (
      NEW.id, v_actor, 'field_updated', 'merchandise_check_done',
      OLD.merchandise_check_done::TEXT, NEW.merchandise_check_done::TEXT,
      CASE
        WHEN NEW.merchandise_check_done IS TRUE THEN 'Cotejo de mercancía: REALIZADO'
        WHEN NEW.merchandise_check_done IS FALSE THEN 'Cotejo de mercancía: NO REALIZADO'
        ELSE 'Cotejo de mercancía: Pendiente'
      END
    );
  END IF;

  IF OLD.physical_work_order_attached IS DISTINCT FROM NEW.physical_work_order_attached THEN
    INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
    VALUES (
      NEW.id, v_actor, 'field_updated', 'physical_work_order_attached',
      OLD.physical_work_order_attached::TEXT, NEW.physical_work_order_attached::TEXT,
      CASE
        WHEN NEW.physical_work_order_attached IS TRUE THEN 'Parte de trabajo físico adjuntado'
        WHEN NEW.physical_work_order_attached IS FALSE THEN 'Instalación finalizada sin adjuntar parte de trabajo físico'
        ELSE 'Estado de parte de trabajo físico restablecido'
      END
    );
  END IF;

  IF OLD.meter_bw IS DISTINCT FROM NEW.meter_bw OR OLD.meter_color IS DISTINCT FROM NEW.meter_color THEN
    INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
    VALUES (
      NEW.id, v_actor, 'field_updated', 'meters',
      COALESCE(OLD.meter_bw::TEXT, '—') || ' / ' || COALESCE(OLD.meter_color::TEXT, '—'),
      COALESCE(NEW.meter_bw::TEXT, '—') || ' / ' || COALESCE(NEW.meter_color::TEXT, '—'),
      'Contadores actualizados — B/N: ' || COALESCE(NEW.meter_bw::TEXT, '—') || ' · Color: ' || COALESCE(NEW.meter_color::TEXT, '—')
    );
  END IF;

  IF OLD.due_date IS DISTINCT FROM NEW.due_date THEN
    INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
    VALUES (
      NEW.id, v_actor, 'field_updated', 'due_date',
      OLD.due_date::TEXT, NEW.due_date::TEXT,
      CASE
        WHEN NEW.due_date IS NULL THEN 'Fecha límite SLA eliminada'
        ELSE 'Fecha límite SLA fijada: ' || to_char(NEW.due_date AT TIME ZONE 'Europe/Madrid', 'DD/MM/YYYY HH24:MI')
      END
    );
  END IF;

  IF OLD.site_contact_name IS DISTINCT FROM NEW.site_contact_name
     OR OLD.site_contact_phone IS DISTINCT FROM NEW.site_contact_phone
     OR OLD.site_address IS DISTINCT FROM NEW.site_address
     OR OLD.site_city IS DISTINCT FROM NEW.site_city THEN
    INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, note)
    VALUES (NEW.id, v_actor, 'field_updated', 'site_contact', 'Datos de contacto o dirección en sitio modificados');
  END IF;

  IF OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value)
    VALUES (NEW.id, v_actor, 'status_changed', 'status', OLD.status, NEW.status);
    IF NEW.status = 'completed' AND NEW.completed_at IS NULL THEN
      NEW.completed_at := now();
    END IF;
  END IF;

  IF OLD.priority IS DISTINCT FROM NEW.priority THEN
    INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value)
    VALUES (NEW.id, v_actor, 'priority_changed', 'priority', OLD.priority, NEW.priority);
  END IF;

  IF OLD.assigned_to IS DISTINCT FROM NEW.assigned_to THEN
    INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value)
    VALUES (
      NEW.id, v_actor,
      CASE WHEN OLD.assigned_to IS NULL THEN 'assigned' ELSE 'reassigned' END,
      'assigned_to', OLD.assigned_to::TEXT, NEW.assigned_to::TEXT
    );
    NEW.assigned_at := now();
  END IF;

  IF OLD.resolution IS DISTINCT FROM NEW.resolution THEN
    NEW.resolution_updated_at := now();
    NEW.resolution_updated_by := v_actor;
    IF NEW.resolution IS NOT NULL AND btrim(NEW.resolution) <> '' THEN
      INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
      VALUES (
        NEW.id,
        v_actor,
        'field_updated',
        'resolution',
        OLD.resolution,
        NEW.resolution,
        'Resolución registrada: ' || btrim(NEW.resolution)
      );
    END IF;
  END IF;

  IF OLD.client_signature_url IS DISTINCT FROM NEW.client_signature_url AND NEW.client_signature_url IS NOT NULL THEN
    INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, new_value)
    VALUES (NEW.id, v_actor, 'signature_captured', 'client_signature_url', COALESCE(NEW.signer_name, 'Cliente'));
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ─── 4. RPC ATÓMICA DE PREPARACIÓN PARA ELIMINAR USUARIO ─────────────────────
CREATE OR REPLACE FUNCTION public.prepare_delete_user(
  p_target_id UUID,
  p_actor_id UUID,
  p_reassign_to UUID DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
  v_target RECORD;
  v_reassign RECORD;
  v_other_active_admins INT;
  v_reassigned INT := 0;
BEGIN
  IF p_target_id IS NULL OR p_actor_id IS NULL THEN
    RAISE EXCEPTION 'Faltan identificadores obligatorios.';
  END IF;

  IF p_target_id = p_actor_id THEN
    RAISE EXCEPTION 'No puedes eliminar tu propia cuenta.';
  END IF;

  SELECT id, role, department, is_active
    INTO v_target
  FROM public.profiles
  WHERE id = p_target_id
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Usuario objetivo no encontrado.';
  END IF;

  IF v_target.role = 'admin' THEN
    SELECT COUNT(*)
      INTO v_other_active_admins
    FROM public.profiles
    WHERE role = 'admin'
      AND is_active = true
      AND id <> p_target_id;

    IF v_other_active_admins < 1 THEN
      RAISE EXCEPTION 'No puedes eliminar al último Administrador activo del sistema.';
    END IF;
  END IF;

  IF p_reassign_to IS NOT NULL THEN
    IF p_reassign_to = p_target_id THEN
      RAISE EXCEPTION 'No puedes reasignar los partes al usuario que vas a eliminar.';
    END IF;

    SELECT id, role, department, is_active
      INTO v_reassign
    FROM public.profiles
    WHERE id = p_reassign_to
    LIMIT 1;

    IF NOT FOUND OR NOT v_reassign.is_active OR v_reassign.role <> 'technician' THEN
      RAISE EXCEPTION 'El técnico de reasignación debe estar activo y tener rol Técnico.';
    END IF;

    IF v_target.role <> 'admin' AND v_reassign.department IS DISTINCT FROM v_target.department THEN
      RAISE EXCEPTION 'El técnico de reasignación debe pertenecer al mismo departamento (%).', v_target.department;
    END IF;
  END IF;

  PERFORM set_config('vistasat.deleting_user_id', p_target_id::TEXT, true);
  PERFORM set_config('vistasat.actor_override_id', p_actor_id::TEXT, true);

  IF p_reassign_to IS NOT NULL THEN
    UPDATE public.tasks
       SET assigned_to = p_reassign_to
     WHERE assigned_to = p_target_id
       AND deleted_at IS NULL
       AND status NOT IN ('completed', 'cancelled')
       AND department = v_reassign.department;
    GET DIAGNOSTICS v_reassigned = ROW_COUNT;
  END IF;

  -- Desvincular cualquier referencia al usuario borrado conservando los registros
  UPDATE public.tasks
     SET assigned_to = CASE WHEN assigned_to = p_target_id THEN NULL ELSE assigned_to END,
         created_by = CASE WHEN created_by = p_target_id THEN NULL ELSE created_by END,
         deleted_by = CASE WHEN deleted_by = p_target_id THEN NULL ELSE deleted_by END,
         merchandise_checked_by = CASE WHEN merchandise_checked_by = p_target_id THEN NULL ELSE merchandise_checked_by END,
         resolution_updated_by = CASE WHEN resolution_updated_by = p_target_id THEN NULL ELSE resolution_updated_by END
   WHERE assigned_to = p_target_id
      OR created_by = p_target_id
      OR deleted_by = p_target_id
      OR merchandise_checked_by = p_target_id
      OR resolution_updated_by = p_target_id;

  UPDATE public.task_history SET actor_id = NULL WHERE actor_id = p_target_id;
  UPDATE public.attachments SET uploaded_by = NULL WHERE uploaded_by = p_target_id;
  UPDATE public.task_comments SET author_id = NULL WHERE author_id = p_target_id;
  UPDATE public.notifications SET actor_id = NULL WHERE actor_id = p_target_id;
  UPDATE public.customers SET created_by = NULL WHERE created_by = p_target_id;
  UPDATE public.parts_catalog SET created_by = NULL WHERE created_by = p_target_id;

  DELETE FROM public.push_subscriptions WHERE user_id = p_target_id;
  DELETE FROM public.notifications WHERE recipient_id = p_target_id;

  BEGIN
    DELETE FROM auth.sessions WHERE user_id = p_target_id;
    DELETE FROM auth.refresh_tokens WHERE user_id = p_target_id::TEXT;
  EXCEPTION
    WHEN undefined_table OR undefined_column THEN NULL;
  END;

  RETURN jsonb_build_object('reassigned_tasks', v_reassigned);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth;

REVOKE ALL ON FUNCTION public.prepare_delete_user(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_delete_user(UUID, UUID, UUID) TO service_role;
