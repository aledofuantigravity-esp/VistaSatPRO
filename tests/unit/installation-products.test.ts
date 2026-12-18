import { describe, expect, it } from 'vitest';
import {
  formatInstallationProductsSummary,
  getEffectiveInstallationProducts,
  normalizeInstallationProductsList,
} from '@/lib/installation-products';
import type { Task } from '@/types/database';

describe('installation-products helpers', () => {
  it('normaliza nombre, cantidad >= 1 y serial_number opcional', () => {
    const res = normalizeInstallationProductsList([
      { id: 'p1', name: '  Monitor Maxhub 55  ', qty: 0, serial_number: '  SN-001  ' },
      { id: 'p2', name: 'Barra U50', qty: 2, serial_number: '   ' },
      { id: 'p3', name: '   ', qty: 1, serial_number: 'IGNORED' },
    ]);

    expect(res).toEqual([
      { id: 'p1', name: 'Monitor Maxhub 55', qty: 1, serial_number: 'SN-001' },
      { id: 'p2', name: 'Barra U50', qty: 2 },
    ]);
  });

  it('usa fallback legacy para partes de instalación antiguos con equipment_ref y equipment_sn', () => {
    const legacyTask = {
      task_type: 'installation',
      installation_products: [],
      equipment_ref: 'Ricoh IM C3500',
      equipment_sn: 'SN-OLD-44',
    } as Pick<Task, 'task_type' | 'installation_products' | 'equipment_ref' | 'equipment_sn'>;

    expect(getEffectiveInstallationProducts(legacyTask)).toEqual([
      {
        id: 'legacy-equipment',
        name: 'Ricoh IM C3500',
        qty: 1,
        serial_number: 'SN-OLD-44',
      },
    ]);

    const modernTask = {
      task_type: 'installation',
      installation_products: [
        { id: 'p1', name: 'Panel LED', qty: 2, serial_number: 'SN-NEW-1' },
      ],
      equipment_ref: 'Antiguo Ignorado',
      equipment_sn: 'SN-IGNORED',
    } as Pick<Task, 'task_type' | 'installation_products' | 'equipment_ref' | 'equipment_sn'>;

    expect(getEffectiveInstallationProducts(modernTask)).toEqual([
      { id: 'p1', name: 'Panel LED', qty: 2, serial_number: 'SN-NEW-1' },
    ]);
  });

  it('recupera mobiliario afectado sin Nº de Serie en partes project_incident', () => {
    const projectIncidentTask = {
      task_type: 'project_incident',
      installation_products: [
        { id: 'm1', name: 'Mesa reuniones 240x120', qty: 1, serial_number: 'SHOULD-STRIP' },
        { id: 'm2', name: 'Silla ergonómica', qty: 4 },
      ],
      equipment_ref: null,
      equipment_sn: null,
    } as Pick<Task, 'task_type' | 'installation_products' | 'equipment_ref' | 'equipment_sn'>;

    expect(getEffectiveInstallationProducts(projectIncidentTask)).toEqual([
      { id: 'm1', name: 'Mesa reuniones 240x120', qty: 1 },
      { id: 'm2', name: 'Silla ergonómica', qty: 4 },
    ]);
  });

  it('formatea resúmenes claros para listados con y sin S/N', () => {
    expect(
      formatInstallationProductsSummary([
        { id: 'p1', name: 'Monitor Maxhub', qty: 1, serial_number: 'SN-123' },
      ])
    ).toBe('Monitor Maxhub (S/N SN-123)');

    expect(
      formatInstallationProductsSummary([
        { id: 'p1', name: 'Monitor Maxhub', qty: 1 },
        { id: 'p2', name: 'Barra U50', qty: 2 },
      ])
    ).toBe('Monitor Maxhub (+1 más)');
  });
});
