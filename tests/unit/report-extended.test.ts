import { describe, expect, it } from 'vitest';
import { extractPdfText } from './helpers/pdf-text';
import {
  computeExtendedReportAnalytics,
  computePeriodPresetRange,
  computePreviousPeriodRange,
} from '@/lib/report-analytics-extended';
import {
  generateExtendedReportPDF,
  REPORT_PDF_TEMPLATES,
  type ReportTemplateId,
} from '@/lib/report-pdf-extended';
import { buildReportXlsxSheets } from '@/lib/report-xlsx-generator';
import { buildXlsxUint8Array } from '@/lib/xlsx-export';
import type {
  Customer,
  Equipment,
  PartCatalogItem,
  Profile,
  Task,
} from '@/types/database';

const tech1: Profile = {
  id: 'u-tech-1',
  email: 'felipe@test.com',
  full_name: 'Felipe García',
  phone: null,
  avatar_url: null,
  role: 'technician',
  department: 'tech',
  notification_level: 'all',
  is_active: true,
  created_at: '2026-10-01T08:00:00.000Z',
  updated_at: '2026-10-01T08:00:00.000Z',
};

const cust1: Customer = {
  id: 'c-1',
  name: 'Clínica Vistalegre',
  tax_id: 'B12345678',
  address: 'Av. España 12',
  city: 'Córdoba',
  postal_code: '14001',
  country: 'ES',
  contact_name: 'Ana',
  contact_phone: '600111222',
  contact_email: 'ana@clinica.es',
  notes: null,
  is_active: true,
  created_by: null,
  created_at: '2026-10-01T08:00:00.000Z',
  updated_at: '2026-10-01T08:00:00.000Z',
};

const catalog: PartCatalogItem[] = [
  {
    id: 'cat-1',
    department: 'tech',
    name: 'Kit Mantenimiento Fusor',
    ref: 'KIT-FUS-01',
    category: 'Fusión',
    unit_cost: 95,
    notes: null,
    is_active: true,
    created_by: null,
    created_at: '2026-10-01T08:00:00.000Z',
    updated_at: '2026-10-01T08:00:00.000Z',
  },
];

const equipments: Equipment[] = [
  {
    id: 'eq-1',
    serial_number: 'SN-9901',
    normalized_serial: 'SN9901',
    model: 'Ricoh IM C3500',
    customer_id: 'c-1',
    department: 'tech',
    location: 'Recepción',
    notes: null,
    status: 'active',
    created_by: null,
    created_at: '2026-10-01T08:00:00.000Z',
    updated_at: '2026-10-01T08:00:00.000Z',
    customer: cust1,
  },
];

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: overrides.id || 't-1',
    code: overrides.code || 'VS-2026-0100',
    department: overrides.department || 'tech',
    task_type: overrides.task_type || 'cxc_incident',
    customer_id: 'c-1',
    site_contact_name: 'Ana',
    site_contact_phone: '600111222',
    site_address: 'Av. España 12',
    site_city: 'Córdoba',
    equipment_ref: 'Ricoh IM C3500',
    equipment_sn: 'SN-9901',
    problem_desc: 'Revisión periódica de copias y fusor',
    priority: 'medium',
    status: 'completed',
    assigned_to: tech1.id,
    assigned_at: '2026-12-01T09:00:00.000Z',
    resolution_notes: null,
    resolution: 'Sustituido kit de mantenimiento y calibración completada.',
    materials_used: [
      { id: 'm1', name: 'Kit Mantenimiento Fusor', ref: 'KIT-FUS-01', qty: 1 },
      { id: 'm2', name: 'Tóner genérico sin tarifa', qty: 2 },
    ],
    client_signature_url: null,
    signer_name: 'Ana',
    pdf_url: null,
    completed_at: '2026-12-02T12:00:00.000Z',
    estimated_duration: 60,
    due_date: '2026-12-05T18:00:00.000Z',
    created_by: tech1.id,
    created_at: '2026-12-01T08:00:00.000Z',
    updated_at: '2026-12-02T12:00:00.000Z',
    customer: cust1,
    assignee: tech1,
    creator: tech1,
    ...overrides,
  };
}

