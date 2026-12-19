-- =============================================================================
-- VistaSatPRO — Migración 0047: Permitir cambiar el tipo de parte (task_type)
-- Ejecutar en Supabase SQL Editor después de 0046_consumable_shipments_trash.sql.
-- Es idempotente: puede ejecutarse de forma segura múltiples veces.
--
-- Cambios respecto a 0041_enhanced_task_audit.sql:
--   1. Elimina el bloqueo que impedía modificar task_type una vez creado el parte.
--   2. Normaliza coherencia de campos al cambiar task_type:
--      - Si pasa a 'task': desactiva tracking_enabled (las tareas internas no tienen enlace cliente).
--      - Si deja de ser 'cxc_incident': desactiva is_external_machine.
--      - Si pasa a 'installation': limpia due_date (usa scheduled_dates / suggested_dates).
--      - Si pasa a 'project_incident': limpia equipment_sn, meter_bw, meter_color e is_external_machine.
--   3. Registra el cambio en public.task_history con field_name = 'task_type' y etiquetas legibles.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.log_task_changes()
RETURNS TRIGGER AS $$
DECLARE
  v_deleting_user TEXT := NULLIF(current_setting('vistasat.deleting_user_id', true), '');
  v_merging_customer TEXT := NULLIF(current_setting('vistasat.merging_customer', true), '');
  v_actor_override TEXT := NULLIF(current_setting('vistasat.actor_override_id', true), '');
  v_actor UUID;
  v_old_customer TEXT;
  v_new_customer TEXT;
  v_old_assignee TEXT;
  v_new_assignee TEXT;
  v_old_type_label TEXT;
  v_new_type_label TEXT;
  v_inst_label_lower TEXT := CASE WHEN NEW.department = 'project' THEN 'montaje' ELSE 'instalación' END;
  v_inst_label_cap TEXT := CASE WHEN NEW.department = 'project' THEN 'Montaje' ELSE 'Instalación' END;
  v_old_time TEXT := NULLIF(btrim(COALESCE(OLD.scheduled_time, '')), '');
  v_new_time TEXT := NULLIF(btrim(COALESCE(NEW.scheduled_time, '')), '');
  v_sched_day_old DATE;
  v_sched_day_new DATE;
  v_due_day_new DATE;
  v_site_changes TEXT[];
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

  -- Normalización de coherencia al cambiar el tipo de parte (sin bloquear la operación)
  IF OLD.task_type IS DISTINCT FROM NEW.task_type THEN
    IF NEW.task_type = 'task' THEN
      NEW.tracking_enabled := FALSE;
    END IF;
    IF COALESCE(NEW.task_type, 'rma_incident') <> 'cxc_incident' THEN
      NEW.is_external_machine := FALSE;
    END IF;
    IF NEW.task_type = 'installation' THEN
      NEW.due_date := NULL;
    END IF;
    IF NEW.task_type = 'project_incident' THEN
      NEW.equipment_sn := NULL;
      NEW.meter_bw := NULL;
      NEW.meter_color := NULL;
      NEW.is_external_machine := FALSE;
    END IF;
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

  -- En RMA, CXC, Incidencia Project y Tareas (todo excepto Instalación/Montaje), la resolución es obligatoria al cerrar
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
    IF NEW.due_date IS DISTINCT FROM OLD.due_date
       AND NOT (OLD.task_type IS DISTINCT FROM NEW.task_type AND NEW.task_type = 'installation' AND NEW.due_date IS NULL) THEN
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
          THEN 'Parte enviado a la papelera. Motivo: ' || btrim(NEW.deletion_reason)
        ELSE 'Parte enviado a la papelera'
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
      'Parte restaurado desde la papelera'
    );
  END IF;

  IF OLD.task_type IS DISTINCT FROM NEW.task_type THEN
    v_old_type_label := CASE COALESCE(OLD.task_type, 'rma_incident')
      WHEN 'installation' THEN CASE WHEN OLD.department = 'project' THEN 'Montaje' ELSE 'Instalación' END
      WHEN 'rma_incident' THEN 'Incidencia RMA'
      WHEN 'cxc_incident' THEN 'Incidencia CXC'
      WHEN 'project_incident' THEN 'Incidencia'
      WHEN 'task' THEN 'Tarea'
      ELSE COALESCE(OLD.task_type, 'Incidencia RMA')
    END;
    v_new_type_label := CASE COALESCE(NEW.task_type, 'rma_incident')
      WHEN 'installation' THEN CASE WHEN NEW.department = 'project' THEN 'Montaje' ELSE 'Instalación' END
      WHEN 'rma_incident' THEN 'Incidencia RMA'
      WHEN 'cxc_incident' THEN 'Incidencia CXC'
      WHEN 'project_incident' THEN 'Incidencia'
      WHEN 'task' THEN 'Tarea'
      ELSE COALESCE(NEW.task_type, 'Incidencia RMA')
    END;
    INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
    VALUES (
      NEW.id,
      v_actor,
      'field_updated',
      'task_type',
      OLD.task_type,
      NEW.task_type,
      'Tipo de parte modificado: ' || v_old_type_label || ' → ' || v_new_type_label
    );
  END IF;

  IF OLD.department IS DISTINCT FROM NEW.department THEN
    INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
    VALUES (
      NEW.id,
      v_actor,
      'field_updated',
      'department',
      OLD.department,
      NEW.department,
      'Departamento trasladado: ' ||
        CASE WHEN OLD.department = 'project' THEN 'Project' ELSE 'Tech' END ||
        ' → ' ||
        CASE WHEN NEW.department = 'project' THEN 'Project' ELSE 'Tech' END
    );
  END IF;

  IF COALESCE(OLD.is_external_machine, FALSE) IS DISTINCT FROM COALESCE(NEW.is_external_machine, FALSE) THEN
    INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
    VALUES (
      NEW.id,
      v_actor,
      'field_updated',
      'is_external_machine',
      COALESCE(OLD.is_external_machine, FALSE)::TEXT,
      COALESCE(NEW.is_external_machine, FALSE)::TEXT,
      CASE
        WHEN COALESCE(NEW.is_external_machine, FALSE) THEN 'Marcado como máquina externa (fuera del parque)'
        ELSE 'Desmarcada máquina externa (asociada al parque)'
      END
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
      CASE
        WHEN NEW.problem_desc IS NULL OR btrim(NEW.problem_desc) = '' THEN 'Descripción eliminada'
        ELSE 'Descripción actualizada: "' || left(btrim(NEW.problem_desc), 140) ||
          CASE WHEN char_length(btrim(NEW.problem_desc)) > 140 THEN '…' ELSE '' END || '"'
      END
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
    v_site_changes := ARRAY[]::TEXT[];
    IF OLD.site_contact_name IS DISTINCT FROM NEW.site_contact_name THEN
      v_site_changes := array_append(v_site_changes, 'contacto');
    END IF;
    IF OLD.site_contact_phone IS DISTINCT FROM NEW.site_contact_phone THEN
      v_site_changes := array_append(v_site_changes, 'teléfono');
    END IF;
    IF OLD.site_address IS DISTINCT FROM NEW.site_address THEN
      v_site_changes := array_append(v_site_changes, 'dirección');
    END IF;
    IF OLD.site_city IS DISTINCT FROM NEW.site_city THEN
      v_site_changes := array_append(v_site_changes, 'localidad');
    END IF;
    INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, note)
    VALUES (
      NEW.id,
      v_actor,
      'field_updated',
      'site_contact',
      'Datos en sitio modificados (' || array_to_string(v_site_changes, ', ') || ')'
    );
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
    IF OLD.assigned_to IS NOT NULL THEN
      SELECT full_name INTO v_old_assignee FROM public.profiles WHERE id = OLD.assigned_to;
    END IF;
    IF NEW.assigned_to IS NOT NULL THEN
      SELECT full_name INTO v_new_assignee FROM public.profiles WHERE id = NEW.assigned_to;
    END IF;

    INSERT INTO public.task_history(task_id, actor_id, event_type, field_name, old_value, new_value, note)
    VALUES (
      NEW.id,
      v_actor,
      CASE WHEN OLD.assigned_to IS NULL THEN 'assigned' ELSE 'reassigned' END,
      'assigned_to',
      OLD.assigned_to::TEXT,
      NEW.assigned_to::TEXT,
      CASE
        WHEN OLD.assigned_to IS NULL AND NEW.assigned_to IS NOT NULL THEN
          'Parte asignado a ' || COALESCE(v_new_assignee, 'técnico')
        WHEN OLD.assigned_to IS NOT NULL AND NEW.assigned_to IS NULL THEN
          'Técnico desasignado (antes: ' || COALESCE(v_old_assignee, 'técnico anterior') || ')'
        ELSE
          'Reasignado: ' || COALESCE(v_old_assignee, 'Sin asignar') || ' → ' || COALESCE(v_new_assignee, 'técnico')
      END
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
