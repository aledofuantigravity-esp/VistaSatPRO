-- =============================================================================
-- VistaSatPRO — Migración 0035: Índices de actividad reciente por usuario
-- Ejecutar en Supabase SQL Editor. Es idempotente y no altera permisos RLS.
-- Optimiza la consulta de las últimas 20 acciones por usuario en
-- task_history, task_comments y attachments.
-- =============================================================================

CREATE INDEX IF NOT EXISTS idx_task_history_actor_created_at
  ON public.task_history (actor_id, created_at DESC)
  WHERE actor_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_task_comments_author_created_at
  ON public.task_comments (author_id, created_at DESC)
  WHERE author_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_attachments_uploaded_by_created_at
  ON public.attachments (uploaded_by, created_at DESC)
  WHERE uploaded_by IS NOT NULL;
