import { describe, expect, it } from 'vitest';
import {
  extractActiveMentionQuery,
  extractMentionedUserIds,
  filterMentionCandidates,
  insertMentionIntoText,
  splitCommentByMentions,
} from '@/lib/chat-mentions';
import type { Profile } from '@/types/database';

function makeProfile(
  overrides: Partial<Profile> & { id: string; full_name: string }
): Profile {
  return {
    email: `${overrides.id}@vistasat.local`,
    phone: null,
    avatar_url: null,
    role: 'technician',
    department: 'tech',
    notification_level: 'all',
    is_active: true,
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-10-01T00:00:00Z',
    ...overrides,
  };
}

describe('chat-mentions', () => {
  it('detecta consultas de mención activas tras inicio de línea o espacio pero ignora emails', () => {
    expect(extractActiveMentionQuery('@fel', 4)).toEqual({
      query: 'fel',
      startIndex: 0,
      endIndex: 4,
    });
    expect(extractActiveMentionQuery('Revisa esto @Ana M', 18)).toEqual({
      query: 'Ana M',
      startIndex: 12,
      endIndex: 18,
    });
    expect(extractActiveMentionQuery('correo@dominio.es', 17)).toBeNull();
    expect(extractActiveMentionQuery('Sin arroba', 10)).toBeNull();
  });

  it('filtra candidatos activos del departamento o administradores excluyendo al autor', () => {
    const profiles = [
      makeProfile({ id: 'me', full_name: 'Carlos Técnico', role: 'technician', department: 'tech' }),
      makeProfile({ id: 't1', full_name: 'Felipe Ruiz', role: 'technician', department: 'tech' }),
      makeProfile({ id: 'p1', full_name: 'Laura Project', role: 'coordinator', department: 'project' }),
      makeProfile({ id: 'adm', full_name: 'Manuel Admin', role: 'admin', department: null }),
      makeProfile({ id: 'inact', full_name: 'Antiguo Técnico', role: 'technician', department: 'tech', is_active: false }),
    ];

    const techVisible = filterMentionCandidates(profiles, '', {
      currentUserId: 'me',
      taskDepartment: 'tech',
    });
    expect(techVisible.map((p) => p.id)).toEqual(['t1', 'adm']);

    const searchAdm = filterMentionCandidates(profiles, 'manuel', {
      currentUserId: 'me',
      taskDepartment: 'project',
    });
    expect(searchAdm.map((p) => p.id)).toEqual(['adm']);
  });

  it('inserta menciones, extrae IDs mencionados y divide segmentos resaltables', () => {
    const initial = 'Hola @fel puedes pasar hoy?';
    const inserted = insertMentionIntoText(initial, 5, 9, 'Felipe Ruiz');
    expect(inserted.nextText).toBe('Hola @Felipe Ruiz  puedes pasar hoy?');
    expect(inserted.nextCursor).toBe(5 + '@Felipe Ruiz '.length);

    const candidates = [
      makeProfile({ id: 'u-1', full_name: 'Felipe Ruiz' }),
      makeProfile({ id: 'u-2', full_name: 'Ana Pérez' }),
      makeProfile({ id: 'u-3', full_name: 'Ana' }),
    ];

    const finalText = 'Por favor @Felipe Ruiz revisa junto con @Ana Perez antes de cerrar.';
    expect(extractMentionedUserIds(finalText, candidates)).toEqual(['u-1', 'u-2']);

    const segments = splitCommentByMentions('Hola @Felipe Ruiz, ¿listo?', ['Felipe Ruiz']);
    expect(segments).toEqual([
      { text: 'Hola ', isMention: false },
      { text: '@Felipe Ruiz', isMention: true },
      { text: ', ¿listo?', isMention: false },
    ]);
  });
});
