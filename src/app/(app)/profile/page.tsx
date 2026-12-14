'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  Bell,
  BellRing,
  BookOpen,
  Check,
  ChevronDown,
  DatabaseBackup,
  Download,
  ExternalLink,
  HardDrive,
  History,
  KeyRound,
  LogOut,
  Send,
  Shield,
  Smartphone,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { StorageMonitorCard } from '@/components/profile/StorageMonitorCard';
import { NotificationPreferencesEditor } from '@/components/users/NotificationPreferencesEditor';
import { UserActivityTimeline } from '@/components/users/UserActivityTimeline';
import { useAuth } from '@/hooks/useAuth';
import { usePWAInstall } from '@/hooks/usePWAInstall';
import {
  changeOwnPassword,
  listPushSubscriptions,
  removePushSubscription,
  savePushSubscription,
  sendServerTestPush,
  updateProfile,
} from '@/lib/data-service';
import { normalizeNotificationPreferences } from '@/lib/notification-preferences';
import {
  detectDeviceLabel,
  getCurrentDevicePushEndpoint,
  getPushSupportStatus,
  subscribeToBrowserPush,
} from '@/lib/push-client';
import { getUserRoleDisplayLabel, resolveDepartment } from '@/lib/departments';
import { validatePasswordStrength } from '@/lib/security';
import {
  type NotificationPreferences,
  type PushSubscriptionRecord,
} from '@/types/database';

const MANUAL_PDF_URL = '/docs/Manual_Usuario_VistaSatPRO.pdf?v=20261213-4';

export default function ProfilePage() {
  return <ProfileContent />;
}

function ProfileContent() {
  const { profile, signOut, signOutAllDevices, refreshProfile } = useAuth();
  if (!profile) return null;
  return (
    <ProfileContentInner
      key={`${profile.id}-${profile.updated_at}`}
      profile={profile}
      signOut={signOut}
      signOutAllDevices={signOutAllDevices}
      refreshProfile={refreshProfile}
    />
  );
}

type ProfileSectionId =
  | 'personal'
  | 'notifications'
  | 'security'
  | 'devices'
  | 'activity'
  | 'backup'
  | 'storage'
  | 'pwa';

const SCOPE_LABELS: Record<NotificationPreferences['scope'], string> = {
  all: 'Todos los partes',
  assigned_or_created: 'Asignados o creados',
  assigned_only: 'Solo asignados',
  none: 'Silenciado',
};

