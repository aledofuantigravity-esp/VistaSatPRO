import { describe, expect, it } from 'vitest';
import {
  buildCustomersCsv,
  buildWhatsAppUrl,
  computeCustomerStats,
  findPotentialDuplicateCustomerGroups,
  findPotentialDuplicateCustomers,
  normalizeCompanyNameForDuplicate,
  normalizeTaxId,
  searchCustomers,
  sortCustomers,
} from '@/lib/customer-helpers';
import {
  buildCustomerHistoryPdfFilename,
  generateCustomerHistoryPdfDoc,
} from '@/lib/customer-history-pdf';
import type { Customer, Profile, Task } from '@/types/database';

function makeCustomer(overrides: Partial<Customer> & { id: string; name: string }): Customer {
  return {
    tax_id: null,
    address: 'Calle Mayor, 1',
    city: 'Huelva',
    postal_code: '21001',
    country: 'ES',
    contact_name: null,
    contact_phone: null,
    contact_email: null,
    notes: null,
    is_active: true,
    created_by: null,
    created_at: '2026-10-01T08:00:00.000Z',
    updated_at: '2026-10-01T08:00:00.000Z',
    ...overrides,
  };
}

function makeTask(overrides: Partial<Task> & { id: string; code: string }): Task {
  return {
    task_type: 'installation',
    customer_id: 'c-1',
    site_contact_name: 'Ana Gómez',
    site_contact_phone: '600111222',
    site_address: 'Calle Mayor, 1',
    site_city: 'Huelva',
    equipment_ref: 'Ricoh IM C4500',
    equipment_sn: 'SN-100',
    problem_desc: 'Instalación completa de equipo.',
    priority: 'medium',
    status: 'pending',
    assigned_to: null,
    assigned_at: null,
    resolution_notes: null,
    materials_used: [],
    meter_bw: null,
    meter_color: null,
    client_signature_url: null,
    signer_name: null,
    pdf_url: null,
    completed_at: null,
    estimated_duration: null,
    due_date: null,
    created_by: 'admin-1',
    created_at: '2026-11-01T09:00:00.000Z',
    updated_at: '2026-11-02T10:00:00.000Z',
    ...overrides,
  };
}

const adminProfile: Profile = {
  id: 'admin-1',
  email: 'admin@vistalegre.com',
  full_name: 'Carlos Mendoza',
  phone: '+34 600 111 222',
  avatar_url: null,
  role: 'admin',
  notification_level: 'all',
  is_active: true,
  created_at: '2026-10-01T08:00:00.000Z',
  updated_at: '2026-10-01T08:00:00.000Z',
};

