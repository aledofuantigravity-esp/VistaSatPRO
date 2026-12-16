'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { ExternalLink, Layers, X } from 'lucide-react';
import { PriorityBadge, StatusBadge, TaskTypeBadge } from '@/components/ui/Badge';
import { resolveDepartment } from '@/lib/departments';
import { resolveTaskType, type Task } from '@/types/database';

interface ReportDrilldownModalProps {
  title: string;
  subtitle?: string;
  tasks: Task[];
  showDepartmentBadge?: boolean;
  onClose: () => void;
}

export function ReportDrilldownModal({
  title,
  subtitle,
  tasks,
  showDepartmentBadge = false,
  onClose,
}: ReportDrilldownModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 bg-charcoal/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="bg-white w-full sm:max-w-3xl rounded-t-lg sm:rounded-lg shadow-elevated overflow-hidden max-h-[88dvh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-navy text-white px-5 py-3.5 flex items-center justify-between gap-2 border-b-2 border-magenta flex-shrink-0">
          <div className="min-w-0">
            <h3 className="text-sm font-bold truncate flex items-center gap-2">
              <Layers size={16} className="text-magenta flex-shrink-0" />
              {title} ({tasks.length})
            </h3>
            {subtitle && (
              <p className="text-[11px] text-white/75 truncate mt-0.5">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-white/80 hover:text-white cursor-pointer"
            aria-label="Cerrar desglose"
          >
            <X size={20} />
          </button>
        </div>

        <div className="p-4 overflow-y-auto divide-y divide-border/70">
          {tasks.length === 0 ? (
            <p className="text-xs text-mid-grey py-8 text-center">
              No hay partes en este grupo.
            </p>
          ) : (
            tasks.map((t) => (
              <div
                key={t.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-extrabold text-navy">{t.code}</span>
                    <TaskTypeBadge
                      taskType={resolveTaskType(t)}
                      department={showDepartmentBadge ? resolveDepartment(t.department) : undefined}
                    />
                    <StatusBadge status={t.status} />
                    <PriorityBadge priority={t.priority} />
                  </div>
                  <p className="text-xs font-bold text-charcoal truncate">
                    {t.customer?.name || 'Cliente'}
                    {t.equipment_ref ? ` · ${t.equipment_ref}` : ''}
                    {t.equipment_sn ? ` (S/N ${t.equipment_sn})` : ''}
                  </p>
                  <p className="text-[11px] text-mid-grey truncate">
                    Técnico: {t.assignee?.full_name || 'Sin asignar'} · Apertura:{' '}
                    {new Date(t.created_at).toLocaleDateString('es-ES')}
                    {t.completed_at
                      ? ` · Cierre: ${new Date(t.completed_at).toLocaleDateString('es-ES')}`
                      : ''}
                  </p>
                </div>

                <Link
                  href={`/tasks/${t.id}`}
                  className="inline-flex items-center justify-center gap-1 px-3 py-1.5 bg-navy hover:bg-navy-dark text-white text-xs font-bold rounded-xs flex-shrink-0"
                >
                  Abrir <ExternalLink size={12} />
                </Link>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
