-- =============================================================================
-- VistaSatPRO — Migración 0029: Tipo de notificación 'daily_digest'
-- para el Resumen Matutino automático (08:00 h) de Admin y Coordinadores.
-- Ejecutar en Supabase SQL Editor después de 0028.
-- Es idempotente: puede ejecutarse de forma segura múltiples veces.
-- =============================================================================

DO $$
DECLARE
  v_constraint_name TEXT;
BEGIN
  SELECT conname INTO v_constraint_name
  FROM pg_constraint
  WHERE conrelid = 'public.notifications'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%task_created%'
    AND pg_get_constraintdef(oid) LIKE '%comment_added%';

  IF v_constraint_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.notifications DROP CONSTRAINT %I', v_constraint_name);
  END IF;
END $$;

ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_type_check CHECK (type IN (
    'task_created',
    'task_assigned',
    'task_updated',
    'status_changed',
    'priority_changed',
    'comment_added',
    'reassigned',
    'sla_alert',
    'daily_digest'
  ));
