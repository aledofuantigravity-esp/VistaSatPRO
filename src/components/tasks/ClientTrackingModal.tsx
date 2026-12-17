'use client';

import { useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  Link2,
  MessageCircle,
  PowerOff,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  buildClientTrackingUrl,
  buildTrackingWhatsAppUrl,
  DEFAULT_TRACKING_EXPIRY_DAYS,
  isTrackingExpired,
  TRACKING_EXPIRY_OPTIONS,
  type TrackableTaskType,
} from '@/lib/client-tracking';
import { getEffectiveInstallationScheduledDates } from '@/lib/installation-dates';
import type { Task } from '@/types/database';

export interface ClientTrackingUpdatedPatch {
  tracking_token: string | null;
  tracking_enabled: boolean;
  tracking_created_at: string | null;
  tracking_created_by: string | null;
  tracking_expires_at?: string | null;
  tracking_views_count?: number;
  tracking_last_viewed_at?: string | null;
}

interface ClientTrackingModalProps {
  task: Task;
  taskType: TrackableTaskType;
  onClose: () => void;
  onTrackingUpdated: (patch: ClientTrackingUpdatedPatch) => void;
}

export function ClientTrackingModal({
  task,
  taskType,
  onClose,
  onTrackingUpdated,
}: ClientTrackingModalProps) {
  const [busyAction, setBusyAction] = useState<
    'generate' | 'regenerate' | 'disable' | 'enable' | 'update_expiry' | null
  >(null);
  const [selectedExpiryDays, setSelectedExpiryDays] = useState<number | null>(
    DEFAULT_TRACKING_EXPIRY_DAYS
  );
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
  const [copied, setCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isActive = Boolean(task.tracking_enabled && task.tracking_token);
  const isExpired = isTrackingExpired(task.tracking_expires_at);
  const viewsCount = Number(task.tracking_views_count ?? 0);
  const hasPreviousToken = Boolean(task.tracking_token);
  const origin =
    typeof window !== 'undefined' ? window.location.origin : '';
  const trackingUrl =
    isActive && task.tracking_token
      ? buildClientTrackingUrl(origin, task.tracking_token)
      : '';

  const scheduledDates =
    taskType === 'installation' ? getEffectiveInstallationScheduledDates(task) : [];

  const whatsAppUrl = trackingUrl
    ? buildTrackingWhatsAppUrl({
        trackingUrl,
        code: task.code,
        taskType,
        department: task.department,
        customerName: task.customer?.name,
        status: task.status,
        scheduledDates,
        scheduledTime: task.scheduled_time,
      })
    : '';

  const runAction = async (
    action: 'generate' | 'regenerate' | 'disable' | 'enable' | 'update_expiry',
    overrideDays?: number | null
  ) => {
    setBusyAction(action);
    setErrorMsg(null);
    setCopied(false);
    try {
      const payload: {
        action: 'generate' | 'regenerate' | 'disable' | 'enable' | 'update_expiry';
        expiresInDays?: number | null;
      } = { action };
      if (
        action === 'generate' ||
        action === 'regenerate' ||
        action === 'enable' ||
        action === 'update_expiry'
      ) {
        payload.expiresInDays =
          overrideDays !== undefined ? overrideDays : selectedExpiryDays;
      }

      const res = await fetch(`/api/tasks/${encodeURIComponent(task.id)}/tracking`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as {
        tracking_token?: string | null;
        tracking_enabled?: boolean;
        tracking_created_at?: string | null;
        tracking_created_by?: string | null;
        tracking_expires_at?: string | null;
        tracking_views_count?: number;
        tracking_last_viewed_at?: string | null;
        error?: string;
      };
      if (!res.ok) {
        setErrorMsg(body.error || 'No se pudo actualizar el enlace para el cliente.');
        return;
      }
      setConfirmRegenerate(false);
      onTrackingUpdated({
        tracking_token: body.tracking_token ?? null,
        tracking_enabled: Boolean(body.tracking_enabled),
        tracking_created_at: body.tracking_created_at ?? null,
        tracking_created_by: body.tracking_created_by ?? null,
        tracking_expires_at: body.tracking_expires_at ?? null,
        tracking_views_count: Number(body.tracking_views_count ?? 0),
        tracking_last_viewed_at: body.tracking_last_viewed_at ?? null,
      });
    } catch {
      setErrorMsg('Error de red al conectar con el servidor.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopy = async () => {
    if (!trackingUrl || typeof navigator === 'undefined') return;
    try {
      await navigator.clipboard.writeText(trackingUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      setErrorMsg('No se pudo copiar automáticamente; selecciona el enlace y cópialo.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-charcoal/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => {
        if (!busyAction) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="client-tracking-modal-title"
    >
      <div
        className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-lg shadow-elevated overflow-hidden max-h-[92dvh] flex flex-col mobile-sheet-enter"
        style={{ paddingBottom: 'var(--safe-bottom)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-navy text-white px-5 py-3.5 border-b-4 border-magenta flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Link2 size={18} className="text-magenta flex-shrink-0" />
            <h3
              id="client-tracking-modal-title"
              className="text-sm font-bold truncate"
            >
              Enlace de Seguimiento Cliente · {task.code}
            </h3>
          </div>
          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={onClose}
            className="p-1 text-white/80 hover:text-white disabled:opacity-40"
            aria-label="Cerrar enlace de seguimiento"
          >
            <X size={20} />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <div className="p-3.5 rounded-lg bg-off-white border border-border/80 flex items-start gap-2.5 text-xs text-dark-grey leading-relaxed">
            <ShieldCheck size={17} className="text-success flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-navy">
                Vista solo lectura y sin datos internos
              </p>
              <p className="mt-0.5">
                El cliente solo verá el estado, fechas de instalación, equipo o productos a instalar, resolución final (cuando se complete) y contacto técnico.{' '}
                <strong>Nunca</strong> verá chat interno, notas técnicas, costes ni archivos internos.
              </p>
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-lg bg-danger/10 border border-danger/30 text-xs font-bold text-danger">
              {errorMsg}
            </div>
          )}

          {!isActive ? (
            <div className="space-y-3">
              <div className="p-4 rounded-lg border-2 border-dashed border-border text-center space-y-2">
                <p className="text-xs font-bold text-charcoal">
                  {hasPreviousToken
                    ? 'El enlace de seguimiento para este parte está desactivado actualmente.'
                    : 'Este parte todavía no tiene ningún enlace generado para el cliente.'}
                </p>
                <p className="text-[11px] text-mid-grey">
                  Solo se crea y habilita si decides generarlo para compartirlo con el cliente.
                </p>
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="tracking-expiry-initial"
                  className="block text-[11px] font-bold uppercase text-mid-grey"
                >
                  Vigencia del enlace
                </label>
                <select
                  id="tracking-expiry-initial"
                  value={selectedExpiryDays === null ? 'none' : String(selectedExpiryDays)}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSelectedExpiryDays(val === 'none' ? null : Number(val));
                  }}
                  className="w-full px-3 py-2 text-xs bg-bg-input border border-border rounded-lg text-charcoal"
                >
                  {TRACKING_EXPIRY_OPTIONS.map((opt) => (
                    <option key={opt.label} value={opt.days === null ? 'none' : String(opt.days)}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() =>
                  void runAction(hasPreviousToken ? 'enable' : 'generate')
                }
                className="w-full py-2.5 px-4 rounded-lg bg-magenta hover:bg-magenta-dark text-white text-xs font-extrabold uppercase tracking-wider inline-flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
              >
                <Link2 size={15} />
                <span>
                  {busyAction
                    ? 'Generando enlace…'
                    : hasPreviousToken
                    ? 'Reactivar enlace para el cliente'
                    : 'Generar enlace para el cliente'}
                </span>
              </button>
            </div>
          ) : (
            <div className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-extrabold uppercase ${
                      isExpired
                        ? 'bg-danger/10 text-danger border-danger/30'
                        : 'bg-emerald-100 text-emerald-800 border-emerald-300'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full ${
                        isExpired ? 'bg-danger' : 'bg-emerald-600'
                      }`}
                    />
                    {isExpired ? 'Enlace caducado' : 'Enlace activo'}
                  </span>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-off-white border border-border text-[11px] font-bold text-charcoal tabular-nums">
                    <Eye size={12} className="text-navy" />
                    {viewsCount} {viewsCount === 1 ? 'consulta' : 'consultas'}
                  </span>
                </div>
                {task.tracking_created_at && (
                  <span className="text-[11px] text-mid-grey">
                    Generado el{' '}
                    {new Date(task.tracking_created_at).toLocaleDateString('es-ES')}
                  </span>
                )}
              </div>

              {/* Caducidad y última lectura */}
              <div className="p-2.5 rounded-lg bg-off-white/80 border border-border/80 space-y-2 text-[11px]">
                <div className="flex flex-wrap items-center justify-between gap-2 text-dark-grey">
                  <span className="inline-flex items-center gap-1 font-semibold">
                    <Clock size={12} className="text-navy" />
                    {task.tracking_expires_at
                      ? isExpired
                        ? `Caducó el ${new Date(task.tracking_expires_at).toLocaleDateString('es-ES')}`
                        : `Caduca el ${new Date(task.tracking_expires_at).toLocaleDateString('es-ES')}`
                      : 'Sin caducidad automática'}
                  </span>
                  {task.tracking_last_viewed_at && (
                    <span className="text-mid-grey tabular-nums">
                      Última vista:{' '}
                      {new Date(task.tracking_last_viewed_at).toLocaleString('es-ES', {
                        day: '2-digit',
                        month: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={selectedExpiryDays === null ? 'none' : String(selectedExpiryDays)}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSelectedExpiryDays(val === 'none' ? null : Number(val));
                    }}
                    aria-label="Cambiar vigencia del enlace"
                    className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-border rounded text-charcoal"
                  >
                    {TRACKING_EXPIRY_OPTIONS.map((opt) => (
                      <option
                        key={opt.label}
                        value={opt.days === null ? 'none' : String(opt.days)}
                      >
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => void runAction('update_expiry')}
                    className="px-2.5 py-1.5 rounded border border-navy text-navy hover:bg-navy hover:text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                  >
                    {busyAction === 'update_expiry' ? 'Aplicando…' : 'Aplicar plazo'}
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={trackingUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  aria-label="URL de seguimiento para el cliente"
                  className="flex-1 px-3 py-2 text-xs font-mono bg-bg-input border border-border rounded-lg text-charcoal"
                />
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="px-3 py-2 rounded-lg bg-navy hover:bg-navy-dark text-white text-xs font-bold inline-flex items-center gap-1.5 flex-shrink-0 cursor-pointer"
                >
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  <span>{copied ? 'Copiado' : 'Copiar'}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <a
                  href={whatsAppUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="py-2.5 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center justify-center gap-2"
                >
                  <MessageCircle size={15} />
                  <span>Compartir por WhatsApp</span>
                </a>

                <a
                  href={trackingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="py-2.5 px-3 rounded-lg border border-navy text-navy hover:bg-navy/5 text-xs font-extrabold inline-flex items-center justify-center gap-2"
                >
                  <ExternalLink size={15} />
                  <span>Ver como cliente</span>
                </a>
              </div>

              <div className="pt-3 border-t border-border space-y-2">
                {confirmRegenerate ? (
                  <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 space-y-2">
                    <p className="text-xs font-bold text-amber-950">
                      Al regenerar el enlace, el anterior dejará de funcionar inmediatamente. ¿Continuar?
                    </p>
                    <div className="flex items-center gap-2 justify-end">
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => setConfirmRegenerate(false)}
                        className="px-2.5 py-1 text-xs font-bold text-dark-grey hover:underline"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => void runAction('regenerate')}
                        className="px-3 py-1.5 rounded bg-navy text-white text-xs font-bold disabled:opacity-50"
                      >
                        {busyAction === 'regenerate' ? 'Regenerando…' : 'Sí, regenerar'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={Boolean(busyAction)}
                      onClick={() => setConfirmRegenerate(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-border text-xs font-bold text-navy hover:bg-off-white disabled:opacity-50 cursor-pointer"
                    >
                      <RefreshCw size={13} />
                      <span>Regenerar enlace</span>
                    </button>

                    <button
                      type="button"
                      disabled={Boolean(busyAction)}
                      onClick={() => void runAction('disable')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-danger/40 text-xs font-bold text-danger hover:bg-danger/5 disabled:opacity-50 cursor-pointer"
                    >
                      <PowerOff size={13} />
                      <span>
                        {busyAction === 'disable'
                          ? 'Desactivando…'
                          : 'Desactivar enlace'}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
