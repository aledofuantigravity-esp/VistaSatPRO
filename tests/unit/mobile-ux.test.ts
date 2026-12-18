import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MOBILE_TASK_TAB_META,
  filterSectionsForMobileTab,
  getMobileTabForSection,
  type MobileTaskTab,
} from '@/lib/mobile-task-tabs';
import { getTaskSectionOrder } from '@/lib/task-layout';
import type { TaskType } from '@/types/database';

const ALL_TASK_TYPES: TaskType[] = [
  'installation',
  'rma_incident',
  'cxc_incident',
  'project_incident',
  'task',
];

describe('mobile-task-tabs y base CSS móvil', () => {
  it('particiona todas las secciones de cada tipo de parte sin pérdidas ni duplicados', () => {
    const tabIds = MOBILE_TASK_TAB_META.map((t) => t.id);
    expect(tabIds).toEqual(['work', 'communication', 'media']);

    for (const taskType of ALL_TASK_TYPES) {
      const fullOrder = getTaskSectionOrder(taskType);
      const collected: string[] = [];

      for (const tab of tabIds as MobileTaskTab[]) {
        const subset = filterSectionsForMobileTab(fullOrder, tab);
        // Mantiene el orden relativo oficial de escritorio
        const indices = subset.map((s) => fullOrder.indexOf(s));
        for (let i = 1; i < indices.length; i += 1) {
          expect(indices[i]).toBeGreaterThan(indices[i - 1]);
        }
        collected.push(...subset);
      }

      expect(collected.length).toBe(fullOrder.length);
      expect(new Set(collected).size).toBe(fullOrder.length);
      for (const key of fullOrder) {
        expect(collected).toContain(key);
      }
    }
  });

  it('asigna cada bloque funcional a la pestaña móvil correcta', () => {
    expect(getMobileTabForSection('description')).toBe('work');
    expect(getMobileTabForSection('installation_products')).toBe('work');
    expect(getMobileTabForSection('installation_workflow')).toBe('work');
    expect(getMobileTabForSection('cxc_meters')).toBe('work');
    expect(getMobileTabForSection('resolution')).toBe('work');
    expect(getMobileTabForSection('closure')).toBe('work');

    expect(getMobileTabForSection('comments')).toBe('communication');
    expect(getMobileTabForSection('technical_notes')).toBe('communication');

    expect(getMobileTabForSection('gallery')).toBe('media');
    expect(getMobileTabForSection('physical_work_order')).toBe('media');
    expect(getMobileTabForSection('materials')).toBe('media');
    expect(getMobileTabForSection('history')).toBe('media');
  });

  it('define tokens de contraste exterior móvil y animación Bottom Sheet en globals.css', () => {
    const cssPath = path.resolve(process.cwd(), 'src/app/globals.css');
    const css = fs.readFileSync(cssPath, 'utf8');

    expect(css).toContain('@media (max-width: 639px)');
    expect(css).toContain('--color-mid-grey: #4F5660');
    expect(css).toContain('.mobile-sheet-enter');
    expect(css).toContain('@keyframes sheet-slide-up');
  });
});
