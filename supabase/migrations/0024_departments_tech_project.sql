-- =============================================================================
-- VistaSatPRO — Migración 0024: División Departamental Tech y Project
-- Ejecutar en Supabase SQL Editor después de 0023_admin_password_session_revoke.sql.
-- Es idempotente: puede ejecutarse de forma segura múltiples veces.
--
-- Reglas implementadas:
--   1. profiles.department: NULL para 'admin' (Global); 'tech' | 'project' para
--      'coordinator' y 'technician'. Existentes no-admin pasan a 'tech'.
--   2. tasks.department y parts_catalog.department ('tech' | 'project'), por
--      defecto 'tech' para todos los registros ya existentes.
--   3. customers sigue siendo compartido para todos los usuarios activos.
--   4. Aislamiento completo por departamento en RLS (profiles, tasks, history,
--      comments, attachments, parts_catalog y storage.objects) + trigger de
--      integridad en tasks + search_tasks_extended con filtro opcional p_department.
-- =============================================================================

-- ─── 1. COLUMNAS E ÍNDICES DEPARTAMENTALES ────────────────────────────────────
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS department TEXT;

UPDATE public.profiles
SET department = NULL
WHERE role = 'admin';

UPDATE public.profiles
SET department = 'tech'
WHERE role <> 'admin'
  AND (department IS NULL OR department NOT IN ('tech', 'project'));

DO $$
DECLARE
  v_constraint TEXT;
BEGIN
  FOR v_constraint IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%department%'
  LOOP
    EXECUTE format('ALTER TABLE public.profiles DROP CONSTRAINT %I', v_constraint);
  END LOOP;
END $$;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_role_department_check CHECK (
    (role = 'admin' AND department IS NULL)
    OR (role IN ('coordinator', 'technician') AND department IN ('tech', 'project'))
  );

CREATE INDEX IF NOT EXISTS idx_profiles_department
  ON public.profiles (department);

ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS department TEXT NOT NULL DEFAULT 'tech';

UPDATE public.tasks
SET department = 'tech'
WHERE department IS NULL OR department NOT IN ('tech', 'project');

DO $$
DECLARE
  v_constraint TEXT;
BEGIN
  FOR v_constraint IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.tasks'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%department%'
  LOOP
    EXECUTE format('ALTER TABLE public.tasks DROP CONSTRAINT %I', v_constraint);
  END LOOP;
END $$;

ALTER TABLE public.tasks
  ADD CONSTRAINT tasks_department_check CHECK (department IN ('tech', 'project'));

CREATE INDEX IF NOT EXISTS idx_tasks_department
  ON public.tasks (department, created_at DESC)
  WHERE deleted_at IS NULL;

ALTER TABLE public.parts_catalog
  ADD COLUMN IF NOT EXISTS department TEXT NOT NULL DEFAULT 'tech';

UPDATE public.parts_catalog
SET department = 'tech'
WHERE department IS NULL OR department NOT IN ('tech', 'project');

DO $$
DECLARE
  v_constraint TEXT;
BEGIN
  FOR v_constraint IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.parts_catalog'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%department%'
  LOOP
    EXECUTE format('ALTER TABLE public.parts_catalog DROP CONSTRAINT %I', v_constraint);
  END LOOP;
END $$;

ALTER TABLE public.parts_catalog
  ADD CONSTRAINT parts_catalog_department_check CHECK (department IN ('tech', 'project'));

CREATE INDEX IF NOT EXISTS idx_parts_catalog_department
  ON public.parts_catalog (department, name);

