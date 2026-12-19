'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CalendarPlus,
  CheckSquare,
  Download,
  Eye,
  FileText,
  FileUp,
  FolderOpen,
  Package,
  Plus,
  Square,
  Trash2,
  X,
  XSquare,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { InstallationMultiDatePicker } from '@/components/ui/InstallationMultiDatePicker';
import {
  deleteTaskAttachment,
  ensurePartsCatalogItems,
  listPartsCatalog,
  updateTaskFields,
  uploadTaskAttachment,
} from '@/lib/data-service';
import { useAppCache } from '@/store/app-cache';
import { downloadInstallationIcs } from '@/lib/ics';
import { resolveDepartment } from '@/lib/departments';
import { getEffectiveInstallationProducts } from '@/lib/installation-products';
import { searchPartsCatalog } from '@/lib/parts-catalog-helpers';
import {
  formatInstallationDatesSummary,
  getEffectiveInstallationScheduledDates,
  getEffectiveInstallationSuggestedDates,
  isValidDateKey,
  normalizeDateKeys,
} from '@/lib/installation-dates';
import { getInstallationVocabulary, type InstallationVocabulary } from '@/lib/task-type-labels';
import {
  deriveLegacyMerchandiseSummary,
  getEffectiveMerchandiseChecks,
  getMerchandiseCheckStatusLabel,
  getMerchandiseDeliveryNotes,
  normalizeMerchandiseChecks,
  validateMerchandiseCheckAction,
} from '@/lib/merchandise-checks';
import { isSafePreviewUrl } from '@/lib/security';
import { formatDateOnlyEs, normalizeOptionalTime } from '@/lib/task-dates';
import type {
  Attachment,
  AttachmentKind,
  Department,
  InstallationProductItem,
  MerchandiseCheckItem,
  MerchandiseCheckStatus,
  PartCatalogItem,
  Profile,
  Task,
} from '@/types/database';

interface DraftProductRow {
  id: string;
  name: string;
  qty: string;
  serial_number: string;
}

interface DraftMerchandiseRow {
  id: string;
  delivery_note: string;
  status: MerchandiseCheckStatus;
  notes: string;
  checked_at: string | null;
  checked_by: string | null;
  checked_by_name: string | null;
}

interface InstallationWorkflowSectionProps {
  task: Task;
  orderAttachments: Attachment[];
  interestAttachments: Attachment[];
  currentUser: Profile;
  isDeleted: boolean;
  onChanged: () => Promise<void>;
  onFeedback: (msg: string) => void;
}

export function isInterestDocumentAttachment(att: Attachment): boolean {
  return (
    att.attachment_kind === 'interest_document' ||
    Boolean(att.caption?.startsWith('[DOC_INTERES]'))
  );
}

export function isInstallationOrderAttachment(att: Attachment): boolean {
  if (isInterestDocumentAttachment(att)) return false;
  return (
    att.attachment_kind === 'installation_order' ||
    Boolean(att.caption?.startsWith('[PEDIDO_INSTALACION]'))
  );
}

