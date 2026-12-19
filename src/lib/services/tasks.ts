import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { captureMonitoringError } from '@/lib/monitoring';
import {
  enqueueOfflineAction,
  loadOfflineSnapshot,
  saveOfflineSnapshot,
} from '@/lib/offline-queue';
import { useAppCache } from '@/store/app-cache';
import {
  matchesAllTokens,
  matchesTaskQuery,
  sanitizePostgrestPattern,
  searchCustomersLocally,
  searchEquipmentsLocally,
  searchPartsLocally,
  searchProfilesLocally,
  sortTasksBySearchRelevance,
  tokenizeSearchQuery,
} from '@/lib/search-helpers';
import {
  deriveLegacyMerchandiseSummary,
  normalizeMerchandiseChecks,
} from '@/lib/merchandise-checks';
import { normalizeDateKeys } from '@/lib/installation-dates';
import { normalizeInstallationProductsList } from '@/lib/installation-products';
import {
  dateAndTimeToMadridIso,
  normalizeOptionalTime,
} from '@/lib/task-dates';
import {
  filterProfilesByDepartmentScope,
  filterTasksByDepartmentScope,
  matchesDepartmentScope,
  resolveDepartment,
} from '@/lib/departments';
import { isEquipmentTrackedTask, normalizeSerialNumber } from '@/lib/equipment-history';
import { isTaskTypeAllowedForDepartment } from '@/lib/task-type-labels';
import {
  describeTaskFieldChanges,
  formatActorDisplayName,
} from '@/lib/task-notification-summary';
import {
  getTaskStatusLabel,
  normalizeTaskStatus,
  resolveTaskType,
  TASK_PRIORITY_META,
  type AdminDepartmentScope,
  type Attachment,
  type AttachmentKind,
  type Customer,
  type Department,
  type Equipment,
  type InstallationProductItem,
  type MaterialItem,
  type MerchandiseCheckItem,
  type PartCatalogItem,
  type Profile,
  type Task,
  type TaskComment,
  type TaskHistoryItem,
  type TaskPriority,
  type TaskStatus,
  type TaskType,
  type UserRole,
} from '@/types/database';
import { listCustomers } from './customers';
import { listEquipments } from './equipments';
import { listPartsCatalog } from './parts';
import { listProfiles } from './profiles';
import { getCachedSignedUrl, resolveTaskMediaSignedUrls } from './attachments';
import { isOnline, triggerPushEndpoint } from './shared';

const TASKS_CACHE_TTL_MS = 30_000;
const TASK_DETAIL_TTL_MS = 5_000;
const STALE_TASK_DETAIL_REVALIDATE_MS = 600_000;

export interface TaskDetailResult {
  task: Task | null;
  history: TaskHistoryItem[];
  attachments: Attachment[];
  comments: TaskComment[];
}

const inFlightTasks = new Map<string, Promise<Task[]>>();
const inFlightTaskDetails = new Map<string, Promise<TaskDetailResult>>();
const inFlightBackgroundDetailRefresh = new Set<string>();

const LIST_TASKS_SELECT =
  '*, customer:customers(id, name, tax_id, address, city, contact_name, contact_phone, contact_email), assignee:profiles!tasks_assigned_to_fkey(id, full_name, phone, email, role, department, avatar_url), creator:profiles!tasks_created_by_fkey(id, full_name, role, department), deleter:profiles!tasks_deleted_by_fkey(id, full_name, role), attachments(id)';

function normalizeInstallationProducts(
  items?: InstallationProductItem[]
): InstallationProductItem[] {
  return normalizeInstallationProductsList(items);
}

function isMissingColumnError(
  error: { code?: string; message?: string } | null,
  columnName: string
): boolean {
  if (!error) return false;
  const msg = (error.message || '').toLowerCase();
  return (
    msg.includes(columnName.toLowerCase()) &&
    (error.code === '42703' ||
      error.code === 'PGRST204' ||
      msg.includes('column') ||
      msg.includes('schema cache'))
  );
}

export interface ListTasksResult {
  tasks: Task[];
  hasMoreClosed: boolean;
}

/**
 * Consulta partes de trabajo visibles para el usuario.
 * Si se pasa `limitClosed`, descarga todos los partes abiertos + hasta `limitClosed`
 * partes cerrados/cancelados para mantener respuestas rápidas en históricos grandes.
 */
export async function listTasks(
  viewer: Profile,
  options?: { includeDeleted?: boolean; limitClosed?: number; force?: boolean }
): Promise<Task[]> {
  const includeDeleted = Boolean(options?.includeDeleted);
  const limitClosed = options?.limitClosed;
  const force = Boolean(options?.force);
  const snapshotKey = `tasks:${viewer.id}:${includeDeleted ? 'all' : 'active'}`;
  const viewerKey = `${viewer.id}:${viewer.role}:${viewer.department ?? 'all'}`;

  if (!isOnline()) {
    const snap = await loadOfflineSnapshot<Task[]>(snapshotKey);
    if (snap?.data) {
      useAppCache.getState().setTasks(snap.data, viewerKey, includeDeleted, true);
      return snap.data;
    }
    const cached = useAppCache.getState().tasks;
    if (cached.length > 0) return cached;
  }

  // Caché fresca en memoria con TTL para evitar descargas repetidas al cambiar de pestaña
  const cache = useAppCache.getState();
  if (
    !force &&
    !limitClosed &&
    cache.tasksLoadedAt !== null &&
    Date.now() - cache.tasksLoadedAt < TASKS_CACHE_TTL_MS &&
    cache.tasksViewerKey === viewerKey &&
    (!includeDeleted || cache.tasksIncludeDeleted)
  ) {
    return includeDeleted ? cache.tasks : cache.tasks.filter((t) => !t.deleted_at);
  }

  const flightKey = `${viewerKey}:${includeDeleted ? 'all' : 'active'}:${limitClosed || 0}`;
  if (!force) {
    const pendingFlight = inFlightTasks.get(flightKey);
    if (pendingFlight) return pendingFlight;
  }

  const run = (async (): Promise<Task[]> => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return [];

    const mapRows = (
      rows: Array<Task & { attachments?: Array<{ id: string }> }> | null
    ): Task[] =>
      (rows || [])
        .map((row) => {
          const { attachments: rawAtts, ...rest } = row;
          return {
            ...rest,
            status: normalizeTaskStatus(rest.status),
            attachment_count: Array.isArray(rawAtts) ? rawAtts.length : 0,
          };
        })
        .filter((t) =>
          viewer.role === 'admin'
            ? true
            : isTaskTypeAllowedForDepartment(resolveTaskType(t), viewer.department)
        );

    let tasks: Task[];

    if (limitClosed && limitClosed > 0 && !includeDeleted) {
      const [openRes, closedRes] = await Promise.all([
        supabase
          .from('tasks')
          .select(LIST_TASKS_SELECT)
          .is('deleted_at', null)
          .not('status', 'in', '("completed","cancelled")')
          .order('created_at', { ascending: false }),
        supabase
          .from('tasks')
          .select(LIST_TASKS_SELECT)
          .is('deleted_at', null)
          .in('status', ['completed', 'cancelled'])
          .order('created_at', { ascending: false })
          .limit(limitClosed),
      ]);

      if (openRes.error || closedRes.error) {
        const err = openRes.error || closedRes.error!;
        captureMonitoringError(err, { scope: 'listTasks.paginated' });
        throw new Error(err.message);
      }

      const combined = [
        ...mapRows(openRes.data as Array<Task & { attachments?: Array<{ id: string }> }>),
        ...mapRows(closedRes.data as Array<Task & { attachments?: Array<{ id: string }> }>),
      ];
      tasks = combined.sort((a, b) => b.created_at.localeCompare(a.created_at));
    } else {
      let query = supabase
        .from('tasks')
        .select(LIST_TASKS_SELECT)
        .order('created_at', { ascending: false });

      if (!includeDeleted) {
        query = query.is('deleted_at', null);
      }

      const { data, error } = await query;
      if (error) {
        captureMonitoringError(error, { scope: 'listTasks' });
        throw new Error(error.message);
      }

      tasks = mapRows(data as Array<Task & { attachments?: Array<{ id: string }> }>);
    }

    useAppCache
      .getState()
      .setTasks(tasks, viewerKey, includeDeleted, !limitClosed && !includeDeleted);
    void saveOfflineSnapshot(snapshotKey, tasks);
    return tasks;
  })().finally(() => {
    if (inFlightTasks.get(flightKey) === run) {
      inFlightTasks.delete(flightKey);
    }
  });

  if (!force) {
    inFlightTasks.set(flightKey, run);
  }
  return run;
}

