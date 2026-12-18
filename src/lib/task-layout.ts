import { resolveDepartment } from '@/lib/departments';
import { getInstallationVocabulary } from '@/lib/task-type-labels';
import type { Department, MaterialItem, TaskType } from '@/types/database';

export type TaskDetailSectionKey =
  | 'description'
  | 'installation_products'
  | 'installation_workflow'
  | 'cxc_meters'
  | 'gallery'
  | 'technical_notes'
  | 'materials'
  | 'comments'
  | 'physical_work_order'
  | 'resolution'
  | 'closure'
  | 'history';

export interface TaskSectionNavItem {
  key: TaskDetailSectionKey;
  anchorId: string;
  label: string;
}

export const SECTION_ANCHOR_IDS: Record<TaskDetailSectionKey, string> = {
  description: 'sec-description',
  installation_products: 'sec-installation-products',
  installation_workflow: 'sec-installation',
  cxc_meters: 'sec-cxc',
  gallery: 'sec-gallery',
  technical_notes: 'sec-notes',
  materials: 'sec-materials',
  comments: 'sec-comments',
  physical_work_order: 'sec-physical-order',
  resolution: 'sec-resolution',
  closure: 'sec-closure',
  history: 'sec-history',
};

const QUICK_NAV_LABELS: Partial<Record<TaskDetailSectionKey, string>> = {
  installation_products: 'Productos',
  installation_workflow: 'Instalación',
  cxc_meters: 'Contadores CXC',
  gallery: 'Fotos',
  technical_notes: 'Notas',
  materials: 'Repuestos',
  comments: 'Chat',
  physical_work_order: 'Parte físico',
  resolution: 'Resolución',
  closure: 'Cierre y PDF',
  history: 'Auditoría',
};

const SECTION_ORDER_BY_TYPE: Record<TaskType, TaskDetailSectionKey[]> = {
  rma_incident: [
    'description',
    'comments',
    'gallery',
    'technical_notes',
    'materials',
    'resolution',
    'closure',
    'history',
  ],
  cxc_incident: [
    'description',
    'comments',
    'cxc_meters',
    'materials',
    'technical_notes',
    'gallery',
    'resolution',
    'closure',
    'history',
  ],
  project_incident: [
    'description',
    'installation_products',
    'comments',
    'gallery',
    'technical_notes',
    'materials',
    'resolution',
    'closure',
    'history',
  ],
  installation: [
    'description',
    'installation_products',
    'comments',
    'installation_workflow',
    'technical_notes',
    'gallery',
    'physical_work_order',
    'closure',
    'history',
  ],
  task: [
    'description',
    'comments',
    'technical_notes',
    'gallery',
    'resolution',
    'closure',
    'history',
  ],
};

/**
 * Devuelve la secuencia ordenada de bloques de la ficha de un parte según su tipo.
 * En todos los partes que llevan Resolución (RMA, CXC y Tarea), esta precede
 * inmediatamente al bloque de Cierre/Firma/PDF.
 */
export function getTaskSectionOrder(taskType: TaskType): TaskDetailSectionKey[] {
  return SECTION_ORDER_BY_TYPE[taskType] || SECTION_ORDER_BY_TYPE.rma_incident;
}

/**
 * Devuelve los accesos directos para la barra de navegación rápida de la ficha.
 */
export function getTaskQuickNavItems(
  taskType: TaskType,
  department?: Department | null
): TaskSectionNavItem[] {
  const instVocab = getInstallationVocabulary(resolveDepartment(department));
  return getTaskSectionOrder(taskType)
    .filter((key) => key !== 'description')
    .map((key) => ({
      key,
      anchorId: SECTION_ANCHOR_IDS[key],
      label:
        key === 'installation_workflow'
          ? instVocab.singular
          : key === 'installation_products' && taskType === 'project_incident'
          ? 'Mobiliario'
          : key === 'materials' && taskType === 'project_incident'
          ? 'Piezas / Rep.'
          : QUICK_NAV_LABELS[key] || key,
    }));
}

/**
 * Título y subtítulo contextuales del apartado de fotografías según tipo de parte.
 */
export function getTaskGalleryMeta(
  taskType: TaskType,
  department?: Department | null
): {
  title: string;
  subtitle: string;
} {
  const dept = resolveDepartment(department);
  switch (taskType) {
    case 'installation':
      return {
        title: dept === 'project' ? 'Fotos del Montaje' : 'Fotos de la Instalación',
        subtitle: 'Evidencias del montaje final antes del cierre',
      };
    case 'cxc_incident':
      return {
        title: 'Fotografías',
        subtitle: 'Contadores, calidad de impresión y estado del equipo',
      };
    case 'project_incident':
      return {
        title: 'Fotos de la Incidencia',
        subtitle: 'Desperfectos de mobiliario, piezas afectadas y estado tras la solución',
      };
    case 'task':
      return {
        title: 'Fotografías',
        subtitle: 'Evidencias y justificantes de la tarea',
      };
    default:
      return {
        title: 'Fotografías',
        subtitle: 'Avería inicial, diagnóstico y reparación',
      };
  }
}

function formatMaterialLabel(item: MaterialItem): string {
  const refPart = item.ref?.trim() ? `, Ref: ${item.ref.trim()}` : '';
  return `${item.name.trim()} (x${Math.max(1, Number(item.qty) || 1)}${refPart})`;
}

/**
 * Describe con precisión para el historial de auditoría qué pieza se ha añadido,
 * modificado o eliminado respecto a la lista anterior.
 */
export function describeMaterialsDiff(
  prev: MaterialItem[] | null | undefined,
  next: MaterialItem[]
): string {
  const prevList = Array.isArray(prev) ? prev : [];
  const nextList = Array.isArray(next) ? next : [];

  const prevMap = new Map(prevList.map((m) => [m.id, m]));
  const nextMap = new Map(nextList.map((m) => [m.id, m]));

  const added = nextList.filter((m) => !prevMap.has(m.id));
  const removed = prevList.filter((m) => !nextMap.has(m.id));
  const modified = nextList.filter((m) => {
    const old = prevMap.get(m.id);
    if (!old) return false;
    return (
      old.name.trim() !== m.name.trim() ||
      (old.ref || '').trim() !== (m.ref || '').trim() ||
      Math.max(1, Number(old.qty) || 1) !== Math.max(1, Number(m.qty) || 1)
    );
  });

  if (added.length === 1 && removed.length === 0 && modified.length === 0) {
    return `Pieza añadida: ${formatMaterialLabel(added[0])}`;
  }
  if (removed.length === 1 && added.length === 0 && modified.length === 0) {
    return `Pieza eliminada: ${formatMaterialLabel(removed[0])}`;
  }
  if (modified.length === 1 && added.length === 0 && removed.length === 0) {
    const old = prevMap.get(modified[0].id)!;
    return `Pieza modificada: ${formatMaterialLabel(old)} → ${formatMaterialLabel(modified[0])}`;
  }

  return `Materiales actualizados (${nextList.length} ítem/s)`;
}
