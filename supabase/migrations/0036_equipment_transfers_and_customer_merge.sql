-- =============================================================================
-- VistaSatPRO — Migración 0036: Transferencias de equipos entre clientes
--                               y fusión atómica de clientes duplicados
-- Ejecutar en Supabase SQL Editor. Es idempotente.
-- =============================================================================

-- ─── 1. HISTORIAL DE TRANSFERENCIAS DE EQUIPOS ENTRE CLIENTES ──────────────────
CREATE TABLE IF NOT EXISTS public.equipment_transfers (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  equipment_id       UUID NOT NULL REFERENCES public.equipments(id) ON DELETE CASCADE,
  from_customer_id   UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  to_customer_id     UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  from_customer_name TEXT NOT NULL,
  to_customer_name   TEXT NOT NULL,
  from_location      TEXT,
  to_location        TEXT,
  meter_bw           INTEGER,
  meter_color        INTEGER,
  reason             TEXT,
  transferred_by     UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  transferred_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_equipment_transfers_eq_date
  ON public.equipment_transfers (equipment_id, transferred_at DESC);

ALTER TABLE public.equipment_transfers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "equipment_transfers_select_tech_admin" ON public.equipment_transfers;
CREATE POLICY "equipment_transfers_select_tech_admin" ON public.equipment_transfers
  FOR SELECT USING (
    public.is_active_user()
    AND public.can_access_department('tech')
  );

DROP POLICY IF EXISTS "equipment_transfers_insert_coord_admin" ON public.equipment_transfers;
CREATE POLICY "equipment_transfers_insert_coord_admin" ON public.equipment_transfers
  FOR INSERT WITH CHECK (
    (
      public.is_admin()
      OR (public.is_coordinator() AND public.can_access_department('tech'))
    )
    AND (transferred_by IS NULL OR transferred_by = auth.uid())
  );

DROP POLICY IF EXISTS "equipment_transfers_delete_admin" ON public.equipment_transfers;
CREATE POLICY "equipment_transfers_delete_admin" ON public.equipment_transfers
  FOR DELETE USING (public.is_admin());

-- ─── 2. ACTUALIZAR log_task_changes() PARA SOPORTAR FUSIÓN DE CLIENTES Y CXC EXTERNA ──
CREATE OR REPLACE FUNCTION public.log_task_changes()
RETURNS TRIGGER AS $$
DECLARE
  v_deleting_user TEXT := NULLIF(current_setting('vistasat.deleting_user_id', true), '');
  v_merging_customer TEXT := NULLIF(current_setting('vistasat.merging_customer', true), '');
  v_actor_override TEXT := NULLIF(current_setting('vistasat.actor_override_id', true), '');
  v_actor UUID;
  v_old_customer TEXT;
  v_new_customer TEXT;
  v_inst_label_lower TEXT := CASE WHEN NEW.department = 'project' THEN 'montaje' ELSE 'instalación' END;
  v_inst_label_cap TEXT := CASE WHEN NEW.department = 'project' THEN 'Montaje' ELSE 'Instalación' END;
  v_old_time TEXT := NULLIF(btrim(COALESCE(OLD.scheduled_time, '')), '');
  v_new_time TEXT := NULLIF(btrim(COALESCE(NEW.scheduled_time, '')), '');
  v_sched_day_old DATE;
  v_sched_day_new DATE;
  v_due_day_new DATE;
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

  -- Fusión controlada de clientes duplicados: solo muta customer_id y registra auditoría limpia
  IF v_merging_customer = '1'
     AND NEW.code IS NOT DISTINCT FROM OLD.code
     AND NEW.created_at IS NOT DISTINCT FROM OLD.created_at
     AND NEW.task_type IS NOT DISTINCT FROM OLD.task_type
     AND NEW.status IS NOT DISTINCT FROM OLD.status
     AND NEW.customer_id IS DISTINCT FROM OLD.customer_id THEN
    v_actor := COALESCE(auth.uid(), v_actor_override::UUID, NEW.created_by);
    SELECT name INTO v_old_customer FROM public.customers WHERE id = OLD.customer_id;
    SELECT name INTO v_new_customer FROM public.customers WHERE id = NEW.customer_id;
    INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
    VALUES (
      NEW.id, v_actor, 'field_updated', 'customer_id',
      COALESCE(v_old_customer, OLD.customer_id::TEXT),
      COALESCE(v_new_customer, NEW.customer_id::TEXT),
      'Cliente unificado por fusión: ' || COALESCE(v_old_customer, '—') || ' → ' || COALESCE(v_new_customer, '—')
    );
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

  -- En Incidencia CXC (no externa), el nº de serie es obligatorio al cerrar (completar)
  IF NEW.task_type = 'cxc_incident'
     AND COALESCE(NEW.is_external_machine, FALSE) = FALSE
     AND NEW.deleted_at IS NULL
     AND NEW.status = 'completed'
     AND (NEW.equipment_sn IS NULL OR btrim(NEW.equipment_sn) = '') THEN
    RAISE EXCEPTION 'Para cerrar una Incidencia CXC es obligatorio indicar el nº de serie.';
  END IF;

  -- En RMA, CXC y Tareas (todo excepto Instalación/Montaje), la resolución es obligatoria al cerrar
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

  IF COALESCE(NEW.task_type, 'rma_incident') = 'installation' THEN
    IF OLD.scheduled_dates IS DISTINCT FROM NEW.scheduled_dates THEN
      INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
      VALUES (
        NEW.id, v_actor, 'field_updated', 'scheduled_dates',
        COALESCE(ARRAY_TO_STRING(OLD.scheduled_dates, ','), NULL),
        COALESCE(ARRAY_TO_STRING(NEW.scheduled_dates, ','), NULL),
        CASE
          WHEN cardinality(NEW.scheduled_dates) = 0 THEN 'Fechas acordadas de ' || v_inst_label_lower || ' eliminadas'
          WHEN cardinality(NEW.scheduled_dates) = 1 THEN 'Fecha acordada de ' || v_inst_label_lower || ': ' || public.format_date_array_es(NEW.scheduled_dates)
          ELSE 'Fechas acordadas de ' || v_inst_label_lower || ': ' || public.format_date_array_es(NEW.scheduled_dates)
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
          WHEN cardinality(NEW.suggested_dates) = 0 THEN 'Fechas sugeridas de ' || v_inst_label_lower || ' eliminadas'
          ELSE 'Fechas sugeridas de ' || v_inst_label_lower || ': ' || public.format_date_array_es(NEW.suggested_dates)
        END
      );
    END IF;

    IF v_old_time IS DISTINCT FROM v_new_time THEN
      INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
      VALUES (
        NEW.id, v_actor, 'field_updated', 'scheduled_time',
        v_old_time, v_new_time,
        CASE
          WHEN v_new_time IS NULL THEN 'Hora opcional de ' || v_inst_label_lower || ' eliminada'
          ELSE 'Hora opcional de ' || v_inst_label_lower || ' fijada: ' || v_new_time
        END
      );
    END IF;
  ELSIF OLD.scheduled_date IS DISTINCT FROM NEW.scheduled_date THEN
    INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
    VALUES (
      NEW.id, v_actor, 'field_updated', 'scheduled_date',
      OLD.scheduled_date::TEXT, NEW.scheduled_date::TEXT,
      CASE
        WHEN NEW.scheduled_date IS NULL THEN 'Fecha límite / objetivo eliminada'
        ELSE 'Fecha límite / objetivo fijada: ' || to_char(NEW.scheduled_date AT TIME ZONE 'Europe/Madrid', 'DD/MM/YYYY')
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
        WHEN NEW.physical_work_order_attached IS FALSE THEN v_inst_label_cap || ' finalizada sin adjuntar parte de trabajo físico'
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
    v_sched_day_old := CASE WHEN OLD.scheduled_date IS NULL THEN NULL ELSE (OLD.scheduled_date AT TIME ZONE 'Europe/Madrid')::date END;
    v_sched_day_new := CASE WHEN NEW.scheduled_date IS NULL THEN NULL ELSE (NEW.scheduled_date AT TIME ZONE 'Europe/Madrid')::date END;
    v_due_day_new := CASE WHEN NEW.due_date IS NULL THEN NULL ELSE (NEW.due_date AT TIME ZONE 'Europe/Madrid')::date END;

    IF COALESCE(NEW.task_type, 'rma_incident') = 'installation' THEN
      IF NEW.due_date IS NULL THEN
        INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
        VALUES (
          NEW.id, v_actor, 'field_updated', 'due_date',
          OLD.due_date::TEXT, NULL,
          'Fecha límite SLA eliminada'
        );
      END IF;
    ELSIF v_sched_day_old IS NOT DISTINCT FROM v_sched_day_new
       OR (v_sched_day_new IS DISTINCT FROM v_due_day_new) THEN
      INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
      VALUES (
        NEW.id, v_actor, 'field_updated', 'due_date',
        OLD.due_date::TEXT, NEW.due_date::TEXT,
        CASE
          WHEN NEW.due_date IS NULL THEN 'Fecha límite / objetivo eliminada'
          ELSE 'Fecha límite / objetivo fijada: ' || to_char(NEW.due_date AT TIME ZONE 'Europe/Madrid', 'DD/MM/YYYY')
        END
      );
    END IF;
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

-- ─── 3. RPC ATÓMICA DE FUSIÓN DE CLIENTES DUPLICADOS ──────────────────────────
CREATE OR REPLACE FUNCTION public.merge_duplicate_customers(
  p_target_id UUID,
  p_duplicate_ids UUID[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_dup_ids UUID[];
  v_target public.customers%ROWTYPE;
  v_moved_tasks INTEGER := 0;
  v_moved_equipments INTEGER := 0;
  v_deleted INTEGER := 0;
BEGIN
  IF NOT public.is_active_user() OR NOT (public.is_admin() OR public.is_coordinator()) THEN
    RAISE EXCEPTION 'Solo Coordinadores y Administradores pueden fusionar clientes.';
  END IF;

  SELECT * INTO v_target FROM public.customers WHERE id = p_target_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'El cliente principal seleccionado no existe.';
  END IF;

  SELECT COALESCE(array_agg(DISTINCT id), ARRAY[]::UUID[])
  INTO v_dup_ids
  FROM unnest(COALESCE(p_duplicate_ids, ARRAY[]::UUID[])) AS id
  WHERE id IS NOT NULL AND id <> p_target_id;

  IF cardinality(v_dup_ids) = 0 THEN
    RAISE EXCEPTION 'Debes seleccionar al menos un cliente duplicado diferente al principal.';
  END IF;

  -- Completar datos de contacto vacíos del cliente principal tomando los de sus duplicados
  UPDATE public.customers t
  SET
    tax_id = COALESCE(
      NULLIF(btrim(t.tax_id), ''),
      (SELECT NULLIF(btrim(d.tax_id), '') FROM public.customers d WHERE d.id = ANY(v_dup_ids) AND NULLIF(btrim(d.tax_id), '') IS NOT NULL LIMIT 1)
    ),
    address = COALESCE(
      NULLIF(btrim(t.address), ''),
      (SELECT NULLIF(btrim(d.address), '') FROM public.customers d WHERE d.id = ANY(v_dup_ids) AND NULLIF(btrim(d.address), '') IS NOT NULL LIMIT 1)
    ),
    city = COALESCE(
      NULLIF(btrim(t.city), ''),
      (SELECT NULLIF(btrim(d.city), '') FROM public.customers d WHERE d.id = ANY(v_dup_ids) AND NULLIF(btrim(d.city), '') IS NOT NULL LIMIT 1)
    ),
    postal_code = COALESCE(
      NULLIF(btrim(t.postal_code), ''),
      (SELECT NULLIF(btrim(d.postal_code), '') FROM public.customers d WHERE d.id = ANY(v_dup_ids) AND NULLIF(btrim(d.postal_code), '') IS NOT NULL LIMIT 1)
    ),
    contact_name = COALESCE(
      NULLIF(btrim(t.contact_name), ''),
      (SELECT NULLIF(btrim(d.contact_name), '') FROM public.customers d WHERE d.id = ANY(v_dup_ids) AND NULLIF(btrim(d.contact_name), '') IS NOT NULL LIMIT 1)
    ),
    contact_phone = COALESCE(
      NULLIF(btrim(t.contact_phone), ''),
      (SELECT NULLIF(btrim(d.contact_phone), '') FROM public.customers d WHERE d.id = ANY(v_dup_ids) AND NULLIF(btrim(d.contact_phone), '') IS NOT NULL LIMIT 1)
    ),
    contact_email = COALESCE(
      NULLIF(btrim(t.contact_email), ''),
      (SELECT NULLIF(btrim(d.contact_email), '') FROM public.customers d WHERE d.id = ANY(v_dup_ids) AND NULLIF(btrim(d.contact_email), '') IS NOT NULL LIMIT 1)
    ),
    updated_at = now()
  WHERE t.id = p_target_id;

  PERFORM set_config('vistasat.merging_customer', '1', true);

  UPDATE public.tasks
  SET customer_id = p_target_id
  WHERE customer_id = ANY(v_dup_ids);
  GET DIAGNOSTICS v_moved_tasks = ROW_COUNT;

  UPDATE public.equipments
  SET customer_id = p_target_id, updated_at = now()
  WHERE customer_id = ANY(v_dup_ids);
  GET DIAGNOSTICS v_moved_equipments = ROW_COUNT;

  UPDATE public.equipment_transfers
  SET from_customer_id = p_target_id
  WHERE from_customer_id = ANY(v_dup_ids);

  UPDATE public.equipment_transfers
  SET to_customer_id = p_target_id
  WHERE to_customer_id = ANY(v_dup_ids);

  DELETE FROM public.customers
  WHERE id = ANY(v_dup_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  RETURN jsonb_build_object(
    'moved_tasks', v_moved_tasks,
    'moved_equipments', v_moved_equipments,
    'deleted_duplicates', v_deleted
  );
END;
$$;

REVOKE ALL ON FUNCTION public.merge_duplicate_customers(UUID, UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.merge_duplicate_customers(UUID, UUID[]) TO authenticated;
