-- =============================================================================
-- VistaSatPRO — Migración 0026: Fechas Múltiples en Instalaciones
-- Ejecutar en Supabase SQL Editor después de 0025_allow_hard_delete_users.sql.
-- Es idempotente: puede ejecutarse múltiples veces de forma segura.
--
-- Objetivo:
--   1. Añadir scheduled_dates (fechas firmes acordadas) y suggested_dates
--      (fechas orientativas sugeridas al crear/editar) de tipo DATE[] en
--      public.tasks, sin límite de días y exclusivas para task_type = 'installation'.
--   2. Hacer backfill de las instalaciones existentes que tenían scheduled_date.
--   3. Indexar ambos arrays mediante índices GIN parciales.
--   4. Sincronizar bidireccionalmente scheduled_dates <-> scheduled_date mediante
--      trigger BEFORE (aa_sync_installation_dates) e impedir en BD que el rol
--      technician establezca o modifique suggested_dates.
--   5. Actualizar log_task_changes() (conservando íntegra la lógica de 0025)
--      para auditar cambios de scheduled_dates y suggested_dates en task_history.
-- =============================================================================

-- ─── 1. NUEVAS COLUMNAS EN TASKS ──────────────────────────────────────────────
ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS scheduled_dates DATE[] NOT NULL DEFAULT '{}';

ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS suggested_dates DATE[] NOT NULL DEFAULT '{}';

-- Backfill de instalaciones que ya tenían fecha acordada única
UPDATE public.tasks
SET scheduled_dates = ARRAY[(scheduled_date AT TIME ZONE 'Europe/Madrid')::date]
WHERE task_type = 'installation'
  AND scheduled_date IS NOT NULL
  AND cardinality(scheduled_dates) = 0;

-- ─── 2. ÍNDICES GIN PARCIALES ──────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_tasks_scheduled_dates
  ON public.tasks USING GIN (scheduled_dates)
  WHERE deleted_at IS NULL AND task_type = 'installation';

CREATE INDEX IF NOT EXISTS idx_tasks_suggested_dates
  ON public.tasks USING GIN (suggested_dates)
  WHERE deleted_at IS NULL AND task_type = 'installation' AND cardinality(suggested_dates) > 0;

-- ─── 3. FUNCIONES AUXILIARES DE NORMALIZACIÓN Y FORMATO ───────────────────────
CREATE OR REPLACE FUNCTION public.normalize_date_array(p_dates DATE[])
RETURNS DATE[] AS $$
BEGIN
  IF p_dates IS NULL OR cardinality(p_dates) = 0 THEN
    RETURN '{}'::DATE[];
  END IF;

  RETURN COALESCE(
    (
      SELECT ARRAY_AGG(DISTINCT d ORDER BY d)
      FROM UNNEST(p_dates) AS d
      WHERE d IS NOT NULL
    ),
    '{}'::DATE[]
  );
END;
$$ LANGUAGE plpgsql IMMUTABLE SET search_path = public;

CREATE OR REPLACE FUNCTION public.format_date_array_es(p_dates DATE[])
RETURNS TEXT AS $$
DECLARE
  v_dates DATE[] := public.normalize_date_array(p_dates);
  v_len INT := COALESCE(cardinality(v_dates), 0);
  v_is_consecutive BOOLEAN := true;
  v_i INT;
  v_preview TEXT;
BEGIN
  IF v_len = 0 THEN
    RETURN '—';
  END IF;

  IF v_len = 1 THEN
    RETURN to_char(v_dates[1], 'DD/MM/YYYY');
  END IF;

  FOR v_i IN 2..v_len LOOP
    IF v_dates[v_i] <> v_dates[v_i - 1] + 1 THEN
      v_is_consecutive := false;
      EXIT;
    END IF;
  END LOOP;

  IF v_is_consecutive THEN
    RETURN to_char(v_dates[1], 'DD/MM/YYYY') || ' – ' ||
           to_char(v_dates[v_len], 'DD/MM/YYYY') ||
           ' (' || v_len || ' días)';
  END IF;

  IF v_len <= 6 THEN
    SELECT STRING_AGG(to_char(d, 'DD/MM/YYYY'), ', ' ORDER BY d)
    INTO v_preview
    FROM UNNEST(v_dates) AS d;
    RETURN v_preview || ' (' || v_len || ' días)';
  END IF;

  SELECT STRING_AGG(to_char(d, 'DD/MM/YYYY'), ', ' ORDER BY d)
  INTO v_preview
  FROM UNNEST(v_dates[1:5]) AS d;

  RETURN v_preview || ' (+' || (v_len - 5) || ' más · ' || v_len || ' días)';
END;
$$ LANGUAGE plpgsql IMMUTABLE SET search_path = public;

-- ─── 4. TRIGGER BEFORE DE SINCRONIZACIÓN Y SEGURIDAD (INSTALACIONES) ─────────
CREATE OR REPLACE FUNCTION public.sync_installation_dates()
RETURNS TRIGGER AS $$
DECLARE
  v_deleting_user TEXT := NULLIF(current_setting('vistasat.deleting_user_id', true), '');
  v_old_sched DATE[];
  v_old_sugg DATE[];
