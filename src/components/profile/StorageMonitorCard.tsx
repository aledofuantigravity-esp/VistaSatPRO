'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ExternalLink,
  FileWarning,
  HardDrive,
  Paperclip,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { resolveDepartment } from '@/lib/departments';
import {
  formatBytesEs,
  type StorageCleanupActionRequest,
  type StorageCleanupActionResult,
  type StorageMonitorReport,
} from '@/lib/storage-monitor';
import type { Profile } from '@/types/database';

interface StorageMonitorCardProps {
  profile: Profile;
  embedded?: boolean;
}

type ActiveTab = 'trash' | 'heavy' | 'orphans';

interface PendingCleanupConfirm {
  payload: StorageCleanupActionRequest;
  title: string;
  subtitle: string;
  description: string;
  details: string[];
  warningNote: string;
  confirmLabel: string;
}

function summarizeSelectedLabels(items: string[], maxItems = 5): string[] {
  if (items.length <= maxItems) return items;
  return [...items.slice(0, maxItems), `… y ${items.length - maxItems} elemento(s) más`];
}

export function StorageMonitorCard({
  profile,
  embedded = false,
}: StorageMonitorCardProps) {
  const isAdmin = profile.role === 'admin';
  const isCoord = profile.role === 'coordinator';
  const canView = isAdmin || isCoord;

  const [report, setReport] = useState<StorageMonitorReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('trash');
  const [pendingCleanup, setPendingCleanup] = useState<PendingCleanupConfirm | null>(null);

  const [selectedTrashIds, setSelectedTrashIds] = useState<string[]>([]);
  const [selectedAttachmentIds, setSelectedAttachmentIds] = useState<string[]>([]);
  const [selectedOrphanPaths, setSelectedOrphanPaths] = useState<string[]>([]);

  if (!canView) return null;

  const scopeLabel = isAdmin
    ? 'Global · Tech + Project + Bucket Storage'
    : `Departamento ${resolveDepartment(profile.department) === 'tech' ? 'Tech SAT' : 'Project'}`;

  const analyzeStorage = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/storage', {
        method: 'GET',
        cache: 'no-store',
      });
      const json = (await res.json()) as StorageMonitorReport & { error?: string };
      if (!res.ok) {
        throw new Error(json.error || 'No se pudo analizar el almacenamiento.');
      }
      setReport(json);
      setSelectedTrashIds([]);
      setSelectedAttachmentIds([]);
      setSelectedOrphanPaths([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error consultando almacenamiento.');
    } finally {
      setLoading(false);
    }
  };

  const executePendingCleanup = async () => {
    if (!pendingCleanup) return;
    setExecuting(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/storage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(pendingCleanup.payload),
      });
      const json = (await res.json()) as StorageCleanupActionResult & { error?: string };
      if (!res.ok) {
        throw new Error(json.error || 'No se pudo ejecutar la limpieza manual.');
      }
      setPendingCleanup(null);
      setFeedback(json.message);
      await analyzeStorage();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al eliminar elementos.');
      setPendingCleanup(null);
    } finally {
      setExecuting(false);
    }
  };

  const openPurgeTrashConfirm = () => {
    if (!report || selectedTrashIds.length === 0) return;
    const selectedItems = report.oldTrashCandidates.filter((t) =>
      selectedTrashIds.includes(t.taskId)
    );
    const totalBytes = selectedItems.reduce((acc, t) => acc + t.estimatedBytes, 0);
    setPendingCleanup({
      payload: {
        action: 'purge_old_trash',
        confirm: true,
        taskIds: selectedTrashIds,
      },
      title: 'Purgar partes de la papelera',
      subtitle: `${selectedItems.length} parte(s) · ~${formatBytesEs(totalBytes)} en adjuntos`,
      description: `Se eliminarán definitivamente ${selectedItems.length} parte(s) seleccionados de la papelera junto con todos sus archivos adjuntos y firmas asociadas.`,
      details: summarizeSelectedLabels(
        selectedItems.map(
          (t) => `${t.code} · ${t.customerName} (${formatBytesEs(t.estimatedBytes)})`
        )
      ),
      warningNote:
        'Esta acción es irreversible: los partes seleccionados dejarán de existir y no podrán restaurarse.',
      confirmLabel: `Purgar (${selectedItems.length})`,
    });
  };

  const openDeleteAttachmentsConfirm = () => {
    if (!report || selectedAttachmentIds.length === 0) return;
    const selectedItems = report.heavyAttachments.filter((a) =>
      selectedAttachmentIds.includes(a.id)
    );
    const totalBytes = selectedItems.reduce((acc, a) => acc + a.fileSize, 0);
    setPendingCleanup({
      payload: {
        action: 'delete_attachments',
        confirm: true,
        attachmentIds: selectedAttachmentIds,
      },
      title: 'Eliminar archivos adjuntos',
      subtitle: `${selectedItems.length} archivo(s) · ${formatBytesEs(totalBytes)} a liberar`,
      description: `Se eliminarán manualmente ${selectedItems.length} archivo(s) adjunto(s) del almacenamiento. Los partes correspondientes permanecerán intactos.`,
      details: summarizeSelectedLabels(
        selectedItems.map(
          (a) => `${a.fileName} · ${a.taskCode} (${formatBytesEs(a.fileSize)})`
        )
      ),
      warningNote: 'Los archivos borrados no podrán recuperarse desde la ficha del parte.',
      confirmLabel: `Borrar adjuntos (${selectedItems.length})`,
    });
  };

  const openDeleteOrphansConfirm = () => {
    if (!report || selectedOrphanPaths.length === 0) return;
    const selectedItems = report.orphanFiles.filter((o) =>
      selectedOrphanPaths.includes(o.path)
    );
    const totalBytes = selectedItems.reduce((acc, o) => acc + o.fileSize, 0);
    setPendingCleanup({
      payload: {
        action: 'delete_orphan_files',
        confirm: true,
        paths: selectedOrphanPaths,
      },
      title: 'Eliminar archivos huérfanos',
      subtitle: `${selectedItems.length} archivo(s) · ${formatBytesEs(totalBytes)} a liberar`,
      description: `Se eliminarán del bucket Storage los ${selectedItems.length} archivo(s) huérfano(s) seleccionados. Ninguno está enlazado a partes ni firmas en la base de datos.`,
      details: summarizeSelectedLabels(
        selectedItems.map((o) => `${o.fileName} (${formatBytesEs(o.fileSize)})`)
      ),
      warningNote: 'Se eliminarán físicamente del bucket Storage de Supabase.',
      confirmLabel: `Borrar huérfanos (${selectedItems.length})`,
    });
  };

  const effectiveUsedBytes =
    report?.bucketTotalBytes !== null && report?.bucketTotalBytes !== undefined
      ? report.bucketTotalBytes
      : report?.dbTotalBytes ?? 0;
  const freeLimit = report?.freeTierLimitBytes || 1024 * 1024 * 1024;
  const usagePct = report
    ? Math.min(100, Math.round((effectiveUsedBytes / freeLimit) * 1000) / 10)
    : 0;

  return (
    <div
      className={
        embedded
          ? 'space-y-4'
          : 'bg-white rounded-md shadow-card p-5 space-y-4 border border-border/60'
      }
    >
      <div
        className={`flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 ${
          embedded ? '' : 'border-b border-border pb-3'
        }`}
      >
        <div>
          {!embedded && (
            <h2 className="font-bold text-navy flex items-center gap-2">
              <HardDrive size={18} className="text-magenta" /> Monitor de Almacenamiento y Limpieza Manual
            </h2>
          )}
          <p className={`text-xs text-mid-grey ${embedded ? '' : 'mt-0.5'}`}>
            Ámbito: <strong className="text-charcoal">{scopeLabel}</strong> · Referencia Supabase Free Tier (1 GB)
          </p>
        </div>
        <Button
          type="button"
          variant={report ? 'secondary' : 'primary'}
          size="sm"
          isLoading={loading}
          disabled={executing}
          onClick={analyzeStorage}
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          {report ? 'Volver a analizar' : 'Analizar almacenamiento y recomendaciones'}
        </Button>
      </div>

      {/* Garantía explícita de no borrado automático */}
      <div className="p-3 bg-navy/5 border-l-4 border-petrol text-xs text-charcoal flex items-start gap-2.5">
        <ShieldCheck size={16} className="text-petrol flex-shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          <strong>Control 100% manual:</strong> este monitor nunca borra archivos ni partes automáticamente. Solo analiza el uso y te propone elementos que puedes eliminar manualmente si lo deseas.
        </p>
      </div>

      {error && (
        <p className="text-xs font-semibold text-danger bg-danger/10 p-3 border-l-4 border-danger">
          {error}
        </p>
      )}

      {feedback && (
        <p className="text-xs font-semibold text-success bg-success/10 p-3 border-l-4 border-success">
          {feedback}
        </p>
      )}

      {!report && !loading && (
        <p className="text-xs text-mid-grey leading-relaxed">
          Pulsa <strong>«Analizar almacenamiento y recomendaciones»</strong> cuando quieras revisar el consumo actual, detectar partes antiguos en la papelera (&gt;30 días) o localizar los adjuntos más pesados.
        </p>
      )}

      {report && (
        <div className="space-y-4">
          {/* Resumen y barra de consumo */}
          <div className="p-3.5 bg-off-white border border-border rounded-sm space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-navy">
                {report.bucketTotalBytes !== null
                  ? `Consumo real del bucket: ${formatBytesEs(report.bucketTotalBytes)} (${report.bucketObjectCount ?? 0} objetos)`
                  : `Adjuntos registrados en tu departamento: ${formatBytesEs(report.dbTotalBytes)} (${report.dbAttachmentCount} archivos)`}
              </span>
              <span className="font-extrabold text-charcoal tabular-nums">
                {usagePct.toFixed(1).replace('.', ',')}% de {formatBytesEs(freeLimit)}
              </span>
            </div>

            <div className="w-full h-2.5 bg-white border border-border rounded-full overflow-hidden">
              <div
                className={`h-full transition-all ${
                  usagePct >= 80
                    ? 'bg-danger'
                    : usagePct >= 55
                    ? 'bg-amber-500'
                    : 'bg-navy'
                }`}
                style={{ width: `${Math.max(usagePct > 0 ? 2 : 0, usagePct)}%` }}
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[11px]">
              {report.departmentBreakdown.map((dept) => (
                <div key={dept.department} className="bg-white border border-border/70 p-2 rounded-xs">
                  <span className="text-mid-grey font-bold uppercase block">{dept.label}</span>
                  <strong className="text-navy text-xs tabular-nums">
                    {formatBytesEs(dept.bytes)}
                  </strong>
                  <span className="block text-mid-grey">
                    {dept.count} adj. · {dept.trashedTasksCount} papelera
                  </span>
                </div>
              ))}
              {report.kindBreakdown.slice(0, 2).map((k) => (
                <div key={k.kind} className="bg-white border border-border/70 p-2 rounded-xs">
                  <span className="text-mid-grey font-bold uppercase block truncate" title={k.label}>
                    {k.label}
                  </span>
                  <strong className="text-charcoal text-xs tabular-nums">
                    {formatBytesEs(k.bytes)}
                  </strong>
                  <span className="block text-mid-grey">{k.count} archivos</span>
                </div>
              ))}
            </div>
          </div>

          {/* Pestañas de sugerencias */}
          <div className="flex flex-wrap items-center gap-1.5 border-b border-border pb-2">
            <button
              type="button"
              onClick={() => setActiveTab('trash')}
              className={`px-3 py-1.5 text-xs font-bold rounded-xs border transition-colors ${
                activeTab === 'trash'
                  ? 'bg-navy text-white border-navy'
                  : 'bg-off-white text-dark-grey border-border hover:border-navy'
              }`}
            >
              Papelera &gt; 30 días ({report.oldTrashCandidates.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('heavy')}
              className={`px-3 py-1.5 text-xs font-bold rounded-xs border transition-colors ${
                activeTab === 'heavy'
                  ? 'bg-navy text-white border-navy'
                  : 'bg-off-white text-dark-grey border-border hover:border-navy'
              }`}
            >
              Adjuntos más pesados ({report.heavyAttachments.length})
            </button>
            {report.canManageOrphans && (
              <button
                type="button"
                onClick={() => setActiveTab('orphans')}
                className={`px-3 py-1.5 text-xs font-bold rounded-xs border transition-colors ${
                  activeTab === 'orphans'
                    ? 'bg-magenta text-white border-magenta'
                    : 'bg-off-white text-dark-grey border-border hover:border-magenta'
                }`}
              >
                Huérfanos en Storage ({report.orphanFiles.length})
              </button>
            )}
          </div>

          {/* Pestaña 1: Partes en papelera > 30 días */}
          {activeTab === 'trash' && (
            <div className="space-y-3">
              {report.oldTrashCandidates.length === 0 ? (
                <p className="text-xs text-mid-grey py-3 text-center bg-off-white rounded-xs border border-border/60">
                  No hay partes en la papelera con más de 30 días de antigüedad en tu ámbito.
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-dark-grey">
                      Partes en papelera desde hace ≥ 30 días. Puedes marcarlos si deseas purgarlos definitivamente:
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedTrashIds(
                          selectedTrashIds.length === report.oldTrashCandidates.length
                            ? []
                            : report.oldTrashCandidates.map((t) => t.taskId)
                        )
                      }
                      className="font-bold text-navy hover:underline"
                    >
                      {selectedTrashIds.length === report.oldTrashCandidates.length
                        ? 'Deseleccionar todos'
                        : 'Seleccionar todos'}
                    </button>
                  </div>

                  <div className="border border-border rounded-xs divide-y divide-border/60 max-h-64 overflow-y-auto">
                    {report.oldTrashCandidates.map((item) => {
                      const checked = selectedTrashIds.includes(item.taskId);
                      return (
                        <label
                          key={item.taskId}
                          className={`px-3 py-2 flex items-center justify-between gap-2 text-xs cursor-pointer hover:bg-off-white ${
                            checked ? 'bg-danger/5' : ''
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setSelectedTrashIds((prev) =>
                                  prev.includes(item.taskId)
                                    ? prev.filter((id) => id !== item.taskId)
                                    : [...prev, item.taskId]
                                )
                              }
                              className="accent-danger w-4 h-4 flex-shrink-0"
                            />
                            <span className="min-w-0">
                              <strong className="text-navy">
                                {item.code} · {item.customerName}
                              </strong>
                              <span className="block text-[11px] text-mid-grey truncate">
                                En papelera hace {item.ageDays} días · {item.department.toUpperCase()} · {item.attachmentCount} adjunto(s)
                                {item.hasSignature ? ' + firma' : ''}
                              </span>
                            </span>
                          </span>
                          <span className="text-[11px] font-bold text-charcoal flex-shrink-0 tabular-nums">
                            {formatBytesEs(item.estimatedBytes)}
                          </span>
                        </label>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-mid-grey">
                      Seleccionados: <strong>{selectedTrashIds.length}</strong> parte(s)
                    </span>
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      disabled={selectedTrashIds.length === 0}
                      isLoading={executing}
                      onClick={openPurgeTrashConfirm}
                    >
                      <Trash2 size={14} /> Purgar seleccionados ({selectedTrashIds.length})
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Pestaña 2: Adjuntos más pesados */}
          {activeTab === 'heavy' && (
            <div className="space-y-3">
              {report.heavyAttachments.length === 0 ? (
                <p className="text-xs text-mid-grey py-3 text-center bg-off-white rounded-xs border border-border/60">
                  No se encontraron adjuntos con tamaño registrado en tu ámbito.
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-dark-grey">
                      Top {report.heavyAttachments.length} archivos adjuntos de mayor tamaño. Al borrar un adjunto el parte permanece intacto.
                    </span>
                  </div>

                  <div className="border border-border rounded-xs divide-y divide-border/60 max-h-72 overflow-y-auto">
                    {report.heavyAttachments.map((att) => {
                      const checked = selectedAttachmentIds.includes(att.id);
                      return (
                        <div
                          key={att.id}
                          className={`px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-off-white ${
                            checked ? 'bg-danger/5' : ''
                          }`}
                        >
                          <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setSelectedAttachmentIds((prev) =>
                                  prev.includes(att.id)
                                    ? prev.filter((id) => id !== att.id)
                                    : [...prev, att.id]
                                )
                              }
                              className="accent-danger w-4 h-4 flex-shrink-0"
                            />
                            <Paperclip size={13} className="text-mid-grey flex-shrink-0" />
                            <span className="min-w-0">
                              <strong className="text-charcoal block truncate">
                                {att.fileName}
                              </strong>
                              <span className="text-[11px] text-mid-grey block truncate">
                                {att.taskCode} · {att.customerName} · {att.department.toUpperCase()}
                              </span>
                            </span>
                          </label>
                          <div className="flex items-center gap-2 flex-shrink-0">
                            <span className="text-[11px] font-bold text-navy tabular-nums">
                              {formatBytesEs(att.fileSize)}
                            </span>
                            <Link
                              href={`/tasks/${att.taskId}`}
                              className="p-1 text-navy hover:bg-navy/10 rounded-xs"
                              title={`Abrir ${att.taskCode}`}
                            >
                              <ExternalLink size={13} />
                            </Link>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-mid-grey">
                      Seleccionados: <strong>{selectedAttachmentIds.length}</strong> archivo(s)
                    </span>
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      disabled={selectedAttachmentIds.length === 0}
                      isLoading={executing}
                      onClick={openDeleteAttachmentsConfirm}
                    >
                      <Trash2 size={14} /> Borrar adjuntos ({selectedAttachmentIds.length})
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Pestaña 3: Archivos huérfanos en Storage (solo Admin) */}
          {activeTab === 'orphans' && report.canManageOrphans && (
            <div className="space-y-3">
              {report.orphanFiles.length === 0 ? (
                <p className="text-xs text-success bg-success/10 border border-success/30 p-3 rounded-xs text-center font-semibold">
                  No se detectaron archivos huérfanos en el bucket Storage: todos los ficheros están enlazados en BD.
                </p>
              ) : (
                <>
                  <div className="p-2.5 bg-amber-50 border-l-4 border-amber-500 text-[11px] text-amber-950 flex items-start gap-2">
                    <AlertTriangle size={14} className="text-amber-700 flex-shrink-0 mt-0.5" />
                    <span>
                      Estos archivos existen en Supabase Storage pero ya no figuran en ninguna tabla ni firma de parte activo o en papelera.
                    </span>
                  </div>

                  <div className="border border-border rounded-xs divide-y divide-border/60 max-h-64 overflow-y-auto">
                    {report.orphanFiles.map((orf) => {
                      const checked = selectedOrphanPaths.includes(orf.path);
                      return (
                        <label
                          key={orf.path}
                          className={`px-3 py-2 flex items-center justify-between gap-2 text-xs cursor-pointer hover:bg-off-white ${
                            checked ? 'bg-danger/5' : ''
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setSelectedOrphanPaths((prev) =>
                                  prev.includes(orf.path)
                                    ? prev.filter((p) => p !== orf.path)
                                    : [...prev, orf.path]
                                )
                              }
                              className="accent-danger w-4 h-4 flex-shrink-0"
                            />
                            <FileWarning size={13} className="text-amber-700 flex-shrink-0" />
                            <span className="min-w-0">
                              <strong className="text-charcoal block truncate">{orf.fileName}</strong>
                              <span className="text-[11px] text-mid-grey block truncate font-mono">
                                {orf.path}
                              </span>
                            </span>
                          </span>
                          <span className="text-[11px] font-bold text-charcoal flex-shrink-0 tabular-nums">
                            {formatBytesEs(orf.fileSize)}
                          </span>
                        </label>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-mid-grey">
                      Seleccionados: <strong>{selectedOrphanPaths.length}</strong> archivo(s)
                    </span>
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      disabled={selectedOrphanPaths.length === 0}
                      isLoading={executing}
                      onClick={openDeleteOrphansConfirm}
                    >
                      <Trash2 size={14} /> Borrar huérfanos ({selectedOrphanPaths.length})
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

      <ConfirmModal
        open={Boolean(pendingCleanup)}
        title={pendingCleanup?.title || ''}
        subtitle={pendingCleanup?.subtitle}
        description={pendingCleanup?.description || ''}
        details={pendingCleanup?.details}
        warningNote={pendingCleanup?.warningNote}
        confirmLabel={pendingCleanup?.confirmLabel || 'Confirmar'}
        tone="danger"
        isLoading={executing}
        onCancel={() => setPendingCleanup(null)}
        onConfirm={executePendingCleanup}
      />
    </div>
  );
}
