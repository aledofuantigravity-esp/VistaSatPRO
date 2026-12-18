import { describe, expect, it } from 'vitest';
import {
  canViewerSeeTrashItem,
  filterAndSortUnifiedTrash,
  getTrashCutoffIso,
  getTrashExpirationInfo,
  isTaskExpiredInTrash,
  TRASH_RETENTION_DAYS,
  TRASH_URGENT_WARNING_DAYS,
  type UnifiedTrashItem,
} from '@/lib/trash-purge';

const MS_PER_DAY = 86_400_000;

describe('trash-purge helpers (retención de 30 días naturales)', () => {
  const nowMs = Date.UTC(2026, 3, 15, 10, 0, 0); // 15/04/2026 10:00:00 UTC

  it('calcula el instante de corte exacto a 30 días naturales', () => {
    const cutoff = getTrashCutoffIso(TRASH_RETENTION_DAYS, nowMs);
    expect(cutoff).toBe(new Date(nowMs - 30 * MS_PER_DAY).toISOString());
  });

  it('no marca como vencido un parte con 29 días en papelera', () => {
    const deletedAt = new Date(nowMs - 29 * MS_PER_DAY).toISOString();
    expect(isTaskExpiredInTrash(deletedAt, nowMs)).toBe(false);

    const info = getTrashExpirationInfo(deletedAt, nowMs);
    expect(info.isExpired).toBe(false);
    expect(info.isUrgent).toBe(true);
    expect(info.daysRemaining).toBe(1);
    expect(info.label).toBe('Se borra mañana (1 día)');
  });

  it('marca como vencido exactamente a los 30 días y a los 30 días + 1 ms', () => {
    const deletedExact30d = new Date(nowMs - 30 * MS_PER_DAY).toISOString();
    const deletedOver30d = new Date(nowMs - 30 * MS_PER_DAY - 1).toISOString();

    expect(isTaskExpiredInTrash(deletedExact30d, nowMs)).toBe(true);
    expect(isTaskExpiredInTrash(deletedOver30d, nowMs)).toBe(true);

    const info = getTrashExpirationInfo(deletedOver30d, nowMs);
    expect(info.isExpired).toBe(true);
    expect(info.isUrgent).toBe(true);
    expect(info.daysRemaining).toBe(0);
    expect(info.shortLabel).toBe('Vencido');
    expect(info.label).toBe('Pendiente de borrado definitivo');
  });

  it('formatea correctamente menos de 24 horas restantes', () => {
    const deletedAt = new Date(nowMs - (30 * MS_PER_DAY - 5 * 3_600_000)).toISOString();
    const info = getTrashExpirationInfo(deletedAt, nowMs);

    expect(info.isExpired).toBe(false);
    expect(info.isUrgent).toBe(true);
    expect(info.daysRemaining).toBe(0);
    expect(info.hoursRemaining).toBe(5);
    expect(info.shortLabel).toBe('5h');
    expect(info.label).toBe('Se borra en 5 h');

    const lessThanHour = new Date(nowMs - (30 * MS_PER_DAY - 1_800_000)).toISOString();
    expect(getTrashExpirationInfo(lessThanHour, nowMs).label).toBe('Se borra en menos de 1 h');
  });

  it('distingue entre aviso urgente (<= 7 días) y no urgente (> 7 días)', () => {
    const deletedUrgent = new Date(
      nowMs - (TRASH_RETENTION_DAYS - TRASH_URGENT_WARNING_DAYS) * MS_PER_DAY
    ).toISOString();
    const urgentInfo = getTrashExpirationInfo(deletedUrgent, nowMs);
    expect(urgentInfo.daysRemaining).toBe(7);
    expect(urgentInfo.isUrgent).toBe(true);
    expect(urgentInfo.label).toBe('Se borra en 7 días');

    const deletedNormal = new Date(nowMs - 10 * MS_PER_DAY).toISOString();
    const normalInfo = getTrashExpirationInfo(deletedNormal, nowMs);
    expect(normalInfo.daysRemaining).toBe(20);
    expect(normalInfo.isUrgent).toBe(false);
    expect(normalInfo.shortLabel).toBe('20d');
    expect(normalInfo.label).toBe('Se borra en 20 días');
  });

  it('maneja de forma segura fechas nulas o inválidas', () => {
    expect(isTaskExpiredInTrash(null, nowMs)).toBe(false);
    expect(isTaskExpiredInTrash(undefined, nowMs)).toBe(false);
    expect(isTaskExpiredInTrash('fecha-invalida', nowMs)).toBe(false);

    const nullInfo = getTrashExpirationInfo(null, nowMs);
    expect(nullInfo.isExpired).toBe(false);
    expect(nullInfo.daysRemaining).toBe(30);
    expect(nullInfo.expiresAtIso).toBeNull();

    const invalidInfo = getTrashExpirationInfo('no-es-fecha', nowMs);
    expect(invalidInfo.isExpired).toBe(false);
    expect(invalidInfo.daysRemaining).toBe(30);
    expect(invalidInfo.expiresAtIso).toBeNull();
  });
});

