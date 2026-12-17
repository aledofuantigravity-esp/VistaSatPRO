'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

const PULL_THRESHOLD_PX = 64;
const MAX_PULL_PX = 104;

/**
 * Gesto ligero Pull-to-Refresh para smartphone / PWA instalada.
 * Solo se activa cuando la página está arriba del todo (`scrollY <= 2`)
 * y el movimiento vertical descendente domina claramente sobre el horizontal.
 */
export function usePullToRefresh(onRefresh: () => Promise<void> | void) {
  const [pullDistance, setPullDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const startXRef = useRef<number | null>(null);
  const startYRef = useRef<number | null>(null);
  const pullDistanceRef = useRef(0);
  const refreshingRef = useRef(false);
  const onRefreshRef = useRef(onRefresh);

  useEffect(() => {
    onRefreshRef.current = onRefresh;
  }, [onRefresh]);

  const handleTouchStart = useCallback((e: TouchEvent) => {
    if (refreshingRef.current) return;
    if (typeof window === 'undefined' || window.scrollY > 2) return;
    const touch = e.touches[0];
    if (!touch) return;
    startXRef.current = touch.clientX;
    startYRef.current = touch.clientY;
  }, []);

  const handleTouchMove = useCallback((e: TouchEvent) => {
    if (refreshingRef.current) return;
    if (startYRef.current === null || startXRef.current === null) return;
    if (window.scrollY > 2) {
      startYRef.current = null;
      startXRef.current = null;
      if (pullDistanceRef.current !== 0) {
        pullDistanceRef.current = 0;
        setPullDistance(0);
      }
      return;
    }

    const touch = e.touches[0];
    if (!touch) return;
    const dy = touch.clientY - startYRef.current;
    const dx = touch.clientX - startXRef.current;

    if (dy > 6 && dy > Math.abs(dx) * 1.4) {
      const damped = Math.min(MAX_PULL_PX, Math.round(dy * 0.55));
      pullDistanceRef.current = damped;
      setPullDistance(damped);
    } else if (dy <= 0 && pullDistanceRef.current !== 0) {
      pullDistanceRef.current = 0;
      setPullDistance(0);
    }
  }, []);

  const handleTouchEnd = useCallback(async () => {
    startXRef.current = null;
    startYRef.current = null;

    if (refreshingRef.current) return;
    const currentPull = pullDistanceRef.current;
    pullDistanceRef.current = 0;

    if (currentPull >= PULL_THRESHOLD_PX) {
      refreshingRef.current = true;
      setRefreshing(true);
      setPullDistance(48);
      try {
        await onRefreshRef.current();
      } finally {
        refreshingRef.current = false;
        setRefreshing(false);
        setPullDistance(0);
      }
    } else {
      setPullDistance(0);
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.addEventListener('touchstart', handleTouchStart, { passive: true });
    window.addEventListener('touchmove', handleTouchMove, { passive: true });
    window.addEventListener('touchend', handleTouchEnd, { passive: true });
    window.addEventListener('touchcancel', handleTouchEnd, { passive: true });
    return () => {
      window.removeEventListener('touchstart', handleTouchStart);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleTouchEnd);
      window.removeEventListener('touchcancel', handleTouchEnd);
    };
  }, [handleTouchStart, handleTouchMove, handleTouchEnd]);

  return {
    pullDistance,
    refreshing,
    readyToRelease: pullDistance >= PULL_THRESHOLD_PX,
  };
}