describe('report-analytics-extended, xlsx y PDF extenso', () => {
  const now = new Date('2026-12-16T10:00:00.000Z');

  it('calcula atajos de periodo y periodo anterior equivalente', () => {
    const thisMonth = computePeriodPresetRange('this_month', now);
    expect(thisMonth).toEqual({
      dateFrom: '2026-12-01',
      dateTo: '2026-12-16',
      label: 'Este mes',
    });

    const prevMonth = computePeriodPresetRange('prev_month', now);
    expect(prevMonth).toEqual({
      dateFrom: '2026-11-01',
      dateTo: '2026-11-30',
      label: 'Mes pasado',
    });

    // Mes completo noviembre -> compara contra octubre completo
    const prevOfNov = computePreviousPeriodRange('2026-11-01', '2026-11-30', now);
    expect(prevOfNov?.prevFrom).toBe('2026-10-01');
    expect(prevOfNov?.prevTo).toBe('2026-10-31');

    // Rango de 7 días -> compara contra los 7 días previos
    const prev7d = computePreviousPeriodRange('2026-12-10', '2026-12-16', now);
    expect(prev7d?.prevFrom).toBe('2026-12-03');
    expect(prev7d?.prevTo).toBe('2026-12-09');
  });

  it('calcula comparativas Δ %, máquinas reincidentes, backlog, instalaciones y costes sin tarifa', () => {
    const currentTasks: Task[] = [
      makeTask({ id: 't1', code: 'VS-2026-0101', meter_bw: 12000, meter_color: 4000 }),
      makeTask({
        id: 't2',
        code: 'VS-2026-0102',
        meter_bw: 15500,
        meter_color: 5200,
        materials_used: [],
      }),
      makeTask({
        id: 't3',
        code: 'VS-2026-0103',
        status: 'pending',
        completed_at: null,
        created_at: '2026-11-20T08:00:00.000Z',
        priority: 'urgent',
        due_date: '2026-12-10T18:00:00.000Z',
        materials_used: [],
      }),
      makeTask({
        id: 't4',
        code: 'VS-2026-0104',
        department: 'project',
        task_type: 'installation',
        equipment_sn: null,
        scheduled_dates: ['2026-12-14'],
        completed_at: '2026-12-14T16:00:00.000Z',
        materials_used: [],
        installation_products: [
          { id: 'ip1', name: 'Panel 75"', qty: 2, serial_number: 'PN-01' },
        ],
        merchandise_checks: [{ id: 'mc1', delivery_note: 'ALB-1', status: 'done' }],
        physical_work_order_attached: true,
      }),
    ];

    const previousTasks: Task[] = [
      makeTask({
        id: 'p1',
        code: 'VS-2026-0050',
        created_at: '2026-11-05T08:00:00.000Z',
        completed_at: '2026-11-06T12:00:00.000Z',
        materials_used: [],
      }),
    ];

    const analytics = computeExtendedReportAnalytics({
      tasks: currentTasks,
      previousPeriodTasks: previousTasks,
      partsCatalog: catalog,
      profiles: [tech1],
      customers: [cust1],
      equipments,
      filters: {
        dateFrom: '2026-12-01',
        dateTo: '2026-12-16',
        isSingleCustomer: true,
        customerName: cust1.name,
      },
      departmentScope: 'all',
      variant: 'internal',
      now,
    });

    expect(analytics.comparison.hasPreviousPeriod).toBe(true);
    expect(analytics.comparison.total.current).toBe(4);
    expect(analytics.comparison.total.previous).toBe(1);
    expect(analytics.comparison.total.deltaPct).toBe(300);

    // Máquina SN-9901 tiene 3 incidencias CXC -> marcada como reincidente
    expect(analytics.problematicEquipments).toHaveLength(1);
    expect(analytics.problematicEquipments[0].serialNumber).toBe('SN-9901');
    expect(analytics.problematicEquipments[0].copiesBwDelta).toBe(3500);

    // Backlog >15 días detecta t3
    const over15 = analytics.backlogAging.find((b) => b.id === 'over_15d');
    expect(over15?.count).toBe(1);

    // Comparativa departamental tiene Tech y Project
    expect(analytics.departmentComparison.map((d) => d.department)).toEqual([
      'tech',
      'project',
    ]);

    // Costes y aviso sin tarifa
    expect(analytics.partsCost.totalEstimatedCost).toBe(95);
    expect(analytics.partsCost.unpricedParts).toHaveLength(1);
    expect(analytics.partsCost.unpricedParts[0].name).toBe('Tóner genérico sin tarifa');

    // Instalación completada en fecha
    expect(analytics.installationCompliance.onTimePct).toBe(100);
    expect(analytics.installationCompliance.products[0].serialNumbers).toEqual(['PN-01']);
  });

  it('genera libro Excel .xlsx válido con 7 hojas y cabecera ZIP OOXML', () => {
    const tasks = [makeTask({ id: 't1' })];
    const analytics = computeExtendedReportAnalytics({
      tasks,
      partsCatalog: catalog,
      profiles: [tech1],
      customers: [cust1],
      equipments,
      filters: { isSingleCustomer: false },
      departmentScope: 'all',
    });

    const sheets = buildReportXlsxSheets({
      analytics,
      tasks,
      filters: { isSingleCustomer: false },
      departmentScope: 'all',
      generatedBy: 'Admin',
    });

    expect(sheets).toHaveLength(7);
    expect(sheets.map((s) => s.name)).toEqual([
      'Resumen Ejecutivo',
      'Partes Detallados',
      'Rendimiento Tecnicos',
      'Resumen Clientes',
      'Repuestos y Costes',
      'Instalaciones y Productos',
      'Parque CXC y Equipos',
    ]);

    const bytes = buildXlsxUint8Array(sheets);
    // Firma mágica ZIP PK\x03\x04
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);
    expect(bytes.length).toBeGreaterThan(2500);
  });

  it('genera las 5 plantillas PDF extensas y protege privacidad en client_360', async () => {
    const tasks = [
      makeTask({
        id: 't1',
        code: 'VS-2026-0201',
        resolution: 'Sustitución completa y ajuste térmico verificado.',
      }),
      makeTask({
        id: 't2',
        code: 'VS-2026-0202',
        task_type: 'installation',
        department: 'project',
        equipment_sn: null,
        scheduled_dates: ['2026-12-10'],
        installation_products: [{ id: 'p1', name: 'Monitor 65"', qty: 1, serial_number: 'M65-1' }],
      }),
    ];

    const analyticsInternal = computeExtendedReportAnalytics({
      tasks,
      partsCatalog: catalog,
      profiles: [tech1],
      customers: [cust1],
      equipments,
      filters: { isSingleCustomer: true, customerName: cust1.name },
      departmentScope: 'all',
      variant: 'internal',
    });

    const templateIds: ReportTemplateId[] = [
      'executive_master',
      'client_360',
      'fleet_audit',
      'tech_performance',
      'installations_ops',
    ];

    for (const templateId of templateIds) {
      const tmpl = REPORT_PDF_TEMPLATES[templateId];
      const blob = generateExtendedReportPDF({
        templateId,
        sections: tmpl.defaultSections,
        analytics: analyticsInternal,
        tasks,
        filters: { isSingleCustomer: true, customerName: cust1.name },
        departmentScope: 'all',
        generatedBy: 'Admin',
        directorNotes: 'Priorizar mantenimiento preventivo Q1.',
        logoDataUrl: null,
      });

      expect(await blob.slice(0, 5).text()).toBe('%PDF-');
      const text = await extractPdfText(blob);
      expect(text).toContain('VS-2026-0201');
      expect(text).toContain('Priorizar mantenimiento preventivo Q1.');

      if (templateId === 'client_360') {
        // Nunca debe exponer costes internos ni tabla de rendimiento técnico
        expect(text).not.toContain('Rendimiento Detallado por Técnico');
        expect(text).not.toContain('Consumo de Repuestos y Costes Orientativos');
        expect(text).not.toContain('95,00 EUR');
      } else if (templateId === 'executive_master') {
        expect(text).toContain('Sustitución completa y ajuste térmico verificado.');
      }
    }
  });
});
