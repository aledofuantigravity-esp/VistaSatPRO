import { describe, expect, it } from 'vitest';
import {
  buildPartUsageCsv,
  buildPartUsageHistory,
  buildPartsCatalogCsv,
  computePartsUsageCounts,
  computePartsUsageStats,
  searchPartsCatalog,
  sortPartsCatalog,
} from '@/lib/parts-catalog-helpers';
import { generatePartHistoryPdfDoc } from '@/lib/part-history-pdf';
import { extractPdfText } from './helpers/pdf-text';
import {
  findMissingCatalogParts,
  normalizeCatalogPartKey,
} from '@/lib/services/parts';
import type { PartCatalogItem, Profile, Task } from '@/types/database';

function makePart(overrides: Partial<PartCatalogItem> & { id: string; name: string }): PartCatalogItem {
  return {
    ref: null,
    category: null,
    unit_cost: null,
    notes: null,
    department: 'tech',
    is_active: true,
    created_by: null,
    created_at: '2026-11-01T00:00:00.000Z',
    updated_at: '2026-11-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('Catálogo de Productos / Servicios · helpers de auto-registro y gestión', () => {
  it('normaliza claves ignorando tildes, mayúsculas y espacios repetidos', () => {
    expect(normalizeCatalogPartKey('  Fusor   Ricoh IM  C3500 ')).toBe(
      'fusor ricoh im c3500'
    );
    expect(normalizeCatalogPartKey('Instalación Eléctrica')).toBe(
      'instalacion electrica'
    );
    expect(normalizeCatalogPartKey(null)).toBe('');
  });

  it('filtra existentes del mismo departamento, permite en otro departamento y deduplica el lote', () => {
    const existing = [
      { name: 'Fusor Ricoh', department: 'tech' as const },
      { name: 'Instalación Pantalla', department: 'project' as const },
    ];

    const missingForTech = findMissingCatalogParts(
      [
        { name: '  fusor  ricoh ', ref: 'REF-1' },
        { name: 'Instalación Pantalla' },
        { name: 'Bandeja   Adicional ', ref: 'BAN-2' },
        { name: 'bandeja adicional', ref: 'DUPLICADO' },
        { name: '   ' },
      ],
      existing,
      'tech'
    );

    expect(missingForTech).toEqual([
      { name: 'Instalación Pantalla', ref: null, category: null },
      { name: 'Bandeja Adicional', ref: 'BAN-2', category: null },
    ]);
  });

  it('busca sin tildes por nombre/referencia, calcula usos en partes, ordena y exporta CSV seguro', () => {
    const catalog: PartCatalogItem[] = [
      makePart({
        id: 'p-1',
        name: 'Tóner Cyan Ricoh',
        ref: 'ORD-9180',
        category: 'Consumibles',
        unit_cost: 48.5,
      }),
      makePart({
        id: 'p-2',
        name: '=HYPERLINK("bad") Panel Interactivo',
        department: 'project',
      }),
      makePart({
        id: 'p-3',
        name: 'Kit Limpieza Láser',
        category: 'Mantenimiento',
      }),
    ];

    const tasks = [
      {
        id: 't-1',
        department: 'tech',
        deleted_at: null,
        materials_used: [{ id: 'm1', name: 'toner cyan ricoh', qty: 1 }],
        installation_products: [],
      },
      {
        id: 't-2',
        department: 'tech',
        deleted_at: null,
        materials_used: [],
        installation_products: [{ id: 'i1', name: 'Kit limpieza laser', qty: 2 }],
      },
      {
        id: 't-3',
        department: 'tech',
        deleted_at: null,
        materials_used: [{ id: 'm2', name: 'Tóner Cyan Ricoh', qty: 1 }],
        installation_products: [],
      },
    ] as unknown as Pick<
      Task,
      'id' | 'department' | 'deleted_at' | 'materials_used' | 'installation_products'
    >[];

    const counts = computePartsUsageCounts(catalog, tasks);
    expect(counts).toEqual({ 'p-1': 2, 'p-2': 0, 'p-3': 1 });

    expect(searchPartsCatalog(catalog, 'toner').items.map((p) => p.id)).toEqual(['p-1']);
    expect(searchPartsCatalog(catalog, 'ord9180').items.map((p) => p.id)).toEqual(['p-1']);

    expect(sortPartsCatalog(catalog, counts, 'usage_desc').map((p) => p.id)).toEqual([
      'p-1',
      'p-3',
      'p-2',
    ]);

    const csv = buildPartsCatalogCsv(catalog, counts);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"Nombre";"Referencia";"Categoría";"Departamento"');
    expect(csv).toContain('"\'=HYPERLINK(""bad"") Panel Interactivo"');
    expect(csv).toContain('"48.50";"Activo";"2"');

    const stats = computePartsUsageStats(catalog, tasks);
    expect(stats['p-3']).toMatchObject({ taskCount: 1, totalUnits: 2 });
  });

  it('construye la trazabilidad 360° completa del producto, exporta CSV y genera PDF corporativo en Poppins', async () => {
    const part = makePart({
      id: 'p-1',
      name: 'Tambor Brother DR-2420',
      ref: 'ORD-9180',
      category: 'Consumibles',
      unit_cost: 40,
      notes: 'Válido para serie L2530DW',
    });

    const tasks = [
      {
        id: 't-open',
        code: 'VS-2026-0041',
        department: 'tech',
        task_type: 'cxc_incident',
        status: 'in_progress',
        customer_id: 'c-1',
        equipment_ref: 'Brother HL-2370DN',
        equipment_sn: 'E78098-M1',
        crm_delivery_note: 'ALB-501',
        problem_desc: 'Sustitución tambor agotado',
        materials_used: [{ id: 'm1', name: 'tambor brother dr-2420', qty: 2 }],
        installation_products: [],
        created_at: '2026-12-01T09:00:00Z',
        updated_at: '2026-12-01T10:00:00Z',
        completed_at: null,
        deleted_at: null,
        customer: { id: 'c-1', name: 'Clínica Norte', city: 'Huelva' },
        assignee: { id: 'u-1', full_name: 'Felipe' },
      },
      {
        id: 't-closed',
        code: 'VS-2026-0055',
        department: 'tech',
        task_type: 'installation',
        status: 'completed',
        customer_id: 'c-2',
        equipment_ref: 'Brother DCP-L2530DW',
        equipment_sn: null,
        crm_delivery_note: null,
        problem_desc: 'Instalación inicial',
        materials_used: [],
        installation_products: [{ id: 'i1', name: 'Tambor Brother DR-2420', qty: 1 }],
        created_at: '2026-12-10T09:00:00Z',
        updated_at: '2026-12-10T12:00:00Z',
        completed_at: '2026-12-10T12:00:00Z',
        deleted_at: null,
        customer: { id: 'c-2', name: 'Colegio Sur', city: 'Sevilla' },
        assignee: { id: 'u-2', full_name: 'Ana' },
      },
      {
        id: 't-deleted',
        code: 'VS-2026-0099',
        department: 'tech',
        task_type: 'rma_incident',
        status: 'pending',
        materials_used: [{ id: 'm9', name: 'Tambor Brother DR-2420', qty: 9 }],
        installation_products: [],
        created_at: '2026-12-12T09:00:00Z',
        updated_at: '2026-12-12T09:00:00Z',
        deleted_at: '2026-12-12T10:00:00Z',
      },
      {
        id: 't-other-dept',
        code: 'VS-2026-0100',
        department: 'project',
        task_type: 'installation',
        status: 'completed',
        materials_used: [],
        installation_products: [{ id: 'i9', name: 'Tambor Brother DR-2420', qty: 5 }],
        created_at: '2026-12-12T09:00:00Z',
        updated_at: '2026-12-12T09:00:00Z',
        deleted_at: null,
      },
    ] as unknown as Task[];

    const summary = buildPartUsageHistory(part, tasks);
    expect(summary.totalTasks).toBe(2);
    expect(summary.openTasks).toBe(1);
    expect(summary.completedTasks).toBe(1);
    expect(summary.totalUnits).toBe(3);
    expect(summary.materialUnits).toBe(2);
    expect(summary.installationUnits).toBe(1);
    expect(summary.totalEstimatedCost).toBe(120);
    expect(summary.firstUsedAt).toBe('2026-12-01T09:00:00Z');
    expect(summary.lastUsedAt).toBe('2026-12-10T12:00:00Z');
    expect(summary.topCustomers[0]).toMatchObject({
      customerName: 'Clínica Norte',
      totalUnits: 2,
    });
    expect(summary.entries.map((e) => e.taskCode)).toEqual([
      'VS-2026-0055',
      'VS-2026-0041',
    ]);

    const usageCsv = buildPartUsageCsv(part, summary);
    expect(usageCsv.startsWith('\uFEFF')).toBe(true);
    expect(usageCsv).toContain('VS-2026-0041');
    expect(usageCsv).toContain('ALB-501');

    const doc = generatePartHistoryPdfDoc({
      part,
      summary,
      viewer: { full_name: 'Admin', role: 'admin', department: null } as Pick<
        Profile,
        'full_name' | 'role' | 'department'
      >,
      now: new Date('2026-12-13T15:00:00.000Z'),
    });
    const bytes = new Uint8Array(doc.output('arraybuffer'));
    const rawPdf = new TextDecoder('latin1').decode(bytes);
    expect(rawPdf).toContain('/BaseFont /Poppins');
    const extracted = await extractPdfText(bytes);
    expect(extracted).toContain('Tambor Brother DR-2420');
    expect(extracted).toContain('VS-2026-0041');
    expect(extracted).toContain('120.00');
  });
});