function buildTaskDetailSignedResult(
  taskData: Task,
  history: TaskHistoryItem[],
  rawAttachments: Attachment[],
  comments: TaskComment[],
  signedMap: Map<string, string>
): TaskDetailResult & { task: Task } {
  const signaturePath =
    taskData.client_signature_url &&
    !taskData.client_signature_url.startsWith('data:') &&
    !taskData.client_signature_url.startsWith('http')
      ? taskData.client_signature_url
      : null;

  const signedAttachments = rawAttachments.map((att) => {
    const url = att.storage_path ? signedMap.get(att.storage_path) : undefined;
    return url ? { ...att, public_url: url } : att;
  });

  const nextTask =
    signaturePath && signedMap.has(signaturePath)
      ? { ...taskData, client_signature_url: signedMap.get(signaturePath)! }
      : taskData;

  return {
    task: nextTask,
    history,
    attachments: signedAttachments,
    comments,
  };
}

export async function getTaskDetail(
  taskId: string,
  options?: {
    force?: boolean;
    deferMediaSigning?: boolean;
    allowStaleWhileRevalidate?: boolean;
    onBackgroundUpdate?: (detail: TaskDetailResult) => void;
  }
): Promise<TaskDetailResult> {
  const force = Boolean(options?.force);
  const detailSnapshotKey = `detail:${taskId}`;

  if (!isOnline()) {
    const snap = await loadOfflineSnapshot<TaskDetailResult>(detailSnapshotKey);
    if (snap?.data) {
      return snap.data;
    }
    const cached = useAppCache.getState().taskDetails[taskId];
    if (cached) {
      return {
        task: cached.task,
        history: cached.history,
        attachments: cached.attachments,
        comments: cached.comments,
      };
    }
  }

  const cachedDetail = useAppCache.getState().taskDetails[taskId];
  if (!force && cachedDetail) {
    const ageMs = Date.now() - cachedDetail.loadedAt;
    const cachedResult: TaskDetailResult = {
      task: cachedDetail.task,
      history: cachedDetail.history,
      attachments: cachedDetail.attachments,
      comments: cachedDetail.comments,
    };

    if (ageMs < TASK_DETAIL_TTL_MS) {
      return cachedResult;
    }

    if (
      options?.allowStaleWhileRevalidate &&
      ageMs < STALE_TASK_DETAIL_REVALIDATE_MS
    ) {
      if (!inFlightBackgroundDetailRefresh.has(taskId)) {
        inFlightBackgroundDetailRefresh.add(taskId);
        void getTaskDetail(taskId, {
          force: true,
          deferMediaSigning: true,
          onBackgroundUpdate: options.onBackgroundUpdate,
        })
          .then((fresh) => {
            if (fresh.task) {
              options.onBackgroundUpdate?.(fresh);
            }
          })
          .catch(() => undefined)
          .finally(() => {
            inFlightBackgroundDetailRefresh.delete(taskId);
          });
      }
      return cachedResult;
    }
  }

  if (!force) {
    const pendingFlight = inFlightTaskDetails.get(taskId);
    if (pendingFlight) return pendingFlight;
  }

  const run = (async (): Promise<TaskDetailResult> => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      return { task: null, history: [], attachments: [], comments: [] };
    }

    const [taskRes, histRes, attRes, commentsRes] = await Promise.all([
      supabase
        .from('tasks')
        .select(
          '*, customer:customers(*), assignee:profiles!tasks_assigned_to_fkey(id, full_name, phone, email, role, avatar_url), creator:profiles!tasks_created_by_fkey(id, full_name, role), deleter:profiles!tasks_deleted_by_fkey(id, full_name, role)'
        )
        .eq('id', taskId)
        .single(),
      supabase
        .from('task_history')
        .select('*, actor:profiles!task_history_actor_id_fkey(id, full_name, role, avatar_url)')
        .eq('task_id', taskId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false }),
      supabase
        .from('attachments')
        .select('*')
        .eq('task_id', taskId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false }),
      supabase
        .from('task_comments')
        .select('*, author:profiles(id, full_name, role, avatar_url)')
        .eq('task_id', taskId)
        .order('created_at', { ascending: true }),
    ]);

    if (taskRes.error) return { task: null, history: [], attachments: [], comments: [] };

    const taskData = taskRes.data as Task;
    taskData.status = normalizeTaskStatus(taskData.status);
    let historyData = (histRes.data || []) as TaskHistoryItem[];
    if (histRes.error) {
      captureMonitoringError(histRes.error, { scope: 'getTaskDetail.history', taskId });
      const fallbackHist = await supabase
        .from('task_history')
        .select('*')
        .eq('task_id', taskId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false });
      if (!fallbackHist.error && fallbackHist.data) {
        historyData = fallbackHist.data as TaskHistoryItem[];
      }
    }
    const rawAttachments = (attRes.data || []) as Attachment[];
    const commentsData = commentsRes.error
      ? []
      : ((commentsRes.data || []) as TaskComment[]);

    const signaturePath =
      taskData.client_signature_url &&
      !taskData.client_signature_url.startsWith('data:') &&
      !taskData.client_signature_url.startsWith('http')
        ? taskData.client_signature_url
        : null;

    const rawPaths = [
      ...rawAttachments
        .map((att) => att.storage_path)
        .filter((p): p is string => Boolean(p)),
      ...(signaturePath ? [signaturePath] : []),
    ];
    const uniquePaths = Array.from(new Set(rawPaths));
    const immediateMap = new Map<string, string>();
    const uncachedPaths: string[] = [];

    for (const path of uniquePaths) {
      const cachedUrl = getCachedSignedUrl(path);
      if (cachedUrl) {
        immediateMap.set(path, cachedUrl);
      } else {
        uncachedPaths.push(path);
      }
    }

    if (uncachedPaths.length === 0) {
      const result = buildTaskDetailSignedResult(
        taskData,
        historyData,
        rawAttachments,
        commentsData,
        immediateMap
      );
      useAppCache.getState().setTaskDetail(taskId, result);
      void saveOfflineSnapshot(detailSnapshotKey, result);
      return result;
    }

    if (options?.deferMediaSigning) {
      const immediateResult = buildTaskDetailSignedResult(
        taskData,
        historyData,
        rawAttachments,
        commentsData,
        immediateMap
      );
      void resolveTaskMediaSignedUrls(uncachedPaths)
        .then((freshMap) => {
          const mergedMap = new Map([...immediateMap, ...freshMap]);
          const signedResult = buildTaskDetailSignedResult(
            taskData,
            historyData,
            rawAttachments,
            commentsData,
            mergedMap
          );
          useAppCache.getState().setTaskDetail(taskId, signedResult);
          void saveOfflineSnapshot(detailSnapshotKey, signedResult);
          options.onBackgroundUpdate?.(signedResult);
        })
        .catch(() => undefined);

      return immediateResult;
    }

    const freshMap = await resolveTaskMediaSignedUrls(uncachedPaths);
    const mergedMap = new Map([...immediateMap, ...freshMap]);
    const result = buildTaskDetailSignedResult(
      taskData,
      historyData,
      rawAttachments,
      commentsData,
      mergedMap
    );

    useAppCache.getState().setTaskDetail(taskId, result);
    void saveOfflineSnapshot(detailSnapshotKey, result);
    return result;
  })().finally(() => {
    if (inFlightTaskDetails.get(taskId) === run) {
      inFlightTaskDetails.delete(taskId);
    }
  });

  if (!force) {
    inFlightTaskDetails.set(taskId, run);
  }
  return run;
}

/**
 * Precarga silenciosa del detalle de un parte (ej. al pasar el ratón por la tarjeta).
 */
export function prefetchTaskDetail(taskId: string): void {
  if (!taskId || !isOnline()) return;
  const cached = useAppCache.getState().taskDetails[taskId];
  if (cached && Date.now() - cached.loadedAt < TASK_DETAIL_TTL_MS) return;
  if (inFlightTaskDetails.has(taskId)) return;
  void getTaskDetail(taskId).catch(() => undefined);
}

