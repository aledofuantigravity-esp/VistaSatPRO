'use client';

import { use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardList,
  FileCheck2,
  FileDown,
  FileText,
  Gauge,
  History,
  Loader2,
  MessageSquare,
  PackagePlus,
  Pencil,
  PenTool,
  RotateCcw,
  Wrench,
} from 'lucide-react';
import { CxcMetersSection } from '@/components/tasks/CxcMetersSection';
import {
  InstallationProductsSection,
  InstallationScheduleSection,
  InstallationWorkflowSection,
  isInstallationOrderAttachment,
  isInterestDocumentAttachment,
} from '@/components/tasks/InstallationWorkflowSection';
import { MobileCollapsibleSection } from '@/components/tasks/MobileCollapsibleSection';
import {
  isPhysicalWorkOrderAttachment,
  PhysicalWorkOrderSection,
} from '@/components/tasks/PhysicalWorkOrderSection';
import { TaskClosureSection } from '@/components/tasks/TaskClosureSection';
import { TaskCommentsSection } from '@/components/tasks/TaskCommentsSection';
import { TaskDatesSummarySection } from '@/components/tasks/TaskDatesSummarySection';
import { TaskGallerySection } from '@/components/tasks/TaskGallerySection';
import { TaskHeaderSection } from '@/components/tasks/TaskHeaderSection';
import { TaskHistorySection } from '@/components/tasks/TaskHistorySection';
import { TaskMaterialsSection } from '@/components/tasks/TaskMaterialsSection';
import { TaskResolutionSection } from '@/components/tasks/TaskResolutionSection';
import { TaskTechnicalNotesSection } from '@/components/tasks/TaskTechnicalNotesSection';
import { Button } from '@/components/ui/Button';
import { StatusBadge } from '@/components/ui/Badge';

const FinishInstallationModal = dynamic(
  () =>
    import('@/components/tasks/FinishInstallationModal').then(
      (m) => m.FinishInstallationModal
    ),
  { ssr: false }
);
const PdfExportModal = dynamic(
  () => import('@/components/tasks/PdfExportModal').then((m) => m.PdfExportModal),
  { ssr: false }
);
const EquipmentHistoryModal = dynamic(
  () =>
    import('@/components/tasks/EquipmentHistoryModal').then(
      (m) => m.EquipmentHistoryModal
    ),
  { ssr: false }
);
const TaskDeleteModal = dynamic(
  () => import('@/components/tasks/TaskDeleteModal').then((m) => m.TaskDeleteModal),
  { ssr: false }
);
const TaskEditModal = dynamic(
  () => import('@/components/tasks/TaskEditModal').then((m) => m.TaskEditModal),
  { ssr: false }
);
const TaskStatusSheet = dynamic(
  () => import('@/components/tasks/TaskStatusSheet').then((m) => m.TaskStatusSheet),
  { ssr: false }
);
const SignaturePadModal = dynamic(
  () => import('@/components/ui/SignaturePadModal').then((m) => m.SignaturePadModal),
  { ssr: false }
);
const ClientTrackingModal = dynamic(
  () =>
    import('@/components/tasks/ClientTrackingModal').then(
      (m) => m.ClientTrackingModal
    ),
  { ssr: false }
);
import { useAuth } from '@/hooks/useAuth';
import { useNotifications } from '@/hooks/useNotifications';
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
import {
  buildClientTrackingUrl,
  isTrackableTaskType,
} from '@/lib/client-tracking';
import {
  addTaskNote,
  deleteTaskNote,
  getTaskDetail,
  listPartsCatalog,
  listProfiles,
  listTasksBySerialNumber,
  refreshTaskMediaUrls,
  restoreTask,
  saveTaskSignature,
  softDeleteTask,
  updateTaskFields,
  updateTaskNote,
  updateTaskStatus,
  uploadTaskAttachment,
} from '@/lib/data-service';
import { resolveDepartment } from '@/lib/departments';
import {
  buildEquipmentHistory,
  isEquipmentTrackedTask,
  normalizeSerialNumber,
} from '@/lib/equipment-history';
import { getInstallationVocabulary } from '@/lib/task-type-labels';
import { getSlaStatus } from '@/lib/sla';
import type { PdfCxcContext, PdfExportPreferences } from '@/lib/pdf-generator';
import type { PdfVariant } from '@/lib/pdf-helpers';
import {
  getTaskGalleryMeta,
  getTaskQuickNavItems,
  getTaskSectionOrder,
  SECTION_ANCHOR_IDS,
  type TaskDetailSectionKey,
} from '@/lib/task-layout';
import {
  getMobileTabForSection,
  MOBILE_TASK_TAB_META,
  type MobileTaskTab,
} from '@/lib/mobile-task-tabs';
import {
  canEditTaskOperationalSections,
  extractTechnicalNotes,
  isResolutionRequiredForClosure,
  validateTaskClosureRequirements,
  type TechnicalNoteEntry,
} from '@/lib/task-notes';
import { useAppCache } from '@/store/app-cache';
import {
  normalizeTaskStatus,
  resolveTaskType,
  TASK_STATUS_META,
  type Attachment,
  type Profile,
  type Task,
  type TaskComment,
  type TaskHistoryItem,
  type TaskPriority,
  type TaskStatus,
} from '@/types/database';

export default function TaskDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  return <TaskDetailContent taskId={id} />;
}

