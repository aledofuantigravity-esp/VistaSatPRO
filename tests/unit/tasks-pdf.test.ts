import { describe, expect, it } from 'vitest';
import { buildTasksPdfData } from '@/lib/tasks-pdf-data';
import { buildTasksPdfFilename, generateTasksPDF } from '@/lib/tasks-pdf-generator';
import { extractPdfText } from './helpers/pdf-text';
import type { Profile, Task } from '@/types/database';

const techViewer: Profile = {
  id: 'tech-1',
  email: 'javier@vistalegre.com',
  full_name: 'Javier Ruiz',
  phone: '+34 611 333 444',
  avatar_url: null,
  role: 'technician',
  notification_level: 'assigned_or_created',
  is_active: true,
  created_at: '2026-10-01T08:00:00.000Z',
  updated_at: '2026-10-01T08:00:00.000Z',
};

const adminViewer: Profile = {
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

const sampleTasks: Task[] = [
  {
    id: 'open-cxc',
    code: 'VS-2026-0101',
    task_type: 'cxc_incident',
    customer_id: 'c-1',
    site_contact_name: 'Ana Gómez',
    site_contact_phone: '600111222',
    site_address: 'Calle Alcalá, 50',
    site_city: 'Madrid',
    equipment_ref: 'Ricoh IM C4500',
    equipment_sn: 'SN-CXC-99',
    problem_desc: 'Atasco frecuente en bandeja bypass CXC.',
    priority: 'urgent',
    status: 'in_progress',
    assigned_to: 'tech-1',
    assigned_at: '2026-11-25T08:00:00.000Z',
    resolution_notes: null,
    materials_used: [],
    meter_bw: 15200,
    meter_color: 4100,
    client_signature_url: null,
    signer_name: null,
    pdf_url: null,
    completed_at: null,
    estimated_duration: 60,
    due_date: '2026-11-27T12:00:00.000Z',
    created_by: 'admin-1',
    created_at: '2026-11-25T08:00:00.000Z',
    updated_at: '2026-11-25T09:00:00.000Z',
    customer: {
      id: 'c-1',
      name: 'Bufete Lex Madrid',
      tax_id: 'B12345678',
      address: 'Calle Alcalá, 50',
      city: 'Madrid',
      postal_code: '28009',
      country: 'ES',
      contact_name: 'Ana Gómez',
      contact_phone: '600111222',
      contact_email: 'ana@lexmadrid.es',
      notes: null,
      is_active: true,
      created_by: null,
      created_at: '2026-10-01T00:00:00.000Z',
      updated_at: '2026-10-01T00:00:00.000Z',
    },
    assignee: techViewer,
  },
  {
    id: 'open-rma-tech2',
    code: 'VS-2026-0102',
    task_type: 'rma_incident',
    customer_id: 'c-2',
    site_contact_name: 'Luis Pérez',
    site_contact_phone: '600222333',
    site_address: 'Av. Diagonal, 100',
    site_city: 'Barcelona',
    equipment_ref: 'Proyector Epson EB',
    equipment_sn: 'EP-55',
    problem_desc: 'Sin imagen en puerto HDMI 1.',
    priority: 'high',
    status: 'pending',
    assigned_to: 'tech-2',
    assigned_at: '2026-11-26T08:00:00.000Z',
    resolution_notes: null,
    materials_used: [],
    client_signature_url: null,
    signer_name: null,
    pdf_url: null,
    completed_at: null,
    estimated_duration: 60,
    created_by: 'admin-1',
    created_at: '2026-11-26T08:00:00.000Z',
    updated_at: '2026-11-26T08:00:00.000Z',
    customer: {
      id: 'c-2',
      name: 'Hotel Diagonal Plus',
      tax_id: 'A87654321',
      address: 'Av. Diagonal, 100',
      city: 'Barcelona',
      postal_code: '08019',
      country: 'ES',
      contact_name: 'Luis Pérez',
      contact_phone: '600222333',
      contact_email: 'mantenimiento@hoteldiag.es',
      notes: null,
      is_active: true,
      created_by: null,
      created_at: '2026-10-01T00:00:00.000Z',
      updated_at: '2026-10-01T00:00:00.000Z',
    },
    assignee: {
      ...techViewer,
      id: 'tech-2',
      full_name: 'Marta Soler',
    },
  },
  {
    id: 'open-inst-sched',
    code: 'VS-2026-0103',
    task_type: 'installation',
    customer_id: 'c-1',
    site_contact_name: 'Ana Gómez',
    site_contact_phone: '600111222',
    site_address: 'Calle Alcalá, 50',
    site_city: 'Madrid',
    equipment_ref: 'Multifunción Ricoh IM C3500',
    equipment_sn: null,
    problem_desc: 'Instalación completa en planta 3 según pedido 2026-B.',
    installation_products: [
      { id: 'ip-1', name: 'PRODUCTO SECRETO QUE NO DEBE SALIR', qty: 2 },
    ],
    scheduled_date: '2026-11-30',
    merchandise_check_done: true,
    priority: 'medium',
    status: 'pending',
    assigned_to: 'tech-1',
    assigned_at: '2026-11-24T08:00:00.000Z',
    resolution_notes: null,
    materials_used: [],
    client_signature_url: null,
    signer_name: null,
    pdf_url: null,
    completed_at: null,
    estimated_duration: 120,
    created_by: 'admin-1',
    created_at: '2026-11-24T08:00:00.000Z',
    updated_at: '2026-11-24T08:00:00.000Z',
    customer: {
      id: 'c-1',
      name: 'Bufete Lex Madrid',
      tax_id: 'B12345678',
      address: 'Calle Alcalá, 50',
      city: 'Madrid',
      postal_code: '28009',
      country: 'ES',
      contact_name: 'Ana Gómez',
      contact_phone: '600111222',
      contact_email: 'ana@lexmadrid.es',
      notes: null,
      is_active: true,
      created_by: null,
      created_at: '2026-10-01T00:00:00.000Z',
      updated_at: '2026-10-01T00:00:00.000Z',
    },
    assignee: techViewer,
  },
  {
    id: 'open-inst-unsched',
    code: 'VS-2026-0104',
    task_type: 'installation',
    customer_id: 'c-1',
    site_contact_name: 'Ana Gómez',
    site_contact_phone: '600111222',
    site_address: 'Calle Alcalá, 50',
    site_city: 'Madrid',
    equipment_ref: 'Arco RFID Zebra',
    equipment_sn: null,
    problem_desc: 'Solicitud de montaje en muelle sur pendiente de confirmar día.',
    installation_products: [
      { id: 'ip-2', name: 'OTRO PRODUCTO OCULTO', qty: 1 },
    ],
    scheduled_date: null,
    merchandise_check_done: false,
    priority: 'high',
    status: 'pending',
    assigned_to: 'tech-1',
    assigned_at: '2026-11-23T08:00:00.000Z',
    resolution_notes: null,
    materials_used: [],
    client_signature_url: null,
    signer_name: null,
    pdf_url: null,
    completed_at: null,
    estimated_duration: 90,
    created_by: 'admin-1',
    created_at: '2026-11-23T08:00:00.000Z',
    updated_at: '2026-11-23T08:00:00.000Z',
    customer: {
      id: 'c-1',
      name: 'Bufete Lex Madrid',
      tax_id: 'B12345678',
      address: 'Calle Alcalá, 50',
      city: 'Madrid',
      postal_code: '28009',
      country: 'ES',
      contact_name: 'Ana Gómez',
      contact_phone: '600111222',
      contact_email: 'ana@lexmadrid.es',
      notes: null,
      is_active: true,
      created_by: null,
      created_at: '2026-10-01T00:00:00.000Z',
      updated_at: '2026-10-01T00:00:00.000Z',
    },
    assignee: techViewer,
  },
  {
    id: 'open-task',
    code: 'VS-2026-0105',
    task_type: 'task',
    customer_id: 'c-1',
    site_contact_name: 'Ana Gómez',
    site_contact_phone: '600111222',
    site_address: 'Calle Alcalá, 50',
    site_city: 'Madrid',
    equipment_ref: null,
    equipment_sn: null,
    problem_desc: 'Revisión trimestral de stock en almacén.',
    priority: 'low',
    status: 'pending',
    assigned_to: 'tech-1',
    assigned_at: '2026-11-22T08:00:00.000Z',
    resolution_notes: null,
    materials_used: [],
    client_signature_url: null,
    signer_name: null,
    pdf_url: null,
    completed_at: null,
    estimated_duration: 30,
    created_by: 'admin-1',
    created_at: '2026-11-22T08:00:00.000Z',
    updated_at: '2026-11-22T08:00:00.000Z',
    customer: {
      id: 'c-1',
      name: 'Bufete Lex Madrid',
      tax_id: 'B12345678',
      address: 'Calle Alcalá, 50',
      city: 'Madrid',
      postal_code: '28009',
      country: 'ES',
      contact_name: 'Ana Gómez',
      contact_phone: '600111222',
      contact_email: 'ana@lexmadrid.es',
      notes: null,
      is_active: true,
      created_by: null,
      created_at: '2026-10-01T00:00:00.000Z',
      updated_at: '2026-10-01T00:00:00.000Z',
    },
    assignee: techViewer,
  },
  {
    id: 'closed-rma-tech1',
    code: 'VS-2026-0099',
    task_type: 'rma_incident',
    customer_id: 'c-1',
    site_contact_name: null,
    site_contact_phone: null,
    site_address: null,
    site_city: 'Madrid',
    equipment_ref: 'SAI APC',
    equipment_sn: null,
    problem_desc: 'NO DEBE APARECER EN LISTADO ABIERTO',
    priority: 'low',
    status: 'completed',
    assigned_to: 'tech-1',
    assigned_at: '2026-11-18T08:00:00.000Z',
    resolution_notes: null,
    materials_used: [],
    client_signature_url: null,
    signer_name: null,
    pdf_url: null,
    completed_at: '2026-11-18T14:00:00.000Z', // 6.0 h
    estimated_duration: 60,
    created_by: 'admin-1',
    created_at: '2026-11-18T08:00:00.000Z',
    updated_at: '2026-11-18T14:00:00.000Z',
    assignee: techViewer,
  },
  {
    id: 'trashed-task',
    code: 'VS-2026-0098',
    task_type: 'task',
    customer_id: 'c-1',
    site_contact_name: null,
    site_contact_phone: null,
    site_address: null,
    site_city: 'Madrid',
    equipment_ref: null,
    equipment_sn: null,
    problem_desc: 'TAREA EN PAPELERA EXCLUIDA',
    priority: 'medium',
    status: 'pending',
    assigned_to: 'tech-1',
    assigned_at: '2026-11-17T08:00:00.000Z',
    resolution_notes: null,
    materials_used: [],
    client_signature_url: null,
    signer_name: null,
    pdf_url: null,
    completed_at: null,
    estimated_duration: 30,
    created_by: 'admin-1',
    created_at: '2026-11-17T08:00:00.000Z',
    updated_at: '2026-11-17T09:00:00.000Z',
    deleted_at: '2026-11-17T10:00:00.000Z',
    assignee: techViewer,
  },
];

describe('tasks-pdf-data y tasks-pdf-generator', () => {
  const fixedNow = new Date('2026-11-29T09:00:00.000Z');

  it('segmenta partes abiertos y tiempos medios correctamente para técnico (solo sus partes)', () => {
    const data = buildTasksPdfData({
      tasks: sampleTasks,
      viewer: techViewer,
      now: fixedNow,
    });

    expect(data.scope).toBe('technician');
    expect(data.kpis.totalOpen).toBe(4);
    expect(data.sections.cxc.map((t) => t.code)).toEqual(['VS-2026-0101']);
    expect(data.sections.rma).toEqual([]); // VS-2026-0102 es de tech-2 y VS-2026-0099 está cerrado
    expect(data.sections.installationsScheduled.map((t) => t.code)).toEqual(['VS-2026-0103']);
    expect(data.sections.installationsUnscheduled.map((t) => t.code)).toEqual(['VS-2026-0104']);
    expect(data.sections.tasks.map((t) => t.code)).toEqual(['VS-2026-0105']);
    expect(data.techLoad).toEqual([]);

    // Tiempo medio segmentado incluye su cierre de RMA (6.0 h)
    expect(data.resolutionByType.globalCount).toBe(1);
    expect(data.resolutionByType.globalFormatted).toBe('6.0 h');
    const rmaStat = data.resolutionByType.orderedByType.find((s) => s.taskType === 'rma_incident');
    expect(rmaStat?.formatted).toBe('6.0 h');
  });

  it('incluye todos los usuarios abiertos y tabla de carga para administrador', () => {
    const data = buildTasksPdfData({
      tasks: sampleTasks,
      viewer: adminViewer,
      now: fixedNow,
    });

    expect(data.scope).toBe('admin');
    expect(data.kpis.totalOpen).toBe(5);
    expect(data.sections.rma.map((t) => t.code)).toEqual(['VS-2026-0102']);
    expect(data.techLoad.map((r) => ({ name: r.name, total: r.total }))).toEqual([
      { name: 'Javier Ruiz', total: 4 },
      { name: 'Marta Soler', total: 1 },
    ]);
  });

  it('genera PDF válido para técnico y admin con datos de cliente, sin productos a instalar ni partes cerrados', async () => {
    expect(buildTasksPdfFilename({ tasks: sampleTasks, viewer: techViewer, now: fixedNow })).toBe(
      'VistaSatPRO_mis_tareas_javier_ruiz_2026-11-29.pdf'
    );
    expect(buildTasksPdfFilename({ tasks: sampleTasks, viewer: adminViewer, now: fixedNow })).toBe(
      'VistaSatPRO_todas_las_tareas_abiertas_2026-11-29.pdf'
    );

    const techBlob = generateTasksPDF({ tasks: sampleTasks, viewer: techViewer, now: fixedNow });
    const adminBlob = generateTasksPDF({ tasks: sampleTasks, viewer: adminViewer, now: fixedNow });

    expect(await techBlob.slice(0, 5).text()).toBe('%PDF-');
    expect(await adminBlob.slice(0, 5).text()).toBe('%PDF-');

    const techText = await extractPdfText(techBlob);
    const adminText = await extractPdfText(adminBlob);

    expect(techText).toContain('/BaseFont /Poppins');
    expect(adminText).toContain('/BaseFont /Poppins');

    // Técnico: bloques segmentados, cliente, solicitud instalación y tiempos medios
    expect(techText).toContain('HOJA DE RUTA');
    expect(techText).toContain('INCIDENCIAS CXC ABIERTAS');
    expect(techText).toContain('INCIDENCIAS RMA ABIERTAS');
    expect(techText).toContain('Instalaciones con Fecha de');
    expect(techText).toContain('Instalaciones sin Fecha de');
    expect(techText).toContain('TAREAS GENERALES ABIERTAS');
    expect(techText).toContain('RESUMEN DE TIEMPOS MEDIOS DE CIERRE POR TIPO');
    expect(techText).toContain('Bufete Lex Madrid');
    expect(techText).toContain('ana@lexmadrid.es');
    expect(techText).toContain('Solicitud de instalación');

    // Exclusiones estrictas: ni productos a instalar, ni partes de otro técnico, ni cerrados/papelera
    expect(techText).not.toContain('PRODUCTO SECRETO');
    expect(techText).not.toContain('OTRO PRODUCTO OCULTO');
    expect(techText).not.toContain('VS-2026-0102');
    expect(techText).not.toContain('VS-2026-0099');
    expect(techText).not.toContain('VS-2026-0098');
    expect(techText).not.toContain('CARGA ABIERTA POR TÉCNICO');

    // Admin: incluye todas las tareas abiertas (tech-1 y tech-2) y tabla de carga por técnico
    expect(adminText).toContain('TODAS LAS TAREAS ABIERTAS');
    expect(adminText).toContain('CARGA ABIERTA POR TÉCNICO');
    expect(adminText).toContain('VS-2026-0102');
    expect(adminText).toContain('Hotel Diagonal Plus');
    expect(adminText).not.toContain('PRODUCTO SECRETO');
    expect(adminText).not.toContain('VS-2026-0099');
  });

  it('muestra albaranes de cotejo y maneja instalaciones sin descripción en el listado PDF', async () => {
    const inst = sampleTasks.find((t) => t.id === 'open-inst-unsched')!;
    const instWithAlbaranes = {
      ...inst,
      problem_desc: '',
      merchandise_check_done: true,
      merchandise_checks: [
        { id: 'c1', delivery_note: 'ALB-LIST-01', status: 'done' as const },
        { id: 'c2', delivery_note: 'ALB-LIST-02', status: 'done' as const },
      ],
    };

    const blob = generateTasksPDF({
      tasks: [instWithAlbaranes],
      viewer: techViewer,
      now: fixedNow,
    });
    const rawText = await extractPdfText(blob);
    expect(rawText).toContain('ALB-LIST-01, ALB-LIST-02');
    expect(rawText).toContain('Sin observaciones adicionales.');
  });

  it('adapta etiquetas a Montajes y omite bloques CXC/RMA en departamento Project', async () => {
    const projectInst: Task = {
      ...sampleTasks.find((t) => t.id === 'open-inst-unsched')!,
      id: 'proj-inst-1',
      code: 'VS-2026-0901',
      department: 'project',
    };
    const projectTask: Task = {
      ...sampleTasks.find((t) => t.id === 'open-task')!,
      id: 'proj-task-1',
      code: 'VS-2026-0902',
      department: 'project',
    };

    const projectData = buildTasksPdfData({
      tasks: [projectInst, projectTask],
      viewer: { ...adminViewer, department: 'project' },
      departmentScope: 'project',
      now: fixedNow,
    });

    expect(projectData.resolutionByType.orderedByType.map((s) => s.taskType)).toEqual([
      'project_incident',
      'installation',
      'task',
    ]);
    expect(
      projectData.resolutionByType.orderedByType.find((s) => s.taskType === 'installation')?.label
    ).toBe('Montaje');
    expect(
      projectData.resolutionByType.orderedByType.find((s) => s.taskType === 'project_incident')?.label
    ).toBe('Incidencia');

    const blob = generateTasksPDF({
      tasks: [projectInst, projectTask],
      viewer: adminViewer,
      departmentScope: 'project',
      now: fixedNow,
    });
    const text = await extractPdfText(blob);
    expect(text).toContain('MONTAJES ABIERTOS');
    expect(text).toContain('Montajes con Fecha de Montaje Asignada');
    expect(text).toContain('Solicitud de montaje');
    expect(text).not.toContain('INCIDENCIAS CXC ABIERTAS');
    expect(text).not.toContain('INCIDENCIAS RMA ABIERTAS');
  });
});
