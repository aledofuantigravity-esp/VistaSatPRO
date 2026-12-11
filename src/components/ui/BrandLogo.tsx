'use client';

interface BrandLogoProps {
  variant?: 'light' | 'dark' | 'collapsed' | 'login';
  className?: string;
}

/**
 * Marca tipográfica corporativa VistaSatPRO en Poppins con acento magenta (#D50856).
 * En versión oscura (sidebar PC) mantiene Vista y PRO en blanco puro sobre azul marino.
 */
export function BrandLogo({ variant = 'light', className = '' }: BrandLogoProps) {
  if (variant === 'collapsed') {
    return (
      <span
        className={`inline-flex items-center justify-center w-9 h-9 bg-white/10 border border-white/15 text-white rounded-[3px] font-semibold text-xs tracking-tight select-none relative ${className}`}
        aria-label="VistaSatPRO"
      >
        V<span className="text-magenta">S</span>
        <span
          aria-hidden="true"
          className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-magenta"
        />
      </span>
    );
  }

  const textSize = variant === 'login' ? 'text-2xl' : 'text-lg';
  const baseColor = variant === 'dark' ? 'text-white' : 'text-navy';
  const proColor = variant === 'dark' ? 'text-white' : 'text-navy-dark';

  return (
    <span
      className={`inline-flex items-center font-semibold tracking-tight whitespace-nowrap ${textSize} ${baseColor} ${className}`}
    >
      Vista<span className="text-magenta font-bold">Sat</span>
      <span className={proColor}>PRO</span>
    </span>
  );
}