-- ─── 2. FUNCIONES HELPER DE DEPARTAMENTO Y ROL ────────────────────────────────
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN AS $$
  SELECT COALESCE(
    public.is_active_user() AND public.current_user_role() = 'admin',
    false
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_coordinator()
RETURNS BOOLEAN AS $$
  SELECT COALESCE(
    public.is_active_user() AND public.current_user_role() = 'coordinator',
    false
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.current_user_department()
RETURNS TEXT AS $$
  SELECT department FROM public.profiles WHERE id = auth.uid() LIMIT 1;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.can_access_department(p_dept TEXT)
RETURNS BOOLEAN AS $$
  SELECT COALESCE(
    public.is_admin()
    OR (
      public.is_active_user()
      AND public.current_user_department() IS NOT NULL
      AND public.current_user_department() = p_dept
    ),
    false
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.can_access_task_row(
  p_task_dept TEXT,
  p_assigned_to UUID,
  p_created_by UUID,
  p_deleted_by UUID,
  p_status TEXT
)
RETURNS BOOLEAN AS $$
  SELECT COALESCE(
    public.is_admin()
    OR (
      public.is_coordinator()
      AND public.can_access_department(p_task_dept)
    )
    OR (
      public.is_active_user()
      AND public.can_access_department(p_task_dept)
      AND (
        p_assigned_to = auth.uid()
        OR p_created_by = auth.uid()
        OR p_deleted_by = auth.uid()
        OR (p_assigned_to IS NULL AND p_status = 'pending')
      )
    ),
    false
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

-- ─── 3. ACTUALIZAR TRIGGER handle_new_user() ──────────────────────────────────
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
  v_role TEXT;
  v_dept TEXT;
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

  INSERT INTO public.profiles (id, email, full_name, role, phone, department)
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    COALESCE(
      NEW.raw_user_meta_data->>'full_name',
      split_part(COALESCE(NEW.email, 'usuario'), '@', 1)
    ),
    v_role,
    NEW.raw_user_meta_data->>'phone',
    v_dept
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ─── 4. TRIGGER DE INTEGRIDAD DEPARTAMENTAL EN TASKS ──────────────────────────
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

DROP TRIGGER IF EXISTS trg_enforce_task_department_integrity ON public.tasks;
CREATE TRIGGER trg_enforce_task_department_integrity
  BEFORE INSERT OR UPDATE ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION public.enforce_task_department_integrity();

-- ─── 5. POLÍTICAS RLS CON AISLAMIENTO POR DEPARTAMENTO ────────────────────────

-- PROFILES (Admin ve todos; cada departamento ve a sus coordinadores y técnicos)
DROP POLICY IF EXISTS "profiles_select" ON public.profiles;
CREATE POLICY "profiles_select" ON public.profiles
  FOR SELECT USING (
    auth.uid() = id
    OR public.is_admin()
    OR (
      public.is_active_user()
      AND role <> 'admin'
      AND department = public.current_user_department()
    )
  );

DROP POLICY IF EXISTS "profiles_update_self" ON public.profiles;
CREATE POLICY "profiles_update_self" ON public.profiles
  FOR UPDATE USING (
    (auth.uid() = id AND public.is_active_user())
    OR public.is_admin()
  )
  WITH CHECK (
    public.is_admin()
    OR (
      auth.uid() = id
      AND public.is_active_user()
      AND role = public.current_user_role()
      AND department IS NOT DISTINCT FROM public.current_user_department()
      AND is_active = true
    )
  );

-- TASKS
DROP POLICY IF EXISTS "tasks_select_rbac" ON public.tasks;
CREATE POLICY "tasks_select_rbac" ON public.tasks
  FOR SELECT USING (
    public.can_access_task_row(department, assigned_to, created_by, deleted_by, status)
  );

DROP POLICY IF EXISTS "tasks_insert_rbac" ON public.tasks;
CREATE POLICY "tasks_insert_rbac" ON public.tasks
  FOR INSERT WITH CHECK (
    public.is_admin()
    OR (
      public.is_coordinator()
      AND public.can_access_department(department)
    )
    OR (
      public.is_active_user()
      AND public.current_user_role() = 'technician'
      AND public.can_access_department(department)
      AND created_by = auth.uid()
      AND assigned_to = auth.uid()
      AND status IN ('pending', 'in_progress')
    )
  );

DROP POLICY IF EXISTS "tasks_update_rbac" ON public.tasks;
CREATE POLICY "tasks_update_rbac" ON public.tasks
  FOR UPDATE USING (
    public.can_access_task_row(department, assigned_to, created_by, deleted_by, status)
  )
  WITH CHECK (
    public.can_access_task_row(department, assigned_to, created_by, deleted_by, status)
  );

-- TASK_HISTORY
DROP POLICY IF EXISTS "history_select_rbac" ON public.task_history;
CREATE POLICY "history_select_rbac" ON public.task_history
  FOR SELECT USING (
    public.is_active_user()
    AND EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = task_history.task_id
        AND public.can_access_task_row(t.department, t.assigned_to, t.created_by, t.deleted_by, t.status)
    )
  );

DROP POLICY IF EXISTS "history_insert_auth" ON public.task_history;
CREATE POLICY "history_insert_auth" ON public.task_history
  FOR INSERT WITH CHECK (
    public.is_active_user()
    AND actor_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = task_history.task_id
        AND t.deleted_at IS NULL
        AND public.can_access_task_row(t.department, t.assigned_to, t.created_by, t.deleted_by, t.status)
    )
  );

DROP POLICY IF EXISTS "history_update_notes_rbac" ON public.task_history;
CREATE POLICY "history_update_notes_rbac" ON public.task_history
  FOR UPDATE
  USING (
    public.is_active_user()
    AND event_type = 'note_added'
    AND EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = task_history.task_id
        AND t.deleted_at IS NULL
        AND (
          public.is_admin()
          OR (public.is_coordinator() AND public.can_access_department(t.department))
          OR (
            public.can_access_department(t.department)
            AND (t.assigned_to = auth.uid() OR t.created_by = auth.uid())
          )
        )
    )
  )
  WITH CHECK (
    public.is_active_user()
    AND event_type = 'note_added'
    AND EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = task_history.task_id
        AND t.deleted_at IS NULL
        AND (
          public.is_admin()
          OR (public.is_coordinator() AND public.can_access_department(t.department))
          OR (
            public.can_access_department(t.department)
            AND (t.assigned_to = auth.uid() OR t.created_by = auth.uid())
          )
        )
    )
  );

