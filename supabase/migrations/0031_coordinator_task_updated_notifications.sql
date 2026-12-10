-- =============================================================================
-- VistaSatPRO — Migración 0031: Garantizar avisos completos (In-App + Push)
-- a Coordinadores en actualizaciones/adjuntos de partes de su departamento
-- Ejecutar en Supabase SQL Editor después de 0030_installation_optional_time_and_unified_dates.sql.
-- Es idempotente: puede ejecutarse múltiples veces de forma segura.
--
-- Problema resuelto:
--   La migración 0008 inicializó events.task_updated.push = false, y 0028
--   reutilizó ese objeto si ya existía, además de no actualizar coordinadores
--   que ya tenían scope = 'all' o 'assigned_only'.
--   Esta migración activa task_updated (In-App + Push), scope = 'all' y
--   los tipos de parte permitidos en todos los Coordinadores no silenciados.
-- =============================================================================

UPDATE public.profiles
SET
  notification_level = 'all',
  notification_preferences = jsonb_build_object(
    'scope', 'all',
    'include_unassigned_new_tasks', true,
    'include_created_by_me', true,
    'in_app_enabled', true,
    'push_enabled', true,
    'events', COALESCE(notification_preferences->'events', '{}'::jsonb) || jsonb_build_object(
      'task_created', jsonb_build_object(
        'in_app', COALESCE((notification_preferences#>>'{events,task_created,in_app}')::BOOLEAN, true),
        'push', COALESCE((notification_preferences#>>'{events,task_created,push}')::BOOLEAN, true)
      ),
      'task_assigned', jsonb_build_object(
        'in_app', COALESCE((notification_preferences#>>'{events,task_assigned,in_app}')::BOOLEAN, true),
        'push', COALESCE((notification_preferences#>>'{events,task_assigned,push}')::BOOLEAN, true)
      ),
      'comment_added', jsonb_build_object(
        'in_app', COALESCE((notification_preferences#>>'{events,comment_added,in_app}')::BOOLEAN, true),
        'push', COALESCE((notification_preferences#>>'{events,comment_added,push}')::BOOLEAN, true)
      ),
      'status_changed', jsonb_build_object(
        'in_app', COALESCE((notification_preferences#>>'{events,status_changed,in_app}')::BOOLEAN, true),
        'push', COALESCE((notification_preferences#>>'{events,status_changed,push}')::BOOLEAN, true)
      ),
      'priority_changed', jsonb_build_object(
        'in_app', COALESCE((notification_preferences#>>'{events,priority_changed,in_app}')::BOOLEAN, true),
        'push', COALESCE((notification_preferences#>>'{events,priority_changed,push}')::BOOLEAN, true)
      ),
      'task_updated', jsonb_build_object('in_app', true, 'push', true),
      'sla_alert', jsonb_build_object(
        'in_app', COALESCE((notification_preferences#>>'{events,sla_alert,in_app}')::BOOLEAN, true),
        'push', COALESCE((notification_preferences#>>'{events,sla_alert,push}')::BOOLEAN, true)
      )
    ),
    'task_types', jsonb_build_object(
      'installation', true,
      'rma_incident', (department IS DISTINCT FROM 'project'),
      'cxc_incident', (department IS DISTINCT FROM 'project'),
      'task', true
    ),
    'min_priority_in_app', 'low',
    'min_priority_push', 'low',
    'morning_digest', COALESCE(
      notification_preferences->'morning_digest',
      jsonb_build_object('in_app', true, 'push', true)
    ),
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
  AND COALESCE(notification_preferences->>'scope', 'all') <> 'none';
