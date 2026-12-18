// Tipos de dominio y base de datos para VistaSatPRO

export type UserRole = 'admin' | 'coordinator' | 'technician';

export type Department = 'tech' | 'project';
export type AdminDepartmentScope = 'all' | Department;

export type NotificationLevel = 'all' | 'assigned_or_created' | 'none';

export type NotificationScope = 'all' | 'assigned_or_created' | 'assigned_only' | 'none';

export type NotificationEventKey =
  | 'task_created'
  | 'task_assigned'
  | 'comment_added'
  | 'status_changed'
  | 'priority_changed'
  | 'task_updated'
  | 'sla_alert';

export interface ChannelToggle {
  in_app: boolean;
  push: boolean;
}

export interface NotificationPreferences {
  scope: NotificationScope;
  include_unassigned_new_tasks: boolean;
  include_created_by_me: boolean;
  in_app_enabled: boolean;
  push_enabled: boolean;
  events: Record<NotificationEventKey, ChannelToggle>;
  task_types: Record<TaskType, boolean>;
  min_priority_in_app: TaskPriority;
  min_priority_push: TaskPriority;
  morning_digest?: ChannelToggle;
  push_snoozed_until?: string | null;
  quiet_hours: {
    enabled: boolean;
    start: string;
    end: string;
    allow_urgent_override: boolean;
  };
  allow_user_override: boolean;
}

export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';

export type TaskType =
  | 'installation'
  | 'rma_incident'
  | 'cxc_incident'
  | 'project_incident'
  | 'task';

export type AttachmentKind =
  | 'photo'
  | 'installation_order'
  | 'physical_work_order'
  | 'interest_document';

export type TaskStatus =
  | 'pending'
  | 'in_progress'
  | 'completed'
  | 'cancelled';

export type TaskHistoryEventType =
  | 'created'
  | 'status_changed'
  | 'priority_changed'
  | 'assigned'
  | 'reassigned'
  | 'note_added'
  | 'attachment_added'
  | 'signature_captured'
  | 'pdf_generated'
  | 'field_updated'
  | 'deleted'
  | 'restored';

export type NotificationType =
  | 'task_created'
  | 'task_assigned'
  | 'task_updated'
  | 'status_changed'
  | 'priority_changed'
  | 'comment_added'
  | 'reassigned'
  | 'sla_alert'
  | 'daily_digest'
  | 'consumable_shipped';

export interface MaterialItem {
  id: string;
  name: string;
  ref?: string;
  qty: number;
}

export interface InstallationProductItem {
  id: string;
  name: string;
  qty: number;
  serial_number?: string | null;
}

export type MerchandiseCheckStatus = 'pending' | 'done' | 'not_done';

export interface MerchandiseCheckItem {
  id: string;
  delivery_note: string;
  status: MerchandiseCheckStatus;
  notes?: string | null;
  checked_at?: string | null;
  checked_by?: string | null;
  checked_by_name?: string | null;
}

export interface PartCatalogItem {
  id: string;
  department?: Department;
  name: string;
  ref: string | null;
  category: string | null;
  unit_cost: number | null;
  notes: string | null;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  deleted_at?: string | null;
  deleted_by?: string | null;
  deletion_reason?: string | null;
}

export interface Profile {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  avatar_url: string | null;
  role: UserRole;
  department?: Department | null;
  notification_level: NotificationLevel;
  notification_preferences?: NotificationPreferences | null;
  is_active: boolean;
  is_online?: boolean;
  last_seen_at?: string | null;
  session_revoked_at?: string | null;
  created_at: string;
  updated_at: string;
  deleted_at?: string | null;
  deleted_by?: string | null;
  deletion_reason?: string | null;
}

export type EquipmentStatus = 'active' | 'workshop' | 'retired';
export type EquipmentType = 'cxc' | 'repair';

export const EQUIPMENT_TYPE_META: Record<
  EquipmentType,
  { label: string; shortLabel: string; badgeClass: string }
> = {
  cxc: {
    label: 'Máquina CXC',
    shortLabel: 'CXC',
    badgeClass: 'bg-magenta/10 text-magenta border-magenta/30',
  },
  repair: {
    label: 'Reparación (RMA)',
    shortLabel: 'Reparación',
    badgeClass: 'bg-navy/10 text-navy border-navy/25',
  },
};

export const EQUIPMENT_STATUS_META: Record<
  EquipmentStatus,
  { label: string; badgeClass: string }
> = {
  active: { label: 'Activo', badgeClass: 'bg-success/15 text-success border-success/30' },
  workshop: { label: 'En taller', badgeClass: 'bg-amber-100 text-amber-900 border-amber-300' },
  retired: { label: 'Retirado', badgeClass: 'bg-light-grey/25 text-dark-grey border-border' },
};