export async function createTask(
  input: {
    task_type?: TaskType;
    department?: Department;
    customer_id: string;
    site_contact_name?: string;
    site_contact_phone?: string;
    site_address?: string;
    site_city?: string;
    equipment_ref?: string;
    equipment_sn?: string;
    problem_desc: string;
    priority: TaskPriority;
    assigned_to?: string | null;
    estimated_duration?: number | null;
    due_date?: string | null;
    scheduled_date?: string | null;
    scheduled_time?: string | null;
    scheduled_dates?: string[];
    suggested_dates?: string[];
    merchandise_check_done?: boolean | null;
    merchandise_check_notes?: string | null;
    meter_bw?: number | null;
    meter_color?: number | null;
    is_external_machine?: boolean;
    materials_used?: MaterialItem[];
    crm_delivery_note?: string | null;
    installation_products?: InstallationProductItem[];
  },
  actor: Profile
): Promise<Task> {
  const effectiveType: TaskType = input.task_type || 'rma_incident';
  const effectiveDepartment: Department =
    actor.role === 'admin'
      ? resolveDepartment(input.department)
      : resolveDepartment(actor.department);
  if (!isTaskTypeAllowedForDepartment(effectiveType, effectiveDepartment)) {
    throw new Error(
      effectiveDepartment === 'project'
        ? 'En el departamento Project solo se permiten partes de tipo Montaje, Incidencia o Tarea.'
        : 'El tipo de parte Incidencia de mobiliario es exclusivo del departamento Project.'
    );
  }
  const supabase = getSupabaseBrowserClient();

  const initialAssignedTo =
    actor.role === 'technician' ? actor.id : input.assigned_to?.trim() || null;
  let effectiveAssignedTo: string | null = initialAssignedTo;

  if (!effectiveAssignedTo && supabase) {
    const { data: activeTechs } = await supabase
      .from('profiles')
      .select('id')
      .eq('role', 'technician')
      .eq('department', effectiveDepartment)
      .eq('is_active', true);
    if (activeTechs && activeTechs.length === 1) {
      effectiveAssignedTo = activeTechs[0].id;
    }
  }

  if (supabase && (!effectiveAssignedTo || !effectiveAssignedTo.trim())) {
    throw new Error('Debes asignar la tarea a un técnico activo del departamento.');
  }

  const normalizedProducts =
    effectiveType === 'installation' || effectiveType === 'project_incident'
      ? normalizeInstallationProducts(input.installation_products).map((item) =>
          effectiveType === 'project_incident'
            ? { id: item.id, name: item.name, qty: item.qty }
            : item
        )
      : [];
  const normalizedCrmDeliveryNote =
    effectiveType === 'cxc_incident' || effectiveType === 'project_incident'
      ? input.crm_delivery_note?.trim() || null
      : null;
  const normalizedScheduledDates =
    effectiveType === 'installation' ? normalizeDateKeys(input.scheduled_dates) : [];
  const normalizedSuggestedDates =
    effectiveType === 'installation' && actor.role !== 'technician'
      ? normalizeDateKeys(input.suggested_dates)
      : [];
  const normalizedScheduledTime =
    effectiveType === 'installation'
      ? normalizeOptionalTime(input.scheduled_time)
      : null;
  const effectiveDueDate =
    effectiveType === 'installation' ? null : input.due_date ?? null;
  const derivedScheduledDate =
    effectiveType === 'installation'
      ? normalizedScheduledDates.length > 0
        ? dateAndTimeToMadridIso(normalizedScheduledDates[0], normalizedScheduledTime)
        : input.scheduled_date ?? null
      : input.scheduled_date ?? null;

  const {
    installation_products: _ignoredProducts,
    crm_delivery_note: _ignoredDeliveryNote,
    department: _ignoredDepartment,
    scheduled_dates: _ignoredScheduledDates,
    suggested_dates: _ignoredSuggestedDates,
    scheduled_date: _ignoredScheduledDate,
    scheduled_time: _ignoredScheduledTime,
    due_date: _ignoredDueDate,
    is_external_machine: _ignoredExternalMachine,
    ...restInput
  } = input;
  void _ignoredProducts;
  void _ignoredDeliveryNote;
  void _ignoredDepartment;
  void _ignoredScheduledDates;
  void _ignoredSuggestedDates;
  void _ignoredScheduledDate;
  void _ignoredScheduledTime;
  void _ignoredDueDate;
  void _ignoredExternalMachine;

  const normalizedInput = {
    ...restInput,
    task_type: effectiveType,
    department: effectiveDepartment,
    assigned_to: effectiveAssignedTo,
    due_date: effectiveDueDate,
    scheduled_date: derivedScheduledDate,
    ...(effectiveType === 'installation' && normalizedScheduledTime !== null
      ? { scheduled_time: normalizedScheduledTime }
      : {}),
    ...(effectiveType === 'installation' && normalizedScheduledDates.length > 0
      ? { scheduled_dates: normalizedScheduledDates }
      : {}),
    ...(effectiveType === 'installation' && normalizedSuggestedDates.length > 0
      ? { suggested_dates: normalizedSuggestedDates }
      : {}),
    ...(effectiveType === 'project_incident' ? { equipment_sn: null } : {}),
    ...((effectiveType === 'cxc_incident' || effectiveType === 'project_incident') &&
    normalizedCrmDeliveryNote
      ? { crm_delivery_note: normalizedCrmDeliveryNote }
      : {}),
    ...(effectiveType === 'cxc_incident' && input.is_external_machine === true
      ? { is_external_machine: true }
      : {}),
    ...((effectiveType === 'installation' || effectiveType === 'project_incident') &&
    normalizedProducts.length > 0
      ? { installation_products: normalizedProducts }
      : {}),
  };

  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const { data, error } = await supabase
    .from('tasks')
    .insert({
      ...normalizedInput,
      code: '',
      status: 'pending' as TaskStatus,
      assigned_at: effectiveAssignedTo ? new Date().toISOString() : null,
      created_by: actor.id,
    })
    .select('*, customer:customers(name)')
    .single();

  if (error) {
    if (isMissingColumnError(error, 'installation_products')) {
      throw new Error(
        'Falta ejecutar la migración SQL 0016 (installation_products) en Supabase.'
      );
    }
    if (isMissingColumnError(error, 'crm_delivery_note')) {
      throw new Error(
        'Falta ejecutar la migración SQL 0019 (crm_delivery_note) en Supabase.'
      );
    }
    if (isMissingColumnError(error, 'merchandise_checks')) {
      throw new Error(
        'Falta ejecutar la migración SQL 0021 (merchandise_checks) en Supabase.'
      );
    }
    if (isMissingColumnError(error, 'department')) {
      throw new Error(
        'Falta ejecutar la migración SQL 0024 (departamentos Tech / Project) en Supabase.'
      );
    }
    if (
      isMissingColumnError(error, 'scheduled_dates') ||
      isMissingColumnError(error, 'suggested_dates')
    ) {
      throw new Error(
        'Falta ejecutar la migración SQL 0026 (fechas múltiples en instalaciones) en Supabase.'
      );
    }
    if (isMissingColumnError(error, 'scheduled_time')) {
      throw new Error(
        'Falta ejecutar la migración SQL 0030 (hora opcional en instalaciones y montajes) en Supabase.'
      );
    }
    if (isMissingColumnError(error, 'is_external_machine')) {
      throw new Error(
        'Falta ejecutar la migración SQL 0032 (máquina externa en CXC) en Supabase.'
      );
    }
    captureMonitoringError(error, { scope: 'createTask' });
    throw new Error(error.message);
  }

  const created = data as Task;
  useAppCache.getState().invalidateTasks();

  triggerPushEndpoint({
    taskId: created.id,
    actorId: actor.id,
    type: created.assigned_to ? 'task_assigned' : 'task_created',
    title: created.assigned_to
      ? `Nueva tarea asignada: ${created.code}`
      : `Nueva tarea disponible: ${created.code}`,
    body: `${formatActorDisplayName(actor)} · ${created.customer?.name || 'Cliente'} — ${
      input.equipment_ref ||
      input.problem_desc.slice(0, 60) ||
      (effectiveType === 'installation' ? 'Nueva instalación' : 'Nuevo parte')
    }`,
    isNewTask: true,
  });

  return created;
}

export async function updateTaskStatus(
  taskId: string,
  newStatus: TaskStatus,
  actor: Profile
): Promise<{ offlineQueued?: boolean }> {
  const nowIso = new Date().toISOString();

  if (!isOnline()) {
    await enqueueOfflineAction({
      taskId,
      actorId: actor.id,
      actionType: 'status_change',
      payload: { status: newStatus },
    });
    useAppCache.getState().patchTaskOptimistic(taskId, {
      status: newStatus,
      ...(newStatus === 'completed' ? { completed_at: nowIso } : {}),
    });
    return { offlineQueued: true };
  }

  const supabase = getSupabaseBrowserClient();

  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const patch: Record<string, unknown> = { status: newStatus };
  if (newStatus === 'completed') patch.completed_at = nowIso;

  const { data, error } = await supabase
    .from('tasks')
    .update(patch)
    .eq('id', taskId)
    .select('code')
    .single();
  if (error) throw new Error(error.message);

  useAppCache.getState().invalidateTaskDetail(taskId);
  useAppCache.getState().invalidateTasks();

  triggerPushEndpoint({
    taskId,
    actorId: actor.id,
    type: 'status_changed',
    title: `Estado actualizado en ${data.code}`,
    body: `${formatActorDisplayName(actor)} cambió el estado a "${getTaskStatusLabel(newStatus)}".`,
  });

  return {};
}

