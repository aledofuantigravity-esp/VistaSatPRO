import { describe, expect, it } from 'vitest';
import {
  areSerialsLikelySameMachine,
  buildEquipmentDirectoryRows,
  buildEquipmentHistory,
  buildEquipmentsCsv,
  buildUnifiedEquipmentSuppliesHistory,
  canEquipmentSendConsumables,
  filterUnifiedEquipmentSupplies,
  findPotentialDuplicateEquipments,
  findProblematicEquipments,
  findSerialZeroVariationMatches,
  getSerialCanonicalRoot,
  isEquipmentTrackedTask,
  normalizeSerialNumber,
  resolveEquipmentType,
  searchEquipmentRows,
  sortEquipmentRows,
  suggestEquipmentsBySerial,
  validateCxcMeterReadings,
  validateShipmentMetersAgainstHistory,
} from '@/lib/equipment-history';
import { generateEquipmentHistoryPdfDoc } from '@/lib/equipment-pdf';
import { extractPdfText } from './helpers/pdf-text';
import type {
  Equipment,
  EquipmentConsumableShipment,
  Profile,
  Task,
} from '@/types/database';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: overrides.id || 't-1',
    code: overrides.code || 'VS-2026-0001',
    department: 'tech',
    task_type: overrides.task_type || 'cxc_incident',
    customer_id: 'c-1',
    site_contact_name: null,
    site_contact_phone: null,
    site_address: null,
    site_city: 'Huelva',
    equipment_ref: overrides.equipment_ref ?? 'Ricoh IM C3500',
    equipment_sn: overrides.equipment_sn ?? 'SN-9001',
    problem_desc: overrides.problem_desc || 'Revisión de equipo',
    priority: 'medium',
    status: overrides.status || 'completed',
    assigned_to: 'tech-1',
    assigned_at: null,
    resolution_notes: null,
    materials_used: overrides.materials_used || [],
    meter_bw: overrides.meter_bw ?? null,
    meter_color: overrides.meter_color ?? null,
    client_signature_url: null,
    signer_name: null,
    pdf_url: null,
    completed_at: overrides.completed_at ?? null,
    estimated_duration: null,
    created_by: 'admin-1',
    created_at: overrides.created_at || '2026-11-01T10:00:00.000Z',
    updated_at: overrides.updated_at || '2026-11-01T10:00:00.000Z',
    deleted_at: overrides.deleted_at ?? null,
    customer: {
      id: 'c-1',
      name: 'Empresa Ejemplo S.L.',
      tax_id: null,
      address: null,
      city: 'Huelva',
      postal_code: null,
      country: 'ES',
      contact_name: null,
      contact_phone: null,
      contact_email: null,
      notes: null,
      is_active: true,
      created_by: null,
      created_at: '2026-10-01T00:00:00.000Z',
      updated_at: '2026-10-01T00:00:00.000Z',
    },
    ...overrides,
  };
}

