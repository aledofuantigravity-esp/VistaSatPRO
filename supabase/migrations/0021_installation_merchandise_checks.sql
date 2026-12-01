-- =============================================================================
-- VistaSatPRO — Migración 0021: Múltiples Cotejos de Mercancía con Albarán
-- Ejecutar en Supabase SQL Editor después de 0020_enhanced_global_search.sql.
-- Es idempotente: puede ejecutarse de forma segura múltiples veces.
-- =============================================================================

ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS merchandise_checks JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Actualizar RPC search_tasks_extended() para indexar también los albaranes y
-- observaciones de los cotejos de mercancía en instalaciones.
CREATE OR REPLACE FUNCTION public.search_tasks_extended(
  p_query TEXT,
  p_include_deleted BOOLEAN DEFAULT FALSE,
  p_limit INT DEFAULT 10
)
RETURNS TABLE(task_id UUID) AS $$
DECLARE
  v_norm_q TEXT;
  v_tokens TEXT[];
BEGIN
  v_norm_q := public.search_norm(p_query);
  IF char_length(v_norm_q) < 2 THEN
    RETURN;
  END IF;

  v_tokens := regexp_split_to_array(v_norm_q, '\s+');

  RETURN QUERY
  SELECT base.id
  FROM (
    SELECT
      t.id,
      t.created_at,
      t.deleted_at,
      t.status,
      public.search_norm(
        concat_ws(
          ' ',
          t.code,
          c.name,
          c.city,
          c.tax_id,
          t.equipment_ref,
          t.equipment_sn,
          t.problem_desc,
          t.resolution,
          t.resolution_notes,
          t.crm_delivery_note,
          t.site_address,
          t.site_city,
          t.site_contact_name,
          t.site_contact_phone,
          t.signer_name,
          t.merchandise_check_notes,
          t.deletion_reason,
          COALESCE(t.materials_used::text, ''),
          COALESCE(t.installation_products::text, ''),
          COALESCE(t.merchandise_checks::text, '')
        )
      ) AS haystack,
      public.search_norm(t.code) AS n_code,
      public.search_norm(t.equipment_sn) AS n_sn,
      public.search_norm(t.crm_delivery_note) AS n_crm
    FROM public.tasks t
    LEFT JOIN public.customers c ON c.id = t.customer_id
    WHERE p_include_deleted OR t.deleted_at IS NULL
  ) AS base
  WHERE (
    SELECT COALESCE(bool_and(base.haystack LIKE '%' || tok || '%'), FALSE)
    FROM unnest(v_tokens) AS tok
  )
  ORDER BY
    (
      CASE
        WHEN base.n_code = v_norm_q OR base.n_sn = v_norm_q OR base.n_crm = v_norm_q THEN 1000
        WHEN base.n_code LIKE v_norm_q || '%' OR base.n_sn LIKE v_norm_q || '%' OR base.n_crm LIKE v_norm_q || '%' THEN 600
        WHEN base.n_code LIKE '%' || v_norm_q || '%' OR base.n_sn LIKE '%' || v_norm_q || '%' OR base.n_crm LIKE '%' || v_norm_q || '%' THEN 400
        ELSE 100
      END
      + CASE WHEN base.deleted_at IS NOT NULL THEN -200 ELSE 0 END
      + CASE WHEN base.deleted_at IS NULL AND base.status NOT IN ('completed', 'cancelled') THEN 40 ELSE 0 END
    ) DESC,
    base.created_at DESC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 10), 25));
END;
$$ LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public;

GRANT EXECUTE ON FUNCTION public.search_tasks_extended(TEXT, BOOLEAN, INT) TO authenticated;
