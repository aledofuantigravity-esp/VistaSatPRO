'use client';

import { useMemo, useState } from 'react';
import { Check, ClipboardList, Pencil, Send, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import {
  extractTechnicalNotes,
  type TechnicalNoteEntry,
} from '@/lib/task-notes';
import type { Task, TaskHistoryItem, TaskType } from '@/types/database';

interface TaskTechnicalNotesSectionProps {
  task: Task;
  taskType: TaskType;
  history: TaskHistoryItem[];
  pendingOfflineNotes: TechnicalNoteEntry[];
  isDeleted: boolean;
  canEdit: boolean;
  onAddNote: (noteText: string) => Promise<void>;
  onEditNote: (entry: TechnicalNoteEntry, nextText: string) => Promise<void>;
  onDeleteNote: (entry: TechnicalNoteEntry) => Promise<void>;
}

export function TaskTechnicalNotesSection({
  task,
  taskType,
  history,
  pendingOfflineNotes,
  isDeleted,
  canEdit,
  onAddNote,
  onEditNote,
  onDeleteNote,
}: TaskTechnicalNotesSectionProps) {
  const [noteInput, setNoteInput] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const notes = useMemo(
    () => extractTechnicalNotes(task, history, pendingOfflineNotes),
    [task, history, pendingOfflineNotes]
  );

  const placeholder =
    taskType === 'installation'
      ? 'Anota incidencias durante la instalación o comentarios técnicos...'
      : taskType === 'task'
      ? 'Añade avances técnicos o incidencias de la tarea...'
      : 'Añade diagnóstico, actuaciones o incidencias técnicas...';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = noteInput.trim();
    if (!clean || !canEdit || isDeleted) return;
    setSavingNote(true);
    setActionError(null);
    try {
      await onAddNote(clean);
      setNoteInput('');
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'No se pudo guardar la nota técnica.'
      );
    } finally {
      setSavingNote(false);
    }
  };

  const startEdit = (entry: TechnicalNoteEntry) => {
    setActionError(null);
    setConfirmDeleteId(null);
    setEditingId(entry.id);
    setEditingText(entry.text);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditingText('');
  };

  const handleSaveEdit = async (entry: TechnicalNoteEntry) => {
    const clean = editingText.trim();
    if (!clean || clean === entry.text.trim()) return;
    setSavingEdit(true);
    setActionError(null);
    try {
      await onEditNote(entry, clean);
      setEditingId(null);
      setEditingText('');
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'No se pudo actualizar la nota técnica.'
      );
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDelete = async (entry: TechnicalNoteEntry) => {
    setDeletingId(entry.id);
    setActionError(null);
    try {
      await onDeleteNote(entry);
      setConfirmDeleteId(null);
      if (editingId === entry.id) {
        cancelEdit();
      }
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'No se pudo eliminar la nota técnica.'
      );
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section
      aria-labelledby="technical-notes-heading"
      className="bg-white rounded-md shadow-card p-5 border border-border/60 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="technical-notes-heading"
          className="text-sm font-bold text-navy uppercase tracking-wider flex items-center gap-2"
        >
          <ClipboardList size={16} className="text-magenta" /> Notas Técnicas e Incidencias (
          {notes.length})
        </h2>
        <span className="text-[11px] font-semibold text-mid-grey">
          Más reciente primero
        </span>
      </div>

      {actionError && (
        <div
          role="alert"
          className="p-3 bg-danger/10 border-l-4 border-danger text-xs font-bold text-danger"
        >
          {actionError}
        </div>
      )}

      {!isDeleted && canEdit && (
        <form onSubmit={handleSubmit} className="space-y-2">
          <textarea
            rows={3}
            value={noteInput}
            onChange={(e) => setNoteInput(e.target.value)}
            placeholder={placeholder}
            aria-label="Nueva nota técnica o incidencia"
            className="w-full px-3 py-2.5 bg-bg-input border border-border text-sm text-charcoal focus:outline-none focus:ring-2 focus:ring-navy"
          />
          <Button type="submit" size="sm" isLoading={savingNote} disabled={!noteInput.trim()}>
            <Send size={14} /> Guardar nota
          </Button>
        </form>
      )}

      {!isDeleted && !canEdit && (
        <p className="text-[11px] text-mid-grey">
          Solo administradores, el técnico asignado o el creador del parte pueden añadir o
          corregir notas técnicas.
        </p>
      )}

      {notes.length === 0 ? (
        <p className="text-xs text-mid-grey italic">
          Sin notas técnicas ni incidencias registradas todavía.
        </p>
      ) : (
        <ul className="space-y-2.5" aria-label="Listado de notas técnicas e incidencias">
          {notes.map((entry, idx) => {
            const isEditing = editingId === entry.id;
            const isConfirmingDelete = confirmDeleteId === entry.id;
            const canModifyItem = canEdit && !isDeleted && !entry.pendingSync;
            const trimmedEdit = editingText.trim();
            const canSaveEdit = Boolean(trimmedEdit) && trimmedEdit !== entry.text.trim();

            return (
              <li
                key={entry.id}
                data-testid="technical-note-item"
                className={`p-3 rounded-sm border ${
                  idx === 0
                    ? 'bg-navy/[0.04] border-navy/25 border-l-4 border-l-navy'
                    : 'bg-off-white border-border'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-xs font-extrabold text-navy truncate">
                      {entry.authorName}
                    </span>
                    {entry.authorRole === 'admin' && (
                      <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 bg-magenta/10 text-magenta border border-magenta/25 rounded-xs flex-shrink-0">
                        Admin
                      </span>
                    )}
                    {entry.pendingSync && (
                      <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 bg-amber-100 text-amber-800 border border-amber-300 rounded-xs">
                        Pendiente de sincronizar
                      </span>
                    )}
                    {entry.editedAt && (
                      <span
                        title={
                          entry.editedByName
                            ? `Editada por ${entry.editedByName} el ${new Date(
                                entry.editedAt
                              ).toLocaleString('es-ES', {
                                dateStyle: 'short',
                                timeStyle: 'short',
                              })}`
                            : undefined
                        }
                        className="text-[10px] font-bold uppercase px-1.5 py-0.5 bg-slate-100 text-mid-grey border border-border rounded-xs"
                      >
                        editada
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-semibold text-mid-grey">
                      {new Date(entry.createdAt).toLocaleString('es-ES', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}
                    </span>
                    {canModifyItem && !isEditing && !isConfirmingDelete && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => startEdit(entry)}
                          title="Editar nota"
                          aria-label="Editar nota"
                          className="p-1 text-mid-grey hover:text-navy rounded-xs"
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setActionError(null);
                            setConfirmDeleteId(entry.id);
                          }}
                          title="Eliminar nota"
                          aria-label="Eliminar nota"
                          className="p-1 text-mid-grey hover:text-danger rounded-xs"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {isEditing ? (
                  <div className="space-y-2 mt-2">
                    <textarea
                      rows={3}
                      value={editingText}
                      onChange={(e) => setEditingText(e.target.value)}
                      aria-label="Editar texto de nota técnica"
                      className="w-full px-3 py-2 bg-white border border-navy/40 text-sm text-charcoal focus:outline-none focus:ring-2 focus:ring-navy"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        isLoading={savingEdit}
                        disabled={!canSaveEdit}
                        onClick={() => void handleSaveEdit(entry)}
                      >
                        <Check size={14} /> Guardar cambios
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={savingEdit}
                        onClick={cancelEdit}
                      >
                        <X size={14} /> Cancelar
                      </Button>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-charcoal whitespace-pre-wrap leading-relaxed break-words">
                    {entry.text}
                  </p>
                )}

                {isConfirmingDelete && (
                  <div className="mt-2 pt-2 border-t border-border/70 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-danger">
                      ¿Eliminar esta nota?
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="danger"
                        isLoading={deletingId === entry.id}
                        onClick={() => void handleConfirmDelete(entry)}
                      >
                        Confirmar
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={deletingId === entry.id}
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        Cancelar
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
