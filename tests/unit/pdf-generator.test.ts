import { describe, expect, it } from 'vitest';
import { extractPdfText } from './helpers/pdf-text';
import { generateTaskPDF } from '@/lib/pdf-generator';
import {
  buildPdfFilename,
  formatDurationLabel,
  formatHistoryEventForPdf,
  getSignatureTimestamp,
  sanitizePdfText,
} from '@/lib/pdf-helpers';
import type {
  PartCatalogItem,
  Profile,
  Task,
  TaskComment,
  TaskHistoryItem,
  TaskType,
} from '@/types/database';

const coord: Profile = {
  id: 'u-1',
  email: 'coord@test.com',
  full_name: 'Laura Navarro',
  phone: '+34 600 111 222',
  avatar_url: null,
  role: 'coordinator',
  notification_level: 'all',
  is_active: true,
  created_at: '2026-01-01T08:00:00.000Z',
  updated_at: '2026-01-01T08:00:00.000Z',
};

const tech: Profile = {
  ...coord,
  id: 'u-2',
  email: 'tech@test.com',
  full_name: 'Javier Ruiz',
  role: 'technician',
};

function makeTask(taskType: TaskType = 'rma_incident'): Task {
  return {
    id: `task-${taskType}`,
    code: 'VS-2026-0100',
    task_type: taskType,
    customer_id: 'cust-1',
    site_contact_name: 'Dra. Beatriz Gómez',
    site_contact_phone: '+34 915 234 890',
    site_address: 'Av. Constitución, 48',
    site_city: 'Madrid',
    equipment_ref: 'Ricoh IM C3000',
    equipment_sn: 'SN-9901',
    problem_desc: 'Atasco en unidad fusora y revisión completa.',
    priority: 'high',
    status: 'completed',
    assigned_to: tech.id,
    assigned_at: '2026-01-01T09:10:00.000Z',
    resolution_notes: null,
    resolution: taskType === 'installation' ? null : 'Sustituido rodillo fusor y limpiado sensor.',
    resolution_updated_at: taskType === 'installation' ? null : '2026-01-01T11:20:00.000Z',
    resolution_updated_by: taskType === 'installation' ? null : tech.id,
    materials_used: [
      { id: 'm1', name: 'Rodillo fusor superior', ref: 'RC-FUS-01', qty: 1 },
      { id: 'm2', name: 'Kit limpieza sensor', ref: 'KL-09', qty: 2 },
    ],
    meter_bw: taskType === 'cxc_incident' ? 45000 : null,
    meter_color: taskType === 'cxc_incident' ? 12300 : null,
    scheduled_date: taskType === 'installation' ? '2026-01-02T10:00:00.000Z' : null,
    merchandise_check_done: taskType === 'installation' ? true : null,
    merchandise_check_notes: taskType === 'installation' ? 'Embalaje perfecto.' : null,
    merchandise_checked_at: taskType === 'installation' ? '2026-01-01T10:00:00.000Z' : null,
    physical_work_order_attached: taskType === 'installation' ? false : null,
    client_signature_url: null,
    signer_name: 'Beatriz Gómez',
    pdf_url: null,
    completed_at: '2026-01-01T11:30:00.000Z',
    estimated_duration: 90,
    due_date: '2026-01-01T18:00:00.000Z',
    created_by: coord.id,
    created_at: '2026-01-01T09:00:00.000Z',
    updated_at: '2026-01-01T11:30:00.000Z',
    customer: {
      id: 'cust-1',
      name: 'Clínica Dental Vistalegre',
      tax_id: 'B87654321',
      address: 'Av. Constitución, 48',
      city: 'Madrid',
      postal_code: '28019',
      country: 'España',
      contact_name: 'Beatriz Gómez',
      contact_phone: '+34 915 234 890',
      contact_email: 'recepcion@clinicavistalegre.es',
      notes: null,
      is_active: true,
      created_by: coord.id,
      created_at: '2026-01-01T08:00:00.000Z',
      updated_at: '2026-01-01T08:00:00.000Z',
    },
    assignee: tech,
    creator: coord,
  };
}

