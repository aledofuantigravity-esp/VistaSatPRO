-- =============================================================================
-- VistaSatPRO — Migración 0045: Notificaciones de Envíos Directos de Consumibles
-- Ejecutar en Supabase SQL Editor después de 0044_equipment_consumables.sql.
-- Es idempotente: puede ejecutarse de forma segura múltiples veces.
-- =============================================================================

-- ─── 1. COLUMNA EQUIPMENT_ID EN PUBLIC.NOTIFICATIONS ───────────────────────────
ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS equipment_id UUID REFERENCES public.equipments(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_notifications_equipment_id
  ON public.notifications (equipment_id)
  WHERE equipment_id IS NOT NULL;

-- ─── 2. AMPLIAR CHECK DE NOTIFICATION.TYPE CON 'consumable_shipped' ─────────
DO $$
DECLARE
  v_constraint_name TEXT;
BEGIN
  FOR v_constraint_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.notifications'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%task_created%'
      AND pg_get_constraintdef(oid) LIKE '%comment_added%'
  LOOP
    EXECUTE format('ALTER TABLE public.notifications DROP CONSTRAINT %I', v_constraint_name);
  END LOOP;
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
    'daily_digest',
    'consumable_shipped'
  ));
