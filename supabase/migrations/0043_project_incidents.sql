-- =============================================================================
-- VistaSatPRO — Migración 0043: Partes de Incidencia de Mobiliario para Project
-- Ejecutar en Supabase SQL Editor después de 0042_security_hardening_next_level.sql.
-- Es idempotente: puede ejecutarse de forma segura múltiples veces.
--
-- Reglas implementadas:
--   1. Añade 'project_incident' al CHECK de public.tasks.task_type.
--   2. Actualiza can_access_task_type(): Project puede usar installation, project_incident
--      y task (bloquea rma_incident y cxc_incident); Tech bloquea project_incident.
--   3. Actualiza enforce_task_department_integrity(): prohíbe project_incident en Tech
--      y normaliza equipment_sn = NULL, meter_bw = NULL, meter_color = NULL,
--      is_external_machine = false en incidencias de Project.
-- =============================================================================

-- ─── 1. AMPLIAR CHECK DE TASK_TYPE EN PUBLIC.TASKS ────────────────────────────
DO $$
DECLARE
  v_constraint_name TEXT;
BEGIN
  FOR v_constraint_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.tasks'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%task_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.tasks DROP CONSTRAINT %I', v_constraint_name);
  END LOOP;
END $$;

ALTER TABLE public.tasks
  ADD CONSTRAINT tasks_task_type_check CHECK (task_type IN (
    'installation', 'rma_incident', 'cxc_incident', 'project_incident', 'task'
  ));

-- ─── 2. HELPER RLS DE ACCESO POR TIPO DE PARTE Y DEPARTAMENTO ─────────────────
CREATE OR REPLACE FUNCTION public.can_access_task_type(
  p_task_dept TEXT,
  p_task_type TEXT
)
RETURNS BOOLEAN AS $$
  SELECT CASE
    WHEN public.is_admin() THEN TRUE
    WHEN public.current_user_department() = 'project'
         AND COALESCE(p_task_type, 'rma_incident') IN ('rma_incident', 'cxc_incident')
      THEN FALSE
    WHEN p_task_dept = 'project'
         AND COALESCE(p_task_type, 'rma_incident') IN ('rma_incident', 'cxc_incident')
      THEN FALSE
    WHEN public.current_user_department() = 'tech'
         AND COALESCE(p_task_type, 'rma_incident') = 'project_incident'
      THEN FALSE
    WHEN p_task_dept = 'tech'
         AND COALESCE(p_task_type, 'rma_incident') = 'project_incident'
      THEN FALSE
    ELSE TRUE
  END;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

-- ─── 3. TRIGGER DE INTEGRIDAD DEPARTAMENTAL Y DATOS DE MOBILIARIO ─────────────
CREATE OR REPLACE FUNCTION public.enforce_task_department_integrity()
RETURNS TRIGGER AS $$
DECLARE
  v_assignee_role TEXT;
  v_assignee_dept TEXT;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    IF TG_OP = 'INSERT' THEN
      NEW.department := COALESCE(public.current_user_department(), 'tech');
    ELSIF TG_OP = 'UPDATE' AND OLD.department IS DISTINCT FROM NEW.department THEN
      RAISE EXCEPTION 'Solo un Administrador puede cambiar el departamento de un parte.';
    END IF;
  END IF;

  IF NEW.department IS NULL OR NEW.department NOT IN ('tech', 'project') THEN
    NEW.department := 'tech';
  END IF;

  -- Project: solo Montaje ('installation'), Incidencia ('project_incident') y Tarea ('task')
  IF NEW.department = 'project'
     AND COALESCE(NEW.task_type, 'rma_incident') IN ('rma_incident', 'cxc_incident') THEN
    RAISE EXCEPTION 'El departamento Project solo admite partes de tipo Montaje, Incidencia o Tarea.';
  END IF;

  -- Tech: no admite Incidencia de mobiliario exclusiva de Project
  IF NEW.department = 'tech'
     AND COALESCE(NEW.task_type, 'rma_incident') = 'project_incident' THEN
    RAISE EXCEPTION 'El tipo Incidencia de mobiliario es exclusivo del departamento Project.';
  END IF;

  -- En Incidencia de mobiliario (Project) nunca aplican Nº de Serie, contadores ni máquina externa
  IF COALESCE(NEW.task_type, 'rma_incident') = 'project_incident' THEN
    NEW.equipment_sn := NULL;
    NEW.meter_bw := NULL;
    NEW.meter_color := NULL;
    NEW.is_external_machine := false;
  END IF;

  IF NEW.assigned_to IS NOT NULL THEN
    SELECT role, department
      INTO v_assignee_role, v_assignee_dept
    FROM public.profiles
    WHERE id = NEW.assigned_to
    LIMIT 1;

    IF v_assignee_role IS NOT NULL
       AND v_assignee_role <> 'admin'
       AND v_assignee_dept IS DISTINCT FROM NEW.department THEN
      RAISE EXCEPTION 'El usuario asignado debe pertenecer al mismo departamento (%) que el parte.', NEW.department;
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
