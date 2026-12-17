'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  SECURITY_EVENT_META,
  parseShortDeviceLabel,
  type SecurityAuditLogRecord,
  type SecurityAuditSeverity,
} from '@/lib/security-audit';

const SEVERITY_BADGE: Record<SecurityAuditSeverity, { label: string; className: string }> = {
  info: {
    label: 'Info',
    className: 'bg-navy/10 text-navy border-navy/20',
  },
  warning: {
    label: 'Aviso',
    className: 'bg-amber-100 text-amber-900 border-amber-300',
  },
  critical: {
    label: 'Crítico',
    className: 'bg-danger/15 text-danger border-danger/30',
  },
};

export function SecurityAuditCard() {
  const [logs, setLogs] = useState<SecurityAuditLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [migrationPending, setMigrationPending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [severityFilter, setSeverityFilter] = useState<'all' | SecurityAuditSeverity>('all');
  const [eventFilter, setEventFilter] = useState('all');
  const [searchText, setSearchText] = useState('');

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams();
      if (severityFilter !== 'all') params.set('severity', severityFilter);
      if (eventFilter !== 'all') params.set('eventType', eventFilter);
      if (searchText.trim()) params.set('q', searchText.trim());

      const res = await fetch(`/api/admin/security-logs?${params.toString()}`, {
        cache: 'no-store',
      });
      const body = (await res.json().catch(() => ({}))) as {
        logs?: SecurityAuditLogRecord[];
        migrationPending?: boolean;
        error?: string;
      };
      if (!res.ok) {
        setErrorMsg(body.error || 'No se pudo cargar la auditoría de seguridad.');
        return;
      }
      setMigrationPending(Boolean(body.migrationPending));
      setLogs(body.logs || []);
    } catch {
      setErrorMsg('Error de red al consultar el registro de seguridad.');
    } finally {
      setLoading(false);
    }
  }, [severityFilter, eventFilter, searchText]);

  useEffect(() => {
    const t = setTimeout(() => void loadLogs(), 0);
    return () => clearTimeout(t);
  }, [loadLogs]);

  return (
    <div className="space-y-3">
      <div className="p-3 rounded-sm bg-off-white border border-border/80 flex items-start gap-2.5 text-xs text-dark-grey leading-relaxed">
        <ShieldCheck size={16} className="text-success flex-shrink-0 mt-0.5" />
        <p>
          Registro <strong>inmutable</strong> solo visible para Administradores: no puede editarse
          ni borrarse desde la aplicación. Registra inicios de sesión, altas/cambios de usuario,
          descargas de backup/informes, purgas de papelera, limpieza de Storage y enlaces de cliente.
        </p>
      </div>

      {migrationPending && (
        <div className="p-3 rounded-sm bg-amber-50 border-l-4 border-amber-500 text-xs text-amber-950 flex items-start gap-2">
          <AlertTriangle size={16} className="flex-shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">Falta ejecutar la migración SQL 0042 en Supabase</p>
            <p className="mt-0.5">
              Ejecuta <code className="font-mono font-bold">0042_security_hardening_next_level.sql</code>{' '}
              en el SQL Editor de Supabase para activar el registro inmutable y el rate limit distribuido.
            </p>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="p-2.5 rounded-sm bg-danger/10 border border-danger/25 text-xs font-bold text-danger flex items-center gap-2">
          <ShieldAlert size={14} /> {errorMsg}
        </div>
      )}

      {/* Filtros */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
        <div className="relative sm:col-span-2">
          <Search
            size={13}
            className="absolute left-2.5 top-1/2 -translate-y-1/2 text-mid-grey"
          />
          <input
            type="search"
            enterKeyHint="search"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Buscar usuario, IP o evento..."
            className="w-full pl-8 pr-2.5 py-2 bg-bg-input border border-border rounded-sm text-xs text-charcoal"
          />
        </div>
        <select
          value={severityFilter}
          onChange={(e) => setSeverityFilter(e.target.value as 'all' | SecurityAuditSeverity)}
          className="px-2.5 py-2 bg-bg-input border border-border rounded-sm text-xs text-charcoal"
          aria-label="Filtrar por severidad"
        >
          <option value="all">Todas las severidades</option>
          <option value="critical">Críticos</option>
          <option value="warning">Avisos</option>
          <option value="info">Informativos</option>
        </select>
        <div className="flex items-center gap-1.5">
          <select
            value={eventFilter}
            onChange={(e) => setEventFilter(e.target.value)}
            className="flex-1 min-w-0 px-2.5 py-2 bg-bg-input border border-border rounded-sm text-xs text-charcoal"
            aria-label="Filtrar por tipo de evento"
          >
            <option value="all">Todos los eventos</option>
            {Object.entries(SECURITY_EVENT_META).map(([key, meta]) => (
              <option key={key} value={key}>
                {meta.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void loadLogs()}
            disabled={loading}
            className="p-2 border border-border rounded-sm bg-white hover:border-navy text-navy disabled:opacity-50"
            title="Actualizar registro"
            aria-label="Actualizar registro de seguridad"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Lista de eventos */}
      {loading && logs.length === 0 ? (
        <p className="text-xs text-mid-grey py-4 text-center">Cargando eventos de seguridad…</p>
      ) : logs.length === 0 ? (
        <p className="text-xs text-mid-grey py-4 text-center">
          No hay eventos registrados con los filtros seleccionados.
        </p>
      ) : (
        <div className="max-h-96 overflow-y-auto divide-y divide-border border border-border rounded-sm">
          {logs.map((item) => {
            const sevMeta = SEVERITY_BADGE[item.severity] || SEVERITY_BADGE.info;
            const typeMeta =
              SECURITY_EVENT_META[item.event_type as keyof typeof SECURITY_EVENT_META];
            return (
              <div key={item.id} className="p-3 bg-white space-y-1 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`px-1.5 py-0.5 text-[10px] font-extrabold uppercase rounded-xs border ${sevMeta.className}`}
                    >
                      {sevMeta.label}
                    </span>
                    <span className="font-bold text-navy">
                      {typeMeta?.label || item.event_type}
                    </span>
                  </div>
                  <span className="text-[11px] text-mid-grey tabular-nums">
                    {new Date(item.created_at).toLocaleString('es-ES')}
                  </span>
                </div>
                <p className="text-charcoal font-medium">{item.summary}</p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-mid-grey">
                  <span>
                    Actor: <strong className="text-dark-grey">{item.actor_name || 'Sistema'}</strong>
                    {item.actor_role ? ` (${item.actor_role})` : ''}
                  </span>
                  {item.ip_address && (
                    <span className="tabular-nums">IP: {item.ip_address}</span>
                  )}
                  {item.user_agent && (
                    <span>{parseShortDeviceLabel(item.user_agent)}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
