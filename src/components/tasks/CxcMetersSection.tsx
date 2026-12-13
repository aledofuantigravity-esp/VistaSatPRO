'use client';

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Gauge, History, Save } from 'lucide-react';
import { CxcMeterValidationBanner } from '@/components/tasks/CxcMeterValidationBanner';
import {
  SerialNumberAutocomplete,
  SerialZeroVariationNotice,
} from '@/components/tasks/SerialNumberAutocomplete';
import { Button } from '@/components/ui/Button';
import {
  ensureEquipmentFromTask,
  listEquipments,
  listTasksBySerialNumber,
  updateTaskFields,
} from '@/lib/data-service';
import {
  buildEquipmentHistory,
  normalizeSerialNumber,
  validateCxcMeterReadings,
  type EquipmentMeterPoint,
} from '@/lib/equipment-history';
import { useAppCache } from '@/store/app-cache';
import type { Equipment, Profile, Task } from '@/types/database';

interface CxcMetersSectionProps {
  task: Task;
  currentUser: Profile;
  isDeleted: boolean;
  onChanged: () => Promise<void>;
  onFeedback: (msg: string) => void;
  equipmentHistoryCount?: number;
  meterHistory?: EquipmentMeterPoint[];
  onOpenEquipmentHistory?: (serial: string) => void;
}