function TaskDetailContent({ taskId }: { taskId: string }) {
  const { profile } = useAuth();
  const { markTaskRead } = useNotifications();
  const cachedDetail = useAppCache((s) => s.taskDetails[taskId]);
  const cachedTasks = useAppCache((s) => s.tasks);
  const cachedListTask = useMemo(
    () => cachedTasks.find((t) => t.id === taskId),
    [cachedTasks, taskId]
  );
  const cachedProfiles = useAppCache((s) => s.profiles);

  const initialTask = cachedDetail?.task ?? cachedListTask ?? null;
  const [task, setTask] = useState<Task | null>(initialTask);
  const [history, setHistory] = useState<TaskHistoryItem[]>(cachedDetail?.history ?? []);
  const [attachments, setAttachments] = useState<Attachment[]>(
    cachedDetail?.attachments ?? []
  );
  const [comments, setComments] = useState<TaskComment[]>(cachedDetail?.comments ?? []);
  const [technicians, setTechnicians] = useState<Profile[]>(() =>
    cachedProfiles.filter((p) => p.role === 'technician' && p.is_active)
  );
  const [loading, setLoading] = useState(!initialTask);
  const [syncingDetail, setSyncingDetail] = useState(
    Boolean(initialTask && !cachedDetail)
  );

  // Estado de UI e interacciones
  const [pendingOfflineNotes, setPendingOfflineNotes] = useState<TechnicalNoteEntry[]>([]);
  const [resolutionDraft, setResolutionDraft] = useState(
    () => cachedDetail?.task?.resolution || ''
  );
  const [savingResolution, setSavingResolution] = useState(false);
  const [resolutionError, setResolutionError] = useState<string | null>(null);
  const resolutionDirtyRef = useRef(false);
  const hasUnsavedResolution = Boolean(
    task &&
      !savingResolution &&
      resolutionDraft.trim() !== (task.resolution || '').trim()
  );
  useUnsavedChangesGuard(
    hasUnsavedResolution,
    'Tienes texto sin guardar en la Resolución del parte. ¿Seguro que quieres salir?'
  );
  const resolutionTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [showSignatureModal, setShowSignatureModal] = useState(false);
  const [showStatusSheet, setShowStatusSheet] = useState(false);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [showFinishInstallModal, setShowFinishInstallModal] = useState(false);
  const [finishingInstall, setFinishingInstall] = useState(false);
  const [finishInstallError, setFinishInstallError] = useState<string | null>(null);
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [showTrackingModal, setShowTrackingModal] = useState(false);
  const [generatingPdfVariant, setGeneratingPdfVariant] = useState<PdfVariant | null>(null);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deletingTask, setDeletingTask] = useState(false);
  const [restoringTask, setRestoringTask] = useState(false);
  const [historyModalSerial, setHistoryModalSerial] = useState<string | null>(null);
  const [equipmentHistoryTasks, setEquipmentHistoryTasks] = useState<Task[]>([]);
  const [mobileSectionOverrides, setMobileSectionOverrides] = useState<
    Partial<Record<TaskDetailSectionKey, boolean>>
  >({});
  const [mobileTab, setMobileTab] = useState<MobileTaskTab>('work');
  const [showStickyMiniHeader, setShowStickyMiniHeader] = useState(false);
  const [uploadingQuickPhoto, setUploadingQuickPhoto] = useState(false);
  const quickCameraInputRef = useRef<HTMLInputElement | null>(null);
  const suppressReloadRef = useRef(false);
  const activeTaskIdRef = useRef(taskId);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onScroll = () => {
      const next = window.scrollY > 180;
      setShowStickyMiniHeader((prev) => (prev !== next ? next : prev));
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const profileId = profile?.id;
  const profileRole = profile?.role;

  const applyDetailResult = useCallback(
    (detail: {
      task: Task | null;
      history: TaskHistoryItem[];
      attachments: Attachment[];
      comments: TaskComment[];
    }) => {
      if (activeTaskIdRef.current !== taskId) return;
      if (detail.task) {
        setTask(detail.task);
        if (!resolutionDirtyRef.current) {
          setResolutionDraft(detail.task.resolution || '');
        }
      }
      setHistory(detail.history);
      setAttachments(detail.attachments);
      setComments(detail.comments);
    },
    [taskId]
  );

  const load = useCallback(
    async (silent = false) => {
      if (!profileId || !profileRole) return;
      const cacheState = useAppCache.getState();
      const hasCached = Boolean(
        cacheState.taskDetails[taskId] ||
          cacheState.tasks.some((t) => t.id === taskId)
      );
      if (!silent && !hasCached) setLoading(true);
      try {
        const shouldLoadProfs =
          profileRole !== 'technician' && cacheState.profiles.length === 0;
        const [detail, profs] = await Promise.all([
          getTaskDetail(taskId, {
            force: silent,
            deferMediaSigning: true,
            allowStaleWhileRevalidate: !silent,
            onBackgroundUpdate: applyDetailResult,
          }),
          shouldLoadProfs
            ? listProfiles({ force: silent })
            : Promise.resolve(cacheState.profiles),
        ]);
        if (activeTaskIdRef.current !== taskId) return;
        setTask(detail.task);
        if (!resolutionDirtyRef.current) {
          setResolutionDraft(detail.task?.resolution || '');
        }
        setHistory(detail.history);
        setAttachments(detail.attachments);
        setComments(detail.comments);
        setTechnicians(profs.filter((p) => p.role === 'technician' && p.is_active));
      } finally {
        if (activeTaskIdRef.current === taskId) {
          setLoading(false);
          setSyncingDetail(false);
        }
      }
    },
    [taskId, profileId, profileRole, applyDetailResult]
  );

  useEffect(() => {
    let cancelled = false;
    activeTaskIdRef.current = taskId;
    resolutionDirtyRef.current = false;
    queueMicrotask(() => {
      if (!cancelled) void load();
    });
    const offlineSyncedHandler = () => {
      setPendingOfflineNotes([]);
      if (!suppressReloadRef.current) void load(true);
    };
    const notifHandler = (ev: Event) => {
      if (suppressReloadRef.current) return;
      const detail = (ev as CustomEvent<{ task_id?: string | null }>).detail;
      if (!detail?.task_id || detail.task_id === taskId) {
        void load(true);
      }
    };
    window.addEventListener('vistasat:notification-received', notifHandler);
    window.addEventListener('vistasat:offline-synced', offlineSyncedHandler);
    return () => {
      cancelled = true;
      window.removeEventListener('vistasat:notification-received', notifHandler);
      window.removeEventListener('vistasat:offline-synced', offlineSyncedHandler);
    };
  }, [load, taskId]);

  useEffect(() => {
    if (!profileId || !taskId) return;
    const t = setTimeout(() => {
      void markTaskRead(taskId);
    }, 0);
    return () => clearTimeout(t);
  }, [profileId, taskId, markTaskRead]);

  const currentSerial = task && isEquipmentTrackedTask(task) ? task.equipment_sn?.trim() || '' : '';
  const currentSerialKey = normalizeSerialNumber(currentSerial);

  useEffect(() => {
    if (!profileId || !profileRole || currentSerialKey.length < 3) return;
    let active = true;
    const viewer = {
      id: profileId,
      role: profileRole,
      department: profile?.department ?? null,
    };
    void listTasksBySerialNumber(currentSerial, viewer)
      .then((res) => {
        if (active) setEquipmentHistoryTasks(res);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [currentSerial, currentSerialKey, profileId, profileRole, profile?.department, task?.updated_at]);

  const matchingEquipmentTasks = useMemo(() => {
    if (currentSerialKey.length < 3) return [];
    const source = equipmentHistoryTasks.length > 0 ? equipmentHistoryTasks : cachedTasks;
    return source.filter(
      (t) =>
        isEquipmentTrackedTask(t) &&
        normalizeSerialNumber(t.equipment_sn) === currentSerialKey
    );
  }, [equipmentHistoryTasks, cachedTasks, currentSerialKey]);

  const equipmentSummary = useMemo(
    () =>
      currentSerialKey.length >= 3
        ? buildEquipmentHistory(currentSerial, matchingEquipmentTasks)
        : null,
    [currentSerial, currentSerialKey, matchingEquipmentTasks]
  );

  if (!profile) return null;
  const isCoord = profile.role === 'admin' || profile.role === 'coordinator';

  const showTempMessage = (msg: string) => {
    setFeedbackBanner(msg);
    setTimeout(() => setFeedbackBanner(null), 3500);
  };

  if (loading) {
    return (
      <div className="p-6 space-y-4">
        <div className="h-28 bg-white rounded-md animate-pulse shadow-card" />
        <div className="h-48 bg-white rounded-md animate-pulse shadow-card" />
      </div>
    );
  }

  if (!task) {
    return (
      <div className="p-6 text-center">
        <h1 className="text-lg font-bold text-charcoal">Parte no encontrado</h1>
        <Link href="/tasks" className="text-sm font-bold text-magenta mt-2 inline-block">
          ← Volver a tareas
        </Link>
      </div>
    );
  }

  const fullAddress = [
    task.site_address || task.customer?.address,
    task.site_city || task.customer?.city,
  ]
    .filter(Boolean)
    .join(', ');
  const phone = task.site_contact_phone || task.customer?.contact_phone;
  const mapsUrl = fullAddress
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddress)}`
    : null;

  const isDeleted = Boolean(task.deleted_at);
  const canEditOperational = canEditTaskOperationalSections(task, profile);
  const sla = getSlaStatus(task);
  const taskType = resolveTaskType(task);
  const orderAttachments = attachments.filter(isInstallationOrderAttachment);
  const interestAttachments = attachments.filter(isInterestDocumentAttachment);
  const physicalWorkOrderAttachments = attachments.filter(isPhysicalWorkOrderAttachment);
  const photoAttachments = attachments.filter(
    (a) =>
      !isInstallationOrderAttachment(a) &&
      !isInterestDocumentAttachment(a) &&
      !isPhysicalWorkOrderAttachment(a)
  );

  const prepareTaskClosure = async (): Promise<boolean> => {
    const validationMsg = validateTaskClosureRequirements(task, resolutionDraft);
    if (validationMsg) {
      setCloseError(validationMsg);
      if (taskType === 'cxc_incident' && !task.is_external_machine && !task.equipment_sn?.trim()) {
        setMobileSectionOverrides((prev) => ({ ...prev, cxc_meters: true }));
      } else if (
        isResolutionRequiredForClosure(taskType) &&
        !resolutionDraft.trim() &&
        !task.resolution?.trim()
      ) {
        setMobileSectionOverrides((prev) => ({ ...prev, resolution: true }));
        setResolutionError(validationMsg);
        setTimeout(() => {
          resolutionTextareaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          resolutionTextareaRef.current?.focus();
        }, 40);
      }
      showTempMessage(validationMsg);
      return false;
    }

    const cleanDraft = resolutionDraft.trim();
    const savedClean = (task.resolution || '').trim();
    if (isResolutionRequiredForClosure(taskType) && cleanDraft && cleanDraft !== savedClean) {
      await updateTaskFields(task.id, { resolution: cleanDraft }, profile);
      resolutionDirtyRef.current = false;
      setResolutionDraft(cleanDraft);
      setTask((prev) =>
        prev
          ? {
              ...prev,
              resolution: cleanDraft,
              resolution_updated_at: new Date().toISOString(),
              resolution_updated_by: profile.id,
              resolution_updater: profile,
            }
          : prev
      );
    }
    setResolutionError(null);
    return true;
  };

  const handleStatusChange = async (newStatus: TaskStatus) => {
    setShowStatusSheet(false);
    setCloseError(null);
    if (
      newStatus === 'completed' &&
      taskType === 'installation' &&
      task.status !== 'completed'
    ) {
      setFinishInstallError(null);
      setShowFinishInstallModal(true);
      return;
    }
    if (newStatus === 'completed') {
      try {
        const ok = await prepareTaskClosure();
        if (!ok) return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo guardar la resolución.';
        setCloseError(msg);
        showTempMessage(msg);
        return;
      }
    }

    const prevStatus = task.status;
    setTask((prev) => (prev ? { ...prev, status: newStatus } : prev));
    try {
      const res = await updateTaskStatus(task.id, newStatus, profile);
      if (res.offlineQueued) {
        showTempMessage('Sin conexión: cambio guardado en cola offline para sincronizar.');
      } else {
        showTempMessage(`Estado actualizado a "${TASK_STATUS_META[newStatus].label}".`);
        await load(true);
      }
    } catch (err) {
      setTask((prev) => (prev ? { ...prev, status: prevStatus } : prev));
      const msg = err instanceof Error ? err.message : 'No se pudo cambiar el estado.';
      setCloseError(msg);
      showTempMessage(msg);
    }
  };

  const handleChangeAssignee = async (techId: string) => {
    if (!techId) return;
    const nextAssignee = technicians.find((t) => t.id === techId) || null;
    setTask((prev) =>
      prev ? { ...prev, assigned_to: techId, assignee: nextAssignee } : prev
    );
    await updateTaskFields(task.id, { assigned_to: techId }, profile);
    showTempMessage('Técnico actualizado y notificado.');
    await load(true);
  };

  const handleChangePriority = async (priority: TaskPriority) => {
    setTask((prev) => (prev ? { ...prev, priority } : prev));
    await updateTaskFields(task.id, { priority }, profile);
    showTempMessage('Prioridad actualizada.');
    await load(true);
  };

  const handleAddTechnicalNote = async (noteText: string) => {
    const res = await addTaskNote(task.id, noteText, profile);
    if (res.offlineQueued) {
      const nowIso = new Date(
        Math.max(
          Date.now(),
          ...pendingOfflineNotes.map((n) => (Date.parse(n.createdAt) || 0) + 1)
        )
      ).toISOString();
      setPendingOfflineNotes((prev) => [
        {
          id: `offline-note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          text: noteText.trim(),
          authorName: profile.full_name,
          createdAt: nowIso,
          pendingSync: true,
        },
        ...prev,
      ]);
      showTempMessage('Sin conexión: nota técnica guardada en cola offline.');
    } else {
      showTempMessage('Nota técnica registrada.');
      await load(true);
    }
  };

  const handleEditTechnicalNote = async (entry: TechnicalNoteEntry, nextText: string) => {
    if (entry.legacy) {
      const res = await updateTaskFields(
        task.id,
        { resolution_notes: nextText },
        profile,
        { previousResolutionNotes: task.resolution_notes ?? null }
      );
      setTask((prev) => (prev ? { ...prev, resolution_notes: nextText } : prev));
      if (res.offlineQueued) {
        showTempMessage('Sin conexión: cambio en nota guardado en cola offline.');
      } else {
        showTempMessage('Nota técnica actualizada.');
        await load(true);
      }
      return;
    }

    const updatedItem = await updateTaskNote(task.id, entry.id, nextText, {
      id: profile.id,
      full_name: profile.full_name,
      role: profile.role,
    });
    setHistory((prev) => prev.map((h) => (h.id === entry.id ? updatedItem : h)));
    showTempMessage('Nota técnica actualizada.');
    await load(true);
  };

  const handleDeleteTechnicalNote = async (entry: TechnicalNoteEntry) => {
    if (entry.legacy) {
      const res = await updateTaskFields(
        task.id,
        { resolution_notes: null },
        profile,
        { previousResolutionNotes: task.resolution_notes ?? null }
      );
      setTask((prev) => (prev ? { ...prev, resolution_notes: null } : prev));
      if (res.offlineQueued) {
        showTempMessage('Sin conexión: cambio guardado en cola offline.');
      } else {
        showTempMessage('Nota técnica eliminada.');
        await load(true);
      }
      return;
    }

    await deleteTaskNote(task.id, entry.id, {
      id: profile.id,
      full_name: profile.full_name,
      role: profile.role,
    });
    setHistory((prev) => prev.filter((h) => h.id !== entry.id));
    showTempMessage('Nota técnica eliminada.');
    await load(true);
  };

  const handleDiscardResolution = () => {
    resolutionDirtyRef.current = false;
    setResolutionDraft(task.resolution || '');
    setResolutionError(null);
  };

  const handleClearResolution = async () => {
    setResolutionError(null);
    const res = await updateTaskFields(
      task.id,
      { resolution: null },
      profile,
      { previousResolution: task.resolution ?? null }
    );
    resolutionDirtyRef.current = false;
    setResolutionDraft('');
    setTask((prev) => (prev ? { ...prev, resolution: null } : prev));
    if (res.offlineQueued) {
      showTempMessage('Sin conexión: borrado de resolución guardado en cola offline.');
    } else {
      showTempMessage('Resolución eliminada.');
      await load(true);
    }
  };

  const handleSaveResolution = async () => {
    const clean = resolutionDraft.trim();
    if (task.status === 'completed' && isResolutionRequiredForClosure(taskType) && !clean) {
      const msg = 'Para cerrar este parte es obligatorio indicar la resolución del problema.';
      setResolutionError(msg);
      showTempMessage(msg);
      return;
    }
    setSavingResolution(true);
    setResolutionError(null);
    try {
      const res = await updateTaskFields(task.id, { resolution: clean || null }, profile);
      resolutionDirtyRef.current = false;
      setResolutionDraft(clean);
      setTask((prev) =>
        prev
          ? {
              ...prev,
              resolution: clean || null,
              resolution_updated_at: new Date().toISOString(),
              resolution_updated_by: profile.id,
              resolution_updater: profile,
            }
          : prev
      );
      if (res.offlineQueued) {
        showTempMessage('Sin conexión: resolución guardada en cola offline.');
      } else {
        showTempMessage('Resolución guardada correctamente.');
        await load(true);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo guardar la resolución.';
      setResolutionError(msg);
      showTempMessage(msg);
    } finally {
      setSavingResolution(false);
    }
  };

  const handleCloseTask = async () => {
    setCloseError(null);
    if (taskType === 'installation') {
      setFinishInstallError(null);
      setShowFinishInstallModal(true);
      return;
    }
    try {
      const ok = await prepareTaskClosure();
      if (!ok) return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo guardar la resolución.';
      setCloseError(msg);
      showTempMessage(msg);
      return;
    }

    const prevStatus = task.status;
    setTask((prev) => (prev ? { ...prev, status: 'completed' } : prev));
    try {
      const res = await updateTaskStatus(task.id, 'completed', profile);
      if (res.offlineQueued) {
        showTempMessage('Sin conexión: cierre guardado en cola offline.');
      } else {
        showTempMessage('Parte cerrado automáticamente en estado Completada.');
        await load(true);
      }
    } catch (err) {
      setTask((prev) => (prev ? { ...prev, status: prevStatus } : prev));
      const msg = err instanceof Error ? err.message : 'No se pudo cerrar la tarea.';
      setCloseError(msg);
      showTempMessage(msg);
    }
  };

  const handleFinishInstallationWithoutPhoto = async () => {
    setFinishingInstall(true);
    setFinishInstallError(null);
    suppressReloadRef.current = true;
    try {
      const instVocab = getInstallationVocabulary(resolveDepartment(task.department));
      const hasExistingPhysical = attachments.some(isPhysicalWorkOrderAttachment);
      await updateTaskFields(
        task.id,
        { physical_work_order_attached: hasExistingPhysical },
        profile
      );
      await updateTaskStatus(task.id, 'completed', profile);
      setShowFinishInstallModal(false);
      showTempMessage(
        hasExistingPhysical
          ? `${instVocab.singular} finalizada y marcada como Completada.`
          : `${instVocab.singular} cerrada como Completada sin parte de trabajo físico adjunto.`
      );
      suppressReloadRef.current = false;
      await load(true);
    } catch (err) {
      const instVocab = getInstallationVocabulary(resolveDepartment(task.department));
      setFinishInstallError(
        err instanceof Error
          ? err.message
          : `No se pudo finalizar ${instVocab.articleLower}.`
      );
    } finally {
      suppressReloadRef.current = false;
      setFinishingInstall(false);
    }
  };

  const handleFinishInstallationWithPhoto = async (file: File) => {
    setFinishingInstall(true);
    setFinishInstallError(null);
    suppressReloadRef.current = true;
    try {
      await uploadTaskAttachment(task.id, file, 'Parte de trabajo físico', profile, {
        kind: 'physical_work_order',
      });
      await updateTaskFields(task.id, { physical_work_order_attached: true }, profile);
      await updateTaskStatus(task.id, 'completed', profile);
      setShowFinishInstallModal(false);
      const instVocab = getInstallationVocabulary(resolveDepartment(task.department));
      showTempMessage(
        `Parte de trabajo físico adjuntado y ${instVocab.lowerSingular} Completada.`
      );
      suppressReloadRef.current = false;
      await load(true);
    } catch (err) {
      setFinishInstallError(
        err instanceof Error
          ? err.message
          : 'No se pudo adjuntar el parte de trabajo físico y finalizar.'
      );
    } finally {
      suppressReloadRef.current = false;
      setFinishingInstall(false);
    }
  };

  const handleDownloadPdf = async (
    variant: PdfVariant,
    preferences?: PdfExportPreferences
  ) => {
    setGeneratingPdfVariant(variant);
    try {
      const shouldLoadCatalog =
        variant === 'internal' && (task.materials_used?.length ?? 0) > 0;
      const [{ task: freshTask, attachments: freshAttachments }, { downloadTaskPDF }, partsCatalogRes] =
        await Promise.all([
          refreshTaskMediaUrls(task, attachments),
          import('@/lib/pdf-generator'),
          shouldLoadCatalog
            ? listPartsCatalog().catch(() => ({ parts: [] }))
            : Promise.resolve({ parts: [] }),
        ]);

      let cxcContext: PdfCxcContext | null = null;
      if (variant === 'internal' && taskType === 'cxc_incident' && equipmentSummary) {
        const curPoint =
          equipmentSummary.meterHistory.find((pt) => pt.taskId === task.id) ?? null;
        cxcContext = {
          deltaTotal: curPoint?.deltaTotal ?? null,
          intervalDays: curPoint?.intervalDays ?? null,
          estimatedMonthlyCopies: equipmentSummary.estimatedMonthlyCopies,
          isRecurrent: equipmentSummary.isRecurrent,
          incidents60d: equipmentSummary.recentIncidents60d,
        };
      }

      const taskUrl =
        typeof window !== 'undefined'
          ? variant === 'client'
            ? freshTask.tracking_enabled && freshTask.tracking_token
              ? buildClientTrackingUrl(window.location.origin, freshTask.tracking_token)
              : undefined
            : `${window.location.origin}/tasks/${task.id}`
          : undefined;

      await downloadTaskPDF(freshTask, history, freshAttachments, variant, {
        comments,
        partsCatalog: partsCatalogRes.parts,
        cxcContext,
        taskUrl,
        preferences,
      });
      setShowPdfModal(false);
      showTempMessage(
        variant === 'client'
          ? 'PDF para Cliente generado correctamente.'
          : 'PDF Interno completo generado correctamente.'
      );
    } catch (err) {
      showTempMessage(
        err instanceof Error ? err.message : 'No se pudo generar el documento PDF.'
      );
    } finally {
      setGeneratingPdfVariant(null);
    }
  };

  const handleSaveSignature = async (dataUrl: string, signerName: string) => {
    const res = await saveTaskSignature(task.id, dataUrl, signerName, profile);
    if (res.offlineQueued) {
      setTask((prev) =>
        prev ? { ...prev, client_signature_url: dataUrl, signer_name: signerName } : prev
      );
      showTempMessage('Sin conexión: firma guardada en cola offline.');
    } else {
      showTempMessage('Firma del cliente guardada correctamente.');
      await load(true);
    }
  };

  const handleSoftDelete = async (reason: string) => {
    setDeletingTask(true);
    try {
      await softDeleteTask(task.id, reason, profile);
      setShowDeleteModal(false);
      showTempMessage('Parte enviado a la papelera. Registro guardado en historial.');
      await load(true);
    } catch (err) {
      showTempMessage(err instanceof Error ? err.message : 'No se pudo eliminar el parte.');
    } finally {
      setDeletingTask(false);
    }
  };

  const handleRestoreTask = async () => {
    setRestoringTask(true);
    try {
      await restoreTask(task.id, profile);
      showTempMessage('Parte restaurado y devuelto a la lista activa.');
      await load(true);
    } catch (err) {
      showTempMessage(err instanceof Error ? err.message : 'No se pudo restaurar el parte.');
    } finally {
      setRestoringTask(false);
    }
  };

  const isSectionOpenOnMobile = (key: TaskDetailSectionKey): boolean => {
    if (key in mobileSectionOverrides) {
      return Boolean(mobileSectionOverrides[key]);
    }
    if (key === 'description') return true;
    if (key === 'installation_products') return true;
    if (key === 'comments' || key === 'technical_notes') return true;
    if (key === 'gallery' || key === 'resolution' || key === 'materials') return true;
    if (taskType === 'cxc_incident' && key === 'cxc_meters') return true;
    if (taskType === 'installation' && key === 'installation_workflow') return true;
    return false;
  };

  const toggleSectionOnMobile = (key: TaskDetailSectionKey) => {
    const currentlyOpen = isSectionOpenOnMobile(key);
    setMobileSectionOverrides((prev) => ({ ...prev, [key]: !currentlyOpen }));
  };

  const jumpToSection = (key: TaskDetailSectionKey, anchorId: string) => {
    setMobileTab(getMobileTabForSection(key));
    setMobileSectionOverrides((prev) => ({ ...prev, [key]: true }));
    setTimeout(() => {
      document
        .getElementById(anchorId)
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 30);
  };

  const handleQuickMobilePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !task || !profile || isDeleted) return;
    setUploadingQuickPhoto(true);
    try {
      const res = await uploadTaskAttachment(task.id, file, undefined, profile, {
        kind: 'photo',
      });
      setMobileTab('media');
      setMobileSectionOverrides((prev) => ({ ...prev, gallery: true }));
      if (res.offlineQueued) {
        showTempMessage('Sin conexión: foto guardada para subir al recuperar señal.');
      } else {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('vistasat:toast', {
              detail: { message: 'Fotografía añadida al parte' },
            })
          );
        }
        await load(true);
      }
    } catch (err) {
      showTempMessage(
        err instanceof Error ? err.message : 'No se pudo subir la fotografía.'
      );
    } finally {
      setUploadingQuickPhoto(false);
    }
  };

  const technicalNotesCount = extractTechnicalNotes(
    task,
    history,
    pendingOfflineNotes
  ).length;

  return (
    <div className="p-3 sm:p-6 max-w-4xl mx-auto space-y-3 sm:space-y-5">
      {feedbackBanner && (
        <div
          role="status"
          className="sticky top-[calc(56px+var(--safe-top)+4px)] lg:top-16 z-30 p-3 bg-navy text-white text-xs font-bold border-l-4 border-magenta shadow-card"
        >
          {feedbackBanner}
        </div>
      )}

      {syncingDetail && (
        <div className="px-3 py-1.5 bg-navy/[0.04] border border-navy/15 rounded-xs text-[11px] font-semibold text-navy/80 flex items-center gap-2">
          <span className="inline-block w-2 h-2 rounded-full bg-magenta animate-pulse" />
          Sincronizando historial, comentarios y adjuntos…
        </div>
      )}

      {isDeleted && (
        <div className="p-4 bg-danger/10 border-l-4 border-danger rounded-md shadow-card flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle size={20} className="text-danger flex-shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs">
              <p className="font-extrabold uppercase tracking-wider text-danger">
                Parte eliminado (en la papelera)
              </p>
              <p className="text-charcoal font-medium">
                Borrado por <strong>{task.deleter?.full_name || 'Usuario'}</strong> el{' '}
                {task.deleted_at
                  ? new Date(task.deleted_at).toLocaleString('es-ES', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })
                  : '—'}
              </p>
              {task.deletion_reason && (
                <p className="text-dark-grey italic">
                  Motivo: &ldquo;{task.deletion_reason}&rdquo;
                </p>
              )}
            </div>
          </div>
          <Button
            type="button"
            variant="primary"
            size="sm"
            isLoading={restoringTask}
            onClick={handleRestoreTask}
          >
            <RotateCcw size={15} /> Restaurar parte
          </Button>
        </div>
      )}

      {showStickyMiniHeader && (
        <div
          className="sm:hidden fixed left-0 right-0 z-20 bg-white/95 backdrop-blur-xs border-b border-border shadow-nav px-3 py-2 flex items-center justify-between gap-2"
          style={{ top: 'calc(56px + var(--safe-top))' }}
        >
          <div className="min-w-0 flex items-center gap-2">
            <span className="text-[11px] font-extrabold text-navy tracking-wider uppercase flex-shrink-0">
              {task.code}
            </span>
            <span className="text-xs font-bold text-charcoal truncate">
              {task.customer?.name || 'Cliente'}
            </span>
          </div>
          {!isDeleted ? (
            <button
              type="button"
              onClick={() => setShowStatusSheet(true)}
              className="flex-shrink-0"
              aria-label="Cambiar estado del parte"
            >
              <StatusBadge status={task.status} />
            </button>
          ) : (
            <StatusBadge status={task.status} />
          )}
        </div>
      )}

      <TaskHeaderSection
        task={task}
        taskType={taskType}
        sla={sla}
        isCoord={isCoord}
        isDeleted={isDeleted}
        showDepartment={profile.role === 'admin'}
        canShareTracking={isTrackableTaskType(taskType)}
        trackingEnabled={Boolean(task.tracking_enabled && task.tracking_token)}
        technicians={technicians.filter(
          (tech) => resolveDepartment(tech.department) === resolveDepartment(task.department)
        )}
        fullAddress={fullAddress}
        phone={phone}
        mapsUrl={mapsUrl}
        onOpenTracking={() => setShowTrackingModal(true)}
        onOpenEdit={() => setShowEditModal(true)}
        onOpenDelete={() => setShowDeleteModal(true)}
        onOpenStatusSheet={() => setShowStatusSheet(true)}
        onChangeAssignee={(id) => void handleChangeAssignee(id)}
        onChangePriority={(prio) => void handleChangePriority(prio)}
      />

      {/* Selector de 3 pestañas en Smartphone: reduce drásticamente el scroll vertical */}
      <div
        className="sm:hidden grid grid-cols-3 gap-1 p-1 bg-white rounded-xl border border-border shadow-card"
        role="tablist"
        aria-label="Secciones del parte"
      >
        {MOBILE_TASK_TAB_META.map((tab) => {
          const active = mobileTab === tab.id;
          const badgeCount =
            tab.id === 'communication'
              ? comments.length + technicalNotesCount
              : tab.id === 'media'
              ? attachments.length
              : 0;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setMobileTab(tab.id)}
              className={`py-2 px-1.5 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                active ? 'bg-navy text-white shadow-xs' : 'text-mid-grey hover:text-charcoal'
              }`}
            >
              <span className="truncate">{tab.label}</span>
              {badgeCount > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold leading-none ${
                    active ? 'bg-magenta text-white' : 'bg-off-white text-navy border border-border'
                  }`}
                >
                  {badgeCount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className={mobileTab === 'work' ? 'space-y-3 sm:space-y-5' : 'hidden sm:block sm:space-y-5'}>
        <TaskDatesSummarySection task={task} />

        {taskType === 'installation' && (
          <div id="sec-installation-schedule" className="scroll-mt-24">
            <InstallationScheduleSection
              task={task}
              currentUser={profile}
              isDeleted={isDeleted}
              onChanged={() => load(true)}
              onFeedback={showTempMessage}
            />
          </div>
        )}
      </div>

      {/* Índice rápido clicable en escritorio */}
      <nav
        aria-label="Acceso rápido a secciones del parte"
        className="hidden sm:flex flex-wrap items-center gap-1.5 px-0.5 pb-0.5"
      >
        {getTaskQuickNavItems(taskType, task.department).map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => jumpToSection(item.key, item.anchorId)}
            className="px-3 py-1 bg-white hover:bg-navy hover:text-white border border-border rounded-full text-[11px] font-bold text-navy transition-colors whitespace-nowrap flex-shrink-0"
          >
            {item.label}
          </button>
        ))}
      </nav>

      {(() => {
        const galleryMeta = getTaskGalleryMeta(taskType, task.department);
        const instVocab = getInstallationVocabulary(resolveDepartment(task.department));

        const renderSection = (sectionKey: TaskDetailSectionKey) => {
          switch (sectionKey) {
            case 'description':
              return (
                <div className="bg-white rounded-xl sm:rounded-md shadow-card p-4 sm:p-5 border border-border/60 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-navy uppercase tracking-wider flex items-center gap-2">
                      <Wrench size={16} className="text-magenta" />{' '}
                      {taskType === 'installation'
                        ? `Solicitud de ${instVocab.singular}`
                        : taskType === 'cxc_incident'
                        ? 'Equipo e Incidencia CXC'
                        : taskType === 'project_incident'
                        ? 'Incidencia de Mobiliario'
                        : taskType === 'task'
                        ? 'Descripción de la Tarea'
                        : 'Equipo y Avería'}
                    </h2>
                    {!isDeleted && (
                      <button
                        type="button"
                        onClick={() => setShowEditModal(true)}
                        className="text-xs font-bold text-navy hover:underline inline-flex items-center gap-1"
                      >
                        <Pencil size={12} /> Modificar datos
                      </button>
                    )}
                  </div>
                  {taskType === 'project_incident' && task.crm_delivery_note?.trim() && (
                    <div className="text-xs text-dark-grey bg-amber-50/70 border border-amber-200 px-3 py-2 rounded-xs">
                      <span className="font-bold text-amber-900">Pedido / Albarán de origen: </span>
                      <span className="font-semibold text-charcoal">
                        {task.crm_delivery_note}
                      </span>
                    </div>
                  )}
                  {(taskType === 'rma_incident' || taskType === 'cxc_incident') && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                      <div>
                        <span className="text-xs font-bold text-mid-grey block">
                          Equipo / Modelo
                        </span>
                        <span className="font-semibold text-charcoal">
                          {task.equipment_ref || 'No especificado'}
                        </span>
                      </div>
                      <div>
                        <span className="text-xs font-bold text-mid-grey block">
                          Nº de Serie{' '}
                          {taskType === 'cxc_incident'
                            ? task.is_external_machine
                              ? '(Máquina externa)'
                              : '(Obligatorio)'
                            : ''}
                        </span>
                        <span className="font-semibold text-charcoal inline-flex flex-wrap items-center gap-1.5">
                          <span>
                            {task.equipment_sn ||
                              (taskType === 'cxc_incident' && task.is_external_machine
                                ? 'No requerido (Máquina externa)'
                                : '—')}
                          </span>
                          {taskType === 'cxc_incident' && task.is_external_machine && (
                            <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase bg-petrol/10 text-petrol rounded-xs">
                              Máquina externa
                            </span>
                          )}
                          {currentSerialKey.length >= 3 && (
                            <button
                              type="button"
                              onClick={() => setHistoryModalSerial(currentSerial)}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold rounded-xs border transition-colors ${
                                equipmentSummary?.isRecurrent
                                  ? 'bg-magenta/10 border-magenta/40 text-magenta hover:bg-magenta hover:text-white'
                                  : (equipmentSummary?.totalTasks ?? 0) > 1
                                  ? 'bg-amber-50 border-amber-300 text-amber-800 hover:bg-amber-100'
                                  : 'bg-navy/5 border-navy/25 text-navy hover:bg-navy hover:text-white'
                              }`}
                            >
                              <History size={12} />
                              {equipmentSummary && equipmentSummary.totalTasks > 1
                                ? `Historial equipo (${equipmentSummary.totalTasks} partes)`
                                : 'Historial equipo'}
                            </button>
                          )}
                        </span>
                      </div>
                    </div>
                  )}
                  <div className="p-3 bg-off-white border-l-4 border-petrol text-sm text-dark-grey leading-relaxed">
                    {task.problem_desc?.trim() ? (
                      task.problem_desc
                    ) : (
                      <span className="italic text-mid-grey">
                        Sin observaciones adicionales de alcance.
                      </span>
                    )}
                  </div>
                </div>
              );
            case 'installation_products':
              if (taskType !== 'installation' && taskType !== 'project_incident') return null;
              return (
                <InstallationProductsSection
                  task={task}
                  currentUser={profile}
                  isDeleted={isDeleted}
                  hideSerialNumber={taskType === 'project_incident'}
                  customTitle={
                    taskType === 'project_incident'
                      ? 'Mobiliario / Productos Afectados'
                      : undefined
                  }
                  customEmptyText={
                    taskType === 'project_incident'
                      ? 'Sin artículos de mobiliario detallados todavía.'
                      : undefined
                  }
                  onChanged={() => load(true)}
                  onFeedback={showTempMessage}
                />
              );
            case 'installation_workflow':
              if (taskType !== 'installation') return null;
              return (
                <InstallationWorkflowSection
                  task={task}
                  orderAttachments={orderAttachments}
                  interestAttachments={interestAttachments}
                  currentUser={profile}
                  isDeleted={isDeleted}
                  onChanged={() => load(true)}
                  onFeedback={showTempMessage}
                />
              );
            case 'cxc_meters':
              if (taskType !== 'cxc_incident') return null;
              return (
                <MobileCollapsibleSection
                  title="Nº de Serie y Copias CXC"
                  badge={
                    task.is_external_machine
                      ? 'Externa'
                      : task.equipment_sn
                      ? 'OK'
                      : 'Oblig.'
                  }
                  icon={<Gauge size={15} className="text-magenta" />}
                  isOpen={isSectionOpenOnMobile('cxc_meters')}
                  onToggle={() => toggleSectionOnMobile('cxc_meters')}
                >
                  <CxcMetersSection
                    key={`${task.id}-${task.updated_at}`}
                    task={task}
                    currentUser={profile}
                    isDeleted={isDeleted}
                    onChanged={() => load(true)}
                    onFeedback={showTempMessage}
                    equipmentHistoryCount={equipmentSummary?.totalTasks}
                    meterHistory={equipmentSummary?.meterHistory}
                    onOpenEquipmentHistory={(sn) => setHistoryModalSerial(sn)}
                  />
                </MobileCollapsibleSection>
              );
            case 'gallery':
              return (
                <MobileCollapsibleSection
                  title={galleryMeta.title}
                  badge={photoAttachments.length}
                  icon={<Camera size={15} className="text-magenta" />}
                  isOpen={isSectionOpenOnMobile('gallery')}
                  onToggle={() => toggleSectionOnMobile('gallery')}
                >
                  <TaskGallerySection
                    taskId={task.id}
                    title={galleryMeta.title}
                    subtitle={galleryMeta.subtitle}
                    attachments={photoAttachments}
                    currentUser={profile}
                    isDeleted={isDeleted}
                    onChanged={() => load(true)}
                    onFeedback={showTempMessage}
                  />
                </MobileCollapsibleSection>
              );
            case 'technical_notes':
              return (
                <MobileCollapsibleSection
                  title="Notas Técnicas e Incidencias"
                  badge={technicalNotesCount}
                  icon={<ClipboardList size={15} className="text-magenta" />}
                  isOpen={isSectionOpenOnMobile('technical_notes')}
                  onToggle={() => toggleSectionOnMobile('technical_notes')}
                >
                  <TaskTechnicalNotesSection
                    task={task}
                    taskType={taskType}
                    history={history}
                    pendingOfflineNotes={pendingOfflineNotes}
                    isDeleted={isDeleted}
                    canEdit={canEditOperational}
                    onAddNote={handleAddTechnicalNote}
                    onEditNote={handleEditTechnicalNote}
                    onDeleteNote={handleDeleteTechnicalNote}
                  />
                </MobileCollapsibleSection>
              );
            case 'materials':
              if (taskType === 'task' || taskType === 'installation') return null;
              return (
                <MobileCollapsibleSection
                  title={
                    taskType === 'cxc_incident'
                      ? 'Repuestos CXC y Albarán'
                      : 'Materiales / Piezas'
                  }
                  badge={(task.materials_used || []).length}
                  icon={<PackagePlus size={15} className="text-magenta" />}
                  isOpen={isSectionOpenOnMobile('materials')}
                  onToggle={() => toggleSectionOnMobile('materials')}
                >
                  <TaskMaterialsSection
                    task={task}
                    taskType={taskType}
                    currentUser={profile}
                    isDeleted={isDeleted}
                    canEdit={canEditOperational}
                    onChanged={() => load(true)}
                    onFeedback={showTempMessage}
                  />
                </MobileCollapsibleSection>
              );
            case 'comments':
              return (
                <MobileCollapsibleSection
                  title="Chat Interno"
                  badge={comments.length}
                  icon={<MessageSquare size={15} className="text-magenta" />}
                  isOpen={isSectionOpenOnMobile('comments')}
                  onToggle={() => toggleSectionOnMobile('comments')}
                >
                  <TaskCommentsSection
                    taskId={task.id}
                    taskDepartment={resolveDepartment(task.department)}
                    initialComments={comments}
                    currentUser={profile}
                    isDeleted={isDeleted}
                  />
                </MobileCollapsibleSection>
              );
            case 'physical_work_order':
              if (taskType !== 'installation') return null;
              return (
                <MobileCollapsibleSection
                  title="Parte de Trabajo Físico"
                  badge={physicalWorkOrderAttachments.length}
                  icon={<FileText size={15} className="text-magenta" />}
                  isOpen={isSectionOpenOnMobile('physical_work_order')}
                  onToggle={() => toggleSectionOnMobile('physical_work_order')}
                >
                  <PhysicalWorkOrderSection
                    task={task}
                    attachments={physicalWorkOrderAttachments}
                    currentUser={profile}
                    isDeleted={isDeleted}
                    onChanged={() => load(true)}
                    onFeedback={showTempMessage}
                  />
                </MobileCollapsibleSection>
              );
            case 'resolution':
              if (!isResolutionRequiredForClosure(taskType)) return null;
              return (
                <MobileCollapsibleSection
                  title="Resolución"
                  badge={task.resolution?.trim() ? 'Lista' : 'Obligatoria'}
                  icon={<FileCheck2 size={15} className="text-magenta" />}
                  isOpen={isSectionOpenOnMobile('resolution')}
                  onToggle={() => toggleSectionOnMobile('resolution')}
                >
                  <TaskResolutionSection
                    task={task}
                    history={history}
                    draftValue={resolutionDraft}
                    saving={savingResolution}
                    error={resolutionError}
                    isDeleted={isDeleted}
                    canEdit={canEditOperational}
                    isCompleted={normalizeTaskStatus(task.status) === 'completed'}
                    textareaRef={resolutionTextareaRef}
                    onChangeDraft={(val) => {
                      resolutionDirtyRef.current = true;
                      setResolutionDraft(val);
                      if (resolutionError && val.trim()) setResolutionError(null);
                    }}
                    onSave={handleSaveResolution}
                    onDiscard={handleDiscardResolution}
                    onClear={handleClearResolution}
                  />
                </MobileCollapsibleSection>
              );
            case 'closure':
              return (
                <TaskClosureSection
                  task={task}
                  taskType={taskType}
                  isDeleted={isDeleted}
                  closeError={closeError}
                  generatingPdf={Boolean(generatingPdfVariant)}
                  onOpenSignature={() => setShowSignatureModal(true)}
                  onDownloadPdf={() => setShowPdfModal(true)}
                  onCloseTask={handleCloseTask}
                />
              );
            case 'history':
              return (
                <TaskHistorySection
                  history={history}
                  task={task}
                  profiles={cachedProfiles}
                />
              );
          }
        };

        return getTaskSectionOrder(taskType).map((sectionKey) => {
          const content = renderSection(sectionKey);
          if (!content) return null;
          const visibleOnMobile = getMobileTabForSection(sectionKey) === mobileTab;
          return (
            <div
              key={sectionKey}
              id={SECTION_ANCHOR_IDS[sectionKey]}
              className={`scroll-mt-28 sm:scroll-mt-20 ${
                visibleOnMobile ? 'block' : 'hidden sm:block'
              }`}
            >
              {content}
            </div>
          );
        });
      })()}

      {/* Barra inferior contextual fija en móvil (sustituye la tab bar global dentro de la ficha) */}
      {!isDeleted && (
        <div
          className="sm:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-xs border-t border-border shadow-nav px-2.5 pt-2 flex items-center gap-1.5"
          style={{ paddingBottom: 'max(0.625rem, var(--safe-bottom))' }}
        >
          <input
            ref={quickCameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(e) => void handleQuickMobilePhoto(e)}
            className="hidden"
          />

          <button
            type="button"
            disabled={uploadingQuickPhoto}
            onClick={() => quickCameraInputRef.current?.click()}
            aria-label="Hacer foto rápida"
            title="Hacer foto rápida"
            className="px-2.5 py-2.5 rounded-lg border border-border bg-off-white text-magenta text-xs font-bold inline-flex items-center justify-center min-h-[42px] min-w-[42px] disabled:opacity-50"
          >
            {uploadingQuickPhoto ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Camera size={16} />
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowSignatureModal(true)}
            className="px-2.5 py-2.5 rounded-lg border border-border bg-off-white text-navy text-xs font-bold inline-flex items-center gap-1 min-h-[42px]"
          >
            <PenTool size={14} />
            <span>{task.client_signature_url ? 'Firma ✓' : 'Firma'}</span>
          </button>

          <button
            type="button"
            disabled={Boolean(generatingPdfVariant)}
            onClick={() => setShowPdfModal(true)}
            className="px-2.5 py-2.5 rounded-lg border border-navy text-navy bg-white text-xs font-bold inline-flex items-center gap-1 min-h-[42px] disabled:opacity-50"
          >
            <FileDown size={14} />
            <span>PDF</span>
          </button>

          {task.status !== 'completed' ? (
            <button
              type="button"
              onClick={() => void handleCloseTask()}
              className="flex-1 py-2.5 px-3 rounded-lg bg-magenta hover:bg-magenta-dark text-white text-xs font-extrabold uppercase tracking-wide inline-flex items-center justify-center gap-1.5 min-h-[42px]"
            >
              <CheckCircle2 size={15} />
              <span className="truncate">
                {taskType === 'installation'
                  ? 'Finalizar Inst.'
                  : taskType === 'cxc_incident'
                  ? 'Cerrar CXC'
                  : taskType === 'task'
                  ? 'Finalizar'
                  : 'Cerrar Parte'}
              </span>
            </button>
          ) : (
            <div className="flex-1 py-2.5 px-3 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs font-extrabold uppercase tracking-wide inline-flex items-center justify-center gap-1.5 min-h-[42px]">
              <CheckCircle2 size={15} /> Completada
            </div>
          )}
        </div>
      )}

      {showEditModal && (
        <TaskEditModal
          task={task}
          taskType={taskType}
          profile={profile}
          isCoord={isCoord}
          technicians={technicians}
          onClose={() => setShowEditModal(false)}
          onSaved={async (msg) => {
            setShowEditModal(false);
            showTempMessage(msg);
            await load(true);
          }}
        />
      )}

      {showDeleteModal && (
        <TaskDeleteModal
          taskCode={task.code}
          profile={profile}
          deleting={deletingTask}
          onClose={() => setShowDeleteModal(false)}
          onConfirmDelete={handleSoftDelete}
        />
      )}

      {showStatusSheet && (
        <TaskStatusSheet
          currentStatus={task.status}
          onClose={() => setShowStatusSheet(false)}
          onSelectStatus={handleStatusChange}
        />
      )}

      {showSignatureModal && (
        <SignaturePadModal
          isOpen={showSignatureModal}
          initialSignerName={task.signer_name || task.site_contact_name || ''}
          taskCode={task.code}
          customerName={task.customer?.name || undefined}
          summaryText={task.resolution?.trim() || task.problem_desc?.trim() || undefined}
          onClose={() => setShowSignatureModal(false)}
          onSave={handleSaveSignature}
        />
      )}

      {showFinishInstallModal && (
        <FinishInstallationModal
          taskCode={task.code}
          department={task.department}
          submitting={finishingInstall}
          error={finishInstallError}
          onClose={() => {
            if (!finishingInstall) setShowFinishInstallModal(false);
          }}
          onFinishWithoutPhoto={handleFinishInstallationWithoutPhoto}
          onFinishWithPhoto={handleFinishInstallationWithPhoto}
        />
      )}

      {showPdfModal && (
        <PdfExportModal
          taskCode={task.code}
          taskType={taskType}
          photoCount={photoAttachments.length}
          commentCount={comments.length}
          hasCrmDeliveryNote={Boolean(task.crm_delivery_note?.trim())}
          generatingVariant={generatingPdfVariant}
          onClose={() => {
            if (!generatingPdfVariant) setShowPdfModal(false);
          }}
          onSelectVariant={handleDownloadPdf}
        />
      )}

      {showTrackingModal && isTrackableTaskType(taskType) && (
        <ClientTrackingModal
          task={task}
          taskType={taskType}
          onClose={() => setShowTrackingModal(false)}
          onTrackingUpdated={(patch) => {
            setTask((prev) => (prev ? { ...prev, ...patch } : prev));
            useAppCache.getState().invalidateTaskDetail(task.id);
            showTempMessage(
              patch.tracking_enabled
                ? 'Enlace de seguimiento para el cliente actualizado.'
                : 'Enlace de seguimiento desactivado.'
            );
          }}
        />
      )}

      {historyModalSerial && (
        <EquipmentHistoryModal
          serial={historyModalSerial}
          currentTaskId={task.id}
          viewer={profile}
          initialTasks={
            normalizeSerialNumber(historyModalSerial) === currentSerialKey &&
            matchingEquipmentTasks.length > 0
              ? matchingEquipmentTasks
              : undefined
          }
          onClose={() => setHistoryModalSerial(null)}
        />
      )}
    </div>
  );
}
