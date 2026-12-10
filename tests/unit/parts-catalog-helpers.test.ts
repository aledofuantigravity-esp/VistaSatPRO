import { describe, expect, it } from 'vitest';
import {
  findMissingCatalogParts,
  normalizeCatalogPartKey,
} from '@/lib/services/parts';

describe('Catálogo de Productos / Servicios · helpers de auto-registro', () => {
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
});