DROP POLICY IF EXISTS "history_delete_notes_rbac" ON public.task_history;
CREATE POLICY "history_delete_notes_rbac" ON public.task_history
  FOR DELETE USING (
    public.is_active_user()
    AND event_type = 'note_added'
    AND EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = task_history.task_id
        AND t.deleted_at IS NULL
        AND (
          public.is_admin()
          OR (public.is_coordinator() AND public.can_access_department(t.department))
          OR (
            public.can_access_department(t.department)
            AND (t.assigned_to = auth.uid() OR t.created_by = auth.uid())
          )
        )
    )
  );

-- TASK_COMMENTS
DROP POLICY IF EXISTS "task_comments_select_rbac" ON public.task_comments;
CREATE POLICY "task_comments_select_rbac" ON public.task_comments
  FOR SELECT USING (
    public.is_active_user()
    AND EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = task_comments.task_id
        AND public.can_access_task_row(t.department, t.assigned_to, t.created_by, t.deleted_by, t.status)
    )
  );

DROP POLICY IF EXISTS "task_comments_insert_rbac" ON public.task_comments;
CREATE POLICY "task_comments_insert_rbac" ON public.task_comments
  FOR INSERT WITH CHECK (
    public.is_active_user()
    AND author_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = task_comments.task_id
        AND public.can_access_task_row(t.department, t.assigned_to, t.created_by, t.deleted_by, t.status)
    )
  );

-- ATTACHMENTS
DROP POLICY IF EXISTS "attachments_select_rbac" ON public.attachments;
CREATE POLICY "attachments_select_rbac" ON public.attachments
  FOR SELECT USING (
    public.is_active_user()
    AND EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = attachments.task_id
        AND public.can_access_task_row(t.department, t.assigned_to, t.created_by, t.deleted_by, t.status)
    )
  );

DROP POLICY IF EXISTS "attachments_insert_rbac" ON public.attachments;
CREATE POLICY "attachments_insert_rbac" ON public.attachments
  FOR INSERT WITH CHECK (
    public.is_active_user()
    AND uploaded_by = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = attachments.task_id
        AND public.can_access_task_row(t.department, t.assigned_to, t.created_by, t.deleted_by, t.status)
    )
  );