export async function addTaskNote(
  taskId: string,
  note: string,
  actor: Profile
): Promise<{ offlineQueued?: boolean }> {
  const cleanNote = note.trim();
  if (!cleanNote) return {};

  if (!isOnline()) {
    await enqueueOfflineAction({
      taskId,
      actorId: actor.id,
      actionType: 'add_note',
      payload: { note: cleanNote },
    });
    return { offlineQueued: true };
  }

  const supabase = getSupabaseBrowserClient();

  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const { error: histError } = await supabase.from('task_history').insert({
    task_id: taskId,
    actor_id: actor.id,
    event_type: 'note_added',
    field_name: 'technical_notes',
    note: cleanNote,
  });
  if (histError) {
    captureMonitoringError(histError, { scope: 'addTaskNote', taskId });
    throw new Error(histError.message);
  }

  const { data: taskRow } = await supabase
    .from('tasks')
    .select('code')
    .eq('id', taskId)
    .single();

  useAppCache.getState().invalidateTaskDetail(taskId);
  useAppCache.getState().invalidateTasks();

  triggerPushEndpoint({
    taskId,
    actorId: actor.id,
    type: 'comment_added',
    title: `Nueva nota técnica en ${taskRow?.code || 'parte'}`,
    body: `${formatActorDisplayName(actor)}: "${cleanNote.slice(0, 90)}"`,
  });

  return {};
}

export async function updateTaskNote(
  taskId: string,
  noteId: string,
  newNote: string,
  actor: { id: string; full_name?: string; role?: UserRole | null }
): Promise<TaskHistoryItem> {
  const trimmed = newNote.trim();
  if (!trimmed) {
    throw new Error('La nota técnica no puede estar vacía.');
  }

  if (!isOnline()) {
    throw new Error('Se requiere conexión para editar una nota técnica guardada.');
  }

  const supabase = getSupabaseBrowserClient();

  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const { data: existing, error: fetchError } = await supabase
    .from('task_history')
    .select('id, note, metadata')
    .eq('id', noteId)
    .eq('task_id', taskId)
    .eq('event_type', 'note_added')
    .maybeSingle();

  if (fetchError) {
    captureMonitoringError(fetchError, { scope: 'updateTaskNote:fetch', taskId, noteId });
    throw new Error(fetchError.message);
  }
  if (!existing) {
    throw new Error('No se encontró la nota técnica especificada.');
  }

  const prevNote = (existing as { note?: string | null }).note?.trim() || '';
  const prevMetadata =
    existing.metadata && typeof existing.metadata === 'object'
      ? (existing.metadata as Record<string, unknown>)
      : {};
  const nextMetadata = {
    ...prevMetadata,
    edited_at: new Date().toISOString(),
    edited_by: actor.id,
    edited_by_name: actor.full_name || null,
  };

  const { data, error } = await supabase
    .from('task_history')
    .update({ note: trimmed, metadata: nextMetadata })
    .eq('id', noteId)
    .eq('task_id', taskId)
    .eq('event_type', 'note_added')
    .select('*, actor:profiles!task_history_actor_id_fkey(id, full_name, role)')
    .maybeSingle();

  if (error) {
    captureMonitoringError(error, { scope: 'updateTaskNote', taskId, noteId });
    throw new Error(error.message);
  }
  if (!data) {
    throw new Error(
      'No se pudo actualizar la nota. Verifica tus permisos o ejecuta la migración SQL 0018_edit_delete_technical_notes.sql en Supabase.'
    );
  }

  await supabase.from('task_history').insert({
    task_id: taskId,
    actor_id: actor.id,
    event_type: 'field_updated',
    field_name: 'technical_notes',
    old_value: prevNote || null,
    new_value: trimmed,
    note: prevNote
      ? `Nota técnica modificada: "${prevNote.slice(0, 120)}" → "${trimmed.slice(0, 120)}"`
      : `Nota técnica modificada: "${trimmed.slice(0, 160)}"`,
  });

  const { data: taskRow } = await supabase
    .from('tasks')
    .select('code')
    .eq('id', taskId)
    .maybeSingle();

  useAppCache.getState().invalidateTaskDetail(taskId);
  useAppCache.getState().invalidateTasks();

  triggerPushEndpoint({
    taskId,
    actorId: actor.id,
    type: 'task_updated',
    title: `Nota técnica modificada en ${taskRow?.code || 'parte'}`,
    body: `${formatActorDisplayName(actor)} editó una nota técnica: "${trimmed.slice(0, 90)}"`,
  });

  return data as TaskHistoryItem;
}

export async function deleteTaskNote(
  taskId: string,
  noteId: string,
  actorOrId: string | { id: string; full_name?: string; role?: UserRole | null }
): Promise<void> {
  if (!isOnline()) {
    throw new Error('Se requiere conexión para eliminar una nota técnica guardada.');
  }

  const supabase = getSupabaseBrowserClient();

  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const resolvedActorObj =
    typeof actorOrId === 'string'
      ? useAppCache.getState().profiles.find((p) => p.id === actorOrId) || {
          id: actorOrId,
          full_name: undefined,
          role: undefined,
        }
      : actorOrId;
  const actorId = resolvedActorObj.id;

  const { data: existing } = await supabase
    .from('task_history')
    .select('id, note')
    .eq('id', noteId)
    .eq('task_id', taskId)
    .eq('event_type', 'note_added')
    .maybeSingle();

  const prevNote = (existing as { note?: string | null } | null)?.note?.trim() || null;

  const { data, error } = await supabase
    .from('task_history')
    .update({
      deleted_at: new Date().toISOString(),
      deleted_by: actorId,
    })
    .eq('id', noteId)
    .eq('task_id', taskId)
    .eq('event_type', 'note_added')
    .select('id');

  if (error) {
    captureMonitoringError(error, { scope: 'deleteTaskNote', taskId, noteId });
    throw new Error(error.message);
  }
  if (!data || data.length === 0) {
    throw new Error(
      'No se pudo eliminar la nota. Verifica tus permisos o ejecuta la migración SQL 0018_edit_delete_technical_notes.sql en Supabase.'
    );
  }

  await supabase.from('task_history').insert({
    task_id: taskId,
    actor_id: actorId,
    event_type: 'field_updated',
    field_name: 'technical_notes',
    old_value: prevNote,
    new_value: null,
    note: prevNote
      ? `Nota técnica eliminada: "${prevNote.slice(0, 160)}"`
      : 'Nota técnica eliminada',
  });

  const { data: taskRow } = await supabase
    .from('tasks')
    .select('code')
    .eq('id', taskId)
    .maybeSingle();

  useAppCache.getState().invalidateTaskDetail(taskId);
  useAppCache.getState().invalidateTasks();

  triggerPushEndpoint({
    taskId,
    actorId,
    type: 'task_updated',
    title: `Nota técnica eliminada en ${taskRow?.code || 'parte'}`,
    body: `${formatActorDisplayName(resolvedActorObj)} eliminó una nota técnica.`,
  });
}

