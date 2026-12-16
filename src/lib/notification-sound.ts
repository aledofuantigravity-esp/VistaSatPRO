export const NOTIFICATION_SOUND_STORAGE_KEY = 'vistasat_notification_sound_v1';

/**
 * Indica si el usuario ha activado los avisos sonoros discretos en este navegador.
 * Desactivado por defecto para no resultar intrusivo.
 */
export function isNotificationSoundEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(NOTIFICATION_SOUND_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setNotificationSoundEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      NOTIFICATION_SOUND_STORAGE_KEY,
      enabled ? 'true' : 'false'
    );
  } catch {
    // Ignorar en modos privados sin cuota
  }
}

/**
 * Reproduce un tono suave mediante Web Audio API (sin ficheros multimedia externos).
 * Diferencia avisos estándar de alertas urgentes o menciones `@`.
 */
export function playNotificationChime(kind: 'default' | 'urgent' = 'default'): void {
  if (typeof window === 'undefined') return;

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, startOffset: number, duration: number, peakGain: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(peakGain, now + startOffset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    if (kind === 'urgent') {
      playTone(880, 0, 0.14, 0.08);
      playTone(1046.5, 0.16, 0.18, 0.09);
    } else {
      playTone(587.33, 0, 0.12, 0.06);
      playTone(783.99, 0.11, 0.16, 0.06);
    }

    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 600);
  } catch {
    // Algunos navegadores bloquean AudioContext sin interacción previa; ignorar de forma segura
  }
}
