import { describe, expect, it } from 'vitest';
import {
  describeMaterialsDiff,
  getTaskGalleryMeta,
  getTaskQuickNavItems,
  getTaskSectionOrder,
} from '@/lib/task-layout';
import type { MaterialItem, TaskType } from '@/types/database';

describe('task-layout helpers', () => {
  it('coloca Resolución inmediatamente antes de Cierre y PDF en RMA, CXC, Incidencias Project y Tareas', () => {
    for (const tType of ['rma_incident', 'cxc_incident', 'project_incident', 'task'] as TaskType[]) {
      const order = getTaskSectionOrder(tType);
      const resIdx = order.indexOf('resolution');
      const closureIdx = order.indexOf('closure');
      expect(resIdx).toBeGreaterThan(-1);
      expect(closureIdx).toBe(resIdx + 1);
    }

    const instOrder = getTaskSectionOrder('installation');
    expect(instOrder).not.toContain('resolution');
    const galIdx = instOrder.indexOf('gallery');
    const pwoIdx = instOrder.indexOf('physical_work_order');
    const instClosureIdx = instOrder.indexOf('closure');
    expect(galIdx).toBeGreaterThan(instOrder.indexOf('installation_workflow'));
    expect(pwoIdx).toBe(galIdx + 1);
    expect(instClosureIdx).toBe(pwoIdx + 1);

    for (const tType of ['rma_incident', 'cxc_incident', 'task'] as TaskType[]) {
      const order = getTaskSectionOrder(tType);
      expect(order[0]).toBe('description');
      expect(order[1]).toBe('comments');
    }

    const projIncOrder = getTaskSectionOrder('project_incident');
    expect(projIncOrder[0]).toBe('description');
    expect(projIncOrder[1]).toBe('installation_products');
    expect(projIncOrder[2]).toBe('comments');
    expect(projIncOrder.indexOf('resolution')).toBeGreaterThan(-1);
    expect(getTaskGalleryMeta('project_incident').title).toContain('Incidencia');
    expect(
      getTaskQuickNavItems('project_incident').some((n) => n.label === 'Mobiliario')
    ).toBe(true);

    expect(instOrder[0]).toBe('description');
    expect(instOrder[1]).toBe('installation_products');
    expect(instOrder[2]).toBe('comments');
  });

  it('ordena cada parte según su flujo operativo (RMA fotos arriba, CXC repuestos tras contadores)', () => {
    const rma = getTaskSectionOrder('rma_incident');
    expect(rma.indexOf('gallery')).toBeLessThan(rma.indexOf('technical_notes'));
    expect(rma.indexOf('technical_notes')).toBeLessThan(rma.indexOf('materials'));

    const cxc = getTaskSectionOrder('cxc_incident');
    expect(cxc.indexOf('materials')).toBe(cxc.indexOf('cxc_meters') + 1);
    expect(cxc.indexOf('materials')).toBeLessThan(cxc.indexOf('gallery'));

    const nav = getTaskQuickNavItems('cxc_incident');
    expect(nav.some((n) => n.anchorId === 'sec-resolution')).toBe(true);
    expect(getTaskGalleryMeta('rma_incident').title).toBe('Fotografías');
    expect(getTaskGalleryMeta('installation').title).toBe('Fotos de la Instalación');
  });

  it('genera descripciones de auditoría exactas al añadir, modificar o eliminar materiales', () => {
    const base: MaterialItem[] = [
      { id: 'm1', name: 'Rodillo presión', ref: 'REF-01', qty: 1 },
    ];

    expect(
      describeMaterialsDiff([], base)
    ).toBe('Pieza añadida: Rodillo presión (x1, Ref: REF-01)');

    expect(
      describeMaterialsDiff(base, [
        { id: 'm1', name: 'Rodillo térmico', ref: 'REF-02', qty: 3 },
      ])
    ).toBe('Pieza modificada: Rodillo presión (x1, Ref: REF-01) → Rodillo térmico (x3, Ref: REF-02)');

    expect(describeMaterialsDiff(base, [])).toBe(
      'Pieza eliminada: Rodillo presión (x1, Ref: REF-01)'
    );
  });
});
