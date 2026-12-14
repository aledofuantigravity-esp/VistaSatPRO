'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AtSign, MessageSquare, Send } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import {
  extractActiveMentionQuery,
  extractMentionedUserIds,
  filterMentionCandidates,
  insertMentionIntoText,
  splitCommentByMentions,
} from '@/lib/chat-mentions';
import { addTaskComment, listProfiles, listTaskComments } from '@/lib/data-service';
import { getUserRoleDisplayLabel, resolveDepartment } from '@/lib/departments';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { useAppCache } from '@/store/app-cache';
import { type Department, type Profile, type TaskComment } from '@/types/database';

interface TaskCommentsSectionProps {
  taskId: string;
  taskDepartment?: Department;
  initialComments: TaskComment[];
  currentUser: Profile;
  isDeleted: boolean;
  previewLimit?: number;
}

export function TaskCommentsSection({
  taskId,
  taskDepartment,
  initialComments,
  currentUser,
  isDeleted,
  previewLimit = 3,
}: TaskCommentsSectionProps) {
  const channelUid = useId();
  const cachedProfiles = useAppCache((s) => s.profiles);
  const [profiles, setProfiles] = useState<Profile[]>(cachedProfiles);
  const [extraComments, setExtraComments] = useState<TaskComment[]>([]);
  const [body, setBody] = useState('');
  const [cursorPos, setCursorPos] = useState(0);
  const [activeMentionIdx, setActiveMentionIdx] = useState(0);
  const [mentionDismissed, setMentionDismissed] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const fetchedProfilesRef = useRef(cachedProfiles.length > 0);

  const effectiveDept = resolveDepartment(taskDepartment ?? currentUser.department);

  const comments = useMemo(() => {
    const map = new Map<string, TaskComment>();
    for (const c of initialComments) map.set(c.id, c);
    for (const c of extraComments) {
      if (c.task_id === taskId) map.set(c.id, c);
    }
    return Array.from(map.values()).sort((a, b) =>
      a.created_at.localeCompare(b.created_at)
    );
  }, [initialComments, extraComments, taskId]);

  const mentionPool = profiles.length > 0 ? profiles : cachedProfiles;
  const activeMention = mentionDismissed
    ? null
    : extractActiveMentionQuery(body, cursorPos);

  const mentionCandidates = useMemo(() => {
    if (!activeMention) return [];
    return filterMentionCandidates(mentionPool, activeMention.query, {
      currentUserId: currentUser.id,
      taskDepartment: effectiveDept,
      limit: 6,
    });
  }, [activeMention, mentionPool, currentUser.id, effectiveDept]);

  const allDepartmentMentionable = useMemo(
    () =>
      filterMentionCandidates(mentionPool, '', {
        currentUserId: currentUser.id,
        taskDepartment: effectiveDept,
        limit: 50,
      }),
    [mentionPool, currentUser.id, effectiveDept]
  );

  const knownHighlightNames = useMemo(() => {
    const names = new Set<string>();
    for (const p of mentionPool) {
      if (p.full_name?.trim()) names.add(p.full_name.trim());
    }
    for (const c of comments) {
      if (c.author?.full_name?.trim()) names.add(c.author.full_name.trim());
    }
    return Array.from(names);
  }, [mentionPool, comments]);

  const ensureProfilesLoaded = () => {
    if (fetchedProfilesRef.current || mentionPool.length > 0) return;
    fetchedProfilesRef.current = true;
    void listProfiles()
      .then((res) => setProfiles(res))
      .catch(() => {
        fetchedProfilesRef.current = false;
      });
  };

  // Suscripción en tiempo real a comentarios nuevos de este parte
  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    const channel = supabase
      .channel(`task-comments:${taskId}:${channelUid}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'task_comments',
          filter: `task_id=eq.${taskId}`,
        },
        () => {
          void listTaskComments(taskId).then(setExtraComments);
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [taskId, channelUid]);

  const applyMentionCandidate = (candidate: Profile) => {
    if (!activeMention) return;
    const { nextText, nextCursor } = insertMentionIntoText(
      body,
      activeMention.startIndex,
      activeMention.endIndex,
      candidate.full_name
    );
    setBody(nextText);
    setCursorPos(nextCursor);
    setMentionDismissed(false);
    setActiveMentionIdx(0);
    requestAnimationFrame(() => {
      if (inputRef.current) {
        inputRef.current.focus();
        inputRef.current.setSelectionRange(nextCursor, nextCursor);
      }
    });
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextVal = e.target.value;
    const nextCursor = e.target.selectionStart ?? nextVal.length;
    setBody(nextVal);
    setCursorPos(nextCursor);
    setMentionDismissed(false);
    setActiveMentionIdx(0);
    if (nextVal.includes('@')) {
      ensureProfilesLoaded();
    }
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!activeMention || mentionCandidates.length === 0) return;
    const safeIdx = Math.min(activeMentionIdx, mentionCandidates.length - 1);

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveMentionIdx((safeIdx + 1) % mentionCandidates.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveMentionIdx(
        (safeIdx - 1 + mentionCandidates.length) % mentionCandidates.length
      );
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      applyMentionCandidate(mentionCandidates[safeIdx]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setMentionDismissed(true);
    }
  };

  const handleTriggerAtButton = () => {
    ensureProfilesLoaded();
    const cur = inputRef.current?.selectionStart ?? body.length;
    const needsSpace = cur > 0 && !/\s$/.test(body.slice(0, cur));
    const prefix = needsSpace ? ' @' : '@';
    const nextText = `${body.slice(0, cur)}${prefix}${body.slice(cur)}`;
    const nextCursor = cur + prefix.length;
    setBody(nextText);
    setCursorPos(nextCursor);
    setMentionDismissed(false);
    setActiveMentionIdx(0);
    requestAnimationFrame(() => {
      if (inputRef.current) {
        inputRef.current.focus();
        inputRef.current.setSelectionRange(nextCursor, nextCursor);
      }
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = body.trim();
    if (!clean) return;
    setSending(true);
    setError(null);
    try {
      const mentionedIds = extractMentionedUserIds(clean, allDepartmentMentionable);
      const created = await addTaskComment(taskId, clean, currentUser, mentionedIds);
      setBody('');
      setCursorPos(0);
      setMentionDismissed(false);
      setExtraComments((prev) =>
        prev.some((c) => c.id === created.id) ? prev : [...prev, created]
      );
      setTimeout(
        () => listEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }),
        50
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo enviar el comentario.');
    } finally {
      setSending(false);
    }
  };

  const clampedActiveIdx =
    mentionCandidates.length > 0
      ? Math.min(activeMentionIdx, mentionCandidates.length - 1)
      : 0;

  const hiddenCount = Math.max(0, comments.length - previewLimit);
  const visibleComments =
    expanded || hiddenCount === 0 ? comments : comments.slice(-previewLimit);

  return (
    <div
      className={`bg-white rounded-md shadow-card p-4 sm:p-5 border border-border/60 border-l-4 ${
        comments.length > 0 ? 'border-l-magenta' : 'border-l-navy/35'
      } space-y-3`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-navy uppercase tracking-wider flex items-center gap-2">
          <MessageSquare size={16} className="text-magenta" /> Chat Interno del Parte (
          {comments.length})
        </h2>
        {hiddenCount > 0 ? (
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="text-[11px] font-bold text-navy hover:text-magenta hover:underline cursor-pointer"
          >
            {expanded
              ? `Mostrar últimos ${previewLimit}`
              : `Ver conversación completa (${comments.length})`}
          </button>
        ) : (
          <span className="text-[11px] font-semibold text-mid-grey">
            Tiempo real · Usa @Nombre para avisar
          </span>
        )}
      </div>

      {comments.length === 0 ? (
        <p className="text-xs text-mid-grey">
          Sin mensajes internos todavía. Usa <strong>@Nombre</strong> abajo para avisar a un compañero.
        </p>
      ) : (
        <div className="space-y-2.5">
          {!expanded && hiddenCount > 0 && (
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="w-full py-1.5 px-3 bg-off-white hover:bg-navy/5 border border-border rounded-xs text-[11px] font-bold text-navy transition-colors"
            >
              Ver {hiddenCount} mensaje{hiddenCount === 1 ? '' : 's'} anterior
              {hiddenCount === 1 ? '' : 'es'} ↑
            </button>
          )}
          <div
            className={`space-y-2.5 ${
              expanded ? 'max-h-96 overflow-y-auto pr-1' : ''
            }`}
          >
            {visibleComments.map((c) => {
              const isOwn = c.author_id === currentUser.id;
              const segments = splitCommentByMentions(c.body, knownHighlightNames);
              return (
                <div
                  key={c.id}
                  className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[90%] sm:max-w-[82%] px-3 py-2 rounded-md text-xs leading-relaxed ${
                      isOwn
                        ? 'bg-navy text-white rounded-br-none'
                        : 'bg-off-white text-charcoal border border-border rounded-bl-none'
                    }`}
                  >
                    <div className="flex items-center gap-2 mb-0.5">
                      <span
                        className={`font-bold ${
                          isOwn ? 'text-white' : 'text-navy'
                        }`}
                      >
                        {c.author?.full_name || 'Usuario'}
                      </span>
                      {c.author?.role && (
                        <span
                          className={`text-[10px] uppercase font-semibold ${
                            isOwn ? 'text-white/70' : 'text-mid-grey'
                          }`}
                        >
                          {getUserRoleDisplayLabel({
                            role: c.author.role,
                            department: c.author.department ?? null,
                          })}
                        </span>
                      )}
                    </div>
                    <p className="whitespace-pre-wrap">
                      {segments.map((seg, idx) =>
                        seg.isMention ? (
                          <span
                            key={idx}
                            className={`font-extrabold px-1 py-0.5 rounded-xs ${
                              isOwn
                                ? 'bg-magenta text-white'
                                : 'bg-magenta/12 text-magenta'
                            }`}
                          >
                            {seg.text}
                          </span>
                        ) : (
                          <span key={idx}>{seg.text}</span>
                        )
                      )}
                    </p>
                    <p
                      className={`text-[10px] mt-0.5 text-right ${
                        isOwn ? 'text-white/65' : 'text-mid-grey'
                      }`}
                    >
                      {new Date(c.created_at).toLocaleString('es-ES', {
                        day: '2-digit',
                        month: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </p>
                  </div>
                </div>
              );
            })}
            <div ref={listEndRef} />
          </div>
        </div>
      )}

      {error && (
        <p className="text-xs font-semibold text-danger bg-danger/10 p-2.5 border-l-4 border-danger">
          {error}
        </p>
      )}

      {!isDeleted && (
        <div className="relative">
          {activeMention && mentionCandidates.length > 0 && (
            <div
              role="listbox"
              aria-label="Mencionar compañero"
              className="absolute left-0 right-0 bottom-full mb-1.5 z-30 bg-white border border-border rounded-sm shadow-elevated max-h-52 overflow-y-auto divide-y divide-border/60"
            >
              {mentionCandidates.map((candidate, idx) => {
                const isSelected = idx === clampedActiveIdx;
                return (
                  <button
                    key={candidate.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      applyMentionCandidate(candidate);
                    }}
                    className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between gap-2 transition-colors ${
                      isSelected
                        ? 'bg-navy text-white'
                        : 'bg-white text-charcoal hover:bg-off-white'
                    }`}
                  >
                    <span className="font-bold truncate">@{candidate.full_name}</span>
                    <span
                      className={`text-[10px] uppercase font-semibold flex-shrink-0 ${
                        isSelected ? 'text-white/80' : 'text-mid-grey'
                      }`}
                    >
                      {getUserRoleDisplayLabel({
                        role: candidate.role,
                        department: candidate.department ?? null,
                      })}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          <form onSubmit={handleSubmit} className="flex gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={handleTriggerAtButton}
              title="Mencionar a un compañero (@Nombre)"
              aria-label="Mencionar a un compañero"
              className="px-2.5 py-2.5 bg-off-white border border-border text-navy hover:border-navy hover:bg-navy/5 flex-shrink-0"
            >
              <AtSign size={15} />
            </button>
            <input
              ref={inputRef}
              type="text"
              value={body}
              onFocus={ensureProfilesLoaded}
              onChange={handleInputChange}
              onKeyDown={handleInputKeyDown}
              onClick={(e) =>
                setCursorPos(e.currentTarget.selectionStart ?? body.length)
              }
              onKeyUp={(e) => {
                if (
                  e.key !== 'ArrowDown' &&
                  e.key !== 'ArrowUp' &&
                  e.key !== 'Enter' &&
                  e.key !== 'Escape'
                ) {
                  setCursorPos(e.currentTarget.selectionStart ?? body.length);
                }
              }}
              placeholder="Escribe un mensaje (usa @ para mencionar)..."
              maxLength={2000}
              className="flex-1 min-w-0 px-3 py-2.5 bg-bg-input border border-border text-sm text-charcoal focus:outline-none focus:ring-2 focus:ring-navy"
            />
            <Button type="submit" size="sm" isLoading={sending} disabled={!body.trim()}>
              <Send size={14} /> <span className="hidden sm:inline">Enviar</span>
            </Button>
          </form>
        </div>
      )}
    </div>
  );
}
