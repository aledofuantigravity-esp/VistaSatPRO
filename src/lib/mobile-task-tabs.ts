import type { TaskDetailSectionKey } from '@/lib/task-layout';

export type MobileTaskTab = 'work' | 'communication' | 'media';

export const MOBILE_TASK_TAB_META: Array<{
  id: MobileTaskTab;
  label: string;
}> = [
  { id: 'work', label: 'Parte' },
  { id: 'communication', label: 'Chat y Notas' },
  { id: 'media', label: 'Fotos y Más' },
];

/**
 * Mapea cada sección de la ficha del parte a una de las 3 pestañas táctiles móviles
 * para eliminar el scroll vertical largo en Smartphone sin alterar el orden de escritorio.
 */
export function getMobileTabForSection(key: TaskDetailSectionKey): MobileTaskTab {
  switch (key) {
    case 'comments':
    case 'technical_notes':
      return 'communication';
    case 'gallery':
    case 'physical_work_order':
    case 'materials':
    case 'history':
      return 'media';
    case 'description':
    case 'installation_products':
    case 'installation_workflow':
    case 'cxc_meters':
    case 'resolution':
    case 'closure':
    default:
      return 'work';
  }
}

/**
 * Devuelve únicamente las secciones correspondientes a la pestaña móvil activa,
 * conservando su orden operativo oficial.
 */
export function filterSectionsForMobileTab(
  order: readonly TaskDetailSectionKey[],
  tab: MobileTaskTab
): TaskDetailSectionKey[] {
  return order.filter((key) => getMobileTabForSection(key) === tab);
}
