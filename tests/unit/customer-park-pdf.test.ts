import { describe, expect, it } from 'vitest';
import {
  buildCustomerParkPdfFilename,
  generateCustomerParkPdfDoc,
} from '@/lib/customer-park-pdf';
import { extractPdfText } from './helpers/pdf-text';
import type { Customer, Equipment, Profile, Task } from '@/types/database';

describe('customer-park-pdf', () => {
  const customer: Customer = {
    id: 'c-park-1',
    name: 'Papelería Modelo S.L.',
    tax_id: 'B21000000',
    address: 'Calle Ficticia 12',
    city: 'Huelva',
    postal_code: '21001',
    country: 'ES',
    contact_name: 'Carlos Ficticio',
    contact_phone: '600000001',
    contact_email: 'carlos@ejemplo.invalid',
    notes: null,
    is_active: true,
    created_by: 'admin-1',
    created_at: '2026-10-01T10:00:00.000Z',
    updated_at: '2026-10-01T10:00:00.000Z',
  };

  const equipments: Equipment[] = [
    {
      id: 'eq-1',
      serial_number: '08000404100',
      normalized_serial: '08000404100',
      model: 'Sharp MX-4051',
      customer_id: customer.id,
      department: 'tech',
      location: 'Mostrador Principal',
      notes: null,
      status: 'active',
      created_by: 'admin-1',
      created_at: '2026-10-15T09:00:00.000Z',
      updated_at: '2026-12-01T10:00:00.000Z',
      customer,
    },
  ];

  const tasks: Task[] = [
    {
      id: 't-1',
      code: 'VS-2026-0801',
      department: 'tech',
      task_type: 'cxc_incident',
      customer_id: customer.id,
      site_contact_name: null,
      site_contact_phone: null,
      site_address: null,
      site_city: 'Huelva',
      equipment_ref: 'Sharp MX-4051',
      equipment_sn: '08000404100',
      problem_desc: 'Revisión periódica de fusor',
      resolution: 'Limpieza y ajuste realizado.',
      priority: 'medium',
      status: 'completed',
      assigned_to: 'tech-1',
      assigned_at: null,
      resolution_notes: null,
      materials_used: [],
      meter_bw: 20000,
      meter_color: 4000,
      client_signature_url: null,
      signer_name: null,
      pdf_url: null,
      completed_at: '2026-11-01T10:00:00.000Z',
      estimated_duration: null,
      created_by: 'admin-1',
      created_at: '2026-11-01T09:00:00.000Z',
      updated_at: '2026-11-01T10:00:00.000Z',
      deleted_at: null,
      customer,
    },
    {
      id: 't-2',
      code: 'VS-2026-0855',
      department: 'tech',
      task_type: 'cxc_incident',
      customer_id: customer.id,
      site_contact_name: null,
      site_contact_phone: null,
      site_address: null,
      site_city: 'Huelva',
      equipment_ref: 'Sharp MX-4051',
      equipment_sn: '08000404100',
      problem_desc: 'Sustitución tambor negro',
      resolution: 'Sustituido y calibrado.',
      priority: 'medium',
      status: 'completed',
      assigned_to: 'tech-1',
      assigned_at: null,
      resolution_notes: null,
      materials_used: [],
      meter_bw: 23000,
      meter_color: 4600,
      client_signature_url: null,
      signer_name: null,
      pdf_url: null,
      completed_at: '2026-12-01T10:00:00.000Z',
      estimated_duration: null,
      created_by: 'admin-1',
      created_at: '2026-12-01T09:00:00.000Z',
      updated_at: '2026-12-01T10:00:00.000Z',
      deleted_at: null,
      customer,
    },
  ];

  const viewer: Pick<Profile, 'full_name' | 'role' | 'department'> = {
    full_name: 'Admin Demo',
    role: 'admin',
    department: null,
  };

  it('genera nombre de archivo sanitizado y PDF corporativo con máquinas y media mensual', async () => {
    const now = new Date('2026-12-13T16:00:00.000Z');
    const filename = buildCustomerParkPdfFilename(customer, now);
    expect(filename).toBe('VistaSatPRO_parque_papeleria_modelo_s_l_2026-12-13.pdf');

    const doc = generateCustomerParkPdfDoc({
      customer,
      equipments,
      tasks,
      viewer,
      departmentScope: 'tech',
      now,
    });

    const bytes = new Uint8Array(doc.output('arraybuffer'));
    const rawPdf = new TextDecoder('latin1').decode(bytes);
    expect(rawPdf).toContain('/BaseFont /Poppins');

    const text = await extractPdfText(bytes);
    expect(text).toContain('HISTORIAL DE PARQUE DE MÁQUINAS');
    expect(text).toContain('Sharp MX-4051');
    expect(text).toContain('08000404100');
    expect(text).toContain('VS-2026-0855');
    expect(text).toContain(`${(3653).toLocaleString('es-ES')}/m`);
  });
});