const sampleHistory: TaskHistoryItem[] = [
  {
    id: 'h1',
    task_id: 'task-rma_incident',
    actor_id: coord.id,
    event_type: 'created',
    field_name: null,
    old_value: null,
    new_value: 'VS-2026-0100',
    note: 'Incidencia RMA creada',
    metadata: {},
    created_at: '2026-01-01T09:00:00.000Z',
    actor: coord,
  },
  {
    id: 'h2',
    task_id: 'task-rma_incident',
    actor_id: tech.id,
    event_type: 'status_changed',
    field_name: 'status',
    old_value: 'pending',
    new_value: 'completed',
    note: null,
    metadata: {},
    created_at: '2026-01-01T11:30:00.000Z',
    actor: tech,
  },
  {
    id: 'h3',
    task_id: 'task-rma_incident',
    actor_id: tech.id,
    event_type: 'note_added',
    field_name: 'technical_notes',
    old_value: null,
    new_value: null,
    note: 'Revisado termistor y comprobada temperatura nominal de fusión.',
    metadata: {},
    created_at: '2026-01-01T10:30:00.000Z',
    actor: tech,
  },
  {
    id: 'h4',
    task_id: 'task-rma_incident',
    actor_id: tech.id,
    event_type: 'signature_captured',
    field_name: 'client_signature_url',
    old_value: null,
    new_value: 'Beatriz Gómez',
    note: null,
    metadata: {},
    created_at: '2026-01-01T11:28:00.000Z',
    actor: tech,
  },
];

