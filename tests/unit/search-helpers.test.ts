import { describe, expect, it } from 'vitest';
import {
  buildSnippetAroundMatch,
  buildTaskSearchHaystack,
  detectTaskMatchContext,
  matchesAllTokens,
  normalizeSearchText,
  sanitizePostgrestPattern,
  sortTasksBySearchRelevance,
} from '@/lib/search-helpers';
import type { Task } from '@/types/database';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    code: 'VS-2026-0001',
    task_type: 'rma_incident',
    customer_id: 'cust-1',
    site_contact_name: null,
    site_contact_phone: null,
    site_address: null,
    site_city: 'Madrid',
    equipment_ref: 'Impresora Ricoh IM C3000',
    equipment_sn: 'SN-100',
    problem_desc: 'Atasco en bandeja 2.',
    priority: 'medium',
    status: 'pending',
    assigned_to: 'u-tech',
    assigned_at: '2026-01-01T09:00:00.000Z',
    resolution_notes: null,
    resolution: null,
    materials_used: [],
    installation_products: [],
    crm_delivery_note: null,
    client_signature_url: null,
    signer_name: null,
    pdf_url: null,
    completed_at: null,
    estimated_duration: null,
    created_by: 'u-coord',
    created_at: '2026-01-01T09:00:00.000Z',
    updated_at: '2026-01-01T09:00:00.000Z',
    ...overrides,
  };
}

describe('search-helpers', () => {
  it('normaliza texto sin tildes y soporta búsqueda multipalabra', () => {
    expect(normalizeSearchText('  Albarán   Térmico  Ñoño  ')).toBe('albaran termico nono');
    expect(matchesAllTokens('Instalación en Alcobendas, Madrid', 'instalacion madrid')).toBe(true);
    expect(matchesAllTokens('Instalación en Alcobendas, Madrid', 'madrid sevilla')).toBe(false);
  });

  it('sanitiza caracteres problemáticos de PostgREST', () => {
    expect(sanitizePostgrestPattern('Madrid, 28001 (Norte) %_test*')).toBe('Madrid 28001 Norte test');
  });

  it('indexa campos nuevos en buildTaskSearchHaystack y detecta contexto de coincidencia', () => {
    const cxc = makeTask({
      task_type: 'cxc_incident',
      crm_delivery_note: 'ALB-CRM-2026-999',
      resolution: 'Sustituido rodillo de fusión y calibrado sensor.',
      materials_used: [{ id: 'm1', name: 'Rodillo fusor', ref: 'RC-FUS-02', qty: 1 }],
      site_contact_name: 'Carlos Pérez',
    });

    const haystack = buildTaskSearchHaystack(cxc);
    expect(haystack).toContain('ALB-CRM-2026-999');
    expect(haystack).toContain('RC-FUS-02');
    expect(haystack).toContain('Carlos Pérez');
    expect(haystack).toContain('Sustituido rodillo');

    expect(detectTaskMatchContext(cxc, 'ALB-CRM-2026-999')).toEqual({
      label: 'Albarán CRM',
      snippet: 'ALB-CRM-2026-999',
    });
    expect(detectTaskMatchContext(cxc, 'rc-fus-02')?.label).toBe('Repuesto');
    expect(detectTaskMatchContext(cxc, 'calibrado sensor')?.label).toBe('Resolución');

    const inst = makeTask({
      task_type: 'installation',
      installation_products: [{ id: 'p1', name: 'Finisher SR3260', qty: 1 }],
    });
    expect(buildTaskSearchHaystack(inst)).toContain('Finisher SR3260');
    expect(detectTaskMatchContext(inst, 'sr3260')?.label).toBe('Producto a instalar');
  });

  it('ordena resultados por relevancia priorizando código/albarán exacto y partes abiertos', () => {
    const partialInDesc = makeTask({
      id: 't-desc',
      code: 'VS-2026-0005',
      problem_desc: 'Revisar referencia ALB-CRM-777 en otro equipo',
      status: 'completed',
      created_at: '2026-01-03T10:00:00.000Z',
    });
    const exactInTrash = makeTask({
      id: 't-trash',
      code: 'VS-2026-0002',
      crm_delivery_note: 'ALB-CRM-777',
      deleted_at: '2026-01-04T10:00:00.000Z',
      created_at: '2026-01-04T10:00:00.000Z',
    });
    const exactOpen = makeTask({
      id: 't-exact',
      code: 'VS-2026-0001',
      task_type: 'cxc_incident',
      crm_delivery_note: 'ALB-CRM-777',
      status: 'in_progress',
      created_at: '2026-01-01T10:00:00.000Z',
    });

    const sorted = sortTasksBySearchRelevance([partialInDesc, exactInTrash, exactOpen], 'ALB-CRM-777');
    expect(sorted.map((t) => t.id)).toEqual(['t-exact', 't-trash', 't-desc']);

    const instWithCheck = makeTask({
      id: 't-inst-alb',
      task_type: 'installation',
      merchandise_checks: [
        { id: 'c1', delivery_note: 'ALB-MERC-909', status: 'done', notes: 'Completo' },
      ],
    });
    expect(buildTaskSearchHaystack(instWithCheck)).toContain('ALB-MERC-909');
    expect(detectTaskMatchContext(instWithCheck, 'ALB-MERC-909')).toMatchObject({
      label: 'Albarán cotejo',
    });
  });

  it('recorta extractos largos alrededor de la coincidencia', () => {
    const longText =
      'Se revisa inicialmente toda la bandeja de entrada sin daños aparentes y posteriormente se localiza fusor quemado en la parte trasera.';
    const snippet = buildSnippetAroundMatch(longText, 'fusor quemado', 55);
    expect(snippet.length).toBeLessThanOrEqual(58);
    expect(snippet).toContain('fusor quemado');
  });
});
