import { User } from 'lucide-react';

/**
 * Paleta corporativa de Vistalegre para avatares circulares deterministas.
 */
const VISTALEGRE_AVATAR_TONES = [
  'bg-navy text-white',
  'bg-petrol text-white',
  'bg-plum text-white',
  'bg-burgundy text-white',
  'bg-magenta text-white',
] as const;

export type AvatarToneClass = (typeof VISTALEGRE_AVATAR_TONES)[number];

/**
 * Extrae 1 o 2 iniciales en mayúscula de un nombre completo.
 * Ejemplos:
 * - "Felipe García López" -> "FL"
 * - "Ana" -> "AN"
 * - "" / null -> "?"
 */
export function getUserInitials(name?: string | null): string {
  const cleaned = (name ?? '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return '?';
  const parts = cleaned.split(' ').filter(Boolean);
  if (parts.length === 1) {
    const word = parts[0];
    return word.slice(0, 2).toUpperCase();
  }
  const first = parts[0][0] ?? '';
  const last = parts[parts.length - 1][0] ?? '';
  return `${first}${last}`.toUpperCase() || '?';
}

/**
 * Selecciona un color de la paleta Vistalegre de forma determinista según el nombre.
 */
export function getAvatarToneClass(name?: string | null): AvatarToneClass {
  const cleaned = (name ?? '').trim().toLowerCase();
  if (!cleaned) return VISTALEGRE_AVATAR_TONES[0];
  let hash = 0;
  for (let i = 0; i < cleaned.length; i++) {
    hash = (hash * 31 + cleaned.charCodeAt(i)) | 0;
  }
  const index = Math.abs(hash) % VISTALEGRE_AVATAR_TONES.length;
  return VISTALEGRE_AVATAR_TONES[index];
}

interface UserAvatarProps {
  name?: string | null;
  size?: 'xs' | 'sm' | 'md';
  unassigned?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<UserAvatarProps['size']>, string> = {
  xs: 'w-5 h-5 text-[9px]',
  sm: 'w-7 h-7 text-[11px]',
  md: 'w-9 h-9 text-xs',
};

const ICON_SIZES: Record<NonNullable<UserAvatarProps['size']>, number> = {
  xs: 11,
  sm: 14,
  md: 16,
};

/**
 * Avatar circular con iniciales del usuario usando exclusivamente colores de Vistalegre.
 */
export function UserAvatar({
  name,
  size = 'sm',
  unassigned = false,
  className = '',
}: UserAvatarProps) {
  const trimmed = (name ?? '').trim();
  const isUnassigned = unassigned || !trimmed;
  const sizeClass = SIZE_CLASSES[size];

  if (isUnassigned) {
    return (
      <span
        aria-hidden="true"
        className={`inline-flex items-center justify-center rounded-full bg-off-white text-mid-grey border border-border flex-shrink-0 ${sizeClass} ${className}`}
      >
        <User size={ICON_SIZES[size]} />
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      title={trimmed}
      className={`inline-flex items-center justify-center rounded-full font-bold tracking-tight select-none flex-shrink-0 ${sizeClass} ${getAvatarToneClass(
        trimmed
      )} ${className}`}
    >
      {getUserInitials(trimmed)}
    </span>
  );
}
