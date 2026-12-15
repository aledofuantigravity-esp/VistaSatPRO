'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Clock,
  Link2,
  MapPin,
  MoreVertical,
  Pencil,
  Phone,
  Trash2,
} from 'lucide-react';
import { PriorityBadge, StatusBadge, TaskTypeBadge } from '@/components/ui/Badge';
import { DEPARTMENT_META, resolveDepartment } from '@/lib/departments';
import type { SlaInfo } from '@/lib/sla';
import {
  TASK_PRIORITY_META,
  type Profile,
  type Task,
  type TaskPriority,
  type TaskType,
} from '@/types/database';

interface TaskHeaderSectionProps {
  task: Task;
  taskType: TaskType;
  sla: SlaInfo | null;
  isCoord: boolean;
  isDeleted: boolean;
  showDepartment?: boolean;
  canShareTracking?: boolean;
  trackingEnabled?: boolean;
  technicians: Profile[];
  fullAddress: string;
  phone: string | null | undefined;
  mapsUrl: string | null;
  onOpenTracking?: () => void;
  onOpenEdit: () => void;
  onOpenDelete: () => void;
  onOpenStatusSheet: () => void;
  onChangeAssignee: (techId: string) => void;
  onChangePriority: (priority: TaskPriority) => void;
}

export function TaskHeaderSection({
  task,
  taskType,
  sla,
  isCoord,
  isDeleted,
  showDepartment = false,
  canShareTracking = false,
  trackingEnabled = false,
  technicians,
  fullAddress,
  phone,
  mapsUrl,
  onOpenTracking,
  onOpenEdit,
  onOpenDelete,
  onOpenStatusSheet,
  onChangeAssignee,
  onChangePriority,
}: TaskHeaderSectionProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const deptMeta = showDepartment
    ? DEPARTMENT_META[resolveDepartment(task.department)]
    : null;

  return (
    <div className="bg-white rounded-xl sm:rounded-md shadow-card p-3.5 sm:p-5 border border-border/60">
      {/* Fila 1: Código + Nombre del cliente y botones de acción */}
      <div className="flex items-start justify-between gap-2.5 sm:gap-3">
        <div className="flex items-start sm:items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
          <Link
            href="/tasks"
            className="p-2 bg-off-white border border-border rounded-lg sm:rounded-none text-navy hover:bg-navy/5 flex-shrink-0"
            aria-label="Volver a tareas"
          >
            <ArrowLeft size={18} />
          </Link>
          <div className="min-w-0 flex-1">
            <span className="text-[11px] sm:text-xs font-extrabold tracking-widest text-navy uppercase block whitespace-nowrap">
              {task.code}
            </span>
            <h1 className="text-base sm:text-xl font-bold text-charcoal leading-snug break-words">
              {task.customer?.name || 'Cliente'}
            </h1>
          </div>
        </div>

        {/* Acciones: menú compacto en móvil y botones directos en escritorio */}
        {!isDeleted && (
          <div className="flex-shrink-0">
            <div className="sm:hidden relative">
              <button
                type="button"
                onClick={() => setMobileMenuOpen((prev) => !prev)}
                aria-label="Acciones del parte"
                aria-expanded={mobileMenuOpen}
                className="w-9 h-9 rounded-lg bg-off-white border border-border text-charcoal flex items-center justify-center hover:bg-navy/5"
              >
                <MoreVertical size={17} />
              </button>
              {mobileMenuOpen && (
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-hidden="true"
                />
              )}
              {mobileMenuOpen && (
                <div className="absolute right-0 top-10 z-50 w-48 bg-white border border-border rounded-xl shadow-elevated py-1 text-xs">
                  {canShareTracking && onOpenTracking && (
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        onOpenTracking();
                      }}
                      className="w-full text-left px-3.5 py-2.5 hover:bg-off-white font-bold text-petrol flex items-center justify-between gap-2"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Link2 size={13} /> Enlace cliente
                      </span>
                      {trackingEnabled && (
                        <span className="w-2 h-2 rounded-full bg-success" />
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onOpenEdit();
                    }}
                    className="w-full text-left px-3.5 py-2.5 hover:bg-off-white font-bold text-navy flex items-center gap-2"
                  >
                    <Pencil size={13} /> Editar datos
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onOpenDelete();
                    }}
                    className="w-full text-left px-3.5 py-2.5 hover:bg-off-white font-bold text-danger flex items-center gap-2"
                  >
                    <Trash2 size={13} /> Eliminar parte
                  </button>
                </div>
              )}
            </div>

            <div className="hidden sm:flex items-center gap-2">
              {canShareTracking && onOpenTracking && (
                <button
                  type="button"
                  onClick={onOpenTracking}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-bold border min-h-[34px] whitespace-nowrap ${
                    trackingEnabled
                      ? 'border-success bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                      : 'border-petrol text-petrol hover:bg-petrol/5'
                  }`}
                >
                  <Link2 size={13} />
                  <span>Enlace cliente</span>
                  {trackingEnabled && (
                    <span className="w-2 h-2 rounded-full bg-emerald-600" />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={onOpenEdit}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-bold border border-navy text-navy hover:bg-navy/5 min-h-[34px] whitespace-nowrap"
              >
                <Pencil size={13} /> Editar
              </button>
              <button
                type="button"
                onClick={onOpenDelete}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-bold border border-danger text-danger hover:bg-danger/5 min-h-[34px] whitespace-nowrap"
              >
                <Trash2 size={13} /> Eliminar
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Fila 2: Badges de departamento, tipo, estado, prioridad y SLA */}
      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 mt-2.5 sm:mt-3 mb-2.5 sm:mb-3">
        {deptMeta && (
          <span
            className={`px-2 py-0.5 text-[11px] font-extrabold uppercase border rounded-sm ${deptMeta.badgeClass}`}
          >
            {deptMeta.label}
          </span>
        )}
        <TaskTypeBadge taskType={taskType} department={task.department} />
        <StatusBadge status={task.status} />
        <PriorityBadge priority={task.priority} />
        {sla && (
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-sm text-[11px] sm:text-xs font-bold uppercase tracking-wide ${sla.badgeClass}`}
          >
            <Clock size={12} /> {sla.label}
          </span>
        )}
      </div>

      {/* Acciones directas de campo: en móvil 1 fila compacta de hasta 3 columnas */}
      <div className="grid grid-cols-3 gap-1.5 sm:gap-2 pt-2.5 sm:pt-3 border-t border-border">
        {mapsUrl ? (
          <a
            href={mapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-1.5 sm:gap-2 py-2 sm:py-2.5 px-2 sm:px-3 bg-off-white border border-border rounded-lg sm:rounded-none text-[11px] sm:text-xs font-bold text-navy hover:bg-navy/5 min-h-[40px] sm:min-h-[44px]"
          >
            <MapPin size={15} className="text-magenta flex-shrink-0" />
            <span className="sm:hidden">Maps</span>
            <span className="hidden sm:inline truncate">{fullAddress}</span>
          </a>
        ) : (
          <span className="sm:hidden" />
        )}
        {phone ? (
          <a
            href={`tel:${phone.replace(/\s+/g, '')}`}
            className="flex items-center justify-center gap-1.5 sm:gap-2 py-2 sm:py-2.5 px-2 sm:px-3 bg-off-white border border-border rounded-lg sm:rounded-none text-[11px] sm:text-xs font-bold text-navy hover:bg-navy/5 min-h-[40px] sm:min-h-[44px]"
          >
            <Phone size={15} className="text-petrol flex-shrink-0" />
            <span className="sm:hidden">Llamar</span>
            <span className="hidden sm:inline truncate">{phone}</span>
          </a>
        ) : (
          <span className="sm:hidden" />
        )}
        {!isDeleted && (
          <button
            type="button"
            onClick={onOpenStatusSheet}
            className="flex items-center justify-center gap-1.5 sm:gap-2 py-2 sm:py-2.5 px-2 sm:px-3 bg-navy text-white rounded-lg sm:rounded-none text-[11px] sm:text-xs font-bold uppercase tracking-wider hover:bg-navy-dark min-h-[40px] sm:min-h-[44px]"
          >
            <Clock size={15} className="flex-shrink-0" />
            <span className="sm:hidden">Estado</span>
            <span className="hidden sm:inline">Cambiar Estado</span>
          </button>
        )}
      </div>

      {/* Controles de coordinación (2 columnas incluso en móvil; el select de Técnico debe ser el primer <select> del detalle) */}
      {!isDeleted && isCoord && (
        <div className="mt-3 sm:mt-4 pt-2.5 sm:pt-3 border-t border-border grid grid-cols-2 gap-2 sm:gap-3">
          <div>
            <label className="block text-[10px] sm:text-[11px] font-bold uppercase text-mid-grey mb-1 truncate">
              Técnico asignado
            </label>
            <select
              value={task.assigned_to || ''}
              onChange={(e) => {
                if (e.target.value) onChangeAssignee(e.target.value);
              }}
              className="w-full px-2 sm:px-3 py-2 bg-bg-input border border-border rounded-lg sm:rounded-none text-xs sm:text-sm text-charcoal"
            >
              {!task.assigned_to && (
                <option value="" disabled>
                  Sin asignar...
                </option>
              )}
              {technicians.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.full_name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] sm:text-[11px] font-bold uppercase text-mid-grey mb-1">
              Prioridad
            </label>
            <select
              value={task.priority}
              onChange={(e) => onChangePriority(e.target.value as TaskPriority)}
              className="w-full px-2 sm:px-3 py-2 bg-bg-input border border-border rounded-lg sm:rounded-none text-xs sm:text-sm text-charcoal"
            >
              {Object.entries(TASK_PRIORITY_META).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
    </div>
  );
}
