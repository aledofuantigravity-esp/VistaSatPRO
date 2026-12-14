import { describe, expect, it } from 'vitest';
import {
  classifyTrashCandidates,
  extractStoragePathFromUrlOrPath,
  findOrphanStoragePaths,
  formatBytesEs,
} from '@/lib/storage-monitor';

describe('storage-monitor', () => {
  it('formatea bytes correctamente en formato legible español', () => {
    expect(formatBytesEs(512)).toBe('512 B');
    expect(formatBytesEs(1536)).toBe('1,5 KB');
    expect(formatBytesEs(5 * 1024 * 1024)).toBe('5,0 MB');
    expect(formatBytesEs(1024 * 1024 * 1024)).toBe('1,00 GB');
  });

  it('extrae rutas del bucket tanto desde rutas crudas como desde URLs firmadas', () => {
    expect(extractStoragePathFromUrlOrPath('t-1/foto.jpg')).toBe('t-1/foto.jpg');
    expect(
      extractStoragePathFromUrlOrPath(
        'https://demo.supabase.co/storage/v1/object/sign/task-attachments/t-1/pedido%20final.pdf?token=abc'
      )
    ).toBe('t-1/pedido final.pdf');
    expect(extractStoragePathFromUrlOrPath('data:image/png;base64,AAA')).toBeNull();
  });

  it('clasifica partes en papelera con antigüedad >= 30 días y suma sus adjuntos', () => {
    const nowMs = new Date('2026-12-14T12:00:00.000Z').getTime();
    const candidates = classifyTrashCandidates(
      [
        {
          id: 't-old',
          code: 'VS-2026-0001',
          department: 'tech',
          customer_name: 'Clínica Norte',
          deleted_at: '2026-11-01T10:00:00.000Z', // 43 días
          client_signature_url: 't-old/sig.png',
        },
        {
          id: 't-recent',
          code: 'VS-2026-0002',
          department: 'tech',
          customer_name: 'Hotel Sur',
          deleted_at: '2026-12-01T10:00:00.000Z', // 13 días
          client_signature_url: null,
        },
        {
          id: 't-active',
          code: 'VS-2026-0003',
          department: 'project',
          customer_name: 'Colegio Oeste',
          deleted_at: null,
          client_signature_url: null,
        },
      ],
      [
        { task_id: 't-old', file_size: 2_500_000 },
        { task_id: 't-old', file_size: 500_000 },
        { task_id: 't-recent', file_size: 9_000_000 },
      ],
      nowMs,
      30
    );

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      taskId: 't-old',
      code: 'VS-2026-0001',
      attachmentCount: 2,
      estimatedBytes: 3_000_000,
      hasSignature: true,
    });
    expect(candidates[0].ageDays).toBeGreaterThanOrEqual(40);
  });

  it('detecta archivos huérfanos no referenciados ni en adjuntos ni en firmas', () => {
    const orphans = findOrphanStoragePaths(
      [
        { path: 't-1/foto.webp', size: 100_000 },
        { path: 't-1/signature-123.png', size: 15_000 },
        { path: 't-deleted/suelto.pdf', size: 3_200_000 },
        { path: '/legacy/orphan.jpg', size: 800_000 },
      ],
      ['t-1/foto.webp', 't-1/signature-123.png']
    );

    expect(orphans.map((o) => o.path)).toEqual([
      't-deleted/suelto.pdf',
      'legacy/orphan.jpg',
    ]);
    expect(orphans[0].taskIdFolder).toBe('t-deleted');
    expect(orphans[0].fileName).toBe('suelto.pdf');
  });
});