describe('Papelera General Unificada (visibilidad por rol y filtrado)', () => {
  const admin = { id: 'u-admin', role: 'admin' as const, department: null };
  const coordTech = { id: 'u-ctech', role: 'coordinator' as const, department: 'tech' as const };
  const coordProj = { id: 'u-cproj', role: 'coordinator' as const, department: 'project' as const };
  const tech1 = { id: 'u-tech1', role: 'technician' as const, department: 'tech' as const };
  const tech2 = { id: 'u-tech2', role: 'technician' as const, department: 'tech' as const };

  const taskTechByTech1 = { entityType: 'task' as const, department: 'tech' as const, deletedBy: 'u-tech1' };
  const taskProjByCoord = { entityType: 'task' as const, department: 'project' as const, deletedBy: 'u-cproj' };
  const deletedUserTech = { entityType: 'user' as const, department: 'tech' as const, deletedBy: 'u-admin' };
  const customerTech = { entityType: 'customer' as const, department: 'tech' as const, deletedBy: 'u-ctech' };
  const customerGlobalByAdmin = { entityType: 'customer' as const, department: null, deletedBy: 'u-admin' };

  it('permite al Administrador ver toda la papelera y acotar por ámbito si se indica', () => {
    expect(canViewerSeeTrashItem(admin, taskTechByTech1, 'all')).toBe(true);
    expect(canViewerSeeTrashItem(admin, taskProjByCoord, 'all')).toBe(true);
    expect(canViewerSeeTrashItem(admin, deletedUserTech, 'all')).toBe(true);
    expect(canViewerSeeTrashItem(admin, customerGlobalByAdmin, 'all')).toBe(true);

    expect(canViewerSeeTrashItem(admin, taskTechByTech1, 'tech')).toBe(true);
    expect(canViewerSeeTrashItem(admin, taskProjByCoord, 'tech')).toBe(false);
    expect(canViewerSeeTrashItem(admin, customerGlobalByAdmin, 'tech')).toBe(true);
  });

  it('limita a los Coordinadores únicamente a su departamento y oculta usuarios eliminados', () => {
    expect(canViewerSeeTrashItem(coordTech, taskTechByTech1)).toBe(true);
    expect(canViewerSeeTrashItem(coordTech, customerTech)).toBe(true);
    expect(canViewerSeeTrashItem(coordTech, taskProjByCoord)).toBe(false);
    expect(canViewerSeeTrashItem(coordTech, deletedUserTech)).toBe(false);
    expect(canViewerSeeTrashItem(coordTech, customerGlobalByAdmin)).toBe(false);

    expect(canViewerSeeTrashItem(coordProj, taskProjByCoord)).toBe(true);
    expect(canViewerSeeTrashItem(coordProj, taskTechByTech1)).toBe(false);
  });

  it('limita a los Técnicos estrictamente a los elementos que hayan borrado ellos mismos', () => {
    expect(canViewerSeeTrashItem(tech1, taskTechByTech1)).toBe(true);
    expect(canViewerSeeTrashItem(tech2, taskTechByTech1)).toBe(false);
    expect(canViewerSeeTrashItem(tech1, customerTech)).toBe(false);
  });

  it('filtra por categoría, búsqueda sin tildes y ordena correctamente', () => {
    const sampleItems: UnifiedTrashItem[] = [
      {
        id: '1',
        entityType: 'customer',
        title: 'Clínica Andalucía S.L.',
        subtitle: 'Sevilla · B12345678',
        meta: 'María López',
        department: 'tech',
        deletedAt: '2026-04-10T10:00:00.000Z',
        deletedBy: 'u-ctech',
        deletedByName: 'Coordinador Tech',
        deletionReason: 'Duplicado antiguo',
      },
      {
        id: '2',
        entityType: 'task',
        title: 'VS-2026-0099',
        subtitle: 'Farmacia Central',
        meta: 'Error de alimentación',
        department: 'tech',
        deletedAt: '2026-04-14T10:00:00.000Z',
        deletedBy: 'u-tech1',
        deletedByName: 'Felipe',
        deletionReason: null,
      },
      {
        id: '3',
        entityType: 'attachment',
        title: 'Albarán firmado.pdf',
        subtitle: 'Parte VS-2026-0050',
        meta: '320 KB',
        department: 'project',
        deletedAt: '2026-04-02T10:00:00.000Z',
        deletedBy: 'u-cproj',
        deletedByName: 'Coordinador Project',
        deletionReason: 'Archivo erróneo',
      },
    ];

    const bySearch = filterAndSortUnifiedTrash(sampleItems, {
      typeFilter: 'all',
      search: 'andalucia Maria',
      sort: 'newest_deleted',
    });
    expect(bySearch.map((i) => i.id)).toEqual(['1']);

    const expiringFirst = filterAndSortUnifiedTrash(sampleItems, {
      typeFilter: 'all',
      search: '',
      sort: 'expiring_soon',
    });
    expect(expiringFirst.map((i) => i.id)).toEqual(['3', '1', '2']);

    const onlyAttachments = filterAndSortUnifiedTrash(sampleItems, {
      typeFilter: 'attachment',
      search: '',
      sort: 'newest_deleted',
    });
    expect(onlyAttachments.map((i) => i.id)).toEqual(['3']);
  });

  it('controla permisos por rol para envíos de consumibles y busca por tipo de parte Project', () => {
    const shipmentByTech1 = {
      entityType: 'shipment' as const,
      department: 'tech' as const,
      deletedBy: 'u-tech1',
    };

    expect(canViewerSeeTrashItem(admin, shipmentByTech1, 'all')).toBe(true);
    expect(canViewerSeeTrashItem(admin, shipmentByTech1, 'tech')).toBe(true);
    expect(canViewerSeeTrashItem(admin, shipmentByTech1, 'project')).toBe(false);
    expect(canViewerSeeTrashItem(coordTech, shipmentByTech1)).toBe(true);
    expect(canViewerSeeTrashItem(coordProj, shipmentByTech1)).toBe(false);
    expect(canViewerSeeTrashItem(tech1, shipmentByTech1)).toBe(true);
    expect(canViewerSeeTrashItem(tech2, shipmentByTech1)).toBe(false);

    const mixedItems: UnifiedTrashItem[] = [
      {
        id: 'sh-1',
        entityType: 'shipment',
        title: 'Tóner Negro MX-60GTBA ×2',
        subtitle: 'Sharp MX-3050N (S/N 6506769900) · Colegio Inmaculada',
        meta: 'Alb. ALB-2026-099 · B/N 221.410',
        department: 'tech',
        deletedAt: '2026-04-12T10:00:00.000Z',
        deletedBy: 'u-tech1',
        deletedByName: 'Felipe',
        deletionReason: null,
        parentEquipmentId: 'eq-1',
      },
      {
        id: 'proj-inc-1',
        entityType: 'task',
        taskType: 'project_incident',
        title: 'VS-2026-0140',
        subtitle: 'Aula 4 - Colegio Sur',
        meta: 'Silla giratoria con pistón roto',
        department: 'project',
        deletedAt: '2026-04-13T10:00:00.000Z',
        deletedBy: 'u-cproj',
        deletedByName: 'Coordinador Project',
        deletionReason: null,
      },
    ];

    expect(
      filterAndSortUnifiedTrash(mixedItems, {
        typeFilter: 'shipment',
        search: '',
        sort: 'newest_deleted',
      }).map((i) => i.id)
    ).toEqual(['sh-1']);

    expect(
      filterAndSortUnifiedTrash(mixedItems, {
        typeFilter: 'all',
        search: 'incidencia',
        sort: 'newest_deleted',
      }).map((i) => i.id)
    ).toEqual(['proj-inc-1']);
  });
});