export interface Equipment {
  id: string;
  serial_number: string;
  normalized_serial: string;
  model: string;
  customer_id: string | null;
  department: Department;
  equipment_type?: EquipmentType;
  location: string | null;
  notes: string | null;
  status: EquipmentStatus;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  deleted_at?: string | null;
  deleted_by?: string | null;
  deletion_reason?: string | null;
  customer?: Customer | null;
}

export interface EquipmentConsumableShipment {
  id: string;
  equipment_id: string;
  customer_id: string | null;
  customer_name: string | null;
  items: MaterialItem[];
  delivery_note: string | null;
  meter_bw: number | null;
  meter_color: number | null;
  notes: string | null;
  shipped_at: string;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  deleted_at?: string | null;
  deleted_by?: string | null;
  deletion_reason?: string | null;
}

export interface EquipmentTransfer {
  id: string;
  equipment_id: string;
  from_customer_id: string | null;
  from_customer_name: string | null;
  to_customer_id: string | null;
  to_customer_name: string | null;
  from_location: string | null;
  to_location: string | null;
  meter_bw: number | null;
  meter_color: number | null;
  reason: string | null;
  transferred_by: string | null;
  transferred_by_name: string | null;
  transferred_at: string;
}

export interface Customer {
  id: string;
  name: string;
  tax_id: string | null;
  address: string | null;
  city: string | null;
  postal_code: string | null;
  country: string;
  contact_name: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  notes: string | null;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  deleted_at?: string | null;
  deleted_by?: string | null;
  deleted_department?: Department | null;
  deletion_reason?: string | null;
  archived_at?: string | null;
}

export interface Task {
  id: string;
  code: string;
  department?: Department;
  task_type?: TaskType;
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
  assigned_at: string | null;
  resolution_notes: string | null;
  resolution?: string | null;
  resolution_updated_at?: string | null;
  resolution_updated_by?: string | null;
  materials_used: MaterialItem[];
  crm_delivery_note?: string | null;
  installation_products?: InstallationProductItem[];
  client_signature_url: string | null;
  signer_name: string | null;
  pdf_url: string | null;
  completed_at: string | null;
  estimated_duration: number | null;
  due_date?: string | null;
  // Campos específicos por tipo de tarea
  scheduled_date?: string | null;
  scheduled_time?: string | null;
  scheduled_dates?: string[];
  suggested_dates?: string[];
  merchandise_check_done?: boolean | null;
  merchandise_check_notes?: string | null;
  merchandise_checked_at?: string | null;
  merchandise_checked_by?: string | null;
  merchandise_checks?: MerchandiseCheckItem[];
  physical_work_order_attached?: boolean | null;
  meter_bw?: number | null;
  meter_color?: number | null;
  is_external_machine?: boolean;
  // Seguimiento público para cliente (bajo demanda)
  tracking_token?: string | null;
  tracking_enabled?: boolean;
  tracking_created_at?: string | null;
  tracking_created_by?: string | null;
  tracking_expires_at?: string | null;
  tracking_views_count?: number;
  tracking_last_viewed_at?: string | null;
  // Auditoría y borrado lógico
  created_by: string | null;
  created_at: string;
  updated_at: string;
  deleted_at?: string | null;
  deleted_by?: string | null;
  deletion_reason?: string | null;

  // Relaciones expandidas opcionales
  customer?: Customer;
  assignee?: Profile | null;
  creator?: Profile | null;
  deleter?: Profile | null;
  resolution_updater?: Profile | null;
  attachment_count?: number;
}

export interface TaskComment {
  id: string;
  task_id: string;
  author_id: string | null;
  body: string;
  created_at: string;
  author?: Profile;
}

export interface TaskHistoryItem {
  id: string;
  task_id: string;
  actor_id: string | null;
  event_type: TaskHistoryEventType;
  field_name: string | null;
  old_value: string | null;
  new_value: string | null;
  note: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  deleted_at?: string | null;
  deleted_by?: string | null;
  deletion_reason?: string | null;
  actor?: Profile;
}

export interface Attachment {
  id: string;
  task_id: string;
  uploaded_by: string | null;
  storage_path: string;
  public_url: string;
  file_name: string;
  file_size: number | null;
  mime_type: string | null;
  caption: string | null;
  attachment_kind?: AttachmentKind;
  created_at: string;
  deleted_at?: string | null;
  deleted_by?: string | null;
  deletion_reason?: string | null;
}

export interface PushSubscriptionRecord {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  user_agent: string | null;
  device_label: string | null;
  is_active: boolean;
  created_at: string;
  last_used_at: string | null;
}

