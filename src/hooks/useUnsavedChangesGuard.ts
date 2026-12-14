'use client';

import { useCallback, useEffect } from 'react';

const DEFAULT_UNSAVED_MESSAGE =
  'Tienes cambios sin guardar. ¿Seguro que quieres salir y descartarlos?';

/**
 * Protege formularios largos y modales de edición frente a cierres accidentales
 * mediante `beforeunload` y confirmación explícita al cancelar o salir.
 */
export function useUnsavedChangesGuard(
  isDirty: boolean,
  message: string = DEFAULT_UNSAVED_MESSAGE
): { confirmDiscard: () => boolean } {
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

  const confirmDiscard = useCallback(() => {
    if (!isDirty || typeof window === 'undefined') return true;
    return window.confirm(message);
  }, [isDirty, message]);

  return { confirmDiscard };
}