function InstallationDocumentsCard({
  title,
  icon,
  attachments,
  emptyText,
  uploadButtonLabel,
  uploadingLabel,
  uploading,
  errorMessage,
  multiple = false,
  isDeleted,
  currentUser,
  onUploadFiles,
  onPreview,
  onDelete,
}: {
  title: string;
  icon: React.ReactNode;
  attachments: Attachment[];
  emptyText: string;
  uploadButtonLabel: string;
  uploadingLabel: string;
  uploading: boolean;
  errorMessage?: string | null;
  multiple?: boolean;
  isDeleted: boolean;
  currentUser: Profile;
  onUploadFiles: (files: File[]) => void;
  onPreview: (att: Attachment) => void;
  onDelete: (att: Attachment) => void;
}) {
  return (
    <div className="bg-white rounded-md shadow-card p-5 border border-border/60 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-navy uppercase tracking-wider flex items-center gap-2">
          {icon} {title} ({attachments.length})
        </h2>

        {!isDeleted && (
          <label className="relative inline-flex items-center gap-1.5 px-3 py-2 bg-navy text-white text-xs font-bold uppercase tracking-wider cursor-pointer hover:bg-navy-dark min-h-[38px]">
            <FileUp size={14} /> {uploading ? uploadingLabel : uploadButtonLabel}
            <input
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
              multiple={multiple}
              onChange={(e) => {
                // Clonar antes de limpiar value porque FileList es una colección viva en algunos navegadores
                const picked = Array.from(e.target.files || []);
                e.target.value = '';
                if (picked.length > 0) {
                  onUploadFiles(picked);
                }
              }}
              className="sr-only"
              disabled={uploading}
            />
          </label>
        )}
      </div>

      {errorMessage && (
        <p
          role="alert"
          className="text-xs font-semibold text-danger bg-danger/10 p-3 border-l-4 border-danger"
        >
          {errorMessage}
        </p>
      )}

      {attachments.length === 0 ? (
        <p className="text-xs text-mid-grey">{emptyText}</p>
      ) : (
        <div className="space-y-2">
          {attachments.map((att) => (
            <div
              key={att.id}
              className="flex flex-wrap items-center justify-between gap-2 p-3 bg-off-white border border-border rounded-sm"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <FileText size={18} className="text-magenta flex-shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-charcoal truncate">{att.file_name}</p>
                  <p className="text-[11px] text-mid-grey">
                    {new Date(att.created_at).toLocaleString('es-ES')}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onPreview(att)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-navy text-white text-xs font-bold hover:bg-navy-dark"
                >
                  <Eye size={13} /> Visualizar
                </button>
                <a
                  href={att.public_url}
                  download={att.file_name}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-border text-xs font-bold text-charcoal hover:bg-white"
                >
                  <Download size={13} />
                </a>
                {!isDeleted &&
                  (currentUser.role === 'admin' ||
                    currentUser.role === 'coordinator' ||
                    att.uploaded_by === currentUser.id) && (
                    <button
                      type="button"
                      onClick={() => onDelete(att)}
                      className="p-1.5 text-mid-grey hover:text-danger"
                      aria-label={`Eliminar ${att.file_name}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function InstallationProductsCard({
  taskId,
  department,
  initialProducts,
  instVocab,
  hideSerialNumber = false,
  customTitle,
  customEmptyText,
  currentUser,
  isDeleted,
  onChanged,
  onFeedback,
}: {
  taskId: string;
  department: Department;
  initialProducts: InstallationProductItem[];
  instVocab: InstallationVocabulary;
  hideSerialNumber?: boolean;
  customTitle?: string;
  customEmptyText?: string;
  currentUser: Profile;
  isDeleted: boolean;
  onChanged: () => Promise<void>;
  onFeedback: (msg: string) => void;
}) {
  const sectionTitle = customTitle || instVocab.productsTitle;
  const emptyText = customEmptyText || `No se han añadido ${instVocab.productsLower} todavía.`;
  const cachedParts = useAppCache((s) => s.partsCatalog);
  const partsLoadedAt = useAppCache((s) => s.partsLoadedAt);
  const [rows, setRows] = useState<DraftProductRow[]>(() =>
    initialProducts.map((p) => ({
      id: p.id,
      name: p.name,
      qty: String(Math.max(1, Number(p.qty) || 1)),
      serial_number: p.serial_number?.trim() || '',
    }))
  );
  const [activeSuggestRowId, setActiveSuggestRowId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isDeleted || partsLoadedAt !== null) return;
    void listPartsCatalog().catch(() => undefined);
  }, [isDeleted, partsLoadedAt]);

  const deptCatalogParts = useMemo(
    () =>
      cachedParts.filter(
        (p) => p.is_active && resolveDepartment(p.department) === department
      ),
    [cachedParts, department]
  );

  const getRowSuggestions = (query: string): PartCatalogItem[] => {
    return searchPartsCatalog(deptCatalogParts, query, { limit: 8 }).items;
  };

  const normalizedDraft: InstallationProductItem[] = rows
    .filter((r) => r.name.trim().length > 0)
    .map((r) => {
      const cleanSn = hideSerialNumber ? '' : r.serial_number.trim();
      return {
        id: r.id,
        name: r.name.trim(),
        qty: Math.max(1, parseInt(r.qty, 10) || 1),
        ...(cleanSn ? { serial_number: cleanSn } : {}),
      };
    });

  const normalizedInitial = initialProducts
    .filter((p) => p.name.trim().length > 0)
    .map((p) => {
      const cleanSn = hideSerialNumber ? '' : p.serial_number?.trim() || '';
      return {
        id: p.id,
        name: p.name.trim(),
        qty: Math.max(1, Math.floor(Number(p.qty) || 1)),
        ...(cleanSn ? { serial_number: cleanSn } : {}),
      };
    });

  const isDirty =
    JSON.stringify(
      normalizedDraft.map((p) => ({
        name: p.name,
        qty: p.qty,
        serial_number: p.serial_number || '',
      }))
    ) !==
    JSON.stringify(
      normalizedInitial.map((p) => ({
        name: p.name,
        qty: p.qty,
        serial_number: p.serial_number || '',
      }))
    );

  const totalUnits = normalizedInitial.reduce((sum, p) => sum + p.qty, 0);

  const handleAddRow = () => {
    setErrorMsg(null);
    setRows((prev) => [
      ...prev,
      {
        id: `inst-prod-${Date.now()}-${prev.length + 1}`,
        name: '',
        qty: '1',
        serial_number: '',
      },
    ]);
  };

  const handleUpdateRow = (
    id: string,
    field: 'name' | 'qty' | 'serial_number',
    value: string
  ) => {
    setErrorMsg(null);
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
  };

  const handleRemoveRow = (id: string) => {
    setErrorMsg(null);
    setRows((prev) => prev.filter((r) => r.id !== id));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSaving(true);
    try {
      const res = await updateTaskFields(
        taskId,
        { installation_products: normalizedDraft },
        currentUser
      );
      if (res.offlineQueued) {
        onFeedback(`Sin conexión: ${instVocab.productsLower} guardados en cola offline.`);
      } else {
        const createdCatalog = await ensurePartsCatalogItems(
          normalizedDraft.map((p) => ({ name: p.name })),
          { department, createdBy: currentUser.id }
        );
        onFeedback(
          createdCatalog.length > 0
            ? `${sectionTitle} actualizados (${createdCatalog.length} añadido/s al Catálogo).`
            : `${sectionTitle} actualizados.`
        );
        await onChanged();
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : `No se pudieron guardar los datos de ${sectionTitle.toLowerCase()}.`;
      setErrorMsg(msg);
      onFeedback(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white rounded-md shadow-card p-5 border border-border/60 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-bold text-navy uppercase tracking-wider flex items-center gap-2">
            <Package size={16} className="text-magenta" /> {sectionTitle} (
            {normalizedInitial.length})
          </h2>
          {normalizedInitial.length > 0 && (
            <span className="text-[11px] font-bold px-2 py-0.5 bg-off-white border border-border text-navy">
              {totalUnits} ud.
            </span>
          )}
        </div>

        {!isDeleted && (
          <button
            type="button"
            onClick={handleAddRow}
            className="inline-flex items-center gap-1 px-3 py-2 bg-navy text-white text-xs font-bold uppercase tracking-wider hover:bg-navy-dark min-h-[38px]"
            aria-label="Añadir producto a instalar"
          >
            <Plus size={14} /> Añadir producto
          </button>
        )}
      </div>

      {errorMsg && (
        <p
          role="alert"
          className="text-xs font-semibold text-danger bg-danger/10 p-3 border-l-4 border-danger"
        >
          {errorMsg}
        </p>
      )}

      {isDeleted ? (
        normalizedInitial.length === 0 ? (
          <p className="text-xs text-mid-grey">{emptyText}</p>
        ) : (
          <div className="divide-y divide-border border border-border rounded-sm">
            {normalizedInitial.map((prod) => (
              <div
                key={prod.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm"
              >
                <div className="min-w-0">
                  <span className="font-bold text-charcoal block">{prod.name}</span>
                  {!hideSerialNumber && prod.serial_number && (
                    <span className="text-xs font-semibold text-navy">
                      S/N: {prod.serial_number}
                    </span>
                  )}
                </div>
                <span className="text-xs font-bold bg-off-white px-2 py-1 border border-border text-navy">
                  x{prod.qty}
                </span>
              </div>
            ))}
          </div>
        )
      ) : (
        <form onSubmit={handleSave} className="space-y-3">
          {rows.length === 0 ? (
            <p className="text-xs text-mid-grey">{emptyText}</p>
          ) : (
            <div className="space-y-2.5">
              <div className="hidden sm:grid grid-cols-12 gap-2 px-1 text-[10px] font-bold uppercase text-mid-grey">
                <span className={hideSerialNumber ? 'col-span-9' : 'col-span-6'}>
                  {hideSerialNumber ? 'Artículo / Mobiliario *' : 'Producto / Equipo *'}
                </span>
                {!hideSerialNumber && <span className="col-span-3">Nº de Serie (opc.)</span>}
                <span className="col-span-1 text-center">Cant.</span>
                <span className="col-span-2 text-right">Acciones</span>
              </div>
              {rows.map((row, idx) => {
                const rowSuggestions = getRowSuggestions(row.name);
                const showDropdown =
                  activeSuggestRowId === row.id && rowSuggestions.length > 0;
                return (
                  <div
                    key={row.id}
                    className="grid grid-cols-12 gap-2 items-center p-2 sm:p-0 bg-off-white/60 sm:bg-transparent border border-border/70 sm:border-0 rounded-xs"
                  >
                    <div
                      className={`col-span-12 ${
                        hideSerialNumber ? 'sm:col-span-9' : 'sm:col-span-6'
                      } relative`}
                    >
                      <input
                        type="text"
                        value={row.name}
                        onFocus={() => setActiveSuggestRowId(row.id)}
                        onBlur={() =>
                          setTimeout(
                            () =>
                              setActiveSuggestRowId((curr) =>
                                curr === row.id ? null : curr
                              ),
                            150
                          )
                        }
                        onChange={(e) => {
                          handleUpdateRow(row.id, 'name', e.target.value);
                          setActiveSuggestRowId(row.id);
                        }}
                        placeholder={
                          hideSerialNumber
                            ? `Artículo / mobiliario ${idx + 1} (escribe o elige del catálogo)`
                            : `Producto / equipo ${idx + 1} (escribe o elige del catálogo)`
                        }
                        aria-label={`Producto ${idx + 1}`}
                        className="w-full px-3 py-2 bg-bg-input border border-border text-sm text-charcoal"
                      />
                      {showDropdown && (
                        <div className="absolute left-0 right-0 top-full z-20 bg-white border border-navy/40 shadow-elevated max-h-48 overflow-y-auto divide-y divide-border/50">
                          {rowSuggestions.map((part) => (
                            <button
                              key={part.id}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                handleUpdateRow(row.id, 'name', part.name);
                                setActiveSuggestRowId(null);
                              }}
                              className="w-full text-left px-3 py-2 hover:bg-navy/5 flex items-center justify-between gap-2 text-xs"
                            >
                              <span className="font-bold text-charcoal truncate">
                                {part.name}
                              </span>
                              <span className="text-[11px] text-mid-grey flex-shrink-0">
                                {part.ref ? `Ref. ${part.ref}` : part.category || 'Catálogo'}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    {!hideSerialNumber && (
                      <input
                        type="text"
                        value={row.serial_number}
                        onChange={(e) =>
                          handleUpdateRow(row.id, 'serial_number', e.target.value)
                        }
                        placeholder="Nº de Serie (opc.)"
                        aria-label={`Nº de Serie del producto ${idx + 1}`}
                        className="col-span-6 sm:col-span-3 px-2.5 py-2 bg-bg-input border border-border text-xs sm:text-sm text-charcoal"
                      />
                    )}
                    <input
                      type="number"
                      min={1}
                      value={row.qty}
                      onChange={(e) => handleUpdateRow(row.id, 'qty', e.target.value)}
                      aria-label={`Cantidad producto ${idx + 1}`}
                      className={`${
                        hideSerialNumber ? 'col-span-6 sm:col-span-1' : 'col-span-3 sm:col-span-1'
                      } px-2 py-2 bg-bg-input border border-border text-sm text-center text-charcoal`}
                    />
                    <div
                      className={`${
                        hideSerialNumber ? 'col-span-6 sm:col-span-2' : 'col-span-3 sm:col-span-2'
                      } flex items-center gap-1`}
                    >
                      {idx === rows.length - 1 && (
                        <button
                          type="button"
                          onClick={handleAddRow}
                          className="flex-1 h-9 bg-navy text-white hover:bg-navy-dark flex items-center justify-center"
                          aria-label="Añadir otra línea de producto"
                          title="Añadir otra línea"
                        >
                          <Plus size={15} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemoveRow(row.id)}
                        className="flex-1 h-9 border border-border text-mid-grey hover:text-danger flex items-center justify-center"
                        aria-label={`Eliminar producto ${idx + 1}`}
                        title="Quitar producto"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {(rows.length > 0 || isDirty) && (
            <div className="flex justify-end">
              <Button
                type="submit"
                size="sm"
                variant="secondary"
                disabled={!isDirty}
                isLoading={saving}
              >
                Guardar productos
              </Button>
            </div>
          )}
        </form>
      )}
    </div>
  );
}

function toDraftMerchandiseRow(item: MerchandiseCheckItem): DraftMerchandiseRow {
  return {
    id: item.id,
    delivery_note: item.delivery_note || '',
    status: item.status || 'pending',
    notes: item.notes || '',
    checked_at: item.checked_at || null,
    checked_by: item.checked_by || null,
    checked_by_name: item.checked_by_name || null,
  };
}

function createEmptyMerchandiseRow(indexHint: number): DraftMerchandiseRow {
  return {
    id: `merch-${Date.now()}-${indexHint}`,
    delivery_note: '',
    status: 'pending',
    notes: '',
    checked_at: null,
    checked_by: null,
    checked_by_name: null,
  };
}

function InstallationMerchandiseChecksCard({
  task,
  initialChecks,
  currentUser,
  isDeleted,
  onChanged,
  onFeedback,
}: {
  task: Task;
  initialChecks: MerchandiseCheckItem[];
  currentUser: Profile;
  isDeleted: boolean;
  onChanged: () => Promise<void>;
  onFeedback: (msg: string) => void;
}) {
  const [rows, setRows] = useState<DraftMerchandiseRow[]>(() => {
    if (initialChecks.length > 0) {
      return initialChecks.map(toDraftMerchandiseRow);
    }
    return isDeleted ? [] : [createEmptyMerchandiseRow(1)];
  });
  const [savingRowId, setSavingRowId] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [pendingDeleteRow, setPendingDeleteRow] = useState<DraftMerchandiseRow | null>(null);

  const instVocab = getInstallationVocabulary(resolveDepartment(task.department));
  const summary = deriveLegacyMerchandiseSummary(initialChecks);
  const deliveryNotes = getMerchandiseDeliveryNotes({ merchandise_checks: initialChecks });
  const savedById = new Map(initialChecks.map((item) => [item.id, item]));

  const clearRowError = (id: string) => {
    setRowErrors((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const handleUpdateField = (
    id: string,
    field: 'delivery_note' | 'notes',
    value: string
  ) => {
    clearRowError(id);
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
  };

  const handleAddBlock = () => {
    setRows((prev) => [...prev, createEmptyMerchandiseRow(prev.length + 1)]);
  };

  const persistChecks = async (
    nextDraftRows: DraftMerchandiseRow[],
    auditNote: string,
    feedbackMsg: string,
    rowId: string
  ) => {
    setSavingRowId(rowId);
    try {
      const payloadChecks = normalizeMerchandiseChecks(
        nextDraftRows.map((r) => ({
          id: r.id,
          delivery_note: r.delivery_note,
          status: r.status,
          notes: r.notes || null,
          checked_at: r.checked_at,
          checked_by: r.checked_by,
          checked_by_name: r.checked_by_name,
        }))
      );
      await updateTaskFields(
        task.id,
        { merchandise_checks: payloadChecks },
        currentUser,
        { merchandiseAuditNote: auditNote }
      );
      onFeedback(feedbackMsg);
      await onChanged();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Error actualizando el cotejo de mercancía.';
      setRowErrors((prev) => ({ ...prev, [rowId]: msg }));
      onFeedback(msg);
    } finally {
      setSavingRowId(null);
    }
  };

  const handleMarkStatus = async (
    row: DraftMerchandiseRow,
    nextStatus: 'done' | 'not_done'
  ) => {
    const validationError = validateMerchandiseCheckAction(
      row.delivery_note,
      nextStatus,
      rows,
      row.id
    );
    if (validationError) {
      setRowErrors((prev) => ({ ...prev, [row.id]: validationError }));
      return;
    }

    clearRowError(row.id);
    const cleanNote = row.delivery_note.trim();
    const nowIso = new Date().toISOString();
    const updatedRow: DraftMerchandiseRow = {
      ...row,
      delivery_note: cleanNote,
      status: nextStatus,
      notes: row.notes.trim(),
      checked_at: nowIso,
      checked_by: currentUser.id,
      checked_by_name: currentUser.full_name,
    };

    const nextRows = rows.map((r) => (r.id === row.id ? updatedRow : r));
    setRows(nextRows);

    const statusWord = nextStatus === 'done' ? 'REALIZADO' : 'NO REALIZADO';
    const albaranSuffix = cleanNote ? ` · Albarán ${cleanNote}` : ' (sin nº de albarán)';
    await persistChecks(
      nextRows,
      `Cotejo de mercancía ${statusWord}${albaranSuffix}`,
      `Cotejo ${statusWord.toLowerCase()}${cleanNote ? ` (Albarán ${cleanNote})` : ''}.`,
      row.id
    );
  };

  const handleSaveDetails = async (row: DraftMerchandiseRow) => {
    const targetStatus = row.status === 'not_done' ? 'not_done' : 'done';
    const validationError = validateMerchandiseCheckAction(
      row.delivery_note,
      targetStatus,
      rows,
      row.id
    );
    if (validationError) {
      setRowErrors((prev) => ({ ...prev, [row.id]: validationError }));
      return;
    }

    clearRowError(row.id);
    const cleanNote = row.delivery_note.trim();
    const nextRows = rows.map((r) =>
      r.id === row.id
        ? { ...r, delivery_note: cleanNote, notes: r.notes.trim() }
        : r
    );
    setRows(nextRows);
    await persistChecks(
      nextRows,
      `Cotejo de mercancía actualizado${cleanNote ? ` · Albarán ${cleanNote}` : ''}`,
      'Datos del cotejo guardados.',
      row.id
    );
  };

  const handleRemoveBlock = (row: DraftMerchandiseRow) => {
    const isSaved = savedById.has(row.id);
    if (!isSaved) {
      setRows((prev) => {
        const remaining = prev.filter((r) => r.id !== row.id);
        return remaining.length > 0 ? remaining : [createEmptyMerchandiseRow(1)];
      });
      return;
    }

    setPendingDeleteRow(row);
  };

  const confirmRemoveBlock = async () => {
    if (!pendingDeleteRow) return;
    const row = pendingDeleteRow;
    const nextRows = rows.filter((r) => r.id !== row.id);
    setPendingDeleteRow(null);
    await persistChecks(
      nextRows,
      `Cotejo de mercancía eliminado${row.delivery_note.trim() ? ` · Albarán ${row.delivery_note.trim()}` : ''}`,
      'Cotejo de mercancía eliminado.',
      row.id
    );
  };

  const headerBadgeClass =
    summary.done === true
      ? 'bg-success/15 text-success'
      : summary.done === false
      ? 'bg-danger/15 text-danger'
      : summary.totalCount === 0
      ? 'bg-off-white text-mid-grey border border-border'
      : 'bg-amber-100 text-amber-800';

  return (
    <div className="bg-white rounded-md shadow-card p-5 border border-border/60 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-bold text-navy uppercase tracking-wider flex items-center gap-2">
            <CheckSquare size={16} className="text-magenta" /> Checklist: Cotejo de Mercancía
          </h2>

          <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded-xs bg-navy/10 text-navy border border-navy/15">
            Recomendado · Opcional
          </span>

          <span className={`px-2.5 py-1 text-xs font-extrabold uppercase rounded-sm ${headerBadgeClass}`}>
            {summary.label}
          </span>

          {deliveryNotes.length > 0 && (
            <span className="px-2 py-0.5 text-[11px] font-bold bg-off-white border border-border text-navy rounded-xs">
              {deliveryNotes.length} albarán{deliveryNotes.length === 1 ? '' : 'es'}
            </span>
          )}
        </div>

        {!isDeleted && (
          <button
            type="button"
            onClick={handleAddBlock}
            className="inline-flex items-center gap-1 px-3 py-2 bg-navy text-white text-xs font-bold uppercase tracking-wider hover:bg-navy-dark min-h-[38px]"
            aria-label="Añadir otro cotejo de mercancía"
          >
            <Plus size={14} /> Añadir cotejo
          </button>
        )}
      </div>

      <p className="text-xs text-mid-grey">
        Verificación recomendada (opcional) antes o al iniciar la {instVocab.lowerSingular}. El{' '}
        <strong className="text-charcoal">nº de albarán es recomendado pero opcional</strong> para
        marcar un cotejo como <strong className="text-charcoal">Realizado</strong>; pulsa{' '}
        <strong className="text-navy">+</strong> para añadir tantos cotejos o albaranes como
        necesites.
      </p>

      {isDeleted ? (
        initialChecks.length === 0 ? (
          <p className="text-xs text-mid-grey">No hay cotejos de mercancía registrados.</p>
        ) : (
          <div className="space-y-2">
            {initialChecks.map((item, idx) => (
              <div
                key={item.id}
                className="p-3 bg-off-white border border-border rounded-sm space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-extrabold text-charcoal">
                    Cotejo #{idx + 1} ·{' '}
                    {item.delivery_note ? (
                      <>
                        Albarán: <span className="text-navy">{item.delivery_note}</span>
                      </>
                    ) : (
                      <span className="text-mid-grey font-semibold">Sin nº de albarán</span>
                    )}
                  </p>
                  <span
                    className={`px-2 py-0.5 text-[10px] font-extrabold uppercase rounded-xs ${
                      item.status === 'done'
                        ? 'bg-success/15 text-success'
                        : item.status === 'not_done'
                        ? 'bg-danger/15 text-danger'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {getMerchandiseCheckStatusLabel(item.status)}
                  </span>
                </div>
                {item.notes && <p className="text-xs text-dark-grey">{item.notes}</p>}
                {item.checked_at && (
                  <p className="text-[11px] text-mid-grey">
                    Verificado: {new Date(item.checked_at).toLocaleString('es-ES')}
                    {item.checked_by_name ? ` · ${item.checked_by_name}` : ''}
                  </p>
                )}
              </div>
            ))}
          </div>
        )
      ) : (
        <div className="space-y-3">
          {rows.map((row, idx) => {
            const saved = savedById.get(row.id);
            const isOptionalDraft = !saved && row.status === 'pending';
            const rowErr = rowErrors[row.id];
            const isSavingThis = savingRowId === row.id;
            const hasUnsavedTextChanges =
              Boolean(saved) &&
              row.status !== 'pending' &&
              (row.delivery_note.trim() !== (saved?.delivery_note || '') ||
                row.notes.trim() !== (saved?.notes || ''));

            return (
              <div
                key={row.id}
                className="p-3.5 bg-off-white/70 border border-border rounded-sm space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-navy">
                      Cotejo #{idx + 1}
                    </span>
                    <span
                      className={`px-2 py-0.5 text-[10px] font-extrabold uppercase rounded-xs ${
                        row.status === 'done'
                          ? 'bg-success/15 text-success'
                          : row.status === 'not_done'
                          ? 'bg-danger/15 text-danger'
                          : isOptionalDraft
                          ? 'bg-off-white text-mid-grey border border-border'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {isOptionalDraft ? 'Opcional' : getMerchandiseCheckStatusLabel(row.status)}
                    </span>
                  </div>

                  {(rows.length > 1 || saved) && (
                    <button
                      type="button"
                      disabled={savingRowId !== null}
                      onClick={() => void handleRemoveBlock(row)}
                      className="p-1.5 text-mid-grey hover:text-danger disabled:opacity-50"
                      aria-label={`Eliminar cotejo ${idx + 1}`}
                      title="Eliminar este cotejo"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>

                <div>
                  <label
                    htmlFor={`merch-albaran-${row.id}`}
                    className="block text-[11px] font-bold uppercase text-mid-grey mb-1"
                  >
                    Nº de albarán (recomendado, opcional)
                  </label>
                  <input
                    id={`merch-albaran-${row.id}`}
                    type="text"
                    value={row.delivery_note}
                    onChange={(e) =>
                      handleUpdateField(row.id, 'delivery_note', e.target.value)
                    }
                    placeholder={`Ej. ALB-2026-00${idx + 1}`}
                    aria-invalid={Boolean(rowErr)}
                    className={`w-full px-3 py-2 bg-bg-input border text-sm font-semibold text-charcoal ${
                      rowErr ? 'border-danger ring-1 ring-danger' : 'border-border'
                    }`}
                  />
                </div>

                <div>
                  <label
                    htmlFor={`merch-notes-${row.id}`}
                    className="block text-[11px] font-bold uppercase text-mid-grey mb-1"
                  >
                    Observaciones de este cotejo (opcional)
                  </label>
                  <input
                    id={`merch-notes-${row.id}`}
                    type="text"
                    value={row.notes}
                    onChange={(e) => handleUpdateField(row.id, 'notes', e.target.value)}
                    placeholder="Ej. Material completo / Falta bandeja adicional..."
                    className="w-full px-3 py-2 bg-bg-input border border-border text-xs text-charcoal"
                  />
                </div>

                {rowErr && (
                  <p
                    role="alert"
                    className="text-xs font-semibold text-danger bg-danger/10 p-2.5 border-l-4 border-danger"
                  >
                    {rowErr}
                  </p>
                )}

                {hasUnsavedTextChanges && (
                  <div className="flex justify-end">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      isLoading={isSavingThis}
                      disabled={savingRowId !== null}
                      onClick={() => void handleSaveDetails(row)}
                    >
                      Guardar cambios del cotejo
                    </Button>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={savingRowId !== null}
                    onClick={() => void handleMarkStatus(row, 'done')}
                    className={`flex items-center justify-center gap-2 py-2.5 px-4 border-2 text-xs font-extrabold uppercase tracking-wider min-h-[44px] transition-colors ${
                      row.status === 'done'
                        ? 'border-success bg-success text-white'
                        : 'border-border bg-white text-charcoal hover:border-success'
                    }`}
                  >
                    {row.status === 'done' ? (
                      <CheckSquare size={17} />
                    ) : (
                      <Square size={17} />
                    )}
                    Cotejo Realizado
                  </button>

                  <button
                    type="button"
                    disabled={savingRowId !== null}
                    onClick={() => void handleMarkStatus(row, 'not_done')}
                    className={`flex items-center justify-center gap-2 py-2.5 px-4 border-2 text-xs font-extrabold uppercase tracking-wider min-h-[44px] transition-colors ${
                      row.status === 'not_done'
                        ? 'border-danger bg-danger text-white'
                        : 'border-border bg-white text-charcoal hover:border-danger'
                    }`}
                  >
                    {row.status === 'not_done' ? (
                      <XSquare size={17} />
                    ) : (
                      <Square size={17} />
                    )}
                    No Realizado
                  </button>
                </div>

                {row.checked_at && (
                  <p className="text-[11px] text-mid-grey">
                    Última verificación: {new Date(row.checked_at).toLocaleString('es-ES')}
                    {row.checked_by_name ? ` · ${row.checked_by_name}` : ''}
                  </p>
                )}
              </div>
            );
          })}

          <button
            type="button"
            onClick={handleAddBlock}
            disabled={savingRowId !== null}
            className="w-full py-2.5 px-4 border-2 border-dashed border-navy/35 hover:border-navy hover:bg-navy/5 text-navy text-xs font-extrabold uppercase tracking-wider flex items-center justify-center gap-2 transition-colors min-h-[42px]"
          >
            <Plus size={16} /> Añadir otro cotejo de mercancía (opcional)
          </button>
        </div>
      )}

      <ConfirmModal
        open={Boolean(pendingDeleteRow)}
        title="Eliminar cotejo de mercancía"
        subtitle={
          pendingDeleteRow?.delivery_note.trim()
            ? `Albarán ${pendingDeleteRow.delivery_note.trim()}`
            : undefined
        }
        description={`¿Seguro que quieres eliminar el cotejo de mercancía (${
          pendingDeleteRow?.delivery_note.trim()
            ? `albarán ${pendingDeleteRow.delivery_note.trim()}`
            : 'este registro'
        })?`}
        warningNote="Se guardará un registro de la eliminación en el historial del parte."
        confirmLabel="Eliminar cotejo"
        tone="danger"
        isLoading={savingRowId !== null}
        onCancel={() => setPendingDeleteRow(null)}
        onConfirm={confirmRemoveBlock}
      />
    </div>
  );
}

function formatScheduleDayLabel(dateKey: string): string {
  if (!isValidDateKey(dateKey)) return dateKey;
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return dt.toLocaleDateString('es-ES', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    timeZone: 'UTC',
  });
}

function InstallationScheduleCard({
  task,
  scheduledDates,
  suggestedDates,
  currentUser,
  isDeleted,
  onChanged,
  onFeedback,
}: {
  task: Task;
  scheduledDates: string[];
  suggestedDates: string[];
  currentUser: Profile;
  isDeleted: boolean;
  onChanged: () => Promise<void>;
  onFeedback: (msg: string) => void;
}) {
  const instVocab = getInstallationVocabulary(resolveDepartment(task.department));
  const canEditSuggested = currentUser.role !== 'technician';
  const savedTime = normalizeOptionalTime(task.scheduled_time) || '';
  const [scheduledDraft, setScheduledDraft] = useState<string[]>(scheduledDates);
  const [suggestedDraft, setSuggestedDraft] = useState<string[]>(suggestedDates);
  const [timeDraft, setTimeDraft] = useState<string>(savedTime);
  const [editingSuggested, setEditingSuggested] = useState(false);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [savingSuggested, setSavingSuggested] = useState(false);

  const normalizedTimeDraft = normalizeOptionalTime(timeDraft);
  const isTimeDirty = (normalizedTimeDraft || '') !== savedTime;
  const isScheduledDirty =
    JSON.stringify(normalizeDateKeys(scheduledDraft)) !==
      JSON.stringify(normalizeDateKeys(scheduledDates)) ||
    isTimeDirty;
  const isSuggestedDirty =
    JSON.stringify(normalizeDateKeys(suggestedDraft)) !==
      JSON.stringify(normalizeDateKeys(suggestedDates)) ||
    isTimeDirty;

  const persistScheduledDates = async (nextDates: string[], successMsg: string) => {
    setSavingSchedule(true);
    try {
      const clean = normalizeDateKeys(nextDates);
      await updateTaskFields(
        task.id,
        { scheduled_dates: clean, scheduled_time: normalizedTimeDraft },
        currentUser
      );
      onFeedback(successMsg);
      await onChanged();
    } catch (err) {
      onFeedback(
        err instanceof Error ? err.message : 'No se pudieron guardar las fechas.'
      );
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleSaveScheduled = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeDateKeys(scheduledDraft);
    const msg =
      clean.length === 0
        ? normalizedTimeDraft
          ? `Hora prevista (${normalizedTimeDraft}) guardada.`
          : `Fechas acordadas de ${instVocab.lowerSingular} eliminadas.`
        : clean.length === 1
        ? `Fecha acordada de ${instVocab.lowerSingular} guardada.`
        : `Planificación de ${clean.length} días guardada.`;
    await persistScheduledDates(clean, msg);
  };

  const handleConfirmSuggested = async () => {
    await persistScheduledDates(
      suggestedDates,
      suggestedDates.length === 1
        ? 'Fecha sugerida confirmada como fecha acordada.'
        : `${suggestedDates.length} fechas sugeridas confirmadas como acordadas.`
    );
  };

  const handleSaveSuggested = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditSuggested) return;
    setSavingSuggested(true);
    try {
      const clean = normalizeDateKeys(suggestedDraft);
      await updateTaskFields(
        task.id,
        { suggested_dates: clean, scheduled_time: normalizedTimeDraft },
        currentUser
      );
      setEditingSuggested(false);
      onFeedback(
        clean.length > 0
          ? `Fechas sugeridas de ${instVocab.lowerSingular} actualizadas.`
          : 'Fechas sugeridas eliminadas.'
      );
      await onChanged();
    } catch (err) {
      onFeedback(
        err instanceof Error
          ? err.message
          : 'No se pudieron guardar las fechas sugeridas.'
      );
    } finally {
      setSavingSuggested(false);
    }
  };

  return (
    <div className="bg-white rounded-md shadow-card p-5 border border-border/60 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-navy uppercase tracking-wider flex items-center gap-2">
          <Calendar size={16} className="text-magenta" /> {instVocab.scheduleTitle}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          {scheduledDates.length > 0 && (
            <button
              type="button"
              onClick={() => downloadInstallationIcs(task)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-off-white border border-border text-xs font-bold text-navy hover:bg-navy/5 rounded-xs"
            >
              <CalendarPlus size={14} className="text-magenta" /> Añadir a calendario (.ics)
            </button>
          )}
          {!isDeleted && canEditSuggested && (
            <button
              type="button"
              onClick={() => setEditingSuggested((prev) => !prev)}
              className="px-2.5 py-1.5 bg-off-white border border-border text-[11px] font-bold text-dark-grey hover:border-navy rounded-xs"
            >
              {editingSuggested
                ? 'Ocultar sugeridas'
                : suggestedDates.length > 0
                ? 'Editar sugeridas'
                : '+ Fechas sugeridas'}
            </button>
          )}
        </div>
      </div>

      {/* Banner de fechas sugeridas cuando todavía NO hay fecha acordada firme */}
      {suggestedDates.length > 0 && scheduledDates.length === 0 && (
        <div className="p-3 bg-petrol/[0.06] border border-dashed border-petrol rounded-sm space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-petrol">
                Fechas sugeridas propuestas ({suggestedDates.length}{' '}
                {suggestedDates.length === 1 ? 'día' : 'días'})
              </p>
              <p className="text-xs font-bold text-navy">
                {formatInstallationDatesSummary(suggestedDates, 'full', savedTime)}
              </p>
            </div>
            {!isDeleted && (
              <Button
                type="button"
                size="sm"
                variant="primary"
                isLoading={savingSchedule}
                onClick={() => void handleConfirmSuggested()}
              >
                Confirmar sugeridas como acordadas
              </Button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {suggestedDates.map((d, i) => (
              <span
                key={d}
                className="px-2 py-0.5 bg-white border border-petrol/30 text-[11px] font-semibold text-petrol rounded-xs"
              >
                {suggestedDates.length > 1 ? `Día ${i + 1}: ` : ''}
                {formatScheduleDayLabel(d)}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Estado actual de fechas firmes acordadas */}
      <div className="space-y-2">
        <p className="text-xs text-dark-grey">
          {scheduledDates.length > 0 ? (
            <>
              Fechas acordadas:{' '}
              <strong className="text-navy">
                {formatInstallationDatesSummary(scheduledDates, 'full', savedTime)}
              </strong>
            </>
          ) : task.scheduled_date ? (
            <>
              Programada para:{' '}
              <strong className="text-navy">
                {formatDateOnlyEs(task.scheduled_date, 'full')}
                {savedTime ? ` · ${savedTime}` : ''}
              </strong>
            </>
          ) : (
            <>
              Pendiente de acordar fecha(s) firme(s) con el cliente
              {savedTime ? ` (hora prevista: ${savedTime})` : ''}.
            </>
          )}
        </p>

        {scheduledDates.length > 1 && (
          <div className="flex flex-wrap gap-1.5">
            {scheduledDates.map((d, idx) => (
              <span
                key={d}
                className="px-2.5 py-1 bg-petrol/10 border border-petrol/30 text-xs font-bold text-petrol rounded-xs"
              >
                Día {idx + 1}/{scheduledDates.length}: {formatScheduleDayLabel(d)}
              </span>
            ))}
          </div>
        )}

        {suggestedDates.length > 0 && scheduledDates.length > 0 && (
          <p className="text-[11px] text-mid-grey">
            Referencia sugerida inicialmente:{' '}
            <span className="font-semibold text-dark-grey">
              {formatInstallationDatesSummary(suggestedDates, 'medium')}
            </span>
          </p>
        )}
      </div>

      {/* Edición de fechas acordadas (técnicos, coordinadores y admin) */}
      {!isDeleted && (
        <form
          onSubmit={handleSaveScheduled}
          className="pt-2 border-t border-border/70 space-y-2.5"
        >
          <InstallationMultiDatePicker
            value={scheduledDraft}
            onChange={setScheduledDraft}
            timeValue={timeDraft}
            onTimeChange={setTimeDraft}
            label="Fechas acordadas con el cliente"
            helperText="Puedes fijar 1 solo día o varios días (seguidos o salteados, sin límite). La hora es opcional."
            disabled={savingSchedule}
            suggestedQuickDates={suggestedDates}
            suggestedQuickLabel="Copiar sugeridas"
          />
          <div className="flex justify-end">
            <Button
              type="submit"
              size="sm"
              variant="secondary"
              isLoading={savingSchedule}
              disabled={!isScheduledDirty && scheduledDates.length === 0 && !savedTime}
            >
              {scheduledDraft.length > 1
                ? `Guardar ${scheduledDraft.length} fechas acordadas`
                : 'Guardar fecha acordada'}
            </Button>
          </div>
        </form>
      )}

      {/* Edición de fechas sugeridas (solo Admin / Coordinador) */}
      {!isDeleted && canEditSuggested && editingSuggested && (
        <form
          onSubmit={handleSaveSuggested}
          className="p-3.5 bg-off-white border border-border rounded-sm space-y-2.5"
        >
          <InstallationMultiDatePicker
            value={suggestedDraft}
            onChange={setSuggestedDraft}
            timeValue={timeDraft}
            onTimeChange={setTimeDraft}
            label="Fechas sugeridas orientativas (Admin / Coordinador)"
            helperText="Se mostrarán en el Calendario mientras no haya fechas firmes acordadas."
            disabled={savingSuggested}
            compact
          />
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setSuggestedDraft(suggestedDates);
                setTimeDraft(savedTime);
                setEditingSuggested(false);
              }}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              size="sm"
              variant="primary"
              isLoading={savingSuggested}
              disabled={!isSuggestedDirty}
            >
              Guardar fechas sugeridas
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

export function InstallationScheduleSection({
  task,
  currentUser,
  isDeleted,
  onChanged,
  onFeedback,
}: {
  task: Task;
  currentUser: Profile;
  isDeleted: boolean;
  onChanged: () => Promise<void>;
  onFeedback: (msg: string) => void;
}) {
  const savedScheduledDates = getEffectiveInstallationScheduledDates(task);
  const savedSuggestedDates = getEffectiveInstallationSuggestedDates(task);
  const scheduleKey = JSON.stringify({
    sched: savedScheduledDates,
    sugg: savedSuggestedDates,
    time: normalizeOptionalTime(task.scheduled_time),
  });

  return (
    <InstallationScheduleCard
      key={scheduleKey}
      task={task}
      scheduledDates={savedScheduledDates}
      suggestedDates={savedSuggestedDates}
      currentUser={currentUser}
      isDeleted={isDeleted}
      onChanged={onChanged}
      onFeedback={onFeedback}
    />
  );
}

export function InstallationProductsSection({
  task,
  currentUser,
  isDeleted,
  hideSerialNumber = false,
  customTitle,
  customEmptyText,
  onChanged,
  onFeedback,
}: {
  task: Task;
  currentUser: Profile;
  isDeleted: boolean;
  hideSerialNumber?: boolean;
  customTitle?: string;
  customEmptyText?: string;
  onChanged: () => Promise<void>;
  onFeedback: (msg: string) => void;
}) {
  const effectiveProducts = getEffectiveInstallationProducts(task);
  const productsKey = JSON.stringify(effectiveProducts);
  const dept = resolveDepartment(task.department);
  const instVocab = getInstallationVocabulary(dept);

  return (
    <InstallationProductsCard
      key={productsKey}
      taskId={task.id}
      department={dept}
      initialProducts={effectiveProducts}
      instVocab={instVocab}
      hideSerialNumber={hideSerialNumber}
      customTitle={customTitle}
      customEmptyText={customEmptyText}
      currentUser={currentUser}
      isDeleted={isDeleted}
      onChanged={onChanged}
      onFeedback={onFeedback}
    />
  );
}

export function InstallationWorkflowSection({
  task,
  orderAttachments,
  interestAttachments,
  currentUser,
  isDeleted,
  onChanged,
  onFeedback,
}: InstallationWorkflowSectionProps) {
  const [uploadingOrder, setUploadingOrder] = useState(false);
  const [uploadingInterest, setUploadingInterest] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [interestError, setInterestError] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<{
    attachment: Attachment;
    sectionLabel: string;
  } | null>(null);
  const [safePdfObjectUrl, setSafePdfObjectUrl] = useState<string | null>(null);

  useEffect(() => {
    const rawUrl = previewDoc?.attachment.public_url;
    let revoked = false;
    let objectUrl: string | null = null;

    if (!rawUrl || !rawUrl.startsWith('data:application/pdf')) {
      return;
    }

    fetch(rawUrl)
      .then((res) => res.blob())
      .then((blob) => {
        if (revoked) return;
        objectUrl = URL.createObjectURL(blob);
        setSafePdfObjectUrl(objectUrl);
      })
      .catch(() => {
        if (!revoked) setSafePdfObjectUrl(null);
      });

    return () => {
      revoked = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setSafePdfObjectUrl(null);
    };
  }, [previewDoc]);

  const uploadDocuments = async (files: File[], kind: AttachmentKind) => {
    const isInterest = kind === 'interest_document';
    if (isInterest) {
      setInterestError(null);
      setUploadingInterest(true);
    } else {
      setOrderError(null);
      setUploadingOrder(true);
    }

    try {
      for (const file of files) {
        const caption = isInterest
          ? `Documento de interés: ${file.name}`
          : `Pedido de instalación: ${file.name}`;
        await uploadTaskAttachment(task.id, file, caption, currentUser, { kind });
      }
      onFeedback(
        isInterest
          ? files.length > 1
            ? `${files.length} documentos de interés adjuntados.`
            : 'Documento de interés adjuntado.'
          : 'Pedido de instalación adjuntado.'
      );
      await onChanged();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : isInterest
          ? 'No se pudo subir el documento de interés.'
          : 'No se pudo subir el pedido de instalación.';
      if (isInterest) setInterestError(msg);
      else setOrderError(msg);
      onFeedback(msg);
    } finally {
      if (isInterest) setUploadingInterest(false);
      else setUploadingOrder(false);
    }
  };

  const handleDeleteDocument = async (att: Attachment, successMsg: string) => {
    try {
      await deleteTaskAttachment(task.id, att, currentUser);
      if (previewDoc?.attachment.id === att.id) setPreviewDoc(null);
      onFeedback(successMsg);
      await onChanged();
    } catch (err) {
      onFeedback(err instanceof Error ? err.message : 'No se pudo eliminar el documento.');
    }
  };

  const effectiveChecks = getEffectiveMerchandiseChecks(task);
  const checksKey = JSON.stringify(effectiveChecks);

  const instVocab = getInstallationVocabulary(resolveDepartment(task.department));

  return (
    <div className="space-y-4">
      {/* 1. Pedido de Instalación / Montaje adjunto */}
      <InstallationDocumentsCard
        title={instVocab.orderDoc}
        icon={<FileText size={16} className="text-magenta" />}
        attachments={orderAttachments}
        emptyText={`No se ha adjuntado ningún ${instVocab.orderDoc.toLowerCase()} todavía (admite PDF o imagen).`}
        uploadButtonLabel="Adjuntar Pedido"
        uploadingLabel="Subiendo..."
        uploading={uploadingOrder}
        errorMessage={orderError}
        isDeleted={isDeleted}
        currentUser={currentUser}
        onUploadFiles={(files) => void uploadDocuments(files, 'installation_order')}
        onPreview={(att) =>
          setPreviewDoc({ attachment: att, sectionLabel: instVocab.orderDoc })
        }
        onDelete={(att) =>
          void handleDeleteDocument(att, `${instVocab.orderDoc} eliminado.`)
        }
      />

      {/* 2. Documentos de Interés (debajo de Pedido y encima de Fecha Acordada) */}
      <InstallationDocumentsCard
        title="Documentos de Interés"
        icon={<FolderOpen size={16} className="text-magenta" />}
        attachments={interestAttachments}
        emptyText="No se ha adjuntado ningún documento de interés todavía (admite PDF o imagen)."
        uploadButtonLabel="Adjuntar Documento"
        uploadingLabel="Subiendo..."
        uploading={uploadingInterest}
        errorMessage={interestError}
        multiple
        isDeleted={isDeleted}
        currentUser={currentUser}
        onUploadFiles={(files) => void uploadDocuments(files, 'interest_document')}
        onPreview={(att) =>
          setPreviewDoc({ attachment: att, sectionLabel: 'Documento de Interés' })
        }
        onDelete={(att) =>
          void handleDeleteDocument(att, 'Documento de interés eliminado.')
        }
      />

      {/* 3. Checklist: Cotejo de mercancía con múltiples albaranes */}
      <InstallationMerchandiseChecksCard
        key={checksKey}
        task={task}
        initialChecks={effectiveChecks}
        currentUser={currentUser}
        isDeleted={isDeleted}
        onChanged={onChanged}
        onFeedback={onFeedback}
      />

      {/* Modal Visor de Pedido / Documento de Interés */}
      {previewDoc && (
        <div
          className="fixed inset-0 z-50 bg-charcoal/80 flex items-center justify-center p-3 sm:p-6"
          onClick={() => setPreviewDoc(null)}
        >
          <div
            className="bg-white w-full max-w-4xl h-[86dvh] rounded-lg shadow-elevated overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-navy text-white px-4 py-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-bold truncate">
                  {previewDoc.sectionLabel} · {previewDoc.attachment.file_name}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={previewDoc.attachment.public_url}
                  download={previewDoc.attachment.file_name}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2.5 py-1 bg-white/15 hover:bg-white/25 text-xs font-bold rounded-xs"
                >
                  Descargar
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewDoc(null)}
                  className="p-1 text-white/80 hover:text-white"
                  aria-label="Cerrar visor de documento"
                >
                  <X size={20} />
                </button>
              </div>
            </div>

            <div className="flex-1 bg-off-white overflow-auto flex items-center justify-center p-2">
              {!isSafePreviewUrl(previewDoc.attachment.public_url) ? (
                <p className="text-sm text-danger font-semibold p-4">
                  URL de documento bloqueada por seguridad.
                </p>
              ) : previewDoc.attachment.mime_type === 'application/pdf' ||
                previewDoc.attachment.file_name.toLowerCase().endsWith('.pdf') ? (
                previewDoc.attachment.public_url.startsWith('data:') && !safePdfObjectUrl ? (
                  <p className="text-xs text-mid-grey p-4">Cargando documento PDF...</p>
                ) : (
                  <iframe
                    src={
                      previewDoc.attachment.public_url.startsWith('data:')
                        ? safePdfObjectUrl || undefined
                        : previewDoc.attachment.public_url
                    }
                    title={previewDoc.attachment.file_name}
                    className="w-full h-full border-0 bg-white"
                  />
                )
              ) : (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={previewDoc.attachment.public_url}
                  alt={previewDoc.attachment.file_name}
                  className="max-w-full max-h-full object-contain"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
