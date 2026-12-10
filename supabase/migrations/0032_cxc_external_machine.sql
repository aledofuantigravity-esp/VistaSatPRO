-- 0032_cxc_external_machine.sql
-- Añade el indicador de Máquina externa en incidencias CXC.
-- Cuando is_external_machine = true, no es obligatorio indicar Nº de serie ni copias al cerrar el parte.

ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS is_external_machine BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN public.tasks.is_external_machine IS
  'Indica si una incidencia CXC corresponde a una máquina externa (exime de la obligatoriedad de Nº de serie y copias).';