BEGIN
  -- Respetar limpieza interna durante baja definitiva de usuario
  IF TG_OP = 'UPDATE'
     AND auth.uid() IS NULL
     AND v_deleting_user IS NOT NULL
     AND NEW.code IS NOT DISTINCT FROM OLD.code
     AND NEW.task_type IS NOT DISTINCT FROM OLD.task_type
     AND NEW.scheduled_dates IS NOT DISTINCT FROM OLD.scheduled_dates
     AND NEW.suggested_dates IS NOT DISTINCT FROM OLD.suggested_dates THEN
    RETURN NEW;
  END IF;

  -- Exclusivo para instalaciones: en el resto de tipos los arrays permanecen vacíos
  IF COALESCE(NEW.task_type, 'rma_incident') <> 'installation' THEN
    NEW.scheduled_dates := '{}'::DATE[];
    NEW.suggested_dates := '{}'::DATE[];
    RETURN NEW;
  END IF;

  NEW.scheduled_dates := public.normalize_date_array(NEW.scheduled_dates);
  NEW.suggested_dates := public.normalize_date_array(NEW.suggested_dates);

  -- Solo Admin o Coordinador pueden fijar/editar fechas sugeridas de instalación
  IF auth.uid() IS NOT NULL AND public.current_user_role() = 'technician' THEN
    IF TG_OP = 'INSERT' AND cardinality(NEW.suggested_dates) > 0 THEN
      RAISE EXCEPTION 'Solo un coordinador o administrador puede establecer fechas sugeridas de instalación.';
    END IF;
    IF TG_OP = 'UPDATE' THEN
      v_old_sugg := public.normalize_date_array(OLD.suggested_dates);
      IF NEW.suggested_dates IS DISTINCT FROM v_old_sugg THEN
        RAISE EXCEPTION 'Solo un coordinador o administrador puede modificar las fechas sugeridas de instalación.';
      END IF;
    END IF;
  END IF;

  -- Sincronización bidireccional scheduled_dates <-> scheduled_date (compatibilidad)
  IF TG_OP = 'INSERT' THEN
    IF cardinality(NEW.scheduled_dates) > 0 THEN
      NEW.scheduled_date := ((NEW.scheduled_dates[1]::TEXT || ' 12:00:00+00')::TIMESTAMPTZ);
    ELSIF NEW.scheduled_date IS NOT NULL THEN
      NEW.scheduled_dates := ARRAY[(NEW.scheduled_date AT TIME ZONE 'Europe/Madrid')::date];
    END IF;
  ELSE
    v_old_sched := public.normalize_date_array(OLD.scheduled_dates);
    IF NEW.scheduled_dates IS DISTINCT FROM v_old_sched THEN
      IF cardinality(NEW.scheduled_dates) > 0 THEN
        NEW.scheduled_date := ((NEW.scheduled_dates[1]::TEXT || ' 12:00:00+00')::TIMESTAMPTZ);
      ELSE
        NEW.scheduled_date := NULL;
      END IF;
    ELSIF NEW.scheduled_date IS DISTINCT FROM OLD.scheduled_date THEN
      IF NEW.scheduled_date IS NOT NULL THEN
        NEW.scheduled_dates := ARRAY[(NEW.scheduled_date AT TIME ZONE 'Europe/Madrid')::date];
      ELSE
        NEW.scheduled_dates := '{}'::DATE[];
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Prefijo "aa_" garantiza ejecución BEFORE antes que check_task_before_insert, on_task_updated y set_task_code
DROP TRIGGER IF EXISTS aa_sync_installation_dates ON public.tasks;
CREATE TRIGGER aa_sync_installation_dates
  BEFORE INSERT OR UPDATE ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION public.sync_installation_dates();

-- ─── 5. ACTUALIZAR log_task_changes() PARA AUDITAR FECHAS MÚLTIPLES ───────────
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

  -- Auditoría de fechas en instalaciones (multi-día) vs resto de partes (fecha única)
  IF COALESCE(NEW.task_type, 'rma_incident') = 'installation' THEN
    IF OLD.scheduled_dates IS DISTINCT FROM NEW.scheduled_dates THEN
      INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
      VALUES (
        NEW.id, v_actor, 'field_updated', 'scheduled_dates',
        COALESCE(ARRAY_TO_STRING(OLD.scheduled_dates, ','), NULL),
        COALESCE(ARRAY_TO_STRING(NEW.scheduled_dates, ','), NULL),
        CASE
          WHEN cardinality(NEW.scheduled_dates) = 0 THEN 'Fechas acordadas de instalación eliminadas'
          WHEN cardinality(NEW.scheduled_dates) = 1 THEN 'Fecha acordada de instalación: ' || public.format_date_array_es(NEW.scheduled_dates)
          ELSE 'Fechas acordadas de instalación: ' || public.format_date_array_es(NEW.scheduled_dates)
        END
      );
    END IF;

    IF OLD.suggested_dates IS DISTINCT FROM NEW.suggested_dates THEN
      INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
      VALUES (
        NEW.id, v_actor, 'field_updated', 'suggested_dates',
        COALESCE(ARRAY_TO_STRING(OLD.suggested_dates, ','), NULL),
        COALESCE(ARRAY_TO_STRING(NEW.suggested_dates, ','), NULL),
        CASE
          WHEN cardinality(NEW.suggested_dates) = 0 THEN 'Fechas sugeridas de instalación eliminadas'
          ELSE 'Fechas sugeridas de instalación: ' || public.format_date_array_es(NEW.suggested_dates)
        END
      );
    END IF;
  ELSIF OLD.scheduled_date IS DISTINCT FROM NEW.scheduled_date THEN
    INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
    VALUES (
      NEW.id, v_actor, 'field_updated', 'scheduled_date',
      OLD.scheduled_date::TEXT, NEW.scheduled_date::TEXT,
      CASE
        WHEN NEW.scheduled_date IS NULL THEN 'Fecha sugerida de intervención eliminada'
        ELSE 'Fecha sugerida de intervención: ' || to_char(NEW.scheduled_date AT TIME ZONE 'Europe/Madrid', 'DD/MM/YYYY')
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
