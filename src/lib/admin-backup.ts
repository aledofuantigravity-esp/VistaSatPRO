import {
  listCustomers,
  listEquipments,
  listPartsCatalog,
  listProfiles,
  listTasks,
} from '@/lib/data-service';
import type {
  Customer,
  Equipment,
  PartCatalogItem,
  Profile,
  Task,
} from '@/types/database';

export interface AdminGlobalBackupDatasets {
  tasks: Task[];
  customers: Customer[];
  equipments: Equipment[];
  partsCatalog: PartCatalogItem[];
  profiles: Profile[];
}

export interface AdminGlobalBackupCounts {
  tasks: number;
  activeTasks: number;
  deletedTasks: number;
  customers: number;
  equipments: number;
  partsCatalog: number;
  profiles: number;
}

export interface AdminGlobalBackupPayload {
  app: 'VistaSatPRO';
  schemaVersion: 1;
  exportedAt: string;
  exportedBy: {
    id: string;
    full_name: string;
    email: string;
  };
  counts: AdminGlobalBackupCounts;
  data: AdminGlobalBackupDatasets;
}

export function buildAdminBackupFilename(now: Date = new Date()): string {
  return `VistaSatPRO_backup_${now.toISOString().slice(0, 10)}.json`;
}

/**
 * Construye el payload completo de copia de seguridad global de la aplicación.
 * Restringido exclusivamente al rol `admin`.
 */
export function buildAdminGlobalBackupPayload(
  viewer: Pick<Profile, 'id' | 'full_name' | 'email' | 'role'>,
  datasets: AdminGlobalBackupDatasets,
  now: Date = new Date()
): AdminGlobalBackupPayload {
  if (viewer.role !== 'admin') {
    throw new Error('Solo los administradores pueden generar una copia de seguridad global.');
  }

  const deletedTasks = datasets.tasks.filter((t) => Boolean(t.deleted_at)).length;
  const activeTasks = datasets.tasks.length - deletedTasks;

  return {
    app: 'VistaSatPRO',
    schemaVersion: 1,
    exportedAt: now.toISOString(),
    exportedBy: {
      id: viewer.id,
      full_name: viewer.full_name,
      email: viewer.email,
    },
    counts: {
      tasks: datasets.tasks.length,
      activeTasks,
      deletedTasks,
      customers: datasets.customers.length,
      equipments: datasets.equipments.length,
      partsCatalog: datasets.partsCatalog.length,
      profiles: datasets.profiles.length,
    },
    data: {
      tasks: datasets.tasks,
      customers: datasets.customers,
      equipments: datasets.equipments,
      partsCatalog: datasets.partsCatalog,
      profiles: datasets.profiles,
    },
  };
}

/**
 * Descarga todos los conjuntos clave desde Supabase y devuelve el payload JSON serializado.
 */
export async function buildAdminGlobalBackupJsonString(
  viewer: Profile
): Promise<{
  now: Date;
  counts: AdminGlobalBackupCounts;
  jsonString: string;
}> {
  if (viewer.role !== 'admin') {
    throw new Error('Solo los administradores pueden exportar la copia global.');
  }

  const [tasks, customers, equipmentsRes, partsRes, profiles] = await Promise.all([
    listTasks(viewer, { includeDeleted: true, force: true }),
    listCustomers({ force: true }),
    listEquipments({ force: true }),
    listPartsCatalog({ force: true }),
    listProfiles({ force: true }),
  ]);

  const now = new Date();
  const payload = buildAdminGlobalBackupPayload(
    viewer,
    {
      tasks,
      customers,
      equipments: equipmentsRes.equipments,
      partsCatalog: partsRes.parts,
      profiles,
    },
    now
  );

  return {
    now,
    counts: payload.counts,
    jsonString: JSON.stringify(payload, null, 2),
  };
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Descarga todos los conjuntos clave desde Supabase y genera el archivo JSON de backup en claro.
 */
export async function exportAdminGlobalBackupJson(
  viewer: Profile
): Promise<{ filename: string; counts: AdminGlobalBackupCounts }> {
  const { now, counts, jsonString } = await buildAdminGlobalBackupJsonString(viewer);
  const filename = buildAdminBackupFilename(now);
  const blob = new Blob([jsonString], {
    type: 'application/json;charset=utf-8;',
  });
  triggerBlobDownload(blob, filename);

  return { filename, counts };
}

/**
 * Descarga la copia global cifrada con AES-256-GCM + PBKDF2 en formato `.vistasat.enc`.
 */
export async function exportAdminEncryptedBackup(
  viewer: Profile,
  passphrase: string
): Promise<{ filename: string; counts: AdminGlobalBackupCounts }> {
  const { buildEncryptedBackupFilename, encryptBackupJson } = await import(
    '@/lib/encrypted-backup'
  );
  const { now, counts, jsonString } = await buildAdminGlobalBackupJsonString(viewer);
  const envelope = await encryptBackupJson(jsonString, passphrase, now);
  const filename = buildEncryptedBackupFilename(now);
  const blob = new Blob([JSON.stringify(envelope, null, 2)], {
    type: 'application/octet-stream',
  });
  triggerBlobDownload(blob, filename);

  return { filename, counts };
}