export async function updateTaskFields(
  taskId: string,
  patch: Partial<{
    task_type: TaskType;
    department: Department;
    customer_id: string;
    site_contact_name: string | null;
    site_contact_phone: string | null;
    site_address: string | null;
    site_city: string | null;
    equipment_ref: string | null;
    equipment_sn: string | null;
    problem_desc: string;
    priority: TaskPriority;
    status: TaskStatus;
    assigned_to: string | null;
    estimated_duration: number | null;
    due_date: string | null;
    scheduled_date: string | null;
    scheduled_time: string | null;
    scheduled_dates: string[];
    suggested_dates: string[];
    merchandise_check_done: boolean | null;
    merchandise_check_notes: string | null;
    merchandise_checked_at: string | null;
    merchandise_checked_by: string | null;
    merchandise_checks: MerchandiseCheckItem[];
    physical_work_order_attached: boolean | null;
    meter_bw: number | null;
    meter_color: number | null;
    is_external_machine: boolean;
    materials_used: MaterialItem[];
    crm_delivery_note: string | null;
    installation_products: InstallationProductItem[];
    client_signature_url: string | null;
    signer_name: string | null;
    resolution_notes: string | null;
    resolution: string | null;
  }>,
  actor: Profile,
  options?: {
    materialsAuditNote?: string;
    merchandiseAuditNote?: string;
    previousResolution?: string | null;
    previousResolutionNotes?: string | null;
    previousDepartment?: Department;
    silent?: boolean;
  }
): Promise<{ offlineQueued?: boolean }> {
  if (
    patch.assigned_to !== undefined &&
    (!patch.assigned_to || !String(patch.assigned_to).trim())
  ) {
    throw new Error('Toda tarea debe permanecer asignada a un técnico activo.');
  }

  let normalizedPatch =
    patch.resolution !== undefined
      ? { ...patch, resolution: patch.resolution?.trim() || null }
      : patch;
  if (patch.crm_delivery_note !== undefined) {
    normalizedPatch = {
      ...normalizedPatch,
      crm_delivery_note: patch.crm_delivery_note?.trim() || null,
    };
  }
  if (normalizedPatch.installation_products !== undefined) {
    normalizedPatch = {
      ...normalizedPatch,
      installation_products: normalizeInstallationProducts(
        normalizedPatch.installation_products
      ),
    };
  }
  if (patch.scheduled_time !== undefined) {
    normalizedPatch = {
      ...normalizedPatch,
      scheduled_time: normalizeOptionalTime(patch.scheduled_time),
    };
  }
  if (normalizedPatch.scheduled_dates !== undefined) {
    const cleanScheduled = normalizeDateKeys(normalizedPatch.scheduled_dates);
    normalizedPatch = {
      ...normalizedPatch,
      scheduled_dates: cleanScheduled,
      scheduled_date:
        cleanScheduled.length > 0
          ? dateAndTimeToMadridIso(cleanScheduled[0], normalizedPatch.scheduled_time)
          : null,
    };
  }
  if (normalizedPatch.suggested_dates !== undefined) {
    if (actor.role === 'technician') {
      throw new Error(
        'Solo un coordinador o administrador puede modificar las fechas sugeridas.'
      );
    }
    normalizedPatch = {
      ...normalizedPatch,
      suggested_dates: normalizeDateKeys(normalizedPatch.suggested_dates),
    };
  }
  if (normalizedPatch.merchandise_checks !== undefined) {
    const cleanChecks = normalizeMerchandiseChecks(normalizedPatch.merchandise_checks);
    const summary = deriveLegacyMerchandiseSummary(cleanChecks);
    normalizedPatch = {
      ...normalizedPatch,
      merchandise_checks: cleanChecks,
      merchandise_check_done: summary.done,
      merchandise_check_notes: summary.notes,
      merchandise_checked_at: summary.checkedAt,
      merchandise_checked_by: summary.checkedAt ? actor.id : null,
    };
  }

  // Soporte offline para resolución, actualización de materiales, productos de instalación o lecturas CXC
  if (!isOnline()) {
    const keys = Object.keys(normalizedPatch);
    const onlyResolution = keys.length === 1 && keys[0] === 'resolution';
    const onlyMaterials = keys.length === 1 && keys[0] === 'materials_used';
    const onlyInstallationProducts =
      keys.length === 1 && keys[0] === 'installation_products';
    const isCxcUpdate = keys.every((k) =>
      [
        'equipment_sn',
        'meter_bw',
        'meter_color',
        'crm_delivery_note',
        'is_external_machine',
      ].includes(k)
    );

    if (onlyResolution) {
      await enqueueOfflineAction({
        taskId,
        actorId: actor.id,
        actionType: 'update_resolution',
        payload: { resolution: normalizedPatch.resolution ?? null },
      });
      useAppCache.getState().patchTaskOptimistic(taskId, {
        resolution: normalizedPatch.resolution ?? null,
        resolution_updated_at: new Date().toISOString(),
        resolution_updated_by: actor.id,
      });
      return { offlineQueued: true };
    }

    if (onlyMaterials && normalizedPatch.materials_used) {
      await enqueueOfflineAction({
        taskId,
        actorId: actor.id,
        actionType: 'update_materials',
        payload: { materials: normalizedPatch.materials_used },
      });
      useAppCache.getState().patchTaskOptimistic(taskId, {
        materials_used: normalizedPatch.materials_used,
      });
      return { offlineQueued: true };
    }

    if (onlyInstallationProducts && normalizedPatch.installation_products) {
      await enqueueOfflineAction({
        taskId,
        actorId: actor.id,
        actionType: 'update_installation_products',
        payload: { installationProducts: normalizedPatch.installation_products },
      });
      useAppCache.getState().patchTaskOptimistic(taskId, {
        installation_products: normalizedPatch.installation_products,
      });
      return { offlineQueued: true };
    }

    if (isCxcUpdate) {
      await enqueueOfflineAction({
        taskId,
        actorId: actor.id,
        actionType: 'update_cxc',
        payload: {
          cxc: {
            equipment_sn: normalizedPatch.equipment_sn,
            meter_bw: normalizedPatch.meter_bw,
            meter_color: normalizedPatch.meter_color,
            crm_delivery_note: normalizedPatch.crm_delivery_note,
            is_external_machine: normalizedPatch.is_external_machine,
          },
        },
      });
      useAppCache.getState().patchTaskOptimistic(taskId, normalizedPatch);
      return { offlineQueued: true };
    }

    throw new Error('Esta modificación requiere conexión a Internet.');
  }

  const supabase = getSupabaseBrowserClient();

  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const { data, error } = await supabase
    .from('tasks')
    .update(normalizedPatch)
    .eq('id', taskId)
    .select('code, department')
    .single();

  if (error || !data) {
    if (isMissingColumnError(error, 'installation_products')) {
      throw new Error(
        'Falta ejecutar la migración SQL 0016 (installation_products) en Supabase.'
      );
    }
    if (isMissingColumnError(error, 'crm_delivery_note')) {
      throw new Error(
        'Falta ejecutar la migración SQL 0019 (crm_delivery_note) en Supabase.'
      );
    }
    if (isMissingColumnError(error, 'merchandise_checks')) {
      throw new Error(
        'Falta ejecutar la migración SQL 0021 (merchandise_checks) en Supabase.'
      );
    }
    if (isMissingColumnError(error, 'department')) {
      throw new Error(
        'Falta ejecutar la migración SQL 0024 (departamentos Tech / Project) en Supabase.'
      );
    }
    if (
      isMissingColumnError(error, 'scheduled_dates') ||
      isMissingColumnError(error, 'suggested_dates')
    ) {
      throw new Error(
        'Falta ejecutar la migración SQL 0026 (fechas múltiples en instalaciones) en Supabase.'
      );
    }
    if (isMissingColumnError(error, 'scheduled_time')) {
      throw new Error(
        'Falta ejecutar la migración SQL 0030 (hora opcional en instalaciones y montajes) en Supabase.'
      );
    }
    if (isMissingColumnError(error, 'is_external_machine')) {
      throw new Error(
        'Falta ejecutar la migración SQL 0032 (máquina externa en CXC) en Supabase.'
      );
    }
    if (error?.message?.includes('El tipo de tarea del parte no puede modificarse')) {
      throw new Error(
        'Ejecuta primero la migración SQL 0047_allow_task_type_edit.sql en Supabase para permitir cambiar el tipo de parte.'
      );
    }
    captureMonitoringError(error, { scope: 'updateTaskFields', taskId });
    throw new Error(error?.message || 'Error actualizando el parte');
  }

  if (patch.materials_used) {
    await supabase.from('task_history').insert({
      task_id: taskId,
      actor_id: actor.id,
      event_type: 'field_updated',
      field_name: 'materials_used',
      note:
        options?.materialsAuditNote ||
        `Materiales actualizados (${patch.materials_used.length} ítem/s)`,
    });
  }

  if (normalizedPatch.resolution === null) {
    const prevRes = options?.previousResolution?.trim() || null;
    await supabase.from('task_history').insert({
      task_id: taskId,
      actor_id: actor.id,
      event_type: 'field_updated',
      field_name: 'resolution',
      old_value: prevRes,
      new_value: null,
      note: prevRes
        ? `Resolución eliminada (anterior: "${prevRes.slice(0, 140)}")`
        : 'Resolución eliminada',
    });
  }

  if (normalizedPatch.resolution_notes !== undefined) {
    const prevLegacy = options?.previousResolutionNotes?.trim() || null;
    const nextLegacy = normalizedPatch.resolution_notes?.trim() || null;
    await supabase.from('task_history').insert({
      task_id: taskId,
      actor_id: actor.id,
      event_type: 'field_updated',
      field_name: 'technical_notes',
      old_value: prevLegacy,
      new_value: nextLegacy,
      note: nextLegacy
        ? prevLegacy
          ? `Nota técnica modificada: "${prevLegacy.slice(0, 120)}" → "${nextLegacy.slice(0, 120)}"`
          : `Nota técnica modificada: "${nextLegacy.slice(0, 160)}"`
        : prevLegacy
        ? `Nota técnica eliminada: "${prevLegacy.slice(0, 160)}"`
        : 'Nota técnica eliminada',
    });
  }

  if (normalizedPatch.crm_delivery_note !== undefined) {
    await supabase.from('task_history').insert({
      task_id: taskId,
      actor_id: actor.id,
      event_type: 'field_updated',
      field_name: 'crm_delivery_note',
      new_value: normalizedPatch.crm_delivery_note,
      note: normalizedPatch.crm_delivery_note
        ? `Nº de albarán CRM actualizado: ${normalizedPatch.crm_delivery_note}`
        : 'Nº de albarán CRM eliminado',
    });
  }

  if (normalizedPatch.installation_products !== undefined) {
    const totalUnits = normalizedPatch.installation_products.reduce(
      (sum, p) => sum + Math.max(1, Number(p.qty) || 1),
      0
    );
    const serialCount = normalizedPatch.installation_products.filter((p) =>
      Boolean(p.serial_number?.trim())
    ).length;
    await supabase.from('task_history').insert({
      task_id: taskId,
      actor_id: actor.id,
      event_type: 'field_updated',
      field_name: 'installation_products',
      note: `Productos a instalar actualizados (${normalizedPatch.installation_products.length} producto/s · ${totalUnits} ud.${
        serialCount > 0 ? ` · ${serialCount} con S/N` : ''
      })`,
    });
  }

  if (normalizedPatch.merchandise_checks !== undefined) {
    const deliveryNotes = normalizedPatch.merchandise_checks
      .map((c) => c.delivery_note)
      .filter(Boolean);
    await supabase.from('task_history').insert({
      task_id: taskId,
      actor_id: actor.id,
      event_type: 'field_updated',
      field_name: 'merchandise_checks',
      new_value: deliveryNotes.join(', ') || null,
      note:
        options?.merchandiseAuditNote ||
        `Cotejos de mercancía actualizados (${normalizedPatch.merchandise_checks.length} registro/s)`,
    });
  }

  useAppCache.getState().invalidateTaskDetail(taskId);
  useAppCache.getState().invalidateTasks();

  if (!options?.silent) {
    const changeInfo = describeTaskFieldChanges(
      normalizedPatch as Record<string, unknown>,
      {
        previousDepartment: options?.previousDepartment,
        department: resolveDepartment(
          (data as { department?: Department | null }).department
        ),
      }
    );
    const actorLabel = formatActorDisplayName(actor);

    triggerPushEndpoint({
      taskId,
      actorId: actor.id,
      type: changeInfo.eventType,
      title: `Parte ${data.code} actualizado`,
      body: `${actorLabel} modificó en ${data.code}: ${changeInfo.summary}.`,
      previousDepartment:
        patch.department !== undefined ? options?.previousDepartment : undefined,
    });
  }

  return {};
}

