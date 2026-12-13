import { describe, expect, it } from 'vitest';
import {
  buildPartsCatalogCsv,
  computePartsUsageCounts,
  searchPartsCatalog,
  sortPartsCatalog,
} from '@/lib/parts-catalog-helpers';
import {
  findMissingCatalogParts,
  normalizeCatalogPartKey,
} from '@/lib/services/parts';
import type { PartCatalogItem, Task } from '@/types/database';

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
  });
});
