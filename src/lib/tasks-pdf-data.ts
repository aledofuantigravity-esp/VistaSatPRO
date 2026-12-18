import {
  computeResolutionStatsByType,
  formatRelativeAge,
  getInstallationDatesTag,
  isOpenTask,
  PRIORITY_SORT_ORDER,
  type TaskTypeResolutionStat,
} from '@/lib/dashboard-helpers';
import {
  getEffectiveInstallationScheduledDates,
  getInstallationSortDateKey,
} from '@/lib/installation-dates';
import { resolveDepartment, type AdminDepartmentScope } from '@/lib/departments';
import { getSlaStatus } from '@/lib/sla';
import { getScopedTasksForRole } from '@/lib/task-list-helpers';
import {
  getInstallationVocabulary,
  getTaskTypeLabel,
  getTaskTypeShortLabel,
  getVisibleTaskTypesForScope,
} from '@/lib/task-type-labels';
import {
  normalizeTaskStatus,
  resolveTaskType,
  type Profile,
  type Task,
  type TaskType,
} from '@/types/database';

export type TasksPdfScope = 'technician' | 'admin';

export interface TasksPdfImmediateAlert {
  code: string;
  customerName: string;
  typeLabel: string;
  reason: string;
  isUrgent: boolean;
}

export interface TasksPdfTechLoadRow {
  id: string;
  name: string;
  total: number;
  cxc: number;
  rma: number;
  projectIncidents: number;
  installations: number;
  tasks: number;
  urgentHigh: number;
}

export interface TasksPdfData {
  scope: TasksPdfScope;
  ownerName: string;
  generatedAtIso: string;
  kpis: {
    totalOpen: number;
    pending: number;
    inProgress: number;
    urgentHigh: number;
    slaOverdue: number;
    slaDueToday: number;
    cxcCount: number;
    rmaCount: number;
    projectIncidentsCount: number;
    instScheduledCount: number;
    instUnscheduledCount: number;
    tasksCount: number;
  };
  immediateAlerts: TasksPdfImmediateAlert[];
  sections: {
    cxc: Task[];
    rma: Task[];
    projectIncidents: Task[];
    installationsScheduled: Task[];
    installationsUnscheduled: Task[];
    tasks: Task[];
  };
  techLoad: TasksPdfTechLoadRow[];
  resolutionByType: {
    globalCount: number;
    globalFormatted: string;
    orderedByType: TaskTypeResolutionStat[];
  };
}

function toMs(iso?: string | null): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function compareByPriorityAndOldest(a: Task, b: Task): number {
  const pDiff = PRIORITY_SORT_ORDER[a.priority] - PRIORITY_SORT_ORDER[b.priority];
  if (pDiff !== 0) return pDiff;
  return toMs(a.created_at) - toMs(b.created_at);
}

const CLOSURE_TYPE_ORDER: TaskType[] = [
  'cxc_incident',
  'rma_incident',
  'project_incident',
  'installation',
  'task',
];

/**
 * Construye toda la estructura analítica y operativa para el PDF de partes abiertos
 * desde Mis Tareas (técnico) o Todas las Tareas (administrador/coordinador).
 */
