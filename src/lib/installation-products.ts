import { resolveTaskType, type InstallationProductItem, type Task } from '@/types/database';

/**
 * Normaliza la lista de productos/equipos a instalar conservando el Nº de Serie opcional.
 */
export function normalizeInstallationProductsList(
  items?: readonly InstallationProductItem[] | null
): InstallationProductItem[] {
  if (!Array.isArray(items)) return [];
  return items
    .map((item, idx) => {
      const cleanName = (item?.name || '').trim();
      const cleanSerial = (item?.serial_number || '').trim();
      const cleanId =
        (item?.id || '').trim() || `inst-prod-${Date.now()}-${idx}`;
      return {
        id: cleanId,
        name: cleanName,
        qty: Math.max(1, Math.floor(Number(item?.qty) || 1)),
        ...(cleanSerial ? { serial_number: cleanSerial } : {}),
      };
    })
    .filter((item) => item.name.length > 0);
}

/**
 * Devuelve los productos efectivos de una instalación/montaje.
 * Retrocompatible con partes antiguos que guardaron un equipo en `equipment_ref` / `equipment_sn`
 * sin usar todavía la lista unificada `installation_products`.
 */
export function getEffectiveInstallationProducts(
  task: Pick<
    Task,
    'task_type' | 'installation_products' | 'equipment_ref' | 'equipment_sn'
  >
): InstallationProductItem[] {
  const taskType = resolveTaskType(task);
  const normalized = normalizeInstallationProductsList(task.installation_products);
  if (normalized.length > 0) {
    if (taskType === 'project_incident') {
      return normalized.map(({ id, name, qty }) => ({ id, name, qty }));
    }
    return normalized;
  }

  if (taskType === 'installation' || taskType === 'project_incident') {
    const legacyRef = task.equipment_ref?.trim() || '';
    const legacySn =
      taskType === 'installation' ? task.equipment_sn?.trim() || '' : '';
    if (legacyRef) {
      return [
        {
          id: 'legacy-equipment',
          name: legacyRef,
          qty: 1,
          ...(legacySn ? { serial_number: legacySn } : {}),
        },
      ];
    }
  }

  return [];
}

/**
 * Genera un resumen breve de productos a instalar para tarjetas de listado.
 */
export function formatInstallationProductsSummary(
  products: readonly InstallationProductItem[]
): string {
  const clean = normalizeInstallationProductsList(products);
  if (clean.length === 0) return '';
  const first = clean[0];
  const firstLabel = first.serial_number
    ? `${first.name} (S/N ${first.serial_number})`
    : first.name;
  if (clean.length === 1) {
    return first.qty > 1 ? `${firstLabel} ×${first.qty}` : firstLabel;
  }
  return `${firstLabel} (+${clean.length - 1} más)`;
}
