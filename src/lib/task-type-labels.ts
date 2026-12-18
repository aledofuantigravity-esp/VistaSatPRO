import { resolveDepartment } from '@/lib/departments';
import {
  resolveTaskType,
  TASK_TYPE_META,
  type AdminDepartmentScope,
  type Department,
  type Task,
  type TaskType,
} from '@/types/database';

export const ALL_TASK_TYPES: TaskType[] = [
  'installation',
  'rma_incident',
  'cxc_incident',
  'project_incident',
  'task',
];

export const TECH_ALLOWED_TASK_TYPES: TaskType[] = [
  'installation',
  'rma_incident',
  'cxc_incident',
  'task',
];

export const PROJECT_ALLOWED_TASK_TYPES: TaskType[] = [
  'installation',
  'project_incident',
  'task',
];

export interface InstallationVocabulary {
  singular: string;
  plural: string;
  short: string;
  mobileNav: string;
  lowerSingular: string;
  lowerPlural: string;
  articleLower: string;
  articleOfLower: string;
  newAction: string;
  orderDoc: string;
  productsTitle: string;
  productsLower: string;
  scheduleTitle: string;
  finishTitle: string;
  workOrderDesc: string;
  fileSlug: string;
  closedNounPlural: string;
  finishedPhrase: string;
}

const TECH_VOCAB: InstallationVocabulary = {
  singular: 'Instalación',
  plural: 'Instalaciones',
  short: 'Instalación',
  mobileNav: 'Instal.',
  lowerSingular: 'instalación',
  lowerPlural: 'instalaciones',
  articleLower: 'la instalación',
  articleOfLower: 'de la instalación',
  newAction: 'Nueva Instalación',
  orderDoc: 'Pedido de Instalación',
  productsTitle: 'Productos a Instalar',
  productsLower: 'productos a instalar',
  scheduleTitle: 'Planificación de la Instalación',
  finishTitle: 'Finalizar Instalación',
  workOrderDesc: 'parte de instalación',
  fileSlug: 'instalacion',
  closedNounPlural: 'Instalaciones cerradas',
  finishedPhrase: 'instalación finalizada',
};

const PROJECT_VOCAB: InstallationVocabulary = {
  singular: 'Montaje',
  plural: 'Montajes',
  short: 'Montaje',
  mobileNav: 'Montajes',
  lowerSingular: 'montaje',
  lowerPlural: 'montajes',
  articleLower: 'el montaje',
  articleOfLower: 'del montaje',
  newAction: 'Nuevo Montaje',
  orderDoc: 'Pedido de Montaje',
  productsTitle: 'Productos a Montar',
  productsLower: 'productos a montar',
  scheduleTitle: 'Planificación del Montaje',
  finishTitle: 'Finalizar Montaje',
  workOrderDesc: 'parte de montaje',
  fileSlug: 'montaje',
  closedNounPlural: 'Montajes cerrados',
  finishedPhrase: 'montaje finalizado',
};

const ALL_VOCAB: InstallationVocabulary = {
  singular: 'Instalación/Montaje',
  plural: 'Instalaciones/Montajes',
  short: 'Inst./Montaje',
  mobileNav: 'Inst./Mont.',
  lowerSingular: 'instalación/montaje',
  lowerPlural: 'instalaciones/montajes',
  articleLower: 'la instalación/montaje',
  articleOfLower: 'de la instalación/montaje',
  newAction: 'Nueva Inst./Montaje',
  orderDoc: 'Pedido de Instalación/Montaje',
  productsTitle: 'Productos a Instalar/Montar',
  productsLower: 'productos a instalar/montar',
  scheduleTitle: 'Planificación de la Instalación/Montaje',
  finishTitle: 'Finalizar Instalación/Montaje',
  workOrderDesc: 'parte de instalación/montaje',
  fileSlug: 'instalacion',
  closedNounPlural: 'Instalaciones/Montajes cerrados',
  finishedPhrase: 'instalación/montaje finalizado',
};

/**
 * Indica si un tipo de parte está permitido en un departamento concreto.
 * - Project: Montaje ('installation'), Incidencia de mobiliario ('project_incident') y Tarea ('task').
 * - Tech: Instalación ('installation'), RMA ('rma_incident'), CXC ('cxc_incident') y Tarea ('task').
 */