/**
 * Actualización en lote de técnico asignado o prioridad sobre múltiples partes seleccionados.
 */
export async function bulkUpdateTasks(
  taskIds: string[],
  patch: { assigned_to?: string | null; priority?: TaskPriority },
  actor: Profile
): Promise<number> {
  if (taskIds.length === 0) return 0;
  if (
    patch.assigned_to !== undefined &&
    (!patch.assigned_to || !String(patch.assigned_to).trim())
  ) {
    throw new Error('Toda tarea debe permanecer asignada a un técnico activo.');
  }
  const supabase = getSupabaseBrowserClient();

  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const updatePayload: Record<string, unknown> = { ...patch };
  if (patch.assigned_to !== undefined) {
    updatePayload.assigned_at = patch.assigned_to ? new Date().toISOString() : null;
  }

  const { data, error } = await supabase
    .from('tasks')
    .update(updatePayload)
    .in('id', taskIds)
    .is('deleted_at', null)
    .select('id, code');

  if (error) {
    captureMonitoringError(error, { scope: 'bulkUpdateTasks' });
    throw new Error(error.message);
  }

  const updatedRows = (data || []) as Array<{ id: string; code: string }>;
  useAppCache.getState().invalidateTasks();
  for (const row of updatedRows) {
    useAppCache.getState().invalidateTaskDetail(row.id);
    triggerPushEndpoint({
      taskId: row.id,
      actorId: actor.id,
      type:
        patch.assigned_to !== undefined
          ? 'reassigned'
          : patch.priority !== undefined
          ? 'priority_changed'
          : 'task_updated',
      title: `Parte ${row.code} actualizado`,
      body:
        patch.priority !== undefined
          ? `${formatActorDisplayName(actor)} cambió la prioridad a ${TASK_PRIORITY_META[patch.priority].label}.`
          : `${formatActorDisplayName(actor)} actualizó la asignación en lote.`,
    });
  }

  return updatedRows.length;
}

export async function softDeleteTask(
  taskId: string,
  reason: string | undefined,
  actor: Profile
): Promise<void> {
  const cleanReason = reason?.trim() || null;
  const supabase = getSupabaseBrowserClient();

  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const { data, error } = await supabase
    .from('tasks')
    .update({
      deleted_at: new Date().toISOString(),
      deleted_by: actor.id,
      deletion_reason: cleanReason,
    })
    .eq('id', taskId)
    .select('code')
    .single();
  if (error) throw new Error(error.message);

  useAppCache.getState().invalidateTaskDetail(taskId);
  useAppCache.getState().invalidateTasks();

  triggerPushEndpoint({
    taskId,
    actorId: actor.id,
    type: 'task_updated',
    title: `Parte eliminado: ${data.code}`,
    body: `${formatActorDisplayName(actor)} movió el parte a la papelera${
      cleanReason ? ` (${cleanReason})` : ''
    }.`,
  });
}

export async function restoreTask(
  taskId: string,
  actor: Profile
): Promise<void> {
  const supabase = getSupabaseBrowserClient();

  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const { data, error } = await supabase
    .from('tasks')
    .update({
      deleted_at: null,
      deleted_by: null,
      deletion_reason: null,
    })
    .eq('id', taskId)
    .select('code')
    .single();
  if (error) throw new Error(error.message);

  useAppCache.getState().invalidateTaskDetail(taskId);
  useAppCache.getState().invalidateTasks();

  triggerPushEndpoint({
    taskId,
    actorId: actor.id,
    type: 'task_updated',
    title: `Parte restaurado: ${data.code}`,
    body: `${formatActorDisplayName(actor)} ha recuperado el parte desde la papelera.`,
  });
}

// ─── COMENTARIOS / CHAT INTERNO DEL PARTE ────────────────────────────────────

export async function listTaskComments(taskId: string): Promise<TaskComment[]> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('task_comments')
    .select('*, author:profiles(*)')
    .eq('task_id', taskId)
    .order('created_at', { ascending: true });

  if (error) return [];
  return (data || []) as TaskComment[];
}

export async function addTaskComment(
  taskId: string,
  body: string,
  actor: Profile,
  mentionedUserIds?: string[]
): Promise<TaskComment & { offlineQueued?: boolean }> {
  const cleanBody = body.trim();
  if (!cleanBody) throw new Error('Escribe un mensaje antes de enviarlo.');

  if (!isOnline()) {
    await enqueueOfflineAction({
      taskId,
      actorId: actor.id,
      actionType: 'add_comment',
      payload: { commentBody: cleanBody },
    });
    return {
      id: `offline-comm-${Date.now()}`,
      task_id: taskId,
      author_id: actor.id,
      body: `${cleanBody} (Pendiente de enviar sin red)`,
      created_at: new Date().toISOString(),
      author: actor,
      offlineQueued: true,
    };
  }

  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error('Servicio de base de datos no disponible.');
  }

  const { data, error } = await supabase
    .from('task_comments')
    .insert({
      task_id: taskId,
      author_id: actor.id,
      body: cleanBody,
    })
    .select('*, author:profiles(*)')
    .single();

  if (error) {
    captureMonitoringError(error, { scope: 'addTaskComment', taskId });
    throw new Error(error.message);
  }

  const { data: taskRow } = await supabase
    .from('tasks')
    .select('code')
    .eq('id', taskId)
    .single();

  triggerPushEndpoint({
    taskId,
    actorId: actor.id,
    type: 'comment_added',
    title: `Nuevo mensaje en ${taskRow?.code || 'parte'}`,
    body: `${formatActorDisplayName(actor)}: "${cleanBody.slice(0, 90)}"`,
    ...(mentionedUserIds && mentionedUserIds.length > 0 ? { mentionedUserIds } : {}),
  });

  return data as TaskComment;
}

