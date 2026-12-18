'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ConfirmModalProps } from '@/components/ui/ConfirmModal';

const DEFAULT_UNSAVED_MESSAGE =
  'Tienes cambios sin guardar. ¿Seguro que quieres salir y descartarlos?';

/**
 * Protege formularios largos y modales de edición frente a cierres accidentales
 * mediante `beforeunload` y un `ConfirmModal` corporativo en lugar de `window.confirm`.
 */
export function useUnsavedChangesGuard(
  isDirty: boolean,
  message: string = DEFAULT_UNSAVED_MESSAGE
): {
  requestDiscard: (onConfirmExit: () => void) => void;
  discardModalProps: ConfirmModalProps;
} {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const pendingActionRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!isDirty || typeof window === 'undefined') return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [isDirty]);

  const requestDiscard = useCallback(
    (onConfirmExit: () => void) => {
      if (!isDirty) {
        onConfirmExit();
        return;
      }
      pendingActionRef.current = onConfirmExit;
      setConfirmOpen(true);
    },
    [isDirty]
  );

  const handleCancel = useCallback(() => {
    setConfirmOpen(false);
    pendingActionRef.current = null;
  }, []);

  const handleConfirm = useCallback(() => {
    setConfirmOpen(false);
    const action = pendingActionRef.current;
    pendingActionRef.current = null;
    action?.();
  }, []);

  const discardModalProps = useMemo<ConfirmModalProps>(
    () => ({
      open: confirmOpen && isDirty,
      title: 'Cambios sin guardar',
      description: message,
      warningNote: 'Si sales ahora, perderás los datos que todavía no hayas guardado.',
      confirmLabel: 'Salir sin guardar',
      cancelLabel: 'Seguir editando',
      tone: 'accent',
      onCancel: handleCancel,
      onConfirm: handleConfirm,
    }),
    [confirmOpen, isDirty, message, handleCancel, handleConfirm]
  );

  return { requestDiscard, discardModalProps };
}