export function buildTasksPdfData(input: {
  tasks: Task[];
  viewer: Pick<Profile, 'id' | 'role' | 'full_name'> & {
    department?: Profile['department'];
  };
  departmentScope?: AdminDepartmentScope;
  now?: Date;
}): TasksPdfData {
  const now = input.now ?? new Date();
  const isCoord =
    input.viewer.role === 'admin' || input.viewer.role === 'coordinator';
  const scope: TasksPdfScope = isCoord ? 'admin' : 'technician';
  const effectiveDeptScope: AdminDepartmentScope =
    input.departmentScope ||
    (input.viewer.role === 'admin' ? 'tech' : resolveDepartment(input.viewer.department));

  // Excluir papelera siempre y acotar por rol (técnico: solo sus partes; admin: todos los usuarios)
  const scopedActive = getScopedTasksForRole(input.tasks, input.viewer).active;
  const openTasks = scopedActive.filter(isOpenTask);

  const cxc: Task[] = [];
  const rma: Task[] = [];
  const projectIncidents: Task[] = [];
  const installationsScheduled: Task[] = [];
  const installationsUnscheduled: Task[] = [];
  const tasksList: Task[] = [];

  let pending = 0;
  let inProgress = 0;
  let urgentHigh = 0;
  let slaOverdue = 0;
  let slaDueToday = 0;

  const immediateAlerts: TasksPdfImmediateAlert[] = [];

  for (const t of openTasks) {
    const st = normalizeTaskStatus(t.status);
    if (st === 'pending') pending += 1;
    else if (st === 'in_progress') inProgress += 1;

    if (t.priority === 'urgent' || t.priority === 'high') {
      urgentHigh += 1;
    }

    const sla = getSlaStatus(t);
    if (sla?.state === 'overdue') slaOverdue += 1;
    else if (sla?.state === 'due_today') slaDueToday += 1;

    const tt = resolveTaskType(t);
    if (tt === 'cxc_incident') cxc.push(t);
    else if (tt === 'rma_incident') rma.push(t);
    else if (tt === 'project_incident') projectIncidents.push(t);
    else if (tt === 'installation') {
      if (getEffectiveInstallationScheduledDates(t).length > 0) {
        installationsScheduled.push(t);
      } else {
        installationsUnscheduled.push(t);
      }
    } else {
      tasksList.push(t);
    }

    const customerName = t.customer?.name || 'Cliente';
    const taskDept = resolveDepartment(t.department);
    const typeLabel = getTaskTypeShortLabel(tt, taskDept);

    if (sla?.state === 'overdue' || sla?.state === 'due_today') {
      immediateAlerts.push({
        code: t.code,
        customerName,
        typeLabel,
        reason: `${sla.label} (${formatRelativeAge(t.created_at, now)})`,
        isUrgent: sla.state === 'overdue' || t.priority === 'urgent',
      });
    } else if (tt === 'installation' && getEffectiveInstallationScheduledDates(t).length > 0) {
      const schedTag = getInstallationDatesTag(t, now);
      if (
        schedTag.isPast ||
        schedTag.label.startsWith('Hoy') ||
        schedTag.label.startsWith('Mañana') ||
        schedTag.label.startsWith('En curso')
      ) {
        const taskVocab = getInstallationVocabulary(taskDept);
        immediateAlerts.push({
          code: t.code,
          customerName,
          typeLabel,
          reason: `${taskVocab.singular} ${
            taskDept === 'project' ? 'acordado' : 'acordada'
          }: ${schedTag.label}`,
          isUrgent: schedTag.isPast || schedTag.label.startsWith('Hoy'),
        });
      }
    }
  }

  cxc.sort(compareByPriorityAndOldest);
  rma.sort(compareByPriorityAndOldest);
  projectIncidents.sort(compareByPriorityAndOldest);
  installationsScheduled.sort((a, b) => {
    const keyDiff = getInstallationSortDateKey(a, now).localeCompare(
      getInstallationSortDateKey(b, now)
    );
    if (keyDiff !== 0) return keyDiff;
    return compareByPriorityAndOldest(a, b);
  });
  installationsUnscheduled.sort(compareByPriorityAndOldest);
  tasksList.sort(compareByPriorityAndOldest);

  immediateAlerts.sort((a, b) => Number(b.isUrgent) - Number(a.isUrgent));

  // Carga abierta por técnico (solo relevante en vista administrador)
  const loadMap = new Map<string, TasksPdfTechLoadRow>();
  if (scope === 'admin') {
    for (const t of openTasks) {
      const techId = t.assigned_to || 'unassigned';
      const techName = t.assignee?.full_name || 'Sin asignar';
      const row = loadMap.get(techId) || {
        id: techId,
        name: techName,
        total: 0,
        cxc: 0,
        rma: 0,
        projectIncidents: 0,
        installations: 0,
        tasks: 0,
        urgentHigh: 0,
      };
      row.total += 1;
      const tt = resolveTaskType(t);
      if (tt === 'cxc_incident') row.cxc += 1;
      else if (tt === 'rma_incident') row.rma += 1;
      else if (tt === 'project_incident') row.projectIncidents += 1;
      else if (tt === 'installation') row.installations += 1;
      else row.tasks += 1;
      if (t.priority === 'urgent' || t.priority === 'high') {
        row.urgentHigh += 1;
      }
      loadMap.set(techId, row);
    }
  }
  const techLoad = Array.from(loadMap.values()).sort((a, b) => {
    if (b.total !== a.total) return b.total - a.total;
    return a.name.localeCompare(b.name, 'es');
  });

  // Tiempos medios de cierre segmentados por tipo (sobre el ámbito completo de partes activos/cerrados del rol)
  const rawStats = computeResolutionStatsByType(scopedActive);
  const visibleTypes = getVisibleTaskTypesForScope(effectiveDeptScope);
  const orderedByType = CLOSURE_TYPE_ORDER.filter((tt) =>
    visibleTypes.includes(tt)
  ).map((tt) => {
    const stat = rawStats.byType.find((item) => item.taskType === tt)!;
    return {
      ...stat,
      label: getTaskTypeLabel(tt, effectiveDeptScope),
    };
  });

  return {
    scope,
    ownerName: input.viewer.full_name,
    generatedAtIso: now.toISOString(),
    kpis: {
      totalOpen: openTasks.length,
      pending,
      inProgress,
      urgentHigh,
      slaOverdue,
      slaDueToday,
      cxcCount: cxc.length,
      rmaCount: rma.length,
      projectIncidentsCount: projectIncidents.length,
      instScheduledCount: installationsScheduled.length,
      instUnscheduledCount: installationsUnscheduled.length,
      tasksCount: tasksList.length,
    },
    immediateAlerts: immediateAlerts.slice(0, 8),
    sections: {
      cxc,
      rma,
      projectIncidents,
      installationsScheduled,
      installationsUnscheduled,
      tasks: tasksList,
    },
    techLoad,
    resolutionByType: {
      globalCount: rawStats.global.count,
      globalFormatted: rawStats.global.formatted,
      orderedByType,
    },
  };
}
