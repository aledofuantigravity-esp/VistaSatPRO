import type { ReactNode } from 'react';

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  compact?: boolean;
  className?: string;
}

/**
 * Estado vacío corporativo reutilizable con estética limpia Vistalegre.
 */
export function EmptyState({
  icon,
  title,
  description,
  action,
  compact = false,
  className = '',
}: EmptyStateProps) {
  return (
    <div
      className={`${
        compact
          ? 'bg-off-white/60 rounded-md border border-border/70 p-5'
          : 'bg-white rounded-md shadow-card border border-border/60 p-6 sm:p-8'
      } text-center ${className}`}
    >
      <div className="w-11 h-11 rounded-full bg-off-white border border-border/80 text-navy inline-flex items-center justify-center mx-auto mb-2.5">
        {icon}
      </div>
      <p className="text-sm font-bold text-charcoal">{title}</p>
      {description && (
        <p className="text-xs text-mid-grey mt-1 max-w-md mx-auto leading-relaxed">
          {description}
        </p>
      )}
      {action && <div className="mt-3.5 flex justify-center">{action}</div>}
    </div>
  );
}
