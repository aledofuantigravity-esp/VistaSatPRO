'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Briefcase,
  CalendarCheck2,
  CalendarClock,
  CalendarPlus,
  CheckCircle2,
  Clock,
  Cpu,
  FileCheck2,
  FileDown,
  Mail,
  MapPin,
  PackageCheck,
  Phone,
  RefreshCw,
  UserCheck,
  Wrench,
} from 'lucide-react';
import {
  buildPublicInstallationIcs,
  buildSyntheticTaskForClientPdf,
  getPublicStatusPresentation,
  type PublicTrackingPayload,
} from '@/lib/client-tracking';
import { formatInstallationDatesSummary } from '@/lib/installation-dates';
import { getInstallationVocabulary, getTaskTypeLabel } from '@/lib/task-type-labels';

interface PublicTrackingViewProps {
  token: string;
}

function formatFullDateKey(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const raw = dt.toLocaleDateString('es-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function formatDateTimeEs(iso?: string | null): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleString('es-ES', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function PublicTrackingView({ token }: PublicTrackingViewProps) {
  const [tracking, setTracking] = useState<PublicTrackingPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const fetchTrackingPayload = useCallback(async () => {
    const res = await fetch(
      `/api/public/tracking/${encodeURIComponent(token.trim())}`,
      { cache: 'no-store' }
    );
    const body = (await res.json().catch(() => ({}))) as {
      tracking?: PublicTrackingPayload;
      error?: string;
    };
    return { ok: res.ok, body };
  }, [token]);

  useEffect(() => {
    let cancelled = false;
    fetchTrackingPayload()
      .then(({ ok, body }) => {
        if (cancelled) return;
        if (!ok || !body.tracking) {
          setTracking(null);
          setErrorMsg(
            body.error || 'Este enlace de seguimiento no está disponible o ha sido desactivado.'
          );
        } else {
          setErrorMsg(null);
          setTracking(body.tracking);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setErrorMsg('No se pudo conectar para comprobar el estado. Inténtalo de nuevo.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [fetchTrackingPayload]);

  const handleManualRefresh = async () => {
    setRefreshing(true);
    setErrorMsg(null);
    try {
      const { ok, body } = await fetchTrackingPayload();
      if (!ok || !body.tracking) {
        setTracking(null);
        setErrorMsg(
          body.error || 'Este enlace de seguimiento no está disponible o ha sido desactivado.'
        );
        return;
      }
      setTracking(body.tracking);
    } catch {
      setErrorMsg('No se pudo conectar para comprobar el estado. Inténtalo de nuevo.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleDownloadIcs = () => {
    if (!tracking) return;
    const ics = buildPublicInstallationIcs(tracking);
    if (!ics) return;
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${tracking.code}_cita.ics`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  };

  const handleDownloadClientPdf = async () => {
    if (!tracking) return;
    setDownloadingPdf(true);
    setFeedback(null);
    try {
      const { downloadTaskPDF } = await import('@/lib/pdf-generator');
      const syntheticTask = buildSyntheticTaskForClientPdf(tracking);
      const taskUrl =
        typeof window !== 'undefined' ? window.location.href : undefined;
      await downloadTaskPDF(syntheticTask, [], [], 'client', { taskUrl });
      setFeedback('Documento PDF de cliente descargado correctamente.');
    } catch {
      setFeedback('No se pudo generar el PDF en este momento.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-off-white flex flex-col items-center justify-center p-6">
        <div className="w-10 h-10 border-4 border-navy border-t-magenta rounded-full animate-spin mb-3" />
        <p className="text-xs font-bold uppercase tracking-wider text-navy">
          Consultando estado del parte…
        </p>
      </div>
    );
  }

  if (!tracking || errorMsg) {
    return (
      <div className="min-h-screen bg-off-white flex flex-col">
        <header className="bg-navy text-white border-b-4 border-magenta px-4 py-4">
          <div className="max-w-2xl mx-auto flex items-center gap-3">
            <span className="w-9 h-9 rounded-lg bg-white/10 border border-white/20 flex items-center justify-center">
              <Briefcase size={18} className="text-magenta" />
            </span>
            <div>
              <p className="text-base font-extrabold tracking-tight leading-none">
                Vista<span className="text-magenta">Sat</span>PRO
              </p>
              <p className="text-[11px] text-white/75 mt-0.5">
                Portal de Seguimiento para Clientes
              </p>
            </div>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white rounded-xl border border-border shadow-card p-6 text-center space-y-3">
            <div className="w-12 h-12 rounded-full bg-amber-100 text-amber-800 flex items-center justify-center mx-auto">
              <AlertTriangle size={24} />
            </div>
            <h1 className="text-lg font-extrabold text-navy">
              Seguimiento no disponible
            </h1>
            <p className="text-sm text-dark-grey leading-relaxed">
              {errorMsg ||
                'Este enlace de seguimiento no existe, corresponde a un parte finalizado internamente o ha sido desactivado.'}
            </p>
            <div className="pt-2 border-t border-border text-xs text-mid-grey">
              Si necesitas más información, contacta con tu técnico asignado.
            </div>
          </div>
        </main>
      </div>
    );
  }

  const statusInfo = getPublicStatusPresentation(
    tracking.status,
    tracking.task_type,
    tracking.department
  );
  const typeLabel = getTaskTypeLabel(tracking.task_type, tracking.department);
  const instVocab = getInstallationVocabulary(tracking.department);
  const isInstallation = tracking.task_type === 'installation';
  const isProjectIncident = tracking.task_type === 'project_incident';
  const hasScheduled = tracking.scheduled_dates.length > 0;
  const hasSuggested = tracking.suggested_dates.length > 0;

  const steps = [
    { num: 1, title: 'Recibido' },
    {
      num: 2,
      title: statusInfo.isBlocked ? 'Anulado' : 'En curso',
    },
    { num: 3, title: 'Completado' },
  ] as const;

  return (
    <div className="min-h-screen bg-off-white flex flex-col">
      {/* Cabecera corporativa limpia para cliente */}
      <header className="bg-navy text-white border-b-4 border-magenta shadow-card">
        <div className="max-w-3xl mx-auto px-4 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-lg bg-white/10 border border-white/20 flex items-center justify-center flex-shrink-0">
              <Briefcase size={20} className="text-magenta" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-base font-extrabold tracking-tight leading-none">
                  Vista<span className="text-magenta">Sat</span>PRO
                </span>
                <span className="px-2 py-0.5 rounded-full bg-white/15 text-[10px] font-bold uppercase tracking-wider text-white">
                  Seguimiento Cliente
                </span>
              </div>
              <p className="text-xs text-white/80 truncate mt-1">
                {tracking.customer_name}
                {tracking.site_city ? ` · ${tracking.site_city}` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleManualRefresh()}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-xs font-bold text-white transition-colors disabled:opacity-60"
          >
            <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
            <span>Actualizar estado</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-4 py-5 space-y-4">
        {feedback && (
          <div
            role="status"
            className="px-4 py-2.5 rounded-lg bg-navy text-white text-xs font-bold border-l-4 border-magenta shadow-card"
          >
            {feedback}
          </div>
        )}

        {/* Tarjeta principal de estado y progreso */}
        <section className="bg-white rounded-xl border border-border/80 shadow-card p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-extrabold uppercase tracking-widest text-navy">
                  {tracking.code}
                </span>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold uppercase bg-navy/10 text-navy border border-navy/20">
                  {typeLabel}
                </span>
              </div>
              <h1 className="text-lg sm:text-xl font-extrabold text-charcoal mt-1">
                {tracking.customer_name}
              </h1>
            </div>

            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-extrabold uppercase border ${statusInfo.badgeClass}`}
            >
              {tracking.status === 'completed' ? (
                <CheckCircle2 size={14} />
              ) : statusInfo.isBlocked ? (
                <AlertTriangle size={14} />
              ) : (
                <Clock size={14} />
              )}
              {statusInfo.label}
            </span>
          </div>

          <p className="text-sm text-dark-grey leading-relaxed">
            {statusInfo.description}
          </p>

          {/* Barra visual de progreso en 3 pasos */}
          <div className="pt-2">
            <div className="grid grid-cols-3 gap-2">
              {steps.map((st) => {
                const reached = statusInfo.step >= st.num;
                const current = statusInfo.step === st.num;
                const barClass = !reached
                  ? 'bg-border'
                  : current && statusInfo.isBlocked
                  ? 'bg-amber-500'
                  : st.num === 3 && reached
                  ? 'bg-success'
                  : 'bg-navy';
                return (
                  <div key={st.num} className="space-y-1.5">
                    <div className={`h-2 rounded-full transition-colors ${barClass}`} />
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`w-4 h-4 rounded-full text-[10px] font-extrabold inline-flex items-center justify-center ${
                          reached
                            ? current && statusInfo.isBlocked
                              ? 'bg-amber-500 text-white'
                              : st.num === 3 && reached
                              ? 'bg-success text-white'
                              : 'bg-navy text-white'
                            : 'bg-border text-mid-grey'
                        }`}
                      >
                        {st.num}
                      </span>
                      <span
                        className={`text-[11px] sm:text-xs font-bold ${
                          reached ? 'text-charcoal' : 'text-mid-grey'
                        }`}
                      >
                        {st.title}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="pt-3 border-t border-border/70 flex flex-wrap items-center justify-between gap-2 text-[11px] text-mid-grey">
            <span>Apertura: {formatDateTimeEs(tracking.created_at)}</span>
            <span>Última actualización: {formatDateTimeEs(tracking.updated_at)}</span>
          </div>
        </section>

        {/* Bloque protagonista de FECHAS en Instalaciones/Montajes */}
        {isInstallation && (
          <section
            className={`rounded-xl border-2 shadow-card p-4 sm:p-5 space-y-3 ${
              hasScheduled
                ? 'bg-emerald-50/70 border-success/40'
                : hasSuggested
                ? 'bg-sky-50/70 border-petrol/30'
                : 'bg-amber-50/70 border-amber-300'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {hasScheduled ? (
                  <CalendarCheck2 size={20} className="text-success flex-shrink-0" />
                ) : (
                  <CalendarClock size={20} className="text-navy flex-shrink-0" />
                )}
                <h2 className="text-sm sm:text-base font-extrabold text-navy uppercase tracking-wide">
                  {hasScheduled
                    ? `Fecha(s) acordada(s) de ${instVocab.lowerSingular}`
                    : hasSuggested
                    ? `Fechas propuestas de ${instVocab.lowerSingular}`
                    : `Planificación de ${instVocab.lowerSingular}`}
                </h2>
              </div>

              {hasScheduled && (
                <button
                  type="button"
                  onClick={handleDownloadIcs}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-navy hover:bg-navy-dark text-white text-xs font-bold transition-colors"
                >
                  <CalendarPlus size={14} />
                  <span>Añadir a calendario (.ics)</span>
                </button>
              )}
            </div>

            {hasScheduled ? (
              <div className="space-y-2">
                <p className="text-sm font-bold text-charcoal">
                  {formatInstallationDatesSummary(
                    tracking.scheduled_dates,
                    'full',
                    tracking.scheduled_time
                  )}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {tracking.scheduled_dates.map((dateKey) => (
                    <div
                      key={dateKey}
                      className="px-3 py-2 rounded-lg bg-white border border-success/30 flex items-center justify-between gap-2"
                    >
                      <span className="text-xs font-bold text-navy">
                        {formatFullDateKey(dateKey)}
                      </span>
                      {tracking.scheduled_time && (
                        <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 text-[11px] font-extrabold">
                          {tracking.scheduled_time} h
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ) : hasSuggested ? (
              <div className="space-y-2">
                <p className="text-xs text-dark-grey">
                  Fechas propuestas por nuestro equipo pendientes de confirmación definitiva:
                </p>
                <div className="flex flex-wrap gap-2">
                  {tracking.suggested_dates.map((dateKey) => (
                    <span
                      key={dateKey}
                      className="px-3 py-1.5 rounded-lg bg-white border border-petrol/30 text-xs font-bold text-navy"
                    >
                      {formatFullDateKey(dateKey)}
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-xs sm:text-sm text-amber-900 font-medium">
                Estamos coordinando la disponibilidad. En cuanto quede fijada la fecha, aparecerá aquí confirmada.
              </p>
            )}
          </section>
        )}

        {/* Detalle del servicio para el cliente (sin datos internos) */}
        <section className="bg-white rounded-xl border border-border/80 shadow-card p-4 sm:p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-border pb-2.5">
            {isInstallation ? (
              <PackageCheck size={18} className="text-magenta" />
            ) : (
              <Wrench size={18} className="text-magenta" />
            )}
            <h2 className="text-sm font-extrabold uppercase tracking-wide text-navy">
              {isInstallation
                ? `Detalle de la ${instVocab.lowerSingular}`
                : isProjectIncident
                ? 'Detalle de la incidencia de mobiliario'
                : 'Equipo e información del aviso'}
            </h2>
          </div>

          {!isInstallation &&
            !isProjectIncident &&
            (tracking.equipment_ref || tracking.equipment_sn) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-lg bg-off-white border border-border/70">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-mid-grey block">
                  Equipo / Modelo
                </span>
                <span className="text-sm font-bold text-charcoal inline-flex items-center gap-1.5 mt-0.5">
                  <Cpu size={14} className="text-navy" />
                  {tracking.equipment_ref || 'No especificado'}
                </span>
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-mid-grey block">
                  Nº de Serie
                </span>
                <span className="text-sm font-bold text-navy font-mono mt-0.5 block">
                  {tracking.equipment_sn || '—'}
                </span>
              </div>
            </div>
          )}

          {tracking.problem_desc && (
            <div className="space-y-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-mid-grey block">
                {isInstallation
                  ? `Solicitud de ${instVocab.lowerSingular}`
                  : 'Descripción de la incidencia'}
              </span>
              <p className="text-sm text-charcoal bg-off-white border-l-4 border-navy px-3.5 py-2.5 rounded-r-lg whitespace-pre-wrap leading-relaxed">
                {tracking.problem_desc}
              </p>
            </div>
          )}

          {(isInstallation || isProjectIncident) && tracking.installation_products.length > 0 && (
            <div className="space-y-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-mid-grey block">
                {isProjectIncident
                  ? `Mobiliario / Productos afectados (${tracking.installation_products.length})`
                  : `Productos / Equipos a instalar (${tracking.installation_products.length})`}
              </span>
              <div className="border border-border rounded-lg overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-off-white border-b border-border text-navy uppercase text-[10px] font-extrabold">
                    <tr>
                      <th className="text-left px-3 py-2">
                        {isProjectIncident ? 'Artículo / Mobiliario' : 'Producto / Equipo'}
                      </th>
                      {!isProjectIncident && <th className="text-left px-3 py-2">Nº de Serie</th>}
                      <th className="text-right px-3 py-2">Cant.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {tracking.installation_products.map((item) => (
                      <tr key={item.id} className="bg-white">
                        <td className="px-3 py-2 font-semibold text-charcoal">
                          {item.name}
                        </td>
                        {!isProjectIncident && (
                          <td className="px-3 py-2 font-mono text-dark-grey">
                            {item.serial_number || '—'}
                          </td>
                        )}
                        <td className="px-3 py-2 text-right font-extrabold text-navy">
                          {item.qty} ud.
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tracking.site_city && (
            <div className="flex items-center gap-1.5 text-xs text-mid-grey">
              <MapPin size={13} className="text-magenta" />
              <span>Localidad de servicio: <strong>{tracking.site_city}</strong></span>
            </div>
          )}
        </section>

        {/* Resolución final y firma (solo cuando está completado) */}
        {tracking.status === 'completed' && (tracking.resolution || tracking.is_signed) && (
          <section className="bg-emerald-50/70 rounded-xl border border-success/40 shadow-card p-4 sm:p-5 space-y-2.5">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <FileCheck2 size={18} className="text-success" />
                <h2 className="text-sm font-extrabold uppercase tracking-wide text-success">
                  Resolución del servicio
                </h2>
              </div>
              {tracking.completed_at && (
                <span className="text-[11px] font-semibold text-emerald-900">
                  Finalizado el {formatDateTimeEs(tracking.completed_at)}
                </span>
              )}
            </div>

            {tracking.resolution && (
              <p className="text-sm text-charcoal bg-white border border-success/25 rounded-lg p-3 whitespace-pre-wrap leading-relaxed">
                {tracking.resolution}
              </p>
            )}

            {tracking.is_signed && (
              <p className="text-xs font-bold text-emerald-900 inline-flex items-center gap-1.5">
                <CheckCircle2 size={14} className="text-success" />
                <span>
                  Parte conformado y firmado
                  {tracking.signer_name ? ` por ${tracking.signer_name}` : ''}
                </span>
              </p>
            )}
          </section>
        )}

        {/* Contacto técnico y descarga de Copia Cliente PDF */}
        <section className="bg-white rounded-xl border border-border/80 shadow-card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-mid-grey block">
              Contacto técnico asignado
            </span>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs sm:text-sm">
              <span className="inline-flex items-center gap-1.5 font-extrabold text-navy">
                <UserCheck size={15} className="text-magenta" />
                {tracking.technician_name || 'Equipo Técnico VistaSatPRO'}
              </span>
              {tracking.technician_phone && (
                <a
                  href={`tel:${tracking.technician_phone.replace(/\s+/g, '')}`}
                  className="inline-flex items-center gap-1 font-bold text-petrol hover:underline"
                >
                  <Phone size={13} />
                  {tracking.technician_phone}
                </a>
              )}
              {tracking.technician_email && (
                <a
                  href={`mailto:${tracking.technician_email}`}
                  className="inline-flex items-center gap-1 font-semibold text-dark-grey hover:text-navy hover:underline"
                >
                  <Mail size={13} />
                  {tracking.technician_email}
                </a>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={downloadingPdf}
            onClick={() => void handleDownloadClientPdf()}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-magenta hover:bg-magenta-dark text-white text-xs font-extrabold uppercase tracking-wide transition-colors disabled:opacity-60 flex-shrink-0"
          >
            <FileDown size={15} />
            <span>{downloadingPdf ? 'Generando PDF…' : 'Descargar Copia Cliente (PDF)'}</span>
          </button>
        </section>
      </main>

      <footer className="max-w-3xl w-full mx-auto px-4 py-4 text-center text-[11px] text-mid-grey border-t border-border/60">
        VistaSatPRO · Información de seguimiento solo lectura
        {tracking.technician_email && (
          <>
            {' '}
            · Contacto técnico:{' '}
            <a
              href={`mailto:${tracking.technician_email}`}
              className="font-semibold text-navy underline"
            >
              {tracking.technician_email}
            </a>
          </>
        )}
      </footer>
    </div>
  );
}