describe('equipment-history', () => {
  it('normaliza números de serie ignorando espacios, guiones y mayúsculas', () => {
    expect(normalizeSerialNumber(' sn-90 01/a ')).toBe('SN9001A');
    expect(normalizeSerialNumber(null)).toBe('');
  });

  it('construye historial por S/N con evolución de contadores, deltas, materiales y reincidencia', () => {
    const now = new Date('2026-12-13T10:00:00.000Z');
    const tasks: Task[] = [
      makeTask({
        id: 't-old-cxc',
        code: 'VS-2026-0010',
        task_type: 'cxc_incident',
        equipment_sn: 'sn 9001',
        meter_bw: 10000,
        meter_color: 2000,
        materials_used: [{ id: 'm1', name: 'Tóner Negro', ref: 'TN-1', qty: 1 }],
        status: 'completed',
        created_at: '2026-11-10T09:00:00.000Z',
        completed_at: '2026-11-10T12:00:00.000Z',
      }),
      makeTask({
        id: 't-new-cxc',
        code: 'VS-2026-0050',
        task_type: 'cxc_incident',
        equipment_sn: 'SN-9001',
        meter_bw: 12500,
        meter_color: 2700,
        materials_used: [{ id: 'm2', name: 'Rodillo Fusor', qty: 2 }],
        status: 'pending',
        created_at: '2026-12-10T09:00:00.000Z',
      }),
      makeTask({
        id: 't-deleted',
        code: 'VS-2026-0099',
        equipment_sn: 'SN-9001',
        deleted_at: '2026-12-11T09:00:00.000Z',
      }),
      makeTask({
        id: 't-other-sn',
        code: 'VS-2026-0077',
        equipment_sn: 'OTRO-88',
      }),
    ];

    const summary = buildEquipmentHistory('SN-9001', tasks, now);
    expect(summary.totalTasks).toBe(2);
    expect(summary.openTasks).toBe(1);
    expect(summary.completedTasks).toBe(1);
    expect(summary.recentIncidents60d).toBe(2);
    expect(summary.isRecurrent).toBe(true);
    expect(summary.latestModel).toBe('Ricoh IM C3500');
    expect(summary.latestCustomerName).toBe('Empresa Ejemplo S.L.');
    expect(summary.tasks.map((t) => t.id)).toEqual(['t-new-cxc', 't-old-cxc']);

    // Más reciente primero, con variación +3200 respecto al primer parte (12000 -> 15200)
    expect(summary.meterHistory).toHaveLength(2);
    expect(summary.meterHistory[0]).toMatchObject({
      taskId: 't-new-cxc',
      total: 15200,
      deltaTotal: 3200,
    });
    expect(summary.meterHistory[1]).toMatchObject({
      taskId: 't-old-cxc',
      total: 12000,
      deltaTotal: null,
    });

    expect(summary.materialsHistory).toHaveLength(2);
    expect(summary.materialsHistory[0].name).toBe('Rodillo Fusor');
    expect(summary.materialsHistory[0].qty).toBe(2);
  });

  it('descarta estrictamente Tareas, Instalaciones/Montajes y Máquinas externas CXC', () => {
    const tasks: Task[] = [
      makeTask({
        id: 'cxc-valid',
        code: 'VS-2026-0001',
        task_type: 'cxc_incident',
        equipment_sn: 'SN-VALIDO',
        is_external_machine: false,
      }),
      makeTask({
        id: 'rma-valid',
        code: 'VS-2026-0002',
        task_type: 'rma_incident',
        equipment_sn: 'SN-VALIDO',
      }),
      makeTask({
        id: 'cxc-ext',
        code: 'VS-2026-0003',
        task_type: 'cxc_incident',
        equipment_sn: 'SN-VALIDO',
        is_external_machine: true,
      }),
      makeTask({
        id: 'inst-ignored',
        code: 'VS-2026-0004',
        task_type: 'installation',
        equipment_sn: 'SN-VALIDO',
      }),
      makeTask({
        id: 'task-ignored',
        code: 'VS-2026-0005',
        task_type: 'task',
        equipment_sn: 'SN-VALIDO',
      }),
    ];

    expect(tasks.filter(isEquipmentTrackedTask).map((t) => t.id)).toEqual([
      'cxc-valid',
      'rma-valid',
    ]);
    const hist = buildEquipmentHistory('SN-VALIDO', tasks);
    expect(hist.tasks.map((t) => t.id)).toEqual(['cxc-valid', 'rma-valid']);
  });

  it('construye directorio, busca sin tildes, ordena, exporta CSV y genera Historial PDF con Poppins', async () => {
    const equipments: Equipment[] = [
      {
        id: 'eq-1',
        serial_number: '08000404100',
        normalized_serial: '08000404100',
        model: 'Sharp MX-4051',
        customer_id: 'c-1',
        department: 'tech',
        location: 'Secretaría',
        notes: 'IP fija 192.168.1.50',
        status: 'active',
        created_by: 'admin-1',
        created_at: '2026-11-01T10:00:00.000Z',
        updated_at: '2026-11-01T10:00:00.000Z',
        customer: makeTask().customer,
      },
      {
        id: 'eq-2',
        serial_number: '=BAD-SN',
        normalized_serial: 'BADSN',
        model: 'Brother HL-2370DN',
        customer_id: 'c-1',
        department: 'tech',
        location: 'Conserjería',
        notes: null,
        status: 'workshop',
        created_by: 'admin-1',
        created_at: '2026-10-01T10:00:00.000Z',
        updated_at: '2026-10-01T10:00:00.000Z',
        customer: makeTask().customer,
      },
    ];

    const tasks: Task[] = [
      makeTask({
        id: 't-eq-1',
        code: 'VS-2026-0019',
        task_type: 'cxc_incident',
        equipment_sn: '08000404100',
        equipment_ref: 'Sharp MX-4051',
        meter_bw: 10000,
        meter_color: 2500,
        created_at: '2026-12-10T10:00:00.000Z',
        updated_at: '2026-12-10T10:00:00.000Z',
      }),
    ];

    const rows = buildEquipmentDirectoryRows(equipments, tasks, new Date('2026-12-13T10:00:00Z'));
    expect(rows).toHaveLength(2);
    expect(rows[0].latestMeterTotal).toBe(12500);

    expect(searchEquipmentRows(rows, 'secretaria').map((r) => r.equipment.id)).toEqual(['eq-1']);
    expect(sortEquipmentRows(rows, 'model_asc').map((r) => r.equipment.id)).toEqual([
      'eq-2',
      'eq-1',
    ]);
    expect(sortEquipmentRows(rows, 'meter_desc').map((r) => r.equipment.id)).toEqual([
      'eq-1',
      'eq-2',
    ]);

    const csv = buildEquipmentsCsv(rows);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"\'=BAD-SN"');

    const doc = generateEquipmentHistoryPdfDoc({
      equipment: equipments[0],
      history: rows[0].history,
      viewer: { full_name: 'Admin', role: 'admin', department: null } as Pick<
        Profile,
        'full_name' | 'role' | 'department'
      >,
      now: new Date('2026-12-13T10:00:00.000Z'),
    });

    const bytes = new Uint8Array(doc.output('arraybuffer'));
    const rawPdf = new TextDecoder('latin1').decode(bytes);
    expect(rawPdf).toContain('/BaseFont /Poppins');
    const extracted = await extractPdfText(bytes);
    expect(extracted).toContain('Sharp MX-4051');
    expect(extracted).toContain('08000404100');
    expect(extracted).toContain('Parque / Reparaciones');
  });

  it('detecta variaciones de 00 finales y 0 iniciales sin falsos positivos cortos', () => {
    expect(getSerialCanonicalRoot('08000404100')).toBe('80004041');
    expect(getSerialCanonicalRoot('080004041')).toBe('80004041');
    expect(getSerialCanonicalRoot('8000404100')).toBe('80004041');

    expect(areSerialsLikelySameMachine('08000404100', '08000404100')).toEqual({
      match: true,
      reason: 'exact',
    });
    expect(areSerialsLikelySameMachine('08000404100', '080004041')).toEqual({
      match: true,
      reason: 'trailing_zeros',
    });
    expect(areSerialsLikelySameMachine('08000404100', '8000404100')).toEqual({
      match: true,
      reason: 'leading_zeros',
    });
    expect(areSerialsLikelySameMachine('08000404100', '80004041')).toEqual({
      match: true,
      reason: 'zeros_variation',
    });

    // Seguridad en seriales cortos
    expect(areSerialsLikelySameMachine('100', '1')).toEqual({
      match: false,
      reason: null,
    });
    expect(areSerialsLikelySameMachine('00123', '123')).toEqual({
      match: false,
      reason: null,
    });
  });

  it('sugiere equipos por S/N priorizando cliente, encuentra variantes 00/0 y agrupa duplicados', () => {
    const custA = {
      id: 'c-a',
      name: 'Clínica Norte',
      tax_id: null,
      address: null,
      city: 'Huelva',
      postal_code: null,
      country: 'ES',
      contact_name: null,
      contact_phone: null,
      contact_email: null,
      notes: null,
      is_active: true,
      created_by: null,
      created_at: '2026-10-01T00:00:00Z',
      updated_at: '2026-10-01T00:00:00Z',
    };
    const custB = { ...custA, id: 'c-b', name: 'Asesoría Sur' };

    const equipments: Equipment[] = [
      {
        id: 'eq-main',
        serial_number: '08000404100',
        normalized_serial: '08000404100',
        model: 'Sharp MX-4051',
        customer_id: 'c-a',
        department: 'tech',
        location: null,
        notes: null,
        status: 'active',
        created_by: null,
        created_at: '2026-11-01T00:00:00Z',
        updated_at: '2026-11-01T00:00:00Z',
        customer: custA,
      },
      {
        id: 'eq-dup-00',
        serial_number: '080004041',
        normalized_serial: '080004041',
        model: 'Sharp MX-4051',
        customer_id: 'c-a',
        department: 'tech',
        location: null,
        notes: null,
        status: 'active',
        created_by: null,
        created_at: '2026-11-05T00:00:00Z',
        updated_at: '2026-11-05T00:00:00Z',
        customer: custA,
      },
      {
        id: 'eq-dup-lead',
        serial_number: '8000404100',
        normalized_serial: '8000404100',
        model: 'Equipo sin modelo',
        customer_id: null,
        department: 'tech',
        location: null,
        notes: null,
        status: 'active',
        created_by: null,
        created_at: '2026-11-06T00:00:00Z',
        updated_at: '2026-11-06T00:00:00Z',
        customer: undefined,
      },
      {
        id: 'eq-other',
        serial_number: '4501295700',
        normalized_serial: '4501295700',
        model: 'Sharp MX-2314N',
        customer_id: 'c-b',
        department: 'tech',
        location: null,
        notes: null,
        status: 'active',
        created_by: null,
        created_at: '2026-11-02T00:00:00Z',
        updated_at: '2026-11-02T00:00:00Z',
        customer: custB,
      },
    ];

    // Vacío con preferredCustomerId devuelve máquinas del cliente
    const emptyCustB = suggestEquipmentsBySerial(equipments, '', {
      preferredCustomerId: 'c-b',
    });
    expect(emptyCustB.map((s) => s.equipment.id)).toEqual(['eq-other']);

    // Al teclear 080004041 coincide exacto con eq-dup-00 y por variación 00 con eq-main
    const sug = suggestEquipmentsBySerial(equipments, '080004041', {
      preferredCustomerId: 'c-a',
    });
    expect(sug[0].equipment.id).toBe('eq-dup-00');
    expect(sug[0].reason).toBe('exact');
    expect(sug.some((s) => s.equipment.id === 'eq-main' && s.reason === 'trailing_zeros')).toBe(
      true
    );

    // Si teclea un valor no exacto (ej. quitando a propósito la coincidencia exacta del catálogo)
    const onlyMain = [equipments[0], equipments[3]];
    const warnings = findSerialZeroVariationMatches(onlyMain, '080004041', 'c-a');
    expect(warnings).toHaveLength(1);
    expect(warnings[0].equipment.id).toBe('eq-main');
    expect(warnings[0].reason).toBe('trailing_zeros');

    // Si ya es exacto en el catálogo, no molesta con banner de variación
    expect(findSerialZeroVariationMatches(onlyMain, '08000404100', 'c-a')).toEqual([]);

    // Detección de grupos duplicados en Parque / Reparaciones
    const dupGroups = findPotentialDuplicateEquipments(equipments);
    expect(dupGroups).toHaveLength(1);
    expect(dupGroups[0].equipments[0].id).toBe('eq-main');
    expect(dupGroups[0].equipments.map((e) => e.id).sort()).toEqual([
      'eq-dup-00',
      'eq-dup-lead',
      'eq-main',
    ]);

    // Buscador del directorio encuentra variaciones de ceros aunque se busque sin 00
    const rows = buildEquipmentDirectoryRows(equipments, []);
    const found = searchEquipmentRows(rows, '45012957');
    expect(found.map((r) => r.equipment.id)).toEqual(['eq-other']);
  });

  it('calcula media mensual estimada con mínimo 7 días y bloquea cálculos en reinicios negativos', () => {
    const tasks30d: Task[] = [
      makeTask({
        id: 'm1',
        code: 'VS-2026-0100',
        equipment_sn: 'SN-RATE-1',
        meter_bw: 10000,
        meter_color: 2000,
        created_at: '2026-11-01T10:00:00.000Z',
        completed_at: '2026-11-01T10:00:00.000Z',
      }),
      makeTask({
        id: 'm2',
        code: 'VS-2026-0120',
        equipment_sn: 'SN-RATE-1',
        meter_bw: 13000,
        meter_color: 2600,
        created_at: '2026-12-01T10:00:00.000Z',
        completed_at: '2026-12-01T10:00:00.000Z',
      }),
    ];

    const rateSummary = buildEquipmentHistory('SN-RATE-1', tasks30d);
    expect(rateSummary.meterSpanDays).toBe(30);
    // (3600 / 30) * 30.4375 = 3652.5 -> 3653
    expect(rateSummary.estimatedMonthlyCopies).toBe(3653);
    expect(rateSummary.estimatedMonthlyBw).toBe(3044);
    expect(rateSummary.estimatedMonthlyColor).toBe(609);
    expect(rateSummary.hasNegativeMeterDelta).toBe(false);
    expect(rateSummary.meterHistory[0].monthlyRateTotal).toBe(3653);

    // Visitas con solo 2 días de diferencia -> no extrapolan media mensual
    const shortTasks: Task[] = [
      makeTask({
        id: 's1',
        code: 'VS-2026-0200',
        equipment_sn: 'SN-SHORT',
        meter_bw: 1000,
        meter_color: 0,
        created_at: '2026-12-10T10:00:00.000Z',
        completed_at: '2026-12-10T10:00:00.000Z',
      }),
      makeTask({
        id: 's2',
        code: 'VS-2026-0201',
        equipment_sn: 'SN-SHORT',
        meter_bw: 1300,
        meter_color: 0,
        created_at: '2026-12-12T10:00:00.000Z',
        completed_at: '2026-12-12T10:00:00.000Z',
      }),
    ];
    const shortSummary = buildEquipmentHistory('SN-SHORT', shortTasks);
    expect(shortSummary.estimatedMonthlyCopies).toBeNull();
    expect(shortSummary.meterHistory[0].monthlyRateTotal).toBeNull();

    // Reinicio negativo
    const resetTasks: Task[] = [
      makeTask({
        id: 'r1',
        code: 'VS-2026-0300',
        equipment_sn: 'SN-RESET',
        meter_bw: 50000,
        created_at: '2026-11-01T10:00:00.000Z',
        completed_at: '2026-11-01T10:00:00.000Z',
      }),
      makeTask({
        id: 'r2',
        code: 'VS-2026-0301',
        equipment_sn: 'SN-RESET',
        meter_bw: 1200,
        created_at: '2026-12-01T10:00:00.000Z',
        completed_at: '2026-12-01T10:00:00.000Z',
      }),
    ];
    const resetSummary = buildEquipmentHistory('SN-RESET', resetTasks);
    expect(resetSummary.hasNegativeMeterDelta).toBe(true);
    expect(resetSummary.estimatedMonthlyCopies).toBeNull();
  });

  it('valida lecturas CXC contra errores de dedo sin bloquear máquina externa ni el propio parte', () => {
    const history = buildEquipmentHistory('SN-VAL', [
      makeTask({
        id: 'v1',
        code: 'VS-2026-0400',
        equipment_sn: 'SN-VAL',
        meter_bw: 45200,
        meter_color: 12000,
        created_at: '2026-11-01T10:00:00.000Z',
        completed_at: '2026-11-01T10:00:00.000Z',
      }),
      makeTask({
        id: 'v2',
        code: 'VS-2026-0410',
        equipment_sn: 'SN-VAL',
        meter_bw: 46500,
        meter_color: 12500,
        created_at: '2026-12-01T10:00:00.000Z',
        completed_at: '2026-12-01T10:00:00.000Z',
      }),
    ]).meterHistory;

    // Error de cero faltante: 4650 frente a 46500
    const missingZero = validateCxcMeterReadings(history, {
      bwInput: '4650',
      colorInput: '12600',
    });
    expect(missingZero.warnings).toHaveLength(1);
    expect(missingZero.warnings[0]).toMatchObject({
      field: 'bw',
      kind: 'lower_than_previous',
      previousValue: 46500,
      suggestedValue: 46500,
    });

    // Salto exagerado (dígito sobrante)
    const highJump = validateCxcMeterReadings(history, {
      bwInput: '465000',
      colorInput: '12600',
    });
    expect(highJump.warnings).toHaveLength(1);
    expect(highJump.warnings[0]).toMatchObject({
      field: 'bw',
      kind: 'suspicious_high_jump',
    });

    // Excluye el propio parte al editar v2 con valor correcto respecto a v1 (45200)
    const editingV2 = validateCxcMeterReadings(history, {
      bwInput: '45800',
      colorInput: '12200',
      excludeTaskId: 'v2',
    });
    expect(editingV2.warnings).toEqual([]);
    expect(editingV2.latestReference.bw?.value).toBe(45200);

    // Máquina externa desactiva las advertencias
    const ext = validateCxcMeterReadings(history, {
      bwInput: '10',
      colorInput: '5',
      isExternalMachine: true,
    });
    expect(ext.warnings).toEqual([]);
  });

  it('detecta máquinas problemáticas con umbral >= 3 incidencias CXC/RMA en últimos 60 días', () => {
    const now = new Date('2026-12-14T12:00:00.000Z');
    const tasks: Task[] = [
      // S/N problemático: 3 incidencias recientes
      makeTask({
        id: 'p1',
        code: 'VS-2026-0501',
        task_type: 'cxc_incident',
        equipment_sn: 'SN-PROB-1',
        equipment_ref: 'Sharp MX-5071',
        status: 'completed',
        materials_used: [{ id: 'm1', name: 'Rodillo', qty: 2 }],
        created_at: '2026-12-10T10:00:00.000Z',
      }),
      makeTask({
        id: 'p2',
        code: 'VS-2026-0502',
        task_type: 'rma_incident',
        equipment_sn: 'SN-PROB-1',
        status: 'pending',
        created_at: '2026-11-28T10:00:00.000Z',
      }),
      makeTask({
        id: 'p3',
        code: 'VS-2026-0503',
        task_type: 'cxc_incident',
        equipment_sn: 'SN-PROB-1',
        status: 'in_progress',
        materials_used: [{ id: 'm2', name: 'Tóner', qty: 1 }],
        created_at: '2026-11-05T10:00:00.000Z',
      }),
      // S/N con solo 2 recientes + 1 antigua fuera de ventana (>60d) -> no salta alerta
      makeTask({
        id: 'ok1',
        code: 'VS-2026-0504',
        task_type: 'cxc_incident',
        equipment_sn: 'SN-OK',
        created_at: '2026-12-01T10:00:00.000Z',
      }),
      makeTask({
        id: 'ok2',
        code: 'VS-2026-0505',
        task_type: 'cxc_incident',
        equipment_sn: 'SN-OK',
        created_at: '2026-11-15T10:00:00.000Z',
      }),
      makeTask({
        id: 'ok3',
        code: 'VS-2026-0506',
        task_type: 'cxc_incident',
        equipment_sn: 'SN-OK',
        created_at: '2026-09-01T10:00:00.000Z',
      }),
      // Máquina externa aunque tenga 3 incidencias se excluye
      ...['e1', 'e2', 'e3'].map((id, idx) =>
        makeTask({
          id,
          code: `VS-EXT-${idx}`,
          task_type: 'cxc_incident',
          equipment_sn: 'SN-EXTERNA',
          is_external_machine: true,
          created_at: '2026-12-12T10:00:00.000Z',
        })
      ),
    ];

    const alerts = findProblematicEquipments(tasks, {
      windowDays: 60,
      minIncidents: 3,
      now,
    });

    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      serialNumber: 'SN-PROB-1',
      model: 'Sharp MX-5071',
      incidents60d: 3,
      openTasks: 2,
      totalPartsReplaced60d: 3,
    });
  });

  it('clasifica máquinas CXC vs Reparación y habilita envío de consumibles solo en CXC', () => {
    expect(resolveEquipmentType({ equipment_type: undefined }, 0)).toBe('cxc');
    expect(resolveEquipmentType({ equipment_type: 'cxc' }, 0)).toBe('cxc');
    expect(resolveEquipmentType({ equipment_type: 'repair' }, 0)).toBe('repair');
    // Promoción automática si ya existen partes CXC aunque el registro antiguo fuera 'repair'
    expect(resolveEquipmentType({ equipment_type: 'repair' }, 1)).toBe('cxc');

    expect(canEquipmentSendConsumables({ equipment_type: 'cxc' }, 0)).toBe(true);
    expect(canEquipmentSendConsumables({ equipment_type: 'repair' }, 0)).toBe(false);
    expect(canEquipmentSendConsumables({ equipment_type: 'repair' }, 2)).toBe(true);
  });

  it('integra envíos directos de consumibles en historial de copias, directorio, CSV y PDF', async () => {
    const equipment: Equipment = {
      id: 'eq-cxc-1',
      serial_number: 'SN-CXC-8800',
      normalized_serial: 'SNCXC8800',
      model: 'Sharp MX-4051',
      customer_id: 'c-1',
      department: 'tech',
      equipment_type: 'cxc',
      location: 'Secretaría',
      notes: null,
      status: 'active',
      created_by: 'u-1',
      created_at: '2026-10-01T08:00:00.000Z',
      updated_at: '2026-10-01T08:00:00.000Z',
      customer: {
        id: 'c-1',
        name: 'Colegio Vista Alegre',
        city: 'Córdoba',
        contact_name: 'María',
        contact_phone: '600000000',
      } as Equipment['customer'],
    };

    const cxcTask = makeTask({
      id: 'task-cxc-1',
      code: 'VS-2026-0701',
      task_type: 'cxc_incident',
      equipment_sn: 'SN-CXC-8800',
      equipment_ref: 'Sharp MX-4051',
      meter_bw: 100000,
      meter_color: 20000,
      created_at: '2026-11-01T10:00:00.000Z',
      completed_at: '2026-11-01T12:00:00.000Z',
    });

    const shipment: EquipmentConsumableShipment = {
      id: 'ship-1',
      equipment_id: 'eq-cxc-1',
      customer_id: 'c-1',
      customer_name: 'Colegio Vista Alegre',
      items: [
        { id: 'i1', name: 'Tóner Negro MX-60GTBA', ref: 'MX-60GTBA', qty: 2 },
        { id: 'i2', name: 'Botella Residual', qty: 1 },
      ],
      delivery_note: 'ALB-2026-550',
      meter_bw: 112000,
      meter_color: 23000,
      notes: 'Entregado por mensajería',
      shipped_at: '2026-12-01T12:00:00.000Z',
      created_by: 'u-1',
      created_by_name: 'Felipe Técnico',
      created_at: '2026-12-01T12:00:00.000Z',
    };

    const map = new Map<string, EquipmentConsumableShipment[]>([
      ['eq-cxc-1', [shipment]],
    ]);

    const rows = buildEquipmentDirectoryRows(
      [equipment],
      [cxcTask],
      new Date('2026-12-15T10:00:00.000Z'),
      map
    );

    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row.equipmentType).toBe('cxc');
    expect(row.shipmentsCount).toBe(1);
    expect(row.latestMeterTotal).toBe(135000);
    expect(row.totalSupplyUnits).toBe(3);
    expect(row.latestSupply).toMatchObject({
      source: 'shipment',
      deliveryNote: 'ALB-2026-550',
      totalUnits: 3,
    });
    expect(row.latestSupply?.items[0]).toMatchObject({
      name: 'Tóner Negro MX-60GTBA',
      qty: 2,
    });
    expect(row.history.meterHistory).toHaveLength(2);
    expect(row.history.meterHistory[0]).toMatchObject({
      source: 'shipment',
      shipmentId: 'ship-1',
      deliveryNote: 'ALB-2026-550',
      total: 135000,
      deltaTotal: 15000,
    });
    expect(row.history.estimatedMonthlyCopies).toBeGreaterThan(14000);

    // Validación frente al último registro al crear otro envío
    const validation = validateShipmentMetersAgainstHistory({
      bwInput: '11000',
      colorInput: '23500',
      meterHistoryDesc: row.history.meterHistory,
    });
    expect(validation.latestReference.bw).toMatchObject({
      value: 112000,
      code: 'Envío · Alb. ALB-2026-550',
    });
    expect(validation.warnings).toHaveLength(1);
    expect(validation.warnings[0].field).toBe('bw');

    // CSV incluye Tipo y Envíos Consumibles
    const csv = buildEquipmentsCsv(rows);
    expect(csv).toContain('Envíos Consumibles');
    expect(csv).toContain('CXC');

    // PDF del historial incluye el bloque de envíos directos
    const viewer = {
      full_name: 'Admin',
      role: 'admin',
      department: null,
    } as Pick<Profile, 'full_name' | 'role' | 'department'>;
    const doc = generateEquipmentHistoryPdfDoc({
      equipment,
      history: row.history,
      viewer,
      shipments: [shipment],
      now: new Date('2026-12-15T10:00:00.000Z'),
    });
    const pdfText = await extractPdfText(doc.output('blob'));
    expect(pdfText).toContain('HISTORIAL DE CONSUMIBLES Y REPUESTOS');
    expect(pdfText).toContain('ALB-2026-550');
    expect(pdfText).toContain('MX-60GTBA');
  });

  it('unifica cronológicamente envíos y piezas de CXC/RMA con rendimiento entre cambios y filtros', () => {
    const tCxc = makeTask({
      id: 'u-cxc',
      code: 'VS-2026-0801',
      task_type: 'cxc_incident',
      equipment_sn: 'SN-UNI-1',
      crm_delivery_note: 'ALB-CRM-01',
      meter_bw: 100000,
      meter_color: 10000,
      materials_used: [{ id: 'm1', name: 'Tóner Negro MX-60GTBA', ref: 'MX-60GTBA', qty: 1 }],
      created_at: '2026-10-01T10:00:00.000Z',
      completed_at: '2026-10-01T12:00:00.000Z',
    });

    const tRma = makeTask({
      id: 'u-rma',
      code: 'VS-2026-0815',
      task_type: 'rma_incident',
      equipment_sn: 'SN-UNI-1',
      materials_used: [{ id: 'm2', name: 'Rodillo de Fusión', ref: 'FUS-4051', qty: 1 }],
      created_at: '2026-11-05T10:00:00.000Z',
      completed_at: '2026-11-05T12:00:00.000Z',
    });

    const shLatest: EquipmentConsumableShipment = {
      id: 'sh-latest',
      equipment_id: 'eq-uni-1',
      customer_id: 'c-1',
      customer_name: 'Cliente Demo',
      items: [
        { id: 's1', name: 'Tóner Negro MX-60GTBA', ref: 'MX-60GTBA', qty: 2 },
        { id: 's2', name: 'Botella Residual', qty: 1 },
      ],
      delivery_note: 'ALB-2026-999',
      meter_bw: 118000,
      meter_color: 15000,
      notes: 'Envío urgente',
      shipped_at: '2026-12-01T12:00:00.000Z',
      created_by: 'u-1',
      created_by_name: 'Felipe Técnico',
      created_at: '2026-12-01T12:00:00.000Z',
    };

    const unified = buildUnifiedEquipmentSuppliesHistory([tCxc, tRma], [shLatest]);

    // Orden cronológico descendente (más reciente primero)
    expect(unified.map((e) => e.id)).toEqual([
      'shipment:sh-latest',
      'task:u-rma',
      'task:u-cxc',
    ]);

    // En el envío más reciente calcula rendimiento respecto al cambio anterior del tóner en CXC
    const latestEntry = unified[0];
    expect(latestEntry.totalUnits).toBe(3);
    expect(latestEntry.deliveryNote).toBe('ALB-2026-999');
    expect(latestEntry.meterTotal).toBe(133000);
    expect(latestEntry.items[0]).toMatchObject({
      name: 'Tóner Negro MX-60GTBA',
      qty: 2,
      copiesSincePrevious: 23000,
      daysSincePrevious: 61,
    });
    expect(latestEntry.items[1].copiesSincePrevious).toBeUndefined();

    // Filtros por origen y buscador
    expect(filterUnifiedEquipmentSupplies(unified, { source: 'rma_incident' })).toHaveLength(1);
    expect(
      filterUnifiedEquipmentSupplies(unified, { search: 'vs-2026-0815' }).map((e) => e.id)
    ).toEqual(['task:u-rma']);
    expect(
      filterUnifiedEquipmentSupplies(unified, { search: 'toner alb-2026-999' }).map((e) => e.id)
    ).toEqual(['shipment:sh-latest']);
    expect(
      filterUnifiedEquipmentSupplies(unified, { search: 'fus-4051' }).map((e) => e.id)
    ).toEqual(['task:u-rma']);
  });
});