export function isTaskTypeAllowedForDepartment(
  taskType: TaskType,
  dept?: string | null
): boolean {
  if (resolveDepartment(dept) === 'project') {
    return PROJECT_ALLOWED_TASK_TYPES.includes(taskType);
  }
  return TECH_ALLOWED_TASK_TYPES.includes(taskType);
}

/**
 * Tipos de parte permitidos al crear o filtrar en un departamento concreto.
 */
export function getAllowedTaskTypesForDepartment(
  dept?: string | null
): TaskType[] {
  return resolveDepartment(dept) === 'project'
    ? [...PROJECT_ALLOWED_TASK_TYPES]
    : [...TECH_ALLOWED_TASK_TYPES];
}

/**
 * Tipos de parte visibles según el ámbito activo (Admin Global ve los 5 tipos,
 * Project solo Montaje/Incidencia/Tarea y Tech solo Instalación/RMA/CXC/Tarea).
 */
export function getVisibleTaskTypesForScope(
  scope: AdminDepartmentScope
): TaskType[] {
  if (scope === 'project') return [...PROJECT_ALLOWED_TASK_TYPES];
  if (scope === 'tech') return [...TECH_ALLOWED_TASK_TYPES];
  return [...ALL_TASK_TYPES];
}

/**
 * Devuelve todo el vocabulario contextualizado para `installation`
 * según departamento ('tech' | 'project') o ámbito Admin ('all').
 */
export function getInstallationVocabulary(
  context: AdminDepartmentScope | Department = 'tech'
): InstallationVocabulary {
  if (context === 'project') return PROJECT_VOCAB;
  if (context === 'all') return ALL_VOCAB;
  return TECH_VOCAB;
}

/**
 * Etiqueta singular de cualquier tipo de parte según departamento o ámbito.
 */
export function getTaskTypeLabel(
  taskType: TaskType,
  context: AdminDepartmentScope | Department = 'tech'
): string {
  if (taskType === 'installation') {
    return getInstallationVocabulary(context).singular;
  }
  return TASK_TYPE_META[taskType].label;
}

/**
 * Etiqueta corta (badges, chips) de cualquier tipo de parte según departamento o ámbito.
 */
export function getTaskTypeShortLabel(
  taskType: TaskType,
  context: AdminDepartmentScope | Department = 'tech'
): string {
  if (taskType === 'installation') {
    return getInstallationVocabulary(context).short;
  }
  return TASK_TYPE_META[taskType].shortLabel;
}

/**
 * Etiqueta plural de cualquier tipo de parte para gráficas y cabeceras.
 */
export function getTaskTypePluralLabel(
  taskType: TaskType,
  context: AdminDepartmentScope | Department = 'tech'
): string {
  if (taskType === 'installation') {
    return getInstallationVocabulary(context).plural;
  }
  if (taskType === 'rma_incident') return 'Incidencias RMA';
  if (taskType === 'cxc_incident') return 'Incidencias CXC';
  if (taskType === 'project_incident') return 'Incidencias';
  return 'Tareas';
}

/**
 * Descripción contextualizada del tipo de parte (para creación de tareas).
 */
export function getTaskTypeDescription(
  taskType: TaskType,
  context: AdminDepartmentScope | Department = 'tech'
): string {
  if (taskType === 'installation' && context === 'project') {
    return 'Pedido adjunto, cotejo de mercancía, fecha acordada y parte de montaje.';
  }
  return TASK_TYPE_META[taskType].description;
}

/**
 * Devuelve la etiqueta exacta para un parte concreto mirando su `department`.
 */
export function getTaskTypeMetaForTask(
  task: Pick<Task, 'task_type' | 'department'> | null | undefined
): { label: string; shortLabel: string; dept: Department } {
  const tt = resolveTaskType(task);
  const dept = resolveDepartment(task?.department);
  return {
    label: getTaskTypeLabel(tt, dept),
    shortLabel: getTaskTypeShortLabel(tt, dept),
    dept,
  };
}