export interface AppNotification {
  id: string;
  recipient_id: string;
  actor_id: string | null;
  task_id: string | null;
  equipment_id?: string | null;
  type: NotificationType;
  title: string;
  body: string;
  is_read: boolean;
  push_sent: boolean;
  created_at: string;
  read_at: string | null;
  actor?: Profile;
  task?: {
    id?: string;
    code?: string | null;
    department?: Department | null;
    priority?: TaskPriority | null;
    task_type?: TaskType | null;
    status?: TaskStatus | null;
    customer?: { name?: string | null } | null;
  } | null;
  equipment?: {
    id?: string;
    serial_number?: string | null;
    model?: string | null;
    customer?: { name?: string | null } | null;
  } | null;
}

// ─── Etiquetas y Tokens Semánticos en Español ────────────────────────────────

export const TASK_STATUS_META: Record<
  TaskStatus,
  { label: string; color: string; bgClass: string; textClass: string; borderHex: string }
> = {
  pending: {
    label: 'Pendiente',
    color: '#666666',
    bgClass: 'bg-mid-grey/15',
    textClass: 'text-dark-grey',
    borderHex: '#666666',
  },
  in_progress: {
    label: 'En Proceso',
    color: '#004876',
    bgClass: 'bg-petrol/20',
    textClass: 'text-petrol',
    borderHex: '#004876',
  },
  completed: {
    label: 'Completada',
    color: '#1A7A4A',
    bgClass: 'bg-success/15',
    textClass: 'text-success',
    borderHex: '#1A7A4A',
  },
  cancelled: {
    label: 'Cancelada',
    color: '#353740',
    bgClass: 'bg-dark-grey/15',
    textClass: 'text-dark-grey',
    borderHex: '#353740',
  },
};

/**
 * Normaliza cualquier estado (incluidos valores históricos) a uno de los 4 estados vigentes.
 */
export function normalizeTaskStatus(status: string | null | undefined): TaskStatus {
  if (status === 'in_progress' || status === 'en_route' || status === 'on_hold') {
    return 'in_progress';
  }
  if (status === 'completed') return 'completed';
  if (status === 'cancelled') return 'cancelled';
  return 'pending';
}

/**
 * Devuelve la etiqueta legible de cualquier estado de parte o registro histórico.
 */
export function getTaskStatusLabel(status: string | null | undefined): string {
  return TASK_STATUS_META[normalizeTaskStatus(status)].label;
}

export const TASK_PRIORITY_META: Record<
  TaskPriority,
  { label: string; bgClass: string; textClass: string; dotColor: string }
> = {
  low: {
    label: 'Baja',
    bgClass: 'bg-light-grey/20',
    textClass: 'text-mid-grey',
    dotColor: '#9B9B9B',
  },
  medium: {
    label: 'Media',
    bgClass: 'bg-coral/20',
    textClass: 'text-burgundy',
    dotColor: '#EA7267',
  },
  high: {
    label: 'Alta',
    bgClass: 'bg-magenta/15',
    textClass: 'text-magenta',
    dotColor: '#CF095E',
  },
  urgent: {
    label: 'Urgente',
    bgClass: 'bg-danger/15',
    textClass: 'text-danger',
    dotColor: '#D40000',
  },
};

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Administrador',
  coordinator: 'Coordinador SAT',
  technician: 'Técnico de Campo',
};

export const TASK_TYPE_META: Record<
  TaskType,
  {
    label: string;
    shortLabel: string;
    description: string;
    bgClass: string;
    textClass: string;
    borderColor: string;
  }
> = {
  installation: {
    label: 'Instalación',
    shortLabel: 'Instalación',
    description: 'Pedido adjunto, cotejo de mercancía, fecha acordada y parte de instalación.',
    bgClass: 'bg-petrol/15',
    textClass: 'text-petrol',
    borderColor: '#004876',
  },
  rma_incident: {
    label: 'Incidencia RMA',
    shortLabel: 'RMA',
    description: 'Parte de reparación y asistencia técnica SAT estándar.',
    bgClass: 'bg-navy/10',
    textClass: 'text-navy',
    borderColor: '#002169',
  },
  cxc_incident: {
    label: 'Incidencia CXC',
    shortLabel: 'CXC',
    description: 'Contadores B/N y color, piezas a sustituir y nº de serie obligatorio al cerrar.',
    bgClass: 'bg-magenta/15',
    textClass: 'text-magenta',
    borderColor: '#CF095E',
  },
  project_incident: {
    label: 'Incidencia',
    shortLabel: 'Incidencia',
    description: 'Incidencia de mobiliario Project: artículos afectados, fotos, piezas y resolución.',
    bgClass: 'bg-amber-500/15',
    textClass: 'text-amber-800',
    borderColor: '#D97706',
  },
  task: {
    label: 'Tarea',
    shortLabel: 'Tarea',
    description: 'Tarea general con seguimiento de avance hasta su finalización.',
    bgClass: 'bg-plum/15',
    textClass: 'text-plum',
    borderColor: '#5E3654',
  },
};

export function resolveTaskType(task: Pick<Task, 'task_type'> | null | undefined): TaskType {
  return task?.task_type ?? 'rma_incident';
}