describe('pdf-helpers y generateTaskPDF', () => {
  it('genera nombres de archivo diferenciados por tipo y variante', () => {
    expect(buildPdfFilename(makeTask('rma_incident'), 'client')).toBe(
      'VS-2026-0100_parte_SAT_cliente.pdf'
    );
    expect(buildPdfFilename(makeTask('rma_incident'), 'internal')).toBe(
      'VS-2026-0100_parte_SAT_interno.pdf'
    );
    expect(buildPdfFilename(makeTask('installation'), 'client')).toBe(
      'VS-2026-0100_parte_instalacion_cliente.pdf'
    );
    expect(buildPdfFilename(makeTask('cxc_incident'), 'internal')).toBe(
      'VS-2026-0100_parte_CXC_interno.pdf'
    );
    expect(buildPdfFilename(makeTask('project_incident'), 'client')).toBe(
      'VS-2026-0100_parte_incidencia_cliente.pdf'
    );
    expect(buildPdfFilename(makeTask('project_incident'), 'internal')).toBe(
      'VS-2026-0100_parte_incidencia_interno.pdf'
    );
    expect(buildPdfFilename(makeTask('task'), 'client')).toBe(
      'VS-2026-0100_parte_tarea_cliente.pdf'
    );
  });

  it('formatea duraciones, historial en español y sanea texto WinAnsi', () => {
    expect(formatDurationLabel('2026-01-01T09:00:00.000Z', '2026-01-01T11:30:00.000Z')).toBe(
      '2 h 30 min'
    );
    expect(formatDurationLabel('2026-01-01T09:00:00.000Z', '2026-01-01T09:45:00.000Z')).toBe(
      '45 min'
    );
    expect(sanitizePdfText('Pendiente → Completada')).toBe('Pendiente -> Completada');
    expect(formatHistoryEventForPdf(sampleHistory[1]).text).toBe(
      'Estado: Pendiente -> Completada'
    );
    expect(getSignatureTimestamp(sampleHistory)).toBe('2026-01-01T11:28:00.000Z');
  });

  it('genera Blobs PDF válidos en variantes client e internal para los 5 tipos de parte', async () => {
    const types: TaskType[] = [
      'rma_incident',
      'cxc_incident',
      'installation',
      'project_incident',
      'task',
    ];
    for (const type of types) {
      const t = makeTask(type);
      if (type === 'project_incident') {
        t.department = 'project';
        t.equipment_ref = null;
        t.equipment_sn = null;
        t.installation_products = [
          { id: 'm1', name: 'Armario archivador alto', qty: 1 },
        ];
      }
      const clientBlob = generateTaskPDF(t, sampleHistory, [], [], { variant: 'client' });
      const internalBlob = generateTaskPDF(t, sampleHistory, [], [], { variant: 'internal' });

      const clientHead = await clientBlob.slice(0, 5).text();
      const internalHead = await internalBlob.slice(0, 5).text();
      expect(clientHead).toBe('%PDF-');
      expect(internalHead).toBe('%PDF-');
      expect(internalBlob.size).toBeGreaterThan(clientBlob.size);
    }

    const projectIncidentTask = makeTask('project_incident');
    projectIncidentTask.department = 'project';
    projectIncidentTask.equipment_ref = null;
    projectIncidentTask.equipment_sn = null;
    projectIncidentTask.crm_delivery_note = 'PED-2026-88';
    projectIncidentTask.installation_products = [
      { id: 'm1', name: 'Mesa operativa 160x80', qty: 2 },
    ];
    const projText = await extractPdfText(
      generateTaskPDF(projectIncidentTask, sampleHistory, [], [], { variant: 'internal' })
    );
    expect(projText).toContain('PARTE DE INCIDENCIA DE MOBILIARIO');
    expect(projText).toContain('Mesa operativa 160x80');
    expect(projText).toContain('PED-2026-88');
  });

  it('incluye Productos a Instalar con Nº de Serie en PDF cliente e interno solo para partes de instalación', async () => {
    const emptyInst = makeTask('installation');
    emptyInst.equipment_ref = null;
    emptyInst.equipment_sn = null;
    emptyInst.installation_products = [];
    const clientWithout = generateTaskPDF(emptyInst, sampleHistory, [], [], { variant: 'client' });
    const internalWithout = generateTaskPDF(emptyInst, sampleHistory, [], [], {
      variant: 'internal',
    });

    const withProducts = makeTask('installation');
    withProducts.equipment_ref = null;
    withProducts.equipment_sn = null;
    withProducts.installation_products = [
      { id: 'p1', name: 'Multifuncion Ricoh IM C3500', qty: 2, serial_number: 'SN-INST-7700' },
      { id: 'p2', name: 'Finisher SR3260', qty: 1 },
    ];
    const clientWith = generateTaskPDF(withProducts, sampleHistory, [], [], { variant: 'client' });
    const internalWith = generateTaskPDF(withProducts, sampleHistory, [], [], {
      variant: 'internal',
    });

    const clientText = await extractPdfText(clientWith);
    const internalText = await extractPdfText(internalWith);

    expect(clientText).toContain('/BaseFont /Poppins');
    expect(internalText).toContain('/BaseFont /Poppins');
    expect(clientWith.size).toBeGreaterThan(clientWithout.size);
    expect(internalWith.size).toBeGreaterThan(internalWithout.size);
    expect(clientText).toContain('PRODUCTOS A INSTALAR');
    expect(internalText).toContain('PRODUCTOS A INSTALAR');
    expect(clientText).toContain('Multifuncion Ricoh IM C3500');
    expect(clientText).toContain('SN-INST-7700');
    expect(internalText).toContain('SN-INST-7700');
    expect(internalText).toContain('Finisher SR3260');
    expect(clientText).not.toContain('EQUIPO / MODELO');

    // Retrocompatibilidad con partes de instalación antiguos que solo tenían equipment_ref/sn
    const legacyInst = makeTask('installation');
    legacyInst.installation_products = [];
    legacyInst.equipment_ref = 'Monitor Maxhub Antiguo';
    legacyInst.equipment_sn = 'SN-LEG-100';
    const legacyText = await extractPdfText(
      generateTaskPDF(legacyInst, sampleHistory, [], [], { variant: 'client' })
    );
    expect(legacyText).toContain('Monitor Maxhub Antiguo');
    expect(legacyText).toContain('SN-LEG-100');

    // En otros tipos de parte nunca debe renderizarse Productos a Instalar aunque existiera dato
    for (const nonInstType of ['rma_incident', 'cxc_incident', 'task'] as TaskType[]) {
      const otherTask = makeTask(nonInstType);
      otherTask.installation_products = [{ id: 'px', name: 'Producto Residual', qty: 3 }];
      const otherClient = await extractPdfText(
        generateTaskPDF(otherTask, sampleHistory, [], [], {
          variant: 'client',
        })
      );
      const otherInternal = await extractPdfText(
        generateTaskPDF(otherTask, sampleHistory, [], [], {
          variant: 'internal',
        })
      );
      expect(otherClient).not.toContain('PRODUCTOS A INSTALAR');
      expect(otherInternal).not.toContain('PRODUCTOS A INSTALAR');
    }
  });

  it('incluye el Nº de Albarán CRM en el PDF CXC cuando hay repuestos y albarán', async () => {
    const cxcTask = makeTask('cxc_incident');
    cxcTask.materials_used = [
      { id: 'm1', name: 'Tambor negro CXC', ref: 'DR-300', qty: 1 },
      { id: 'm2', name: 'Tóner amarillo CXC', ref: 'TN-Y', qty: 2 },
    ];
    cxcTask.crm_delivery_note = 'ALB-CRM-2026-777';

    const blob = generateTaskPDF(cxcTask, sampleHistory, [], [], { variant: 'internal' });
    const rawLatin1 = await extractPdfText(blob);
    expect(rawLatin1).toContain('ALBAR');
    expect(rawLatin1).toContain('ALB-CRM-2026-777');

    // En RMA no debe mostrarse aunque tuviera un valor residual
    const rmaTask = makeTask('rma_incident');
    rmaTask.materials_used = [{ id: 'm1', name: 'Fusor RMA', qty: 1 }];
    rmaTask.crm_delivery_note = 'ALB-NO-DEBE-SALIR';
    const rmaBlob = generateTaskPDF(rmaTask, sampleHistory, [], [], { variant: 'internal' });
    const rmaLatin1 = await extractPdfText(rmaBlob);
    expect(rmaLatin1).not.toContain('ALB-NO-DEBE-SALIR');
  });

  it('muestra cotejos de mercancía y múltiples albaranes solo en PDF interno y los oculta en Copia Cliente', async () => {
    const instTask = makeTask('installation');
    instTask.problem_desc = '';
    instTask.merchandise_checks = [
      {
        id: 'mc-1',
        delivery_note: 'ALB-INST-001',
        status: 'done',
        notes: 'Cabecera y bandeja OK',
        checked_at: '2026-12-01T09:15:00Z',
        checked_by: 'tech-1',
        checked_by_name: 'Carlos Técnico',
      },
      {
        id: 'mc-2',
        delivery_note: 'ALB-INST-002',
        status: 'done',
        notes: null,
        checked_at: '2026-12-01T11:45:00Z',
        checked_by: 'tech-1',
        checked_by_name: 'Carlos Técnico',
      },
    ];

    const clientBlob = generateTaskPDF(instTask, sampleHistory, [], [], {
      variant: 'client',
    });
    const internalBlob = generateTaskPDF(instTask, sampleHistory, [], [], {
      variant: 'internal',
    });

    const clientText = await extractPdfText(clientBlob);
    const internalText = await extractPdfText(internalBlob);

    expect(internalText).toContain('COTEJOS DE MERCANC');
    expect(internalText).toContain('ALB-INST-001');
    expect(internalText).toContain('ALB-INST-002');
    expect(internalText).toContain('REALIZADO (2)');
    expect(internalText).toContain('Carlos');

    expect(clientText).not.toContain('COTEJOS DE MERCANC');
    expect(clientText).not.toContain('ALB-INST-001');
    expect(clientText).toContain('Sin observaciones adicionales de alcance.');
    expect(internalText).toContain('Sin observaciones adicionales de alcance.');
  });

  it('usa terminología de Montaje en PDF individual de Project', async () => {
    const projTask = makeTask('installation');
    projTask.department = 'project';
    projTask.installation_products = [
      { id: 'p-proj', name: 'Panel LED 75 pulgadas', qty: 2 },
    ];

    const blob = generateTaskPDF(projTask, sampleHistory, [], [], {
      variant: 'client',
    });
    const text = await extractPdfText(blob);
    expect(text).toContain('PARTE DE MONTAJE PROFESIONAL');
    expect(text).toContain('PRODUCTOS A MONTAR');
    expect(text).toContain('SOLICITUD DE MONTAJE');
  });

  it('incluye contacto y email del técnico asignado en Copia Cliente sin prioridad ni web/razón social', async () => {
    const rmaTask = makeTask('rma_incident');
    const clientBlob = generateTaskPDF(rmaTask, sampleHistory, [], [], {
      variant: 'client',
    });
    const clientText = await extractPdfText(clientBlob);

    expect(clientText).toContain('Javier Ruiz');
    expect(clientText).toContain('+34 600 111 222');
    expect(clientText).toContain('tech@test.com');
    expect(clientText).not.toContain('tech@vistalegre.com');
    expect(clientText).toContain('TRABAJOS REALIZADOS / RESOLUCI');
    expect(clientText).toContain('Nombre / DNI / Fecha:');
    expect(clientText).toContain('conformidad con los trabajos');
    expect(clientText).not.toContain('PRIORIDAD:');
    expect(clientText).not.toContain('shop.vistalegre.com');

    // Albarán CRM oculto por defecto en Copia Cliente CXC, visible si se activa
    const cxcTask = makeTask('cxc_incident');
    cxcTask.materials_used = [{ id: 'm1', name: 'Tambor negro CXC', ref: 'DR-300', qty: 1 }];
    cxcTask.crm_delivery_note = 'ALB-OPCIONAL-999';

    const cxcClientDefault = await extractPdfText(
      generateTaskPDF(cxcTask, sampleHistory, [], [], { variant: 'client' })
    );
    expect(cxcClientDefault).not.toContain('ALB-OPCIONAL-999');

    const cxcClientWithCrm = await extractPdfText(
      generateTaskPDF(cxcTask, sampleHistory, [], [], {
        variant: 'client',
        includeCrmDeliveryNote: true,
      })
    );
    expect(cxcClientWithCrm).toContain('ALB-OPCIONAL-999');
  });

  it('incluye chat interno, costes de catálogo, contexto CXC y banda de papelera en Informe Interno', async () => {
    const cxcTask = makeTask('cxc_incident');
    cxcTask.materials_used = [{ id: 'm1', name: 'Rodillo fusor superior', ref: 'RC-FUS-01', qty: 2 }];
    cxcTask.deleted_at = '2026-01-05T12:00:00.000Z';
    cxcTask.deletion_reason = 'Duplicado por error';
    cxcTask.deleter = coord;

    const catalog: PartCatalogItem[] = [
      {
        id: 'cat-1',
        department: 'tech',
        name: 'Rodillo fusor superior',
        ref: 'RC-FUS-01',
        category: 'Fusor',
        unit_cost: 42.5,
        notes: null,
        is_active: true,
        created_by: coord.id,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
    ];

    const comments: TaskComment[] = [
      {
        id: 'com-1',
        task_id: cxcTask.id,
        author_id: coord.id,
        body: 'Confirmado con cliente cambio urgente de fusor.',
        created_at: '2026-01-01T09:30:00Z',
        author: coord,
      },
    ];

    const internalWithAll = await extractPdfText(
      generateTaskPDF(cxcTask, sampleHistory, [], [], {
        variant: 'internal',
        partsCatalog: catalog,
        comments,
        cxcContext: {
          deltaTotal: 3400,
          intervalDays: 28,
          estimatedMonthlyCopies: 3643,
          isRecurrent: true,
          incidents60d: 4,
        },
      })
    );

    expect(internalWithAll).toContain('PARTE ELIMINADO (EN PAPELERA)');
    expect(internalWithAll).toContain('Duplicado por error');
    expect(internalWithAll).toContain('COSTE UD.');
    expect(internalWithAll).toContain('85,00 EUR');
    expect(internalWithAll).toContain('CHAT INTERNO DEL PARTE');
    expect(internalWithAll).toContain('Confirmado con cliente cambio urgente de fusor.');
    expect(internalWithAll).toContain('EQUIPO REINCIDENTE (4 incidencias en 60');
    expect(internalWithAll).toMatch(/3\.?643 copias\/mes/);

    // Respeta exclusión opcional de Chat Interno y Audit Trail
    const internalMinimal = await extractPdfText(
      generateTaskPDF(cxcTask, sampleHistory, [], [], {
        variant: 'internal',
        comments,
        includeComments: false,
        includeAuditTrail: false,
      })
    );
    expect(internalMinimal).not.toContain('CHAT INTERNO DEL PARTE');
    expect(internalMinimal).not.toContain('HISTORIAL CRONOL');
  });
});
