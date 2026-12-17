'use client';

import { RefreshCw } from 'lucide-react';

export function PullToRefreshIndicator({
  pullDistance,
  refreshing,
  readyToRelease,
}: {
  pullDistance: number;
  refreshing: boolean;
  readyToRelease: boolean;
}) {
  if (!refreshing && pullDistance <= 8) return null;

  return (
    <div
      className="sm:hidden flex items-center justify-center overflow-hidden transition-all"
      style={{ height: refreshing ? 40 : Math.min(48, Math.round(pullDistance * 0.65)) }}
      aria-live="polite"
    >
      <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-navy text-white text-[11px] font-bold shadow-card">
        <RefreshCw
          size={12}
          className={refreshing ? 'animate-spin text-magenta' : 'text-magenta'}
        />
        <span>
          {refreshing
            ? 'Actualizando...'
            : readyToRelease
            ? 'Suelta para actualizar'
            : 'Desliza para actualizar'}
        </span>
      </div>
    </div>
  );
}