// ─── BÚSQUEDA GLOBAL ─────────────────────────────────────────────────────────

export interface GlobalSearchNoteHit {
  id: string;
  task_id: string;
  task_code: string;
  customer_name: string;
  source: 'note' | 'comment';
  author_name: string;
  text: string;
  created_at: string;
}

export interface GlobalSearchAttachmentHit {
  id: string;
  task_id: string;
  task_code: string;
  customer_name: string;
  file_name: string;
  caption: string | null;
  attachment_kind: AttachmentKind;
  created_at: string;
}

export interface GlobalSearchResults {
  tasks: Task[];
  equipments: Equipment[];
  customers: Customer[];
  parts: PartCatalogItem[];
  notes: GlobalSearchNoteHit[];
  attachments: GlobalSearchAttachmentHit[];
  profiles: Profile[];
}

export const EMPTY_GLOBAL_SEARCH_RESULTS: GlobalSearchResults = {
  tasks: [],
  equipments: [],
  customers: [],
  parts: [],
  notes: [],
  attachments: [],
  profiles: [],
};

function canViewerSeeTaskInGlobalSearch(
  task: Task,
  viewer: Pick<Profile, 'id' | 'role' | 'department'>,
  effectiveScope: AdminDepartmentScope,
  includeDeleted: boolean
): boolean {
  if (!includeDeleted && task.deleted_at) return false;
  if (viewer.role === 'technician') {
    const canSeeAsTech =
      task.assigned_to === viewer.id || task.created_by === viewer.id;
    if (!canSeeAsTech) return false;
  }
  const typeAllowed =
    viewer.role === 'admin'
      ? effectiveScope !== 'project' ||
        isTaskTypeAllowedForDepartment(resolveTaskType(task), 'project')
      : isTaskTypeAllowedForDepartment(resolveTaskType(task), viewer.department);
  return typeAllowed;
}

function searchDatasetsLocally(params: {
  cleanQuery: string;
  viewer: Pick<Profile, 'id' | 'role' | 'department'>;
  effectiveScope: AdminDepartmentScope;
  includeDeleted: boolean;
  allTasks: readonly Task[];
  allEquipments: readonly Equipment[];
  allCustomers: readonly Customer[];
  allParts: readonly PartCatalogItem[];
  allProfiles: readonly Profile[];
}): Pick<GlobalSearchResults, 'tasks' | 'equipments' | 'customers' | 'parts' | 'profiles'> {
  const {
    cleanQuery,
    viewer,
    effectiveScope,
    includeDeleted,
    allTasks,
    allEquipments,
    allCustomers,
    allParts,
    allProfiles,
  } = params;

  const isCoord = viewer.role === 'admin' || viewer.role === 'coordinator';
  const canSeeEquipments =
    viewer.role === 'admin'
      ? effectiveScope !== 'project'
      : resolveDepartment(viewer.department) === 'tech';

  const scopedTasks = filterTasksByDepartmentScope([...allTasks], effectiveScope).filter(
    (t) =>
      canViewerSeeTaskInGlobalSearch(t, viewer, effectiveScope, includeDeleted) &&
      matchesTaskQuery(t, cleanQuery)
  );
  const tasks = sortTasksBySearchRelevance(scopedTasks, cleanQuery).slice(0, 10);

  const equipments = canSeeEquipments
    ? searchEquipmentsLocally(allEquipments, cleanQuery, 8).map((m) => m.equipment)
    : [];

  const customers = searchCustomersLocally(allCustomers, cleanQuery, 8);

  const parts = searchPartsLocally(
    allParts.filter((p) => matchesDepartmentScope(p.department, effectiveScope)),
    cleanQuery,
    8
  );

  const profiles = isCoord
    ? searchProfilesLocally(
        filterProfilesByDepartmentScope([...allProfiles], effectiveScope, {
          includeAdmins: viewer.role === 'admin' && effectiveScope === 'all',
        }),
        cleanQuery,
        6
      )
    : [];

  return { tasks, equipments, customers, parts, profiles };
}

/**
 * Ejecuta una búsqueda instantánea síncrona sobre la caché local en memoria
 * (inmune a tildes, multipalabra y variaciones de Nº de Serie) para responder
 * sin parpadeos mientras se refrescan notas/chat/documentos desde Supabase.
 */
export function globalSearchLocalCache(
  query: string,
  viewer: Profile,
  options?: { includeDeleted?: boolean; departmentScope?: AdminDepartmentScope }
): GlobalSearchResults {
  const clean = query.trim();
  if (clean.length < 2) {
    return EMPTY_GLOBAL_SEARCH_RESULTS;
  }

  const includeDeleted = Boolean(options?.includeDeleted);
  const effectiveScope: AdminDepartmentScope =
    viewer.role === 'admin'
      ? options?.departmentScope || 'all'
      : resolveDepartment(viewer.department);

  const cache = useAppCache.getState();
  const localHits = searchDatasetsLocally({
    cleanQuery: clean,
    viewer,
    effectiveScope,
    includeDeleted,
    allTasks: cache.tasks,
    allEquipments: cache.equipments,
    allCustomers: cache.customers,
    allParts: cache.partsCatalog,
    allProfiles: cache.profiles,
  });

  return {
    ...localHits,
    notes: [],
    attachments: [],
  };
}

interface JoinedTaskMeta {
  id: string;
  code: string;
  deleted_at?: string | null;
  department?: Department | null;
  assigned_to?: string | null;
  created_by?: string | null;
  customer?: { name?: string | null } | Array<{ name?: string | null }> | null;
}

function extractJoinedCustomerName(taskMeta?: JoinedTaskMeta | JoinedTaskMeta[] | null): string {
  const t = Array.isArray(taskMeta) ? taskMeta[0] : taskMeta;
  if (!t?.customer) return 'Cliente';
  const cust = Array.isArray(t.customer) ? t.customer[0] : t.customer;
  return cust?.name || 'Cliente';
}

function extractJoinedPersonName(
  person?:
    | { full_name?: string | null; role?: UserRole | null }
    | Array<{ full_name?: string | null; role?: UserRole | null }>
    | null
): string {
  const p = Array.isArray(person) ? person[0] : person;
  return p?.full_name ? formatActorDisplayName(p) : 'Usuario';
}

function buildDualAccentIlikeOr(columns: string[], rawToken: string, normToken: string): string {
  const rawPat = `%${rawToken}%`;
  const normPat = `%${normToken}%`;
  const clauses: string[] = [];
  for (const col of columns) {
    clauses.push(`${col}.ilike.${rawPat}`);
    if (normPat !== rawPat) {
      clauses.push(`${col}.ilike.${normPat}`);
    }
  }
  return clauses.join(',');
}