DROP POLICY IF EXISTS "attachments_delete_rbac" ON public.attachments;
CREATE POLICY "attachments_delete_rbac" ON public.attachments
  FOR DELETE USING (
    public.is_active_user()
    AND (
      public.is_admin()
      OR EXISTS (
        SELECT 1 FROM public.tasks t
        WHERE t.id = attachments.task_id
          AND t.deleted_at IS NULL
          AND public.can_access_department(t.department)
          AND (public.is_coordinator() OR uploaded_by = auth.uid())
      )
    )
  );

-- STORAGE OBJECTS (task-attachments)
DROP POLICY IF EXISTS "storage_read_auth" ON storage.objects;
CREATE POLICY "storage_read_auth" ON storage.objects
  FOR SELECT USING (
    bucket_id = 'task-attachments'
    AND public.is_active_user()
    AND EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id::text = (storage.foldername(name))[1]
        AND public.can_access_task_row(t.department, t.assigned_to, t.created_by, t.deleted_by, t.status)
    )
  );

DROP POLICY IF EXISTS "storage_upload_auth" ON storage.objects;
CREATE POLICY "storage_upload_auth" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'task-attachments'
    AND public.is_active_user()
    AND EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id::text = (storage.foldername(name))[1]
        AND public.can_access_task_row(t.department, t.assigned_to, t.created_by, t.deleted_by, t.status)
    )
  );

DROP POLICY IF EXISTS "storage_delete_auth" ON storage.objects;
CREATE POLICY "storage_delete_auth" ON storage.objects
  FOR DELETE USING (
    bucket_id = 'task-attachments'
    AND public.is_active_user()
    AND (
      public.is_admin()
      OR EXISTS (
        SELECT 1 FROM public.tasks t
        WHERE t.id::text = (storage.foldername(name))[1]
          AND t.deleted_at IS NULL
          AND public.can_access_department(t.department)
          AND (
            public.is_coordinator()
            OR t.assigned_to = auth.uid()
            OR EXISTS (
              SELECT 1 FROM public.attachments a
              WHERE a.storage_path = name
                AND a.uploaded_by = auth.uid()
            )
          )
      )
    )
  );

-- PARTS_CATALOG (Productos / Servicios separados por Tech y Project)
DROP POLICY IF EXISTS "parts_catalog_select_auth" ON public.parts_catalog;
CREATE POLICY "parts_catalog_select_auth" ON public.parts_catalog
  FOR SELECT USING (public.can_access_department(department));

DROP POLICY IF EXISTS "parts_catalog_insert_auth" ON public.parts_catalog;
CREATE POLICY "parts_catalog_insert_auth" ON public.parts_catalog
  FOR INSERT WITH CHECK (
    public.is_active_user()
    AND public.can_access_department(department)
    AND (created_by IS NULL OR created_by = auth.uid())
  );

DROP POLICY IF EXISTS "parts_catalog_update_coord" ON public.parts_catalog;
CREATE POLICY "parts_catalog_update_coord" ON public.parts_catalog
  FOR UPDATE USING (
    public.is_admin()
    OR (public.is_coordinator() AND public.can_access_department(department))
  )
  WITH CHECK (
    public.is_admin()
    OR (public.is_coordinator() AND public.can_access_department(department))
  );

DROP POLICY IF EXISTS "parts_catalog_delete_coord" ON public.parts_catalog;
CREATE POLICY "parts_catalog_delete_coord" ON public.parts_catalog
  FOR DELETE USING (
    public.is_admin()
    OR (public.is_coordinator() AND public.can_access_department(department))
  );

-- ─── 6. BÚSQUEDA GLOBAL CON FILTRO DEPARTAMENTAL OPCIONAL ─────────────────────
DROP FUNCTION IF EXISTS public.search_tasks_extended(TEXT, BOOLEAN, INT);

CREATE OR REPLACE FUNCTION public.search_tasks_extended(
  p_query TEXT,
  p_include_deleted BOOLEAN DEFAULT FALSE,
  p_limit INT DEFAULT 10,
  p_department TEXT DEFAULT NULL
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
          t.department,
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
    WHERE (p_include_deleted OR t.deleted_at IS NULL)
      AND (p_department IS NULL OR p_department NOT IN ('tech', 'project') OR t.department = p_department)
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

GRANT EXECUTE ON FUNCTION public.search_tasks_extended(TEXT, BOOLEAN, INT, TEXT) TO authenticated;
