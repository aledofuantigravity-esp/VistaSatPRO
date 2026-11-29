-- =============================================================================
-- VistaSatPRO — Migración 0019: Nº de Albarán de CRM en Incidencias CXC
-- Ejecutar en Supabase SQL Editor después de 0018_edit_delete_technical_notes.sql.
-- Es idempotente: puede ejecutarse de forma segura múltiples veces.
-- =============================================================================

ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS crm_delivery_note TEXT DEFAULT NULL;
