'use client';

import { useEffect, useState } from 'react';
import { ArrowUp } from 'lucide-react';

/**
 * Botón flotante discreto exclusivo de Smartphone para volver al inicio en listas largas
 * tras bajar más de 520 px.
 */
export function BackToTopButton() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onScroll = () => {
      const next = window.scrollY > 520;
      setVisible((prev) => (prev !== next ? next : prev));
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  if (!visible) return null;

  return (
    <button
      type="button"
      onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
      aria-label="Volver arriba"
      className="lg:hidden fixed right-3.5 z-30 inline-flex items-center gap-1 px-3 py-2 rounded-full bg-navy/92 text-white border border-white/20 shadow-elevated text-[11px] font-bold backdrop-blur-xs transition-transform active:scale-95"
      style={{ bottom: 'calc(var(--tab-bar-height) + 12px)' }}
    >
      <ArrowUp size={13} className="text-magenta" />
      <span>Arriba</span>
    </button>
  );
}
