import { create } from 'zustand';
import type {
  AdminDepartmentScope,
  Attachment,
  Customer,
  Department,
  Equipment,
  PartCatalogItem,
  Profile,
  Task,
  TaskComment,
  TaskHistoryItem,
} from '@/types/database';

const ADMIN_SCOPE_STORAGE_KEY = 'vistasat_admin_dept_scope_v1';

function readStoredAdminScope(): AdminDepartmentScope {
  if (typeof window === 'undefined') return 'all';
  try {
    const val = window.sessionStorage.getItem(ADMIN_SCOPE_STORAGE_KEY);
    if (val === 'tech' || val === 'project' || val === 'all') return val;
  } catch {
    // Silencioso
  }
  return 'all';
}

function persistAdminScope(scope: AdminDepartmentScope) {
  if (typeof window === 'undefined') return;
  try {
    if (scope === 'all') {
      window.sessionStorage.removeItem(ADMIN_SCOPE_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(ADMIN_SCOPE_STORAGE_KEY, scope);
    }
  } catch {
    // Silencioso
  }
}

export interface CustomerTaskSummaryRow {
  customer_id: string;
  status: string;
  department: Department;
}

export interface CachedTaskDetail {
  task: Task;
  history: TaskHistoryItem[];
  attachments: Attachment[];
  comments: TaskComment[];
  loadedAt: number;
}

interface AppCacheState {
  adminDepartmentScope: AdminDepartmentScope;
  setAdminDepartmentScope: (scope: AdminDepartmentScope) => void;

  tasks: Task[];
  tasksIncludeDeleted: boolean;
  tasksHasFullList: boolean;
  tasksViewerKey: string | null;
  tasksLoadedAt: number | null;

  customers: Customer[];
  customersLoadedAt: number | null;

  customerCounts: Record<string, { total: number; active: number }>;
  customerTaskSummaries: CustomerTaskSummaryRow[];
  customerCountsLoadedAt: number | null;

  profiles: Profile[];
  profilesLoadedAt: number | null;

  partsCatalog: PartCatalogItem[];
  partsLoadedAt: number | null;

  equipments: Equipment[];
  equipmentsLoadedAt: number | null;

  taskDetails: Record<string, CachedTaskDetail>;

  setTasks: (
    tasks: Task[],
    viewerKey: string,
    includeDeleted: boolean,
    hasFullList?: boolean
  ) => void;
  patchTaskOptimistic: (taskId: string, patch: Partial<Task>) => void;
  invalidateTasks: () => void;

  setCustomers: (customers: Customer[]) => void;
  invalidateCustomers: () => void;
  setCustomerCounts: (
    counts: Record<string, { total: number; active: number }>,
    summaries?: CustomerTaskSummaryRow[]
  ) => void;

  setProfiles: (profiles: Profile[]) => void;
  upsertProfile: (profile: Profile) => void;
  removeProfile: (profileId: string) => void;

  setPartsCatalog: (parts: PartCatalogItem[]) => void;
  invalidatePartsCatalog: () => void;

  setEquipments: (equipments: Equipment[]) => void;
  invalidateEquipments: () => void;

  setTaskDetail: (
    taskId: string,
    detail: Omit<CachedTaskDetail, 'loadedAt'>
  ) => void;
  invalidateTaskDetail: (taskId: string) => void;

  resetAll: () => void;
}

export const useAppCache = create<AppCacheState>((set) => ({
  adminDepartmentScope: readStoredAdminScope(),
  setAdminDepartmentScope: (scope) => {
    persistAdminScope(scope);
    set({ adminDepartmentScope: scope });
  },

  tasks: [],
  tasksIncludeDeleted: false,
  tasksHasFullList: false,
  tasksViewerKey: null,
  tasksLoadedAt: null,

  customers: [],
  customersLoadedAt: null,

  customerCounts: {},
  customerTaskSummaries: [],
  customerCountsLoadedAt: null,

  profiles: [],
  profilesLoadedAt: null,

  partsCatalog: [],
  partsLoadedAt: null,

  equipments: [],
  equipmentsLoadedAt: null,

  taskDetails: {},

  setTasks: (tasks, viewerKey, includeDeleted, hasFullList = false) =>
    set({
      tasks,
      tasksViewerKey: viewerKey,
      tasksIncludeDeleted: includeDeleted,
      tasksHasFullList: hasFullList,
      tasksLoadedAt: Date.now(),
    }),

  patchTaskOptimistic: (taskId, patch) =>
    set((state) => {
      const nextTasks = state.tasks.map((t) =>
        t.id === taskId ? { ...t, ...patch } : t
      );
      const existingDetail = state.taskDetails[taskId];
      const nextDetails = existingDetail
        ? {
            ...state.taskDetails,
            [taskId]: {
              ...existingDetail,
              task: { ...existingDetail.task, ...patch },
            },
          }
        : state.taskDetails;

      return {
        tasks: nextTasks,
        taskDetails: nextDetails,
      };
    }),

  invalidateTasks: () =>
    set({
      tasksLoadedAt: null,
      tasksHasFullList: false,
      customerCountsLoadedAt: null,
    }),

  setCustomers: (customers) =>
    set({
      customers,
      customersLoadedAt: Date.now(),
    }),

  invalidateCustomers: () =>
    set({
      customersLoadedAt: null,
      customerCountsLoadedAt: null,
    }),

  setCustomerCounts: (counts, summaries) =>
    set((state) => ({
      customerCounts: counts,
      customerTaskSummaries: summaries ?? state.customerTaskSummaries,
      customerCountsLoadedAt: Date.now(),
    })),

  setProfiles: (profiles) =>
    set({
      profiles,
      profilesLoadedAt: Date.now(),
    }),

  upsertProfile: (profile) =>
    set((state) => {
      const exists = state.profiles.some((p) => p.id === profile.id);
      const nextProfiles = exists
        ? state.profiles.map((p) => (p.id === profile.id ? profile : p))
        : [...state.profiles, profile];
      return {
        profiles: nextProfiles,
        profilesLoadedAt: Date.now(),
      };
    }),

  removeProfile: (profileId) =>
    set((state) => ({
      profiles: state.profiles.filter((p) => p.id !== profileId),
      profilesLoadedAt: Date.now(),
    })),

  setPartsCatalog: (parts) =>
    set({
      partsCatalog: parts,
      partsLoadedAt: Date.now(),
    }),

  invalidatePartsCatalog: () =>
    set({
      partsLoadedAt: null,
    }),

  setEquipments: (equipments) =>
    set({
      equipments,
      equipmentsLoadedAt: Date.now(),
    }),

  invalidateEquipments: () =>
    set({
      equipmentsLoadedAt: null,
    }),

  setTaskDetail: (taskId, detail) =>
    set((state) => ({
      taskDetails: {
        ...state.taskDetails,
        [taskId]: {
          ...detail,
          loadedAt: Date.now(),
        },
      },
    })),

  invalidateTaskDetail: (taskId) =>
    set((state) => {
      if (!state.taskDetails[taskId]) return state;
      const next = { ...state.taskDetails };
      delete next[taskId];
      return { taskDetails: next };
    }),

  resetAll: () => {
    persistAdminScope('all');
    set({
      adminDepartmentScope: 'all',
      tasks: [],
      tasksIncludeDeleted: false,
      tasksHasFullList: false,
      tasksViewerKey: null,
      tasksLoadedAt: null,
      customers: [],
      customersLoadedAt: null,
      customerCounts: {},
      customerTaskSummaries: [],
      customerCountsLoadedAt: null,
      profiles: [],
      profilesLoadedAt: null,
      partsCatalog: [],
      partsLoadedAt: null,
      equipments: [],
      equipmentsLoadedAt: null,
      taskDetails: {},
    });
  },
}));
