'use client';

import { useState } from 'react';
import { CheckCircle2, FileDown, PenTool } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { refreshSignedUrl } from '@/lib/data-service';
import { resolveDepartment } from '@/lib/departments';
import { getInstallationVocabulary } from '@/lib/task-type-labels';
import type { Task, TaskType } from '@/types/database';

interface TaskClosureSectionProps {
  task: Task;
  taskType: TaskType;
  isDeleted: boolean;
  closeError: string | null;
  generatingPdf: boolean;
  onOpenSignature: () => void;
  onDownloadPdf: () => void;
  onCloseTask: () => void;
}

export function TaskClosureSection({
  task,
  taskType,
  isDeleted,
  closeError,
  generatingPdf,
  onOpenSignature,
  onDownloadPdf,
  onCloseTask,
}: TaskClosureSectionProps) {
  const [refreshedSig, setRefreshedSig] = useState<{
    originalUrl: string;
    freshUrl: string;
  } | null>(null);
  const [retriedSigUrl, setRetriedSigUrl] = useState<string | null>(null);

  const instVocab = getInstallationVocabulary(resolveDepartment(task.department));
  const signatureUrl =
    refreshedSig && refreshedSig.originalUrl === task.client_signature_url
      ? refreshedSig.freshUrl
      : task.client_signature_url;
  const isRenderableSignatureUrl = Boolean(
    signatureUrl &&
      (signatureUrl.startsWith('http') ||
        signatureUrl.startsWith('data:') ||
        signatureUrl.startsWith('blob:'))
  );

  const handleSignatureError = async () => {
    if (!task.client_signature_url || retriedSigUrl === task.client_signature_url) return;
    setRetriedSigUrl(task.client_signature_url);
    const fresh = await refreshSignedUrl(task.client_signature_url);
    if (fresh) {
      setRefreshedSig({ originalUrl: task.client_signature_url, freshUrl: fresh });
    }
  };

  return (
    <div
      className={`${
        !isDeleted && !signatureUrl && !closeError ? 'hidden sm:block' : ''
      } bg-white rounded-xl sm:rounded-md shadow-card p-4 sm:p-5 border border-border/60 space-y-4`}
    >
      <h2 className="text-sm font-bold text-navy uppercase tracking-wider flex items-center gap-2">
        <PenTool size={16} className="text-magenta" />{' '}
        {taskType === 'installation'
          ? `Finalización de ${instVocab.singular} · Parte de ${instVocab.singular} PDF y Firma`
          : taskType === 'cxc_incident'
          ? 'Cierre de Incidencia CXC y Parte PDF'
          : taskType === 'project_incident'
          ? 'Cierre de Incidencia de Mobiliario y Parte PDF'
          : taskType === 'task'
          ? 'Finalización de Tarea y Parte PDF'
          : 'Conformidad, Cierre y Parte PDF'}
      </h2>

      {signatureUrl && (
        <div className="p-3 bg-off-white border border-border rounded-sm w-full sm:w-auto sm:inline-block space-y-2">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs font-bold text-dark-grey">
              Firmado por: {task.signer_name || 'Cliente'}
            </p>
            {!isDeleted && (
              <button
                type="button"
                onClick={onOpenSignature}
                className="sm:hidden inline-flex items-center gap-1 px-2 py-1 text-[11px] font-bold text-navy bg-white border border-border rounded-xs hover:border-navy"
              >
                <PenTool size={11} /> Actualizar
              </button>
            )}
          </div>
          {isRenderableSignatureUrl ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={signatureUrl}
                alt="Firma cliente"
                onError={() => void handleSignatureError()}
                className="max-h-24 w-auto max-w-full bg-white border border-border p-1.5 mx-auto sm:mx-0"
              />
            </>
          ) : (
            <div className="h-16 w-40 animate-pulse bg-bg-input border border-border rounded-xs flex items-center justify-center text-[11px] text-mid-grey">
              Cargando firma…
            </div>
          )}
        </div>
      )}

      {closeError && (
        <div className="p-3 bg-danger/10 border-l-4 border-danger text-xs font-bold text-danger">
          {closeError}
        </div>
      )}

      <div className={`${!isDeleted ? 'hidden sm:grid' : 'grid'} grid-cols-1 sm:grid-cols-3 gap-3`}>
        {!isDeleted && (
          <Button type="button" variant="secondary" onClick={onOpenSignature}>
            <PenTool size={16} />{' '}
            {task.client_signature_url ? 'Actualizar Firma' : 'Firma Cliente'}
          </Button>
        )}

        <Button
          type="button"
          variant="primary"
          isLoading={generatingPdf}
          onClick={onDownloadPdf}
        >
          <FileDown size={16} />{' '}
          {generatingPdf
            ? 'Generando PDF...'
            : taskType === 'installation'
            ? `Parte de ${instVocab.singular} (PDF)`
            : 'Descargar PDF'}
        </Button>

        {!isDeleted && task.status !== 'completed' && (
          <Button type="button" variant="accent" onClick={onCloseTask}>
            <CheckCircle2 size={16} />{' '}
            {taskType === 'installation'
              ? instVocab.finishTitle
              : taskType === 'cxc_incident' || taskType === 'project_incident'
              ? 'Cerrar Incidencia'
              : taskType === 'task'
              ? 'Finalizar Tarea'
              : 'Cerrar Parte'}
          </Button>
        )}
      </div>
    </div>
  );
}
