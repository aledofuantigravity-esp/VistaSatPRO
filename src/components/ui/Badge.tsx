import { resolveDepartment } from '@/lib/departments';
import { getTaskTypeShortLabel } from '@/lib/task-type-labels';
import {
  TASK_PRIORITY_META,
  TASK_STATUS_META,
  TASK_TYPE_META,
  normalizeTaskStatus,
  type AdminDepartmentScope,
  type Department,
  type TaskPriority,
  type TaskStatus,
  type TaskType,
} from '@/types/database';

export function TaskTypeBadge({
  taskType,
  department,
  scope,
}: {
  taskType?: TaskType | null;
  department?: Department | null;
  scope?: AdminDepartmentScope;
}) {
  const resolved: TaskType = taskType ?? 'rma_incident';
  const meta = TASK_TYPE_META[resolved];
  const label = department
    ? getTaskTypeShortLabel(resolved, resolveDepartment(department))
    : scope
    ? getTaskTypeShortLabel(resolved, scope)
    : meta.shortLabel;
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[2px] ring-1 ring-inset ring-current/15 text-[11px] font-semibold uppercase tracking-wide ${meta.bgClass} ${meta.textClass}`}
    >
      <span
        className="w-1.5 h-1.5 rounded-full flex-shrink-0"
        style={{ backgroundColor: meta.borderColor }}
      />
      {label}
    </span>
  );
}

export function StatusBadge({ status }: { status: TaskStatus }) {
  const meta = TASK_STATUS_META[normalizeTaskStatus(status)];
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[2px] ring-1 ring-inset ring-current/15 text-xs font-semibold uppercase tracking-wide ${meta.bgClass} ${meta.textClass}`}
    >
      <span
        className="w-2 h-2 rounded-full flex-shrink-0"
        style={{ backgroundColor: meta.color }}
      />
      {meta.label}
    </span>
  );
}

export function PriorityBadge({ priority }: { priority: TaskPriority }) {
  const meta = TASK_PRIORITY_META[priority];
  const isUrgent = priority === 'urgent';
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[2px] ring-1 ring-inset text-xs font-semibold uppercase tracking-wide ${
        isUrgent
          ? 'bg-magenta text-white ring-magenta/40 badge-urgent'
          : `ring-current/15 ${meta.bgClass} ${meta.textClass}`
      }`}
    >
      <span
        className="w-2 h-2 rounded-full flex-shrink-0"
        style={{ backgroundColor: isUrgent ? '#FFFFFF' : meta.dotColor }}
      />
      {meta.label}
    </span>
  );
}