describe('customer-helpers', () => {
  const existingCustomers: Customer[] = [
    makeCustomer({
      id: 'c-1',
      name: 'Farmacia Central S.L.',
      tax_id: 'B-21001234',
      city: 'Huelva',
      contact_name: 'Lucía Pérez',
      contact_phone: '611 222 333',
      contact_email: 'lucia@farmaciacentral.es',
    }),
    makeCustomer({
      id: 'c-2',
      name: 'Colegio San José',
      tax_id: 'G99887766',
      city: 'Sevilla',
    }),
    makeCustomer({
      id: 'c-3',
      name: 'Clínica Atlántico S.A.',
      tax_id: 'A11223344',
      city: 'Cádiz',
    }),
  ];

  it('normalizes company names and tax IDs properly', () => {
    expect(normalizeCompanyNameForDuplicate('  Farmacia Central, S.L.U. ')).toBe(
      'farmacia central'
    );
    expect(normalizeCompanyNameForDuplicate('Clínica Atlántico S.A.')).toBe('clinica atlantico');
    expect(normalizeTaxId('b-21.001 234')).toBe('B21001234');
  });

  it('detects duplicate customers by normalized CIF/NIF or similar name without false positives', () => {
    const byTaxId = findPotentialDuplicateCustomers(
      { name: 'Otro Nombre', taxId: 'b21001234' },
      existingCustomers
    );
    expect(byTaxId).toHaveLength(1);
    expect(byTaxId[0].customer.id).toBe('c-1');
    expect(byTaxId[0].reason).toBe('tax_id');

    const byName = findPotentialDuplicateCustomers(
      { name: 'Farmácia Central S.L.U.', taxId: '' },
      existingCustomers
    );
    expect(byName).toHaveLength(1);
    expect(byName[0].customer.id).toBe('c-1');
    expect(byName[0].reason).toBe('name');

    const excluded = findPotentialDuplicateCustomers(
      { name: 'Farmacia Central', taxId: 'B21001234', excludeCustomerId: 'c-1' },
      existingCustomers
    );
    expect(excluded).toHaveLength(0);

    const unrelated = findPotentialDuplicateCustomers(
      { name: 'Panadería El Trigo', taxId: 'B55556666' },
      existingCustomers
    );
    expect(unrelated).toHaveLength(0);
  });

  it('builds valid WhatsApp URLs for national and international phones', () => {
    expect(buildWhatsAppUrl('611 222 333')).toBe('https://wa.me/34611222333');
    expect(buildWhatsAppUrl('+34 959 123 456')).toBe('https://wa.me/34959123456');
    expect(buildWhatsAppUrl('0033 6 12 34 56 78')).toBe('https://wa.me/33612345678');
    expect(buildWhatsAppUrl('123')).toBeNull();
    expect(buildWhatsAppUrl('')).toBeNull();
    expect(buildWhatsAppUrl(null)).toBeNull();
  });

  it('computes customer task statistics accurately', () => {
    const tasks: Task[] = [
      makeTask({ id: 't-1', code: 'VS-2026-0001', status: 'pending', updated_at: '2026-11-10T10:00:00.000Z' }),
      makeTask({ id: 't-2', code: 'VS-2026-0002', status: 'in_progress', updated_at: '2026-11-12T10:00:00.000Z' }),
      makeTask({
        id: 't-3',
        code: 'VS-2026-0003',
        status: 'completed',
        completed_at: '2026-12-01T15:30:00.000Z',
        updated_at: '2026-12-01T15:30:00.000Z',
      }),
      makeTask({ id: 't-4', code: 'VS-2026-0004', status: 'cancelled', updated_at: '2026-11-05T09:00:00.000Z' }),
    ];

    const stats = computeCustomerStats(tasks);
    expect(stats).toEqual({
      total: 4,
      active: 2,
      completed: 1,
      cancelled: 1,
      lastActivityAt: '2026-12-01T15:30:00.000Z',
    });
  });

  it('sorts customers by name, active tasks, and total tasks', () => {
    const counts = {
      'c-1': { total: 2, active: 1 },
      'c-2': { total: 5, active: 0 },
      'c-3': { total: 3, active: 3 },
    };

    expect(sortCustomers(existingCustomers, counts, 'name_asc').map((c) => c.id)).toEqual([
      'c-3',
      'c-2',
      'c-1',
    ]);
    expect(sortCustomers(existingCustomers, counts, 'active_desc').map((c) => c.id)).toEqual([
      'c-3',
      'c-1',
      'c-2',
    ]);
    expect(sortCustomers(existingCustomers, counts, 'total_desc').map((c) => c.id)).toEqual([
      'c-2',
      'c-3',
      'c-1',
    ]);
  });

  it('builds UTF-8 BOM CSV with semicolon delimiter and formula-injection guard', () => {
    const riskyCustomer = makeCustomer({
      id: 'c-risk',
      name: '=HYPERLINK("https://evil.test")',
      tax_id: 'B99999999',
      notes: 'Cliente con "comillas"; y punto y coma',
    });
    const csv = buildCustomersCsv([existingCustomers[0], riskyCustomer], {
      'c-1': { total: 4, active: 2 },
    });

    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"Nombre";"CIF / NIF";"Estado"');
    expect(csv).toContain('"\'=HYPERLINK(""https://evil.test"")"');
    expect(csv).toContain('"Cliente con ""comillas""; y punto y coma"');
    expect(csv).toContain('"4";"2"');
  });

  it('searches customers by name, CIF, phone, city and multi-term query with relevance ranking', () => {
    const extraCustomers: Customer[] = [
      ...existingCustomers,
      makeCustomer({
        id: 'c-4',
        name: 'Ayuntamiento de Huelva',
        tax_id: 'P2104100A',
        city: 'Huelva',
        contact_name: 'Carlos Ruiz',
        contact_phone: '959 100 200',
      }),
      makeCustomer({
        id: 'c-5',
        name: 'Clínica Sur S.L.',
        tax_id: 'B41009988',
        city: 'Sevilla',
        contact_name: 'Farmacia Anexa',
      }),
    ];

    // Búsqueda sin tildes por nombre
    const accentMatch = searchCustomers(extraCustomers, 'clinica');
    expect(accentMatch.items.map((c) => c.id)).toEqual(['c-3', 'c-5']);

    // Búsqueda por CIF sin guion
    expect(searchCustomers(extraCustomers, 'b21001234').items.map((c) => c.id)).toEqual(['c-1']);

    // Búsqueda por teléfono sin espacios
    expect(searchCustomers(extraCustomers, '611222333').items.map((c) => c.id)).toEqual(['c-1']);

    // Búsqueda multitérmino
    expect(searchCustomers(extraCustomers, 'farmacia huelva').items.map((c) => c.id)).toEqual([
      'c-1',
    ]);

    // Relevancia: prefijo/nombre antes que coincidencia solo en contacto o ciudad
    const ranked = searchCustomers(extraCustomers, 'farmacia');
    expect(ranked.items[0].id).toBe('c-1');
    expect(ranked.items.map((c) => c.id)).toEqual(['c-1', 'c-5']);

    // Consulta vacía respeta límite y totalMatches, priorizando actividad si hay counts
    const limited = searchCustomers(extraCustomers, '', {
      limit: 2,
      counts: {
        'c-4': { total: 10, active: 4 },
        'c-2': { total: 5, active: 2 },
      },
    });
    expect(limited.totalMatches).toBe(5);
    expect(limited.items.map((c) => c.id)).toEqual(['c-4', 'c-2']);
  });
});

