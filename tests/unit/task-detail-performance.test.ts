import { describe, expect, it, vi } from 'vitest';
import {
  getCachedSignedUrl,
  setCachedSignedUrl,
} from '@/lib/services/attachments';
import { buildLooseSerialLikePattern } from '@/lib/services/tasks';
import { useAppCache } from '@/store/app-cache';
import type { Task } from '@/types/database';

describe('task detail speed & cache optimizations', () => {
  it('genera patrón SQL tolerante a guiones y espacios para consultas por S/N', () => {
    expect(buildLooseSerialLikePattern('SN9001')).toBe('%S%N%9%0%0%1%');
    expect(buildLooseSerialLikePattern('08000404100')).toBe(
      '%0%8%0%0%0%4%0%4%1%0%0%'
    );
  });

  it('cachea URLs firmadas durante su periodo de validez y expira al vencer TTL', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-13T16:00:00.000Z'));
      setCachedSignedUrl(
        'task-1/photo.jpg',
        'https://example.supabase.co/storage/v1/object/sign/task-attachments/task-1/photo.jpg?token=abc'
      );
      expect(getCachedSignedUrl('task-1/photo.jpg')).toContain('token=abc');

      // Antes de 45 min sigue vigente
      vi.advanceTimersByTime(30 * 60_000);
      expect(getCachedSignedUrl('task-1/photo.jpg')).toContain('token=abc');

      // Después de 45 min expira automáticamente
      vi.advanceTimersByTime(20 * 60_000);
      expect(getCachedSignedUrl('task-1/photo.jpg')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('rastrea tasksHasFullList en app-cache e invalida correctamente tras mutaciones', () => {
    useAppCache.getState().resetAll();
    expect(useAppCache.getState().tasksHasFullList).toBe(false);

    useAppCache
      .getState()
      .setTasks([{ id: 't1' } as Task], 'u1:admin:all', false, true);
    expect(useAppCache.getState().tasksHasFullList).toBe(true);
    expect(useAppCache.getState().tasks).toHaveLength(1);

    useAppCache.getState().invalidateTasks();
    expect(useAppCache.getState().tasksHasFullList).toBe(false);
    expect(useAppCache.getState().tasksLoadedAt).toBeNull();
  });
});
