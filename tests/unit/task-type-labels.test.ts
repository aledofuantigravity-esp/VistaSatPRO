import { describe, expect, it } from 'vitest';
import {
  ALL_TASK_TYPES,
  getAllowedTaskTypesForDepartment,
  getInstallationVocabulary,
  getTaskTypeDescription,
  getTaskTypeLabel,
  getTaskTypeMetaForTask,
  getTaskTypePluralLabel,
  getTaskTypeShortLabel,
  getVisibleTaskTypesForScope,
  isTaskTypeAllowedForDepartment,
  PROJECT_ALLOWED_TASK_TYPES,
  TECH_ALLOWED_TASK_TYPES,
} from '@/lib/task-type-labels';

describe('task-type-labels y reglas por departamento', () => {
  it('permite los 4 tipos de Tech y Montaje, Incidencia y Tarea en Project', () => {
    expect(getAllowedTaskTypesForDepartment('tech')).toEqual(
      TECH_ALLOWED_TASK_TYPES
    );
    expect(getAllowedTaskTypesForDepartment('tech')).toEqual([
      'installation',
      'rma_incident',
      'cxc_incident',
      'task',
    ]);
    expect(getAllowedTaskTypesForDepartment('project')).toEqual(
      PROJECT_ALLOWED_TASK_TYPES
    );
    expect(getAllowedTaskTypesForDepartment('project')).toEqual([
      'installation',
      'project_incident',
      'task',
    ]);

    expect(isTaskTypeAllowedForDepartment('installation', 'project')).toBe(true);
    expect(isTaskTypeAllowedForDepartment('project_incident', 'project')).toBe(true);
    expect(isTaskTypeAllowedForDepartment('task', 'project')).toBe(true);
    expect(isTaskTypeAllowedForDepartment('rma_incident', 'project')).toBe(false);
    expect(isTaskTypeAllowedForDepartment('cxc_incident', 'project')).toBe(false);

    expect(isTaskTypeAllowedForDepartment('rma_incident', 'tech')).toBe(true);
    expect(isTaskTypeAllowedForDepartment('cxc_incident', 'tech')).toBe(true);
    expect(isTaskTypeAllowedForDepartment('project_incident', 'tech')).toBe(false);
  });

  it('filtra los tipos visibles según ámbito Admin/usuario', () => {
    expect(getVisibleTaskTypesForScope('all')).toEqual(ALL_TASK_TYPES);
    expect(getVisibleTaskTypesForScope('tech')).toEqual(TECH_ALLOWED_TASK_TYPES);
    expect(getVisibleTaskTypesForScope('project')).toEqual(
      PROJECT_ALLOWED_TASK_TYPES
    );
  });

  it('adapta el vocabulario de instalación para Tech, Project y Global', () => {
    const tech = getInstallationVocabulary('tech');
    expect(tech.singular).toBe('Instalación');
    expect(tech.plural).toBe('Instalaciones');
    expect(tech.fileSlug).toBe('instalacion');

    const project = getInstallationVocabulary('project');
    expect(project.singular).toBe('Montaje');
    expect(project.plural).toBe('Montajes');
    expect(project.productsTitle).toBe('Productos a Montar');
    expect(project.fileSlug).toBe('montaje');

    const all = getInstallationVocabulary('all');
    expect(all.singular).toBe('Instalación/Montaje');
    expect(all.plural).toBe('Instalaciones/Montajes');
  });

  it('devuelve etiquetas singulares, plurales, cortas y descripciones contextualizadas', () => {
    expect(getTaskTypeLabel('installation', 'tech')).toBe('Instalación');
    expect(getTaskTypeLabel('installation', 'project')).toBe('Montaje');
    expect(getTaskTypeLabel('installation', 'all')).toBe('Instalación/Montaje');

    expect(getTaskTypePluralLabel('installation', 'project')).toBe('Montajes');
    expect(getTaskTypePluralLabel('project_incident', 'project')).toBe('Incidencias');
    expect(getTaskTypeLabel('project_incident', 'project')).toBe('Incidencia');
    expect(getTaskTypeDescription('project_incident', 'project')).toContain(
      'mobiliario'
    );
    expect(getTaskTypePluralLabel('installation', 'all')).toBe(
      'Instalaciones/Montajes'
    );
    expect(getTaskTypeShortLabel('installation', 'project')).toBe('Montaje');

    expect(getTaskTypeDescription('installation', 'project')).toContain(
      'montaje'
    );

    expect(
      getTaskTypeMetaForTask({ task_type: 'installation', department: 'project' })
    ).toEqual({
      label: 'Montaje',
      shortLabel: 'Montaje',
      dept: 'project',
    });
  });
});