describe('customer-history-pdf', () => {
  const customer = makeCustomer({
    id: 'c-1',
    name: 'Farmacia Central S.L.',
    tax_id: 'B-21001234',
    city: 'Huelva',
    contact_name: 'Lucía Pérez',
    contact_phone: '611 222 333',
    contact_email: 'lucia@farmaciacentral.es',
    notes: 'Horario de entrega de 9:00 a 14:00.',
  });

  it('builds a clean normalized PDF filename', () => {
    const name = buildCustomerHistoryPdfFilename(
      { name: 'Clínica San José S.L.' },
      new Date('2026-12-11T10:00:00.000Z')
    );
    expect(name).toBe('VistaSatPRO_historial_clinica_san_jose_s_l_2026-12-11.pdf');
  });

  it('generates a valid PDF with tasks and with an empty history', () => {
    const docWithTasks = generateCustomerHistoryPdfDoc({
      customer,
      tasks: [
        makeTask({
          id: 't-1',
          code: 'VS-2026-0010',
          task_type: 'cxc_incident',
          status: 'completed',
          completed_at: '2026-12-10T11:00:00.000Z',
          resolution_notes: 'Sustituido rodillo de alimentación.',
        }),
        makeTask({
          id: 't-2',
          code: 'VS-2026-0011',
          task_type: 'installation',
          status: 'pending',
        }),
      ],
      viewer: adminProfile,
      filterSummary: 'Todos · Todos los tipos',
      now: new Date('2026-12-11T10:00:00.000Z'),
    });

    expect(docWithTasks.getNumberOfPages()).toBeGreaterThanOrEqual(1);
    expect(docWithTasks.output('arraybuffer').byteLength).toBeGreaterThan(1500);

    const emptyDoc = generateCustomerHistoryPdfDoc({
      customer,
      tasks: [],
      viewer: adminProfile,
      now: new Date('2026-12-11T10:00:00.000Z'),
    });

    expect(emptyDoc.getNumberOfPages()).toBe(1);
    expect(emptyDoc.output('arraybuffer').byteLength).toBeGreaterThan(1000);
  });

  it('agrupa clientes duplicados por CIF y por razón social normalizada sin falsos positivos', () => {
    const dataset: Customer[] = [
      makeCustomer({
        id: 'c-1',
        name: 'Farmacia Central S.L.',
        tax_id: 'B-21001234',
        created_at: '2026-09-01T08:00:00.000Z',
      }),
      makeCustomer({
        id: 'c-2',
        name: 'Farmácia Central S.L.U.',
        tax_id: null,
        created_at: '2026-10-05T08:00:00.000Z',
      }),
      makeCustomer({
        id: 'c-3',
        name: 'Clínica Dental Sur',
        tax_id: 'B21999888',
        created_at: '2026-09-10T08:00:00.000Z',
      }),
      makeCustomer({
        id: 'c-4',
        name: 'Grupo Clínico del Sur S.A.',
        tax_id: 'b 21.999.888',
        created_at: '2026-11-01T08:00:00.000Z',
      }),
      makeCustomer({
        id: 'c-5',
        name: 'Hotel Avenida',
        tax_id: 'B11112222',
      }),
      makeCustomer({
        id: 'c-6',
        name: 'Hotel Avenida Norte de Extremadura',
        tax_id: 'B33334444',
      }),
    ];

    const groups = findPotentialDuplicateCustomerGroups(dataset);
    expect(groups).toHaveLength(2);
    expect(groups.map((g) => g.customers.map((c) => c.id))).toEqual([
      ['c-3', 'c-4'],
      ['c-1', 'c-2'],
    ]);
    expect(groups[0].reason).toBe('tax_id');
    expect(groups[1].reason).toBe('name');
  });
});