export function CxcMetersSection({
  task,
  currentUser,
  isDeleted,
  onChanged,
  onFeedback,
  equipmentHistoryCount,
  meterHistory,
  onOpenEquipmentHistory,
}: CxcMetersSectionProps) {
  const cachedEquipments = useAppCache((s) => s.equipments);
  const [equipments, setEquipments] = useState<Equipment[]>(cachedEquipments);
  const [selectedEquipmentModel, setSelectedEquipmentModel] = useState<{
    sn: string;
    model: string;
  } | null>(null);
  const [serialInput, setSerialInput] = useState(task.equipment_sn || '');
  const [bwInput, setBwInput] = useState(
    task.meter_bw != null ? String(task.meter_bw) : ''
  );
  const [colorInput, setColorInput] = useState(
    task.meter_color != null ? String(task.meter_color) : ''
  );
  const [externalMachine, setExternalMachine] = useState(
    Boolean(task.is_external_machine)
  );
  const [typedSerialMeterHistory, setTypedSerialMeterHistory] = useState<
    EquipmentMeterPoint[]
  >([]);
  const [saving, setSaving] = useState(false);

  const normalizedInputSn = normalizeSerialNumber(serialInput);
  const normalizedSavedSn = normalizeSerialNumber(task.equipment_sn);
  const usingDifferentTypedSerial =
    normalizedInputSn.length >= 3 && normalizedInputSn !== normalizedSavedSn;

  useEffect(() => {
    if (isDeleted || externalMachine || !usingDifferentTypedSerial) return;
    let active = true;
    const timer = setTimeout(() => {
      void listTasksBySerialNumber(serialInput, currentUser)
        .then((res) => {
          if (!active) return;
          setTypedSerialMeterHistory(
            buildEquipmentHistory(serialInput, res).meterHistory
          );
        })
        .catch(() => {
          if (active) setTypedSerialMeterHistory([]);
        });
    }, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    isDeleted,
    externalMachine,
    usingDifferentTypedSerial,
    serialInput,
    currentUser,
  ]);

  const effectiveMeterHistory = useMemo(() => {
    if (externalMachine || normalizedInputSn.length < 3) return [];
    if (usingDifferentTypedSerial) return typedSerialMeterHistory;
    return meterHistory ?? [];
  }, [
    externalMachine,
    normalizedInputSn,
    usingDifferentTypedSerial,
    typedSerialMeterHistory,
    meterHistory,
  ]);

  const meterValidation = useMemo(
    () =>
      validateCxcMeterReadings(effectiveMeterHistory, {
        bwInput,
        colorInput,
        isExternalMachine: externalMachine,
        excludeTaskId: task.id,
      }),
    [effectiveMeterHistory, bwInput, colorInput, externalMachine, task.id]
  );

  useEffect(() => {
    if (isDeleted || externalMachine) return;
    let active = true;
    void listEquipments()
      .then((res) => {
        if (active) setEquipments(res.equipments);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [isDeleted, externalMachine]);

  const isSavedExternal = Boolean(task.is_external_machine);
  const missingSerial = !isSavedExternal && !task.equipment_sn?.trim();
  const missingCopies =
    !isSavedExternal && task.meter_bw == null && task.meter_color == null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const nextSn = serialInput.trim() || null;
      const nextBw = bwInput.trim() === '' ? null : Math.max(0, parseInt(bwInput, 10) || 0);
      const nextColor =
        colorInput.trim() === '' ? null : Math.max(0, parseInt(colorInput, 10) || 0);
      const inferredModel =
        !externalMachine &&
        !task.equipment_ref?.trim() &&
        nextSn &&
        selectedEquipmentModel &&
        selectedEquipmentModel.sn === nextSn &&
        selectedEquipmentModel.model !== 'Equipo sin modelo'
          ? selectedEquipmentModel.model
          : undefined;

      const patch: Parameters<typeof updateTaskFields>[1] = {
        equipment_sn: nextSn,
        meter_bw: nextBw,
        meter_color: nextColor,
        is_external_machine: externalMachine,
      };
      if (inferredModel) {
        patch.equipment_ref = inferredModel;
      }

      const res = await updateTaskFields(
        task.id,
        patch,
        currentUser
      );
      if (res.offlineQueued) {
        onFeedback('Sin conexión: datos CXC guardados en cola offline.');
      } else {
        if (!externalMachine && nextSn) {
          void ensureEquipmentFromTask({
            taskType: 'cxc_incident',
            isExternalMachine: false,
            serialNumber: nextSn,
            model: inferredModel || task.equipment_ref,
            customerId: task.customer_id,
            createdBy: currentUser.id,
          });
        }
        onFeedback('Datos de CXC actualizados.');
        await onChanged();
      }
    } catch (err) {
      onFeedback(err instanceof Error ? err.message : 'No se pudieron guardar los datos CXC.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white rounded-md shadow-card p-5 border border-border/60 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-navy uppercase tracking-wider flex items-center gap-2">
          <Gauge size={16} className="text-magenta" /> Nº de Serie y Lectura de Copias (CXC)
        </h2>
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={`text-xs font-bold px-2.5 py-1 rounded-xs ${
              isSavedExternal
                ? 'bg-petrol/10 text-petrol'
                : missingSerial
                ? 'bg-danger/15 text-danger'
                : 'bg-magenta/10 text-magenta'
            }`}
          >
            {isSavedExternal
              ? task.equipment_sn
                ? `Máquina externa · S/N: ${task.equipment_sn}`
                : 'Máquina externa'
              : `S/N: ${task.equipment_sn || 'Pendiente (obligatorio al cerrar)'}`}
          </span>
          {!isSavedExternal && task.equipment_sn?.trim() && onOpenEquipmentHistory && (
            <button
              type="button"
              onClick={() => onOpenEquipmentHistory(task.equipment_sn!.trim())}
              className="inline-flex items-center gap-1 px-2.5 py-1 bg-navy/10 hover:bg-navy hover:text-white text-navy text-xs font-bold rounded-xs transition-colors"
            >
              <History size={13} />
              Historial equipo
              {equipmentHistoryCount && equipmentHistoryCount > 1
                ? ` (${equipmentHistoryCount})`
                : ''}
            </button>
          )}
        </div>
      </div>

      {missingSerial && !externalMachine && task.status !== 'completed' && !isDeleted && (
        <div className="p-2.5 bg-amber-50 border-l-4 border-amber-500 text-xs text-charcoal flex items-center gap-2">
          <AlertTriangle size={15} className="text-amber-600 flex-shrink-0" />
          <span>
            Introduce y guarda el <strong>Nº de Serie</strong> del equipo (o marca{' '}
            <strong>Máquina externa</strong>) para poder cerrar esta incidencia CXC.
          </span>
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-3">
        <label
          htmlFor={`cxc-external-${task.id}`}
          className={`flex items-start gap-2.5 p-2.5 border rounded-xs transition-colors ${
            externalMachine
              ? 'bg-petrol/[0.06] border-petrol/40'
              : 'bg-off-white/70 border-border'
          } ${isDeleted ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer hover:border-navy/40'}`}
        >
          <input
            id={`cxc-external-${task.id}`}
            type="checkbox"
            disabled={isDeleted}
            checked={externalMachine}
            onChange={(e) => setExternalMachine(e.target.checked)}
            className="mt-0.5 accent-navy w-4 h-4 cursor-pointer disabled:cursor-not-allowed"
          />
          <span className="text-xs leading-snug">
            <strong className="text-charcoal block">Máquina externa</strong>
            <span className="text-[11px] text-mid-grey">
              Si se marca y guarda, no será obligatorio indicar el Nº de Serie ni las copias para cerrar el parte.
            </span>
          </span>
        </label>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3 items-end">
          <div className="col-span-2 sm:col-span-1">
            <label
              className={`block text-xs font-bold uppercase mb-1 ${
                externalMachine ? 'text-mid-grey' : 'text-danger'
              }`}
            >
              {externalMachine
                ? 'Nº de Serie (opcional · externa)'
                : 'Nº de Serie * (para cerrar)'}
            </label>
            {externalMachine || isDeleted ? (
              <input
                type="text"
                disabled={isDeleted}
                value={serialInput}
                onChange={(e) => setSerialInput(e.target.value)}
                placeholder={
                  externalMachine ? 'Opcional (máquina externa)' : 'Ej. 08000404100'
                }
                className="w-full px-3 py-2.5 bg-bg-input border border-border text-sm font-bold text-charcoal disabled:opacity-60"
              />
            ) : (
              <SerialNumberAutocomplete
                value={serialInput}
                onChange={(nextVal) => {
                  setSerialInput(nextVal);
                  setSelectedEquipmentModel(null);
                }}
                equipments={equipments}
                customerId={task.customer_id}
                onSelectEquipment={(eq) => {
                  setSerialInput(eq.serial_number);
                  if (eq.model && eq.model !== 'Equipo sin modelo') {
                    setSelectedEquipmentModel({
                      sn: eq.serial_number,
                      model: eq.model,
                    });
                  }
                }}
                placeholder="Ej. 08000404100"
                inputClassName="w-full px-3 py-2.5 bg-bg-input border border-border text-sm font-bold text-charcoal disabled:opacity-60"
                hideVariationWarning
              />
            )}
          </div>
          <div>
            <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
              Copias B/N actuales
            </label>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              disabled={isDeleted}
              value={bwInput}
              onChange={(e) => setBwInput(e.target.value)}
              placeholder="0"
              className="w-full px-3 py-2.5 bg-bg-input border border-border text-sm font-bold text-charcoal disabled:opacity-60 tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs font-bold uppercase text-mid-grey mb-1">
              Copias Color actuales
            </label>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              disabled={isDeleted}
              value={colorInput}
              onChange={(e) => setColorInput(e.target.value)}
              placeholder="0"
              className="w-full px-3 py-2.5 bg-bg-input border border-border text-sm font-bold text-charcoal disabled:opacity-60 tabular-nums"
            />
          </div>
          {!isDeleted && (
            <Button
              type="submit"
              size="sm"
              variant="primary"
              isLoading={saving}
              className="col-span-2 sm:col-span-1 w-full"
            >
              <Save size={14} /> Guardar datos CXC
            </Button>
          )}
        </div>

        {!externalMachine && !isDeleted && (
          <CxcMeterValidationBanner
            validation={meterValidation}
            onApplySuggestion={(field, val) => {
              if (field === 'bw') setBwInput(String(val));
              else setColorInput(String(val));
            }}
          />
        )}

        {!externalMachine && !isDeleted && (
          <SerialZeroVariationNotice
            equipments={equipments}
            value={serialInput}
            customerId={task.customer_id}
            onSelectEquipment={(eq) => {
              setSerialInput(eq.serial_number);
              if (eq.model && eq.model !== 'Equipo sin modelo') {
                setSelectedEquipmentModel({
                  sn: eq.serial_number,
                  model: eq.model,
                });
              }
            }}
          />
        )}

        {!externalMachine && missingCopies && task.status !== 'completed' && !isDeleted && (
          <p className="text-[11px] text-mid-grey bg-off-white border border-border/70 px-2.5 py-1.5 rounded-xs">
            Se recomienda añadir el nº de copias (B/N o Color) antes de cerrar el parte.
          </p>
        )}
      </form>
    </div>
  );
}