export async function globalSearch(
  query: string,
  viewer: Profile,
  options?: { includeDeleted?: boolean; departmentScope?: AdminDepartmentScope }
): Promise<GlobalSearchResults> {
  const clean = query.trim();
  if (clean.length < 2) {
    return EMPTY_GLOBAL_SEARCH_RESULTS;
  }

  const includeDeleted = Boolean(options?.includeDeleted);
  const effectiveScope: AdminDepartmentScope =
    viewer.role === 'admin'
      ? options?.departmentScope || 'all'
      : resolveDepartment(viewer.department);
  const isCoord = viewer.role === 'admin' || viewer.role === 'coordinator';
  const canSeeEquipments =
    viewer.role === 'admin'
      ? effectiveScope !== 'project'
      : resolveDepartment(viewer.department) === 'tech';

  const cache = useAppCache.getState();
  const supabase = getSupabaseBrowserClient();

  const normTokens = tokenizeSearchQuery(clean);
  const longestNormToken =
    [...normTokens].sort((a, b) => b.length - a.length)[0] || '';
  const rawWords = sanitizePostgrestPattern(clean)
    .split(' ')
    .filter((w) => w.length >= 2);
  const longestRawToken =
    [...rawWords].sort((a, b) => b.length - a.length)[0] ||
    sanitizePostgrestPattern(clean);
  const normToken = sanitizePostgrestPattern(longestNormToken) || longestRawToken;
  const rawToken = longestRawToken || normToken;

  const canQuerySecondary = Boolean(
    supabase && isOnline() && rawToken && rawToken.length >= 2
  );

  // Cargar conjuntos completos (usando caché TTL rápida) + notas/chat/adjuntos en paralelo
  const [
    allTasks,
    equipmentsRes,
    allCustomers,
    partsRes,
    allProfiles,
    notesRes,
    commentsRes,
    attachmentsRes,
  ] = await Promise.all([
    listTasks(viewer, { includeDeleted }).catch(() => cache.tasks),
    canSeeEquipments
      ? listEquipments().catch(() => ({ equipments: cache.equipments }))
      : Promise.resolve({ equipments: [] as Equipment[] }),
    listCustomers().catch(() => cache.customers),
    listPartsCatalog().catch(() => ({ parts: cache.partsCatalog })),
    isCoord
      ? listProfiles().catch(() => cache.profiles)
      : Promise.resolve([] as Profile[]),
    canQuerySecondary && supabase
      ? Promise.resolve(
          supabase
            .from('task_history')
            .select(
              'id, task_id, note, created_at, actor:profiles!task_history_actor_id_fkey(full_name, role), task:tasks!inner(id, code, deleted_at, department, assigned_to, created_by, customer:customers(name))'
            )
            .eq('event_type', 'note_added')
            .is('deleted_at', null)
            .or(buildDualAccentIlikeOr(['note'], rawToken, normToken))
            .order('created_at', { ascending: false })
            .limit(20)
        ).catch(() => ({ data: null, error: null }))
      : Promise.resolve({ data: null, error: null }),
    canQuerySecondary && supabase
      ? Promise.resolve(
          supabase
            .from('task_comments')
            .select(
              'id, task_id, body, created_at, author:profiles(full_name, role), task:tasks!inner(id, code, deleted_at, department, assigned_to, created_by, customer:customers(name))'
            )
            .or(buildDualAccentIlikeOr(['body'], rawToken, normToken))
            .order('created_at', { ascending: false })
            .limit(20)
        ).catch(() => ({ data: null, error: null }))
      : Promise.resolve({ data: null, error: null }),
    canQuerySecondary && supabase
      ? Promise.resolve(
          supabase
            .from('attachments')
            .select(
              'id, task_id, file_name, caption, attachment_kind, created_at, task:tasks!inner(id, code, deleted_at, department, assigned_to, created_by, customer:customers(name))'
            )
            .is('deleted_at', null)
            .or(buildDualAccentIlikeOr(['file_name', 'caption'], rawToken, normToken))
            .order('created_at', { ascending: false })
            .limit(20)
        ).catch(() => ({ data: null, error: null }))
      : Promise.resolve({ data: null, error: null }),
  ]);

  const localHits = searchDatasetsLocally({
    cleanQuery: clean,
    viewer,
    effectiveScope,
    includeDeleted,
    allTasks,
    allEquipments: equipmentsRes.equipments || [],
    allCustomers,
    allParts: partsRes.parts || [],
    allProfiles,
  });

  const isJoinedTaskVisible = (taskMeta: JoinedTaskMeta | null | undefined): boolean => {
    if (!taskMeta) return false;
    if (!includeDeleted && taskMeta.deleted_at) return false;
    if (!matchesDepartmentScope(taskMeta.department, effectiveScope)) return false;
    if (viewer.role === 'technician') {
      return (
        taskMeta.assigned_to === viewer.id || taskMeta.created_by === viewer.id
      );
    }
    return true;
  };

  const rawNotes = (notesRes.data || []) as Array<{
    id: string;
    task_id: string;
    note: string | null;
    created_at: string;
    actor?:
      | { full_name?: string | null; role?: UserRole | null }
      | Array<{ full_name?: string | null; role?: UserRole | null }>
      | null;
    task?: JoinedTaskMeta | JoinedTaskMeta[] | null;
  }>;

  const rawComments = (commentsRes.data || []) as Array<{
    id: string;
    task_id: string;
    body: string;
    created_at: string;
    author?:
      | { full_name?: string | null; role?: UserRole | null }
      | Array<{ full_name?: string | null; role?: UserRole | null }>
      | null;
    task?: JoinedTaskMeta | JoinedTaskMeta[] | null;
  }>;

  const combinedNotes: GlobalSearchNoteHit[] = [];
  for (const row of rawNotes) {
    const taskMeta = Array.isArray(row.task) ? row.task[0] : row.task;
    if (!isJoinedTaskVisible(taskMeta)) continue;
    const text = (row.note || '').trim();
    if (!text || !matchesAllTokens(text, clean)) continue;
    combinedNotes.push({
      id: row.id,
      task_id: row.task_id,
      task_code: taskMeta!.code,
      customer_name: extractJoinedCustomerName(taskMeta),
      source: 'note',
      author_name: extractJoinedPersonName(row.actor),
      text,
      created_at: row.created_at,
    });
  }

  for (const row of rawComments) {
    const taskMeta = Array.isArray(row.task) ? row.task[0] : row.task;
    if (!isJoinedTaskVisible(taskMeta)) continue;
    const text = (row.body || '').trim();
    if (!text || !matchesAllTokens(text, clean)) continue;
    combinedNotes.push({
      id: row.id,
      task_id: row.task_id,
      task_code: taskMeta!.code,
      customer_name: extractJoinedCustomerName(taskMeta),
      source: 'comment',
      author_name: extractJoinedPersonName(row.author),
      text,
      created_at: row.created_at,
    });
  }

  combinedNotes.sort((a, b) => b.created_at.localeCompare(a.created_at));

  const rawAttachments = (attachmentsRes.data || []) as Array<{
    id: string;
    task_id: string;
    file_name: string;
    caption: string | null;
    attachment_kind: AttachmentKind;
    created_at: string;
    task?: JoinedTaskMeta | JoinedTaskMeta[] | null;
  }>;

  const attachments: GlobalSearchAttachmentHit[] = [];
  for (const row of rawAttachments) {
    const taskMeta = Array.isArray(row.task) ? row.task[0] : row.task;
    if (!isJoinedTaskVisible(taskMeta)) continue;
    if (!matchesAllTokens([row.file_name, row.caption].filter(Boolean).join(' '), clean)) {
      continue;
    }
    attachments.push({
      id: row.id,
      task_id: row.task_id,
      task_code: taskMeta!.code,
      customer_name: extractJoinedCustomerName(taskMeta),
      file_name: row.file_name,
      caption: row.caption,
      attachment_kind: row.attachment_kind || 'photo',
      created_at: row.created_at,
    });
  }

  return {
    ...localHits,
    notes: combinedNotes.slice(0, 8),
    attachments: attachments.slice(0, 8),
  };
}

/**
 * Obtiene todos los partes activos (no eliminados) asociados a un mismo Nº de Serie
 * normalizado, respetando el departamento del usuario y con respaldo offline.
 */
const SERIAL_LIST_CACHE_TTL_MS = 120_000;

export function buildLooseSerialLikePattern(normalizedTarget: string): string {
  return `%${normalizedTarget.split('').join('%')}%`;
}

export async function listTasksBySerialNumber(
  serial: string,
  viewer: Pick<Profile, 'id' | 'role' | 'department'>
): Promise<Task[]> {
  const targetKey = normalizeSerialNumber(serial);
  if (targetKey.length < 3) return [];

  const filterLocal = (source: readonly Task[]) =>
    filterTasksByDepartmentScope(
      source.filter(
        (t) =>
          isEquipmentTrackedTask(t) && normalizeSerialNumber(t.equipment_sn) === targetKey
      ),
      viewer.role === 'admin' ? 'all' : resolveDepartment(viewer.department)
    ).sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));

  const cache = useAppCache.getState();
  if (
    cache.tasksLoadedAt !== null &&
    cache.tasksHasFullList &&
    Date.now() - cache.tasksLoadedAt < SERIAL_LIST_CACHE_TTL_MS
  ) {
    return filterLocal(cache.tasks);
  }

  const supabase = getSupabaseBrowserClient();
  if (!supabase || !isOnline()) {
    return filterLocal(cache.tasks);
  }

  try {
    let query = supabase
      .from('tasks')
      .select(
        'id, code, task_type, department, customer_id, equipment_ref, equipment_sn, problem_desc, resolution, resolution_notes, priority, status, assigned_to, materials_used, meter_bw, meter_color, is_external_machine, created_at, updated_at, completed_at, deleted_at, customer:customers(id, name, city), assignee:profiles!tasks_assigned_to_fkey(id, full_name)'
      )
      .is('deleted_at', null)
      .in('task_type', ['cxc_incident', 'rma_incident'])
      .ilike('equipment_sn', buildLooseSerialLikePattern(targetKey))
      .order('created_at', { ascending: false });

    if (viewer.role !== 'admin') {
      query = query.eq('department', resolveDepartment(viewer.department));
    }

    const { data, error } = await query;
    if (error) {
      return filterLocal(useAppCache.getState().tasks);
    }

    const raw = (data || []) as unknown as Task[];
    return raw.filter(
      (t) =>
        isEquipmentTrackedTask(t) && normalizeSerialNumber(t.equipment_sn) === targetKey
    );
  } catch {
    return filterLocal(useAppCache.getState().tasks);
  }
}
