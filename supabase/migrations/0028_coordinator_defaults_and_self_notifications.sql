-- =============================================================================
-- VistaSatPRO — Migración 0028: Defaults completos y autogestión de notificaciones
-- para Coordinadores (herencia de partes + avisos de todo su departamento)
-- Ejecutar en Supabase SQL Editor después de 0027_project_task_types.sql.
-- Es idempotente: puede ejecutarse de forma segura múltiples veces.
-- =============================================================================

-- ─── 1. GUARD TRIGGER EN PROFILES: PERMITIR A COORDINADORES EDITAR SUS PROPIAS NOTIFICACIONES ──
CREATE OR REPLACE FUNCTION public.guard_profile_notification_override()
RETURNS TRIGGER AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND public.current_user_role() <> 'admin' THEN
    -- Nunca permitir cambiar rol, departamento ni estado activo por RLS propia
    IF NEW.role IS DISTINCT FROM OLD.role
       OR NEW.is_active IS DISTINCT FROM OLD.is_active
       OR NEW.department IS DISTINCT FROM OLD.department THEN
      RAISE EXCEPTION 'Solo un Administrador o la gestión autorizada puede cambiar rol, departamento o estado activo de un perfil.';
    END IF;

    -- Solo un Coordinador activo editando su propio perfil puede modificar sus preferencias de notificación
    IF NEW.notification_preferences IS DISTINCT FROM OLD.notification_preferences
       OR NEW.notification_level IS DISTINCT FROM OLD.notification_level THEN
      IF NOT (
        public.is_active_user()
        AND public.current_user_role() = 'coordinator'
        AND OLD.id = auth.uid()
      ) THEN
        RAISE EXCEPTION 'Solo un Administrador o el propio Coordinador puede modificar las preferencias de notificaciones y Push.';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS check_profile_notification_override ON public.profiles;
CREATE TRIGGER check_profile_notification_override
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_notification_override();

-- ─── 2. TRIGGER handle_new_user(): COORDINADORES Y ADMINS NACEN CON AVISOS DE TODO SU ÁMBITO ───
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
  v_role TEXT;
  v_dept TEXT;
  v_notif_level TEXT;
  v_allow_tech_types BOOLEAN;
  v_allow_override BOOLEAN;
  v_notif_prefs JSONB;
BEGIN
  v_role := COALESCE(NEW.raw_user_meta_data->>'role', 'technician');
  IF v_role NOT IN ('admin', 'coordinator', 'technician') THEN
    v_role := 'technician';
  END IF;

  IF v_role = 'admin' THEN
    v_dept := NULL;
  ELSE
    v_dept := COALESCE(NEW.raw_user_meta_data->>'department', 'tech');
    IF v_dept NOT IN ('tech', 'project') THEN
      v_dept := 'tech';
    END IF;
  END IF;

  IF v_role IN ('admin', 'coordinator') THEN
    v_notif_level := 'all';
    v_allow_override := true;
  ELSE
    v_notif_level := 'assigned_or_created';
    v_allow_override := false;
  END IF;

  v_allow_tech_types := (v_role = 'admin' OR v_dept IS DISTINCT FROM 'project');

  v_notif_prefs := jsonb_build_object(
    'scope', v_notif_level,
    'include_unassigned_new_tasks', true,
    'include_created_by_me', true,
    'in_app_enabled', true,
    'push_enabled', true,
    'events', jsonb_build_object(
      'task_created', jsonb_build_object('in_app', true, 'push', true),
      'task_assigned', jsonb_build_object('in_app', true, 'push', true),
      'comment_added', jsonb_build_object('in_app', true, 'push', true),
      'status_changed', jsonb_build_object('in_app', true, 'push', true),
      'priority_changed', jsonb_build_object('in_app', true, 'push', true),
      'task_updated', jsonb_build_object('in_app', true, 'push', true),
      'sla_alert', jsonb_build_object('in_app', true, 'push', true)
    ),
    'task_types', jsonb_build_object(
      'installation', true,
      'rma_incident', v_allow_tech_types,
      'cxc_incident', v_allow_tech_types,
      'task', true
    ),
    'min_priority_in_app', 'low',
    'min_priority_push', 'low',
    'quiet_hours', jsonb_build_object(
      'enabled', false,
      'start', '21:00',
      'end', '08:00',
      'allow_urgent_override', true
    ),
    'allow_user_override', v_allow_override
  );

  INSERT INTO public.profiles (
    id,
    email,
    full_name,
    role,
    phone,
    department,
    notification_level,
    notification_preferences
  )
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    COALESCE(
      NEW.raw_user_meta_data->>'full_name',
      split_part(COALESCE(NEW.email, 'usuario'), '@', 1)
    ),
    v_role,
    NEW.raw_user_meta_data->>'phone',
    v_dept,
    v_notif_level,
    v_notif_prefs
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ─── 3. BACKFILL IDEMPOTENTE PARA COORDINADORES EXISTENTES ──────────────────────
-- Eleva a 'all' (Coordinación Completa de su departamento) a los coordinadores
-- existentes que aún tuvieran 'assigned_or_created' o preferencias sin inicializar.
-- Respeta sin cambios a quienes estén silenciados ('none') o ya tengan 'all'.
UPDATE public.profiles
SET
  notification_level = 'all',
  notification_preferences = jsonb_build_object(
    'scope', 'all',
    'include_unassigned_new_tasks', true,
    'include_created_by_me', true,
    'in_app_enabled', true,
    'push_enabled', true,
    'events', COALESCE(
      notification_preferences->'events',
      jsonb_build_object(
        'task_created', jsonb_build_object('in_app', true, 'push', true),
        'task_assigned', jsonb_build_object('in_app', true, 'push', true),
        'comment_added', jsonb_build_object('in_app', true, 'push', true),
        'status_changed', jsonb_build_object('in_app', true, 'push', true),
        'priority_changed', jsonb_build_object('in_app', true, 'push', true),
        'task_updated', jsonb_build_object('in_app', true, 'push', true),
        'sla_alert', jsonb_build_object('in_app', true, 'push', true)
      )
    ),
    'task_types', jsonb_build_object(
      'installation', true,
      'rma_incident', (department IS DISTINCT FROM 'project'),
      'cxc_incident', (department IS DISTINCT FROM 'project'),
      'task', true
    ),
    'min_priority_in_app', COALESCE(notification_preferences->>'min_priority_in_app', 'low'),
    'min_priority_push', COALESCE(notification_preferences->>'min_priority_push', 'low'),
    'quiet_hours', COALESCE(
      notification_preferences->'quiet_hours',
      jsonb_build_object(
        'enabled', false,
        'start', '21:00',
        'end', '08:00',
        'allow_urgent_override', true
      )
    ),
    'allow_user_override', true
  ),
  updated_at = NOW()
WHERE role = 'coordinator'
  AND notification_level <> 'none'
  AND COALESCE(notification_preferences->>'scope', 'assigned_or_created') <> 'none'
  AND (
    notification_level = 'assigned_or_created'
    OR notification_preferences IS NULL
    OR notification_preferences->>'scope' = 'assigned_or_created'
  );

-- Habilita allow_user_override = true para todos los coordinadores y admins existentes
UPDATE public.profiles
SET notification_preferences = jsonb_set(
  notification_preferences,
  '{allow_user_override}',
  'true'::jsonb,
  true
)
WHERE role IN ('admin', 'coordinator')
  AND notification_preferences IS NOT NULL
  AND COALESCE((notification_preferences->>'allow_user_override')::BOOLEAN, false) = false;