function ProfileAccordionCard({
  icon,
  title,
  subtitle,
  badge,
  isOpen,
  onToggle,
  children,
}: {
  icon: ReactNode;
  title: string;
  subtitle: string;
  badge?: { label: string; className: string };
  isOpen: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className={`bg-white rounded-md shadow-card border transition-colors ${
        isOpen
          ? 'border-navy/35 border-l-4 border-l-magenta'
          : 'border-border/60 hover:border-navy/30'
      }`}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left"
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div className="w-9 h-9 rounded-sm bg-off-white border border-border/70 flex items-center justify-center flex-shrink-0">
            {icon}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm sm:text-base font-bold text-charcoal truncate">
                {title}
              </h2>
              {badge && (
                <span
                  className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded-sm whitespace-nowrap ${badge.className}`}
                >
                  {badge.label}
                </span>
              )}
            </div>
            <p className="text-xs text-mid-grey truncate mt-0.5">{subtitle}</p>
          </div>
        </div>
        <ChevronDown
          size={18}
          className={`text-mid-grey flex-shrink-0 transition-transform duration-200 ${
            isOpen ? 'rotate-180 text-navy' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div className="px-4 sm:px-5 pb-5 pt-3 border-t border-border/70">{children}</div>
      )}
    </div>
  );
}

function ProfileContentInner({
  profile,
  signOut,
  signOutAllDevices,
  refreshProfile,
}: {
  profile: NonNullable<ReturnType<typeof useAuth>['profile']>;
  signOut: () => Promise<void>;
  signOutAllDevices: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}) {
  const { isInstalled, isIOSBrowser, canInstall, triggerInstall } = usePWAInstall();

  const [fullName, setFullName] = useState(profile.full_name);
  const [phone, setPhone] = useState(profile.phone || '');
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferences>(() =>
    normalizeNotificationPreferences(
      profile.notification_preferences,
      profile.role,
      profile.notification_level
    )
  );
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [savingNotifs, setSavingNotifs] = useState(false);
  const [notifSavedMsg, setNotifSavedMsg] = useState<string | null>(null);
  const [notifErrorMsg, setNotifErrorMsg] = useState<string | null>(null);

  const [subs, setSubs] = useState<PushSubscriptionRecord[]>([]);
  const [currentEndpoint, setCurrentEndpoint] = useState<string | null>(null);
  const [activatingPush, setActivatingPush] = useState(false);
  const [testingPush, setTestingPush] = useState(false);
  const [pushFeedback, setPushFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  // Cambio de contraseña
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPass, setChangingPass] = useState(false);
  const [passMsg, setPassMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [backupFeedback, setBackupFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [openSection, setOpenSection] = useState<ProfileSectionId | null>(null);

  const toggleSection = (sectionId: ProfileSectionId) => {
    setOpenSection((prev) => (prev === sectionId ? null : sectionId));
  };

  const handleDownloadAdminBackup = async () => {
    if (profile.role !== 'admin') return;
    setExportingBackup(true);
    setBackupFeedback(null);
    try {
      const { exportAdminGlobalBackupJson } = await import('@/lib/admin-backup');
      const { filename, counts } = await exportAdminGlobalBackupJson(profile);
      setBackupFeedback({
        type: 'ok',
        text: `Descargado ${filename} (${counts.tasks} partes, ${counts.customers} clientes, ${counts.equipments} equipos, ${counts.partsCatalog} productos y ${counts.profiles} usuarios).`,
      });
    } catch (err) {
      setBackupFeedback({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'No se pudo descargar la copia de seguridad global.',
      });
    } finally {
      setExportingBackup(false);
    }
  };

  const loadSubs = useCallback(async () => {
    await Promise.resolve();
    const [data, endpoint] = await Promise.all([
      listPushSubscriptions(profile.id),
      getCurrentDevicePushEndpoint(),
    ]);
    setSubs(data);
    setCurrentEndpoint(endpoint);
  }, [profile.id]);

  useEffect(() => {
    const t = setTimeout(() => void loadSubs(), 0);
    return () => clearTimeout(t);
  }, [loadSubs]);

  const isAdmin = profile.role === 'admin';
  const canEditOwnNotifications =
    profile.role === 'admin' || profile.role === 'coordinator';
  const isCurrentDeviceLinked = Boolean(
    currentEndpoint && subs.some((s) => s.endpoint === currentEndpoint)
  );
  const pushSupportStatus = getPushSupportStatus();

  const handleActivatePushDevice = async (forceResubscribe = false) => {
    setActivatingPush(true);
    setPushFeedback(null);
    try {
      const sub = await subscribeToBrowserPush({ forceResubscribe });
      const label = detectDeviceLabel();
      await savePushSubscription(profile.id, sub, label);
      await loadSubs();
      setPushFeedback({
        type: 'ok',
        text: `Dispositivo "${label}" vinculado. Recibirás avisos Push incluso con la app cerrada.`,
      });
    } catch (err) {
      setPushFeedback({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'No se pudieron activar las notificaciones Push en este dispositivo.',
      });
    } finally {
      setActivatingPush(false);
    }
  };

  const handleTestPush = async () => {
    setTestingPush(true);
    setPushFeedback(null);
    try {
      const count = await sendServerTestPush(profile.id);
      if (count > 0) {
        setPushFeedback({
          type: 'ok',
          text: `Notificación Push real enviada a ${count} dispositivo(s) vinculados.`,
        });
      } else {
        await loadSubs();
        setPushFeedback({
          type: 'err',
          text: 'El servidor Push rechazó la suscripción antigua de este dispositivo. Pulsa "Activar / Re-vincular este dispositivo" para renovarla con las claves actuales.',
        });
      }
    } catch (err) {
      setPushFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error enviando notificación de prueba.',
      });
    } finally {
      setTestingPush(false);
    }
  };

  const handleRemoveDevice = async (subId: string) => {
    setPushFeedback(null);
    try {
      await removePushSubscription(subId);
      await loadSubs();
      setPushFeedback({
        type: 'ok',
        text: 'Dispositivo antiguo desvinculado de tu cuenta.',
      });
    } catch (err) {
      setPushFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'No se pudo desvincular el dispositivo.',
      });
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg(null);
    try {
      await updateProfile(profile.id, {
        full_name: fullName.trim(),
        phone: phone.trim() || null,
      });
      await refreshProfile();
      setSavedMsg('Datos personales guardados.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveNotifications = async () => {
    if (!canEditOwnNotifications) return;
    setSavingNotifs(true);
    setNotifSavedMsg(null);
    setNotifErrorMsg(null);
    try {
      const isProjectCoord =
        profile.role !== 'admin' && resolveDepartment(profile.department) === 'project';
      const sanitizedPrefs: NotificationPreferences = {
        ...notifPrefs,
        task_types: isProjectCoord
          ? {
              ...notifPrefs.task_types,
              rma_incident: false,
              cxc_incident: false,
            }
          : notifPrefs.task_types,
        allow_user_override: true,
      };
      await updateProfile(profile.id, {
        notification_preferences: sanitizedPrefs,
      });
      await refreshProfile();
      setNotifSavedMsg('Preferencias de notificaciones actualizadas.');
    } catch (err) {
      setNotifErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudieron guardar las preferencias de notificaciones.'
      );
    } finally {
      setSavingNotifs(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPassMsg(null);
    const check = validatePasswordStrength(newPassword);
    if (!check.valid) {
      setPassMsg({
        type: 'err',
        text: check.error || 'La nueva contraseña no cumple los requisitos.',
      });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPassMsg({
        type: 'err',
        text: 'La nueva contraseña y su confirmación no coinciden.',
      });
      return;
    }
    setChangingPass(true);
    try {
      await changeOwnPassword(currentPassword, newPassword, profile);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPassMsg({ type: 'ok', text: 'Contraseña actualizada correctamente.' });
    } catch (err) {
      setPassMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'No se pudo cambiar la contraseña.',
      });
    } finally {
      setChangingPass(false);
    }
  };

  const scopeSummaryLabel = SCOPE_LABELS[notifPrefs.scope] || 'Configurado';
  const pushSummaryLabel = notifPrefs.push_enabled ? 'Push activo' : 'Push desactivado';
  const storageScopeText = isAdmin
    ? 'Ámbito global (Tech + Project + huérfanos)'
    : `Departamento ${resolveDepartment(profile.department) === 'tech' ? 'Tech SAT' : 'Project'}`;

  return (
    <div className="p-4 sm:p-6 max-w-2xl mx-auto space-y-4">
      {/* Tarjeta cabecera de usuario */}
      <div className="bg-navy text-white rounded-md p-5 flex items-center gap-4 shadow-card border-b-4 border-magenta">
        <div className="w-14 h-14 rounded-full bg-magenta flex items-center justify-center text-xl font-bold flex-shrink-0">
          {profile.full_name.slice(0, 2).toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-bold truncate">{profile.full_name}</h1>
          <p className="text-xs text-white/75 truncate">{profile.email}</p>
          <span className="inline-block mt-1.5 px-2 py-0.5 bg-white/15 text-[11px] font-bold uppercase tracking-wider rounded-sm">
            {getUserRoleDisplayLabel(profile)}
          </span>
        </div>
      </div>

      {/* Acordeón compacto de configuración (plegado por defecto para evitar scroll largo) */}
      <div className="space-y-2.5">
        {/* 1. Datos Personales */}
        <ProfileAccordionCard
          icon={<UserIcon size={18} className="text-navy" />}
          title="Datos Personales"
          subtitle={`${profile.full_name} · ${profile.phone?.trim() || 'Sin teléfono de contacto'}`}
          isOpen={openSection === 'personal'}
          onToggle={() => toggleSection('personal')}
        >
          <form onSubmit={handleSaveProfile} className="space-y-4">
            <div>
              <label className="block text-sm font-semibold text-dark-grey mb-1">
                Nombre completo
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal focus:outline-none focus:ring-2 focus:ring-navy"
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-dark-grey mb-1">
                Teléfono de contacto
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+34 600 000 000"
                className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal focus:outline-none focus:ring-2 focus:ring-navy"
              />
            </div>

            {savedMsg && (
              <div className="p-3 bg-success/10 border-l-4 border-success text-xs font-semibold text-success flex items-center gap-2">
                <Check size={15} /> {savedMsg}
              </div>
            )}

            <Button type="submit" isLoading={saving} className="w-full sm:w-auto">
              Guardar datos personales
            </Button>
          </form>
        </ProfileAccordionCard>

        {/* 2. Configuración de Notificaciones y Push */}
        <ProfileAccordionCard
          icon={<Bell size={18} className="text-magenta" />}
          title="Configuración de Notificaciones y Push"
          subtitle={`${scopeSummaryLabel} · ${pushSummaryLabel}`}
          isOpen={openSection === 'notifications'}
          onToggle={() => toggleSection('notifications')}
        >
          <div className="space-y-4">
            {(isAdmin || profile.role === 'coordinator') && (
              <div className="flex justify-end">
                <Link
                  href="/users"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-navy text-white hover:bg-navy-dark rounded-sm"
                >
                  <Shield size={13} />{' '}
                  {isAdmin ? 'Gestionar equipo en Usuarios' : 'Ver equipo en Usuarios'}
                </Link>
              </div>
            )}

            <NotificationPreferencesEditor
              value={notifPrefs}
              onChange={setNotifPrefs}
              readOnly={!canEditOwnNotifications}
              showMorningDigest={profile.role !== 'technician'}
              targetDepartment={
                profile?.role === 'admin' ? null : resolveDepartment(profile?.department)
              }
            />

            {canEditOwnNotifications && (
              <div className="space-y-3 pt-2 border-t border-border/60">
                {notifErrorMsg && (
                  <div className="p-3 bg-danger/10 border-l-4 border-danger text-xs font-semibold text-danger">
                    {notifErrorMsg}
                  </div>
                )}
                {notifSavedMsg && (
                  <div className="p-3 bg-success/10 border-l-4 border-success text-xs font-semibold text-success flex items-center gap-2">
                    <Check size={15} /> {notifSavedMsg}
                  </div>
                )}
                <Button
                  type="button"
                  onClick={handleSaveNotifications}
                  isLoading={savingNotifs}
                  className="w-full sm:w-auto"
                >
                  Guardar preferencias de notificaciones
                </Button>
              </div>
            )}
          </div>
        </ProfileAccordionCard>

        {/* 3. Seguridad y Contraseña */}
        <ProfileAccordionCard
          icon={<KeyRound size={18} className="text-navy" />}
          title="Seguridad y Contraseña"
          subtitle="Actualiza tu contraseña de acceso (mín. 10 caracteres)"
          isOpen={openSection === 'security'}
          onToggle={() => toggleSection('security')}
        >
          <form onSubmit={handleChangePassword} className="space-y-4">
            <div>
              <label className="block text-sm font-semibold text-dark-grey mb-1">
                Contraseña actual *
              </label>
              <input
                type="password"
                required
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal focus:outline-none focus:ring-2 focus:ring-navy"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div>
                <label className="block text-sm font-semibold text-dark-grey mb-1">
                  Nueva contraseña *
                </label>
                <input
                  type="password"
                  required
                  minLength={10}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="••••••••••"
                  className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal focus:outline-none focus:ring-2 focus:ring-navy"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-dark-grey mb-1">
                  Confirmar contraseña *
                </label>
                <input
                  type="password"
                  required
                  minLength={10}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="••••••••••"
                  className="w-full px-3 py-2.5 bg-bg-input border border-border text-charcoal focus:outline-none focus:ring-2 focus:ring-navy"
                />
              </div>
            </div>

            <p className="text-xs text-mid-grey">
              Mínimo 10 caracteres, combinando letras y números.
            </p>

            {passMsg && (
              <div
                className={`p-3 border-l-4 text-xs font-semibold ${
                  passMsg.type === 'ok'
                    ? 'bg-success/10 border-success text-success'
                    : 'bg-danger/10 border-danger text-danger'
                }`}
              >
                {passMsg.text}
              </div>
            )}

            <Button type="submit" variant="primary" isLoading={changingPass} className="w-full sm:w-auto">
              Actualizar contraseña
            </Button>
          </form>
        </ProfileAccordionCard>

        {/* 4. Dispositivos Push vinculados */}
        <ProfileAccordionCard
          icon={<Smartphone size={18} className="text-magenta" />}
          title={`Dispositivos Push vinculados (${subs.length})`}
          subtitle="Vincula este móvil o PC para recibir alertas con la app cerrada"
          badge={
            isCurrentDeviceLinked
              ? { label: 'Este dispositivo activo', className: 'bg-success/15 text-success' }
              : { label: 'Sin vincular', className: 'bg-amber-100 text-amber-800' }
          }
          isOpen={openSection === 'devices'}
          onToggle={() => toggleSection('devices')}
        >
          <div className="space-y-3">
            <p className="text-xs text-mid-grey leading-relaxed">
              Si has cambiado de móvil o ordenador, activa las notificaciones Push aquí para vincular
              este dispositivo y recibir alertas <strong>aunque tengas la aplicación cerrada</strong>.
              Las reglas sobre qué tipos de aviso recibes las sigue gestionando el Administrador.
            </p>

            {!notifPrefs.push_enabled && (
              <div className="p-3 bg-amber-50 border-l-4 border-amber-500 text-xs text-charcoal">
                Puedes vincular este dispositivo ahora, pero actualmente el Administrador tiene
                desactivado el canal Push para tu usuario.
              </div>
            )}

            {pushSupportStatus === 'ios_requires_install' && (
              <div className="p-3 bg-navy/5 border-l-4 border-navy text-xs text-dark-grey">
                <strong>iPhone / iPad:</strong> para recibir avisos con la app cerrada, pulsa{' '}
                <em>Compartir → Añadir a pantalla de inicio</em> en Safari y abre VistaSatPRO desde el
                icono instalado.
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="accent"
                size="sm"
                isLoading={activatingPush}
                onClick={() => handleActivatePushDevice(true)}
              >
                <BellRing size={15} />{' '}
                {isCurrentDeviceLinked
                  ? 'Re-vincular este dispositivo'
                  : 'Activar Push en este dispositivo'}
              </Button>

              {subs.length > 0 && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  isLoading={testingPush}
                  onClick={handleTestPush}
                >
                  <Send size={14} /> Probar Push
                </Button>
              )}
            </div>

            {pushFeedback && (
              <div
                className={`p-3 border-l-4 text-xs font-semibold ${
                  pushFeedback.type === 'ok'
                    ? 'bg-success/10 border-success text-success'
                    : 'bg-danger/10 border-danger text-danger'
                }`}
              >
                {pushFeedback.text}
              </div>
            )}

            {subs.length === 0 ? (
              <p className="text-xs text-mid-grey bg-off-white p-3 border border-border rounded-sm">
                No hay dispositivos Push vinculados actualmente a tu cuenta.
              </p>
            ) : (
              <div className="space-y-2">
                {subs.map((sub) => {
                  const isThisDevice = Boolean(currentEndpoint && sub.endpoint === currentEndpoint);
                  return (
                    <div
                      key={sub.id}
                      className="flex items-center justify-between gap-2.5 p-2.5 bg-off-white border border-border rounded-sm"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Smartphone size={16} className="text-navy flex-shrink-0" />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-charcoal truncate flex items-center gap-1.5">
                            {sub.device_label || 'Dispositivo registrado'}
                            {isThisDevice && (
                              <span className="text-[10px] px-1.5 py-0.5 bg-success/15 text-success rounded-xs uppercase">
                                Actual
                              </span>
                            )}
                          </p>
                          <p className="text-[11px] text-mid-grey">
                            Activo desde {new Date(sub.created_at).toLocaleDateString('es-ES')}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveDevice(sub.id)}
                        className="p-1.5 text-mid-grey hover:text-danger flex-shrink-0"
                        aria-label={`Desvincular ${sub.device_label || 'dispositivo'}`}
                        title="Desvincular dispositivo antiguo"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </ProfileAccordionCard>

        {/* 5. Mi actividad reciente */}
        <ProfileAccordionCard
          icon={<History size={18} className="text-magenta" />}
          title="Mi actividad reciente (últimas 20 acciones)"
          subtitle="Consulta tus últimos cambios y pulsa para ir directo al parte"
          isOpen={openSection === 'activity'}
          onToggle={() => toggleSection('activity')}
        >
          <UserActivityTimeline targetUser={profile} viewer={profile} compact />
        </ProfileAccordionCard>

        {/* 6. Copia de seguridad global (solo Administradores) */}
        {profile.role === 'admin' && (
          <ProfileAccordionCard
            icon={<DatabaseBackup size={18} className="text-magenta" />}
            title="Copia de Seguridad Global (Admin)"
            subtitle="Descarga en JSON todos los partes, clientes, equipos, productos y usuarios"
            isOpen={openSection === 'backup'}
            onToggle={() => toggleSection('backup')}
          >
            <div className="space-y-3">
              <p className="text-xs text-mid-grey leading-relaxed">
                Descarga en 1 clic un respaldo completo en JSON con todos los partes (incluyendo Papelera), clientes, Parque / Reparaciones, catálogo de productos y usuarios.
              </p>
              {backupFeedback && (
                <p
                  className={`text-xs px-3 py-2 border-l-4 rounded-xs ${
                    backupFeedback.type === 'ok'
                      ? 'bg-emerald-50 border-success text-charcoal'
                      : 'bg-red-50 border-danger text-danger'
                  }`}
                >
                  {backupFeedback.text}
                </p>
              )}
              <Button
                type="button"
                size="sm"
                variant="primary"
                isLoading={exportingBackup}
                onClick={handleDownloadAdminBackup}
              >
                <DatabaseBackup size={14} /> Descargar Backup Completo (.json)
              </Button>
            </div>
          </ProfileAccordionCard>
        )}

        {/* 7. Monitor de almacenamiento y limpieza manual (Admin / Coordinador) */}
        {(profile.role === 'admin' || profile.role === 'coordinator') && (
          <ProfileAccordionCard
            icon={<HardDrive size={18} className="text-magenta" />}
            title="Monitor de Almacenamiento y Limpieza Manual"
            subtitle={`${storageScopeText} · Control 100% manual`}
            isOpen={openSection === 'storage'}
            onToggle={() => toggleSection('storage')}
          >
            <StorageMonitorCard profile={profile} embedded />
          </ProfileAccordionCard>
        )}

        {/* 8. Instalación como App (PWA) */}
        <ProfileAccordionCard
          icon={<Download size={18} className="text-navy" />}
          title="Instalación como App (PWA)"
          subtitle={
            isInstalled
              ? 'Ejecutándose como aplicación instalada en este dispositivo'
              : isIOSBrowser
              ? 'En iPhone: usa Compartir → Añadir a pantalla de inicio en Safari'
              : 'Instala VistaSatPRO en la pantalla de inicio para acceso directo'
          }
          badge={
            isInstalled
              ? { label: 'Instalada', className: 'bg-success/15 text-success' }
              : undefined
          }
          isOpen={openSection === 'pwa'}
          onToggle={() => toggleSection('pwa')}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-mid-grey">
              {isInstalled
                ? 'Ejecutándose en modo nativo instalado (standalone).'
                : isIOSBrowser
                ? 'En iPhone: usa Compartir → Añadir a pantalla de inicio en Safari.'
                : 'Instala VistaSatPRO en la pantalla de inicio para acceso directo.'}
            </p>
            {canInstall && !isInstalled && (
              <Button size="sm" variant="secondary" onClick={triggerInstall}>
                <Download size={15} /> Instalar App
              </Button>
            )}
          </div>
        </ProfileAccordionCard>
      </div>

      {/* Manual de Usuario oficial (PDF) — Siempre visible */}
      <div className="bg-white rounded-md shadow-card p-5 space-y-3 border border-border/60">
        <div className="flex items-center gap-2 border-b border-border pb-3">
          <BookOpen size={18} className="text-navy" />
          <div>
            <h2 className="text-base font-bold text-charcoal">Manual de Usuario (PDF)</h2>
            <p className="text-xs text-mid-grey">
              Guía práctica por roles y departamentos: cómo abrir partes, crear clientes, validación CXC y media mensual, parque del cliente, buscador 360°, firma móvil, calendario y dudas frecuentes.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={MANUAL_PDF_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-bold bg-navy text-white hover:bg-navy-dark rounded-sm min-h-[38px] transition-colors"
          >
            <ExternalLink size={14} /> Abrir Manual (PDF)
          </a>
          <a
            href={MANUAL_PDF_URL}
            download="Manual_Usuario_VistaSatPRO.pdf"
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-bold border-2 border-navy text-navy hover:bg-navy hover:text-white rounded-sm min-h-[38px] transition-colors"
          >
            <Download size={14} /> Descargar PDF
          </a>
        </div>
      </div>

      {/* Cerrar sesión — Siempre visible */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Button variant="secondary" className="w-full" onClick={signOutAllDevices}>
          <KeyRound size={16} /> Cerrar sesión en todos los dispositivos
        </Button>
        <Button variant="danger" className="w-full" onClick={signOut}>
          <LogOut size={16} /> Cerrar sesión
        </Button>
      </div>
    </div>
  );
}
