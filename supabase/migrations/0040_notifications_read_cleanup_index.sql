-- =============================================================================
-- VistaSatPRO — Migración 0040 (Opcional): Índice parcial para limpieza de notificaciones leídas
-- Ejecutar en Supabase SQL Editor si deseas optimizar la purga automática de 15 días.
-- Es idempotente y opcional: la limpieza funciona también sin ejecutar este índice.
-- =============================================================================

CREATE INDEX IF NOT EXISTS idx_notifications_read_cleanup
  ON public.notifications (read_at, created_at)
  WHERE is_read = TRUE;
