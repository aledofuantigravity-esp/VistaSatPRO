'use client';

import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  Clock,
  Copy,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Shield,
  Smartphone,
  Trash2,
  UserCheck,
  UserX,
  Users as UsersIcon,
  Wrench,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { NotificationPreferencesEditor } from '@/components/users/NotificationPreferencesEditor';
import { UserActivityTimeline } from '@/components/users/UserActivityTimeline';
import { useAuth } from '@/hooks/useAuth';
import {
  canDeleteTargetUser,
  canManageTargetUser,
  DEPARTMENT_META,
  DEPARTMENT_ORDER,
  filterProfilesByDepartmentScope,
  getEffectiveDepartmentScope,
  getScopeDisplayLabel,
  getUserRoleDisplayLabel,
  resolveDepartment,
} from '@/lib/departments';
import {
  adminDeleteUser,
  adminListUserPushSubscriptions,
  adminResetUserPassword,
  adminRevokeUserPushSubscription,
  adminSendTestPushToUser,
  adminUpdateUserProfile,
  createUserAccount,
  listProfiles,
  listTasks,
} from '@/lib/data-service';
import {
  normalizeNotificationPreferences,
  summarizeNotificationPreferences,
} from '@/lib/notification-preferences';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { generateStrongPassword, validatePasswordStrength } from '@/lib/security';
import { useAppCache } from '@/store/app-cache';
import {
  type Department,
  type NotificationPreferences,
  type Profile,
  type PushSubscriptionRecord,
  type Task,
  type UserRole,
} from '@/types/database';

export default function UsersPage() {
  return <UsersContent />;
}

function isUserRecentlyActive(u: Profile, liveIds: Set<string>, currentId: string): boolean {
  if (u.id === currentId) return true;
  if (liveIds.has(u.id)) return true;
  if (!u.is_online || !u.last_seen_at) return false;
  const ageMs = Date.now() - new Date(u.last_seen_at).getTime();
  return ageMs < 2 * 60 * 1000; // Considerado en línea si hubo heartbeat < 2 min
}

function UsersContent() {
  const { profile, onlineUserIds } = useAuth();
  const channelUid = useId();
  const cachedProfiles = useAppCache((s) => s.profiles);
  const profilesLoadedAt = useAppCache((s) => s.profilesLoadedAt);
  const cachedTasks = useAppCache((s) => s.tasks);
  const adminDepartmentScope = useAppCache((s) => s.adminDepartmentScope);
  const effectiveScope = getEffectiveDepartmentScope(profile, adminDepartmentScope);
  const isAdmin = profile?.role === 'admin';

  const [users, setUsers] = useState<Profile[]>(cachedProfiles);
  const [tasks, setTasks] = useState<Task[]>(cachedTasks);
  const liveOnlineIds = useMemo(() => new Set(onlineUserIds), [onlineUserIds]);
  const [loading, setLoading] = useState(!profilesLoadedAt);
  const [showCreate, setShowCreate] = useState(false);
  const [editingUser, setEditingUser] = useState<Profile | null>(null);

  // Formulario creación / edición
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('technician');
  const [department, setDepartment] = useState<Department>('tech');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [modalTab, setModalTab] = useState<
    'profile' | 'notifications' | 'password' | 'activity'
  >('profile');

  // Restablecimiento de contraseña por el Administrador
  const [resetPassword, setResetPassword] = useState('');
  const [resetPasswordConfirm, setResetPasswordConfirm] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [copiedResetPassword, setCopiedResetPassword] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  // Preferencias granulares y dispositivos Push del usuario en edición
  const [notifDraft, setNotifDraft] = useState<NotificationPreferences | null>(null);
  const [notifSubs, setNotifSubs] = useState<PushSubscriptionRecord[]>([]);
  const [notifFeedback, setNotifFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  // Eliminación permanente de usuario (exclusivo Administrador)
  const [pageBanner, setPageBanner] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [deletingTarget, setDeletingTarget] = useState<Profile | null>(null);
  const [reassignTechId, setReassignTechId] = useState('');
  const [deleteConfirmed, setDeleteConfirmed] = useState(false);
  const [deletingUser, setDeletingUser] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const profileId = profile?.id;
  const profileRole = profile?.role;
  const profileDepartment = profile?.department ?? null;

  const load = useCallback(async (silent = false) => {
    if (!profileId || !profileRole) return;
    await Promise.resolve();
    try {
      const viewer = {
        id: profileId,
        role: profileRole,
        department: profileDepartment,
      } as Profile;
      const [u, t] = await Promise.all([
        listProfiles({ force: silent }),
        listTasks(viewer, { force: silent }),
      ]);
      setUsers(u);
      setTasks(t);
    } finally {
      setLoading(false);
    }
  }, [profileId, profileRole, profileDepartment]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const loadProfilesOnly = useCallback(async () => {
    if (!profileId || !profileRole) return;
    const u = await listProfiles({ force: true });
    setUsers(u);
  }, [profileId, profileRole]);

  // Escucha en vivo de presencia y cambios en profiles sin re-descargar la lista completa de partes
  useEffect(() => {
    if (profileRole !== 'admin' && profileRole !== 'coordinator') return;

    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadProfilesOnly();
      }
    }, 60_000);

    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      return () => {
        clearInterval(interval);
      };
    }

    const channel = supabase
      .channel(`profiles-admin-watch:${channelUid}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'profiles' },
        (payload) => {
          const updated = payload.new as Profile | undefined;
          if (!updated?.id) return;
          useAppCache.getState().upsertProfile(updated);
          setUsers((prev) =>
            prev.some((p) => p.id === updated.id)
              ? prev.map((p) => (p.id === updated.id ? updated : p))
              : [...prev, updated]
          );
        }
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'profiles' },
        (payload) => {
          const deletedId = (payload.old as { id?: string } | undefined)?.id;
          if (!deletedId) return;
          useAppCache.getState().removeProfile(deletedId);
          setUsers((prev) => prev.filter((p) => p.id !== deletedId));
        }
      )
      .subscribe();

    return () => {
      clearInterval(interval);
      void supabase.removeChannel(channel);
    };
  }, [profileRole, channelUid, load, loadProfilesOnly]);

  const visibleUsers = useMemo(() => {
    if (!profile) return [];
    const scoped = filterProfilesByDepartmentScope(users, effectiveScope, {
      includeAdmins: profile.role === 'admin',
    });
    if (profile.role === 'admin') return scoped;
    if (profile.role === 'coordinator') {
      return scoped.filter((u) => u.id === profile.id || canManageTargetUser(profile, u));
    }
    return [];
  }, [users, profile, effectiveScope]);

  if (!profile) return null;

  if (profile.role !== 'admin' && profile.role !== 'coordinator') {
    return (
      <div className="p-6 text-center">
        <Shield size={40} className="text-danger mx-auto mb-2" />
        <h1 className="text-lg font-bold text-charcoal">
          Acceso restringido a Coordinación y Administración
        </h1>
        <p className="text-sm text-mid-grey mt-1">
          Los técnicos no tienen acceso a la gestión de usuarios y permisos del equipo.
        </p>
      </div>
    );
  }

  const openCreateModal = () => {
    setEditingUser(null);
    setModalTab('profile');
    setFullName('');
    setEmail('');
    setPhone('');
    setPassword('');
    setRole('technician');
    setDepartment(
      isAdmin
        ? effectiveScope === 'all'
          ? 'tech'
          : effectiveScope
        : resolveDepartment(profile.department)
    );
    setNotifDraft(null);
    setNotifSubs([]);
    setNotifFeedback(null);
    setResetPassword('');
    setResetPasswordConfirm('');
    setShowResetPassword(false);
    setCopiedResetPassword(false);
    setPasswordFeedback(null);
    setFormError(null);
    setShowCreate(true);
  };

  const openEditModal = async (
    u: Profile,
    initialTab: 'profile' | 'notifications' | 'password' | 'activity' = 'profile'
  ) => {
    if (u.id !== profile.id && !canManageTargetUser(profile, u)) {
      return;
    }
    setEditingUser(u);
    setModalTab(initialTab);
    setFullName(u.full_name);
    setEmail(u.email);
    setPhone(u.phone || '');
    setPassword('');
    setRole(u.role);
    setDepartment(resolveDepartment(u.department));
    setNotifDraft(
      normalizeNotificationPreferences(
        u.notification_preferences,
        u.role,
        u.notification_level
      )
    );
    setNotifSubs([]);
    setNotifFeedback(null);
    setResetPassword('');
    setResetPasswordConfirm('');
    setShowResetPassword(false);
    setCopiedResetPassword(false);
    setPasswordFeedback(null);
    setFormError(null);
    setShowCreate(true);

    const subs = await adminListUserPushSubscriptions(u.id);
    setNotifSubs(subs);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setNotifFeedback(null);

    if (!editingUser) {
      const check = validatePasswordStrength(password);
      if (!check.valid) {
        setFormError(check.error || 'La contraseña inicial no cumple los requisitos.');
        return;
      }
    } else if (fullName.trim().length < 2) {
      setModalTab('profile');
      setFormError('El nombre completo debe tener al menos 2 caracteres.');
      return;
    }

    const nextRole: UserRole =
      editingUser && editingUser.id === profile.id
        ? editingUser.role
        : !isAdmin && role === 'admin'
        ? 'coordinator'
        : role;
    const resolvedDepartment: Department | null =
      nextRole === 'admin'
        ? null
        : isAdmin
        ? department
        : resolveDepartment(profile.department);

    setSaving(true);
    try {
      if (editingUser) {
        await adminUpdateUserProfile(editingUser.id, {
          full_name: fullName.trim(),
          phone: phone.trim() || null,
          role: nextRole,
          department: resolvedDepartment,
          ...(notifDraft
            ? {
                notification_preferences: {
                  ...notifDraft,
                  task_types:
                    nextRole !== 'admin' && resolvedDepartment === 'project'
                      ? {
                          ...notifDraft.task_types,
                          rma_incident: false,
                          cxc_incident: false,
                        }
                      : nextRole !== 'admin' && resolvedDepartment === 'tech'
                      ? {
                          ...notifDraft.task_types,
                          project_incident: false,
                        }
                      : notifDraft.task_types,
                  allow_user_override:
                    nextRole === 'admin' || nextRole === 'coordinator',
                },
              }
            : {}),
        });
      } else {
        await createUserAccount({
          email,
          password,
          full_name: fullName,
          phone,
          role: nextRole,
          department: resolvedDepartment,
        });
      }
      setShowCreate(false);
      setEditingUser(null);
      await load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Error al guardar el usuario');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (u: Profile) => {
    await adminUpdateUserProfile(u.id, { is_active: !u.is_active });
    await load();
  };

  const changeRole = async (u: Profile, newRole: UserRole) => {
    await adminUpdateUserProfile(u.id, { role: newRole });
    await load();
  };

  const handleGenerateResetPassword = () => {
    const generated = generateStrongPassword(12);
    setResetPassword(generated);
    setResetPasswordConfirm(generated);
    setShowResetPassword(true);
    setCopiedResetPassword(false);
    setPasswordFeedback(null);
  };

  const handleCopyResetPassword = async () => {
    if (!resetPassword) return;
    try {
      await navigator.clipboard.writeText(resetPassword);
      setCopiedResetPassword(true);
      setTimeout(() => setCopiedResetPassword(false), 2000);
    } catch {
      setPasswordFeedback({
        type: 'err',
        text: 'No se pudo copiar al portapapeles automáticamente.',
      });
    }
  };

  const handleAdminResetPassword = async () => {
    if (!editingUser) return;
    setPasswordFeedback(null);

    const check = validatePasswordStrength(resetPassword);
    if (!check.valid) {
      setPasswordFeedback({
        type: 'err',
        text: check.error || 'La nueva contraseña no cumple los requisitos mínimos.',
      });
      return;
    }

    if (resetPassword !== resetPasswordConfirm) {
      setPasswordFeedback({
        type: 'err',
        text: 'La nueva contraseña y su confirmación no coinciden.',
      });
      return;
    }

    setSavingPassword(true);
    try {
      await adminResetUserPassword(editingUser.id, resetPassword);
      setResetPassword('');
      setResetPasswordConfirm('');
      setShowResetPassword(false);
      setCopiedResetPassword(false);
      setPasswordFeedback({
        type: 'ok',
        text: `Contraseña de ${editingUser.full_name} actualizada y sesión anterior cerrada correctamente.`,
      });
      await load(true);
    } catch (err) {
      setPasswordFeedback({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'No se pudo actualizar la contraseña del usuario.',
      });
    } finally {
      setSavingPassword(false);
    }
  };

  const handleAdminSendTestPush = async () => {
    if (!editingUser) return;
    setNotifFeedback(null);
    try {
      const { sent } = await adminSendTestPushToUser(editingUser.id);
      setNotifFeedback({
        type: sent > 0 ? 'ok' : 'err',
        text:
          sent > 0
            ? `Push de prueba enviado a ${sent} dispositivo(s) de ${editingUser.full_name}.`
            : `${editingUser.full_name} no tiene dispositivos Push activos registrados.`,
      });
    } catch (err) {
      setNotifFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error enviando Push de prueba.',
      });
    }
  };

  const handleAdminRevokeSub = async (subId: string) => {
    if (!editingUser) return;
    try {
      await adminRevokeUserPushSubscription(editingUser.id, subId);
      setNotifSubs((prev) => prev.filter((s) => s.id !== subId));
      setNotifFeedback({
        type: 'ok',
        text: 'Suscripción Push revocada para ese dispositivo.',
      });
    } catch (err) {
      setNotifFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'No se pudo revocar el dispositivo.',
      });
    }
  };

  const getDeleteReassignCandidates = (target: Profile): Profile[] => {
    return users.filter((candidate) => {
      if (candidate.id === target.id) return false;
      if (!candidate.is_active || candidate.role !== 'technician') return false;
      if (target.role === 'admin') return true;
      return resolveDepartment(candidate.department) === resolveDepartment(target.department);
    });
  };

  const getOpenTasksCountForUser = (targetId: string): number =>
    tasks.filter(
      (t) =>
        t.assigned_to === targetId &&
        !t.deleted_at &&
        t.status !== 'completed' &&
        t.status !== 'cancelled'
    ).length;

  const openDeleteUserModal = (target: Profile) => {
    const otherAdmins = users.filter(
      (u) => u.id !== target.id && u.role === 'admin' && u.is_active
    ).length;
    if (!canDeleteTargetUser(profile, target, otherAdmins)) return;

    const candidates = getDeleteReassignCandidates(target);
    const openCount = getOpenTasksCountForUser(target.id);
    setReassignTechId(openCount > 0 && candidates[0] ? candidates[0].id : '');
    setDeleteConfirmed(false);
    setDeleteError(null);
    setDeletingTarget(target);
  };

  const handleConfirmDeleteUser = async () => {
    if (!deletingTarget || !deleteConfirmed) return;
    setDeletingUser(true);
    setDeleteError(null);
    const targetName = deletingTarget.full_name;
    const targetId = deletingTarget.id;

    try {
      const { reassignedTasks } = await adminDeleteUser(targetId, {
        reassignTo: reassignTechId || null,
      });
      setUsers((prev) => prev.filter((item) => item.id !== targetId));
      setDeletingTarget(null);
      setShowCreate(false);
      setEditingUser(null);
      setPageBanner({
        type: 'ok',
        text:
          reassignedTasks > 0
            ? `Usuario "${targetName}" enviado a la Papelera (${reassignedTasks} parte(s) abiertos reasignados). Recuperable durante 30 días en Cuenta → Papelera.`
            : `Usuario "${targetName}" enviado a la Papelera (recuperable durante 30 días en Cuenta → Papelera). Se conservan todos los partes e historial.`,
      });
      setTimeout(() => setPageBanner(null), 5000);
      await load(true);
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : 'No se pudo eliminar el usuario.'
      );
    } finally {
      setDeletingUser(false);
    }
  };

  const onlineCount = visibleUsers.filter((u) =>
    isUserRecentlyActive(u, liveOnlineIds, profile.id)
  ).length;

  return (
    <div className="p-4 sm:p-6 space-y-5">
      {pageBanner && (
        <div
          role="status"
          className={`p-3 border-l-4 text-xs font-bold shadow-card flex items-center justify-between gap-3 ${
            pageBanner.type === 'ok'
              ? 'bg-navy text-white border-magenta'
              : 'bg-danger/10 text-danger border-danger'
          }`}
        >
          <span>{pageBanner.text}</span>
          <button
            type="button"
            onClick={() => setPageBanner(null)}
            className="opacity-80 hover:opacity-100"
            aria-label="Cerrar aviso"
          >
            <X size={15} />
          </button>
        </div>
      )}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-charcoal flex items-center gap-2">
            <UsersIcon size={22} className="text-navy" /> Usuarios y Roles
          </h1>
          <p className="text-xs text-mid-grey mt-0.5">
            {isAdmin ? `Ámbito: ${getScopeDisplayLabel(effectiveScope)}` : `Departamento ${getScopeDisplayLabel(effectiveScope)}`} · {onlineCount} en línea ahora de {visibleUsers.length} usuarios
          </p>
        </div>

        <Button variant="accent" size="sm" onClick={openCreateModal}>
          <Plus size={16} /> Nuevo Usuario
        </Button>
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-24 bg-white rounded-md animate-pulse shadow-card" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visibleUsers.map((u) => {
            const activeTasks = tasks.filter(
              (t) =>
                t.assigned_to === u.id &&
                t.status !== 'completed' &&
                t.status !== 'cancelled'
            ).length;
            const online = u.is_active && isUserRecentlyActive(u, liveOnlineIds, profile.id);
            const notifSummary = summarizeNotificationPreferences(u);
            const canManage = canManageTargetUser(profile, u);
            const otherActiveAdminsForTarget = users.filter(
              (item) => item.id !== u.id && item.role === 'admin' && item.is_active
            ).length;
            const canDeleteUser = canDeleteTargetUser(
              profile,
              u,
              otherActiveAdminsForTarget
            );
            const deptBadgeMeta =
              u.role === 'admin' ? null : DEPARTMENT_META[resolveDepartment(u.department)];

            return (
              <div
                key={u.id}
                onClick={() => openEditModal(u, 'profile')}
                className={`bg-white rounded-md shadow-card hover:shadow-elevated transition-shadow cursor-pointer p-4 border-l-4 ${
                  u.is_active ? 'border-navy' : 'border-light-grey opacity-65'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-base font-bold text-charcoal truncate">
                        {u.full_name}
                      </h3>
                      {!u.is_active && (
                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 bg-danger/15 text-danger rounded-sm">
                          Desactivado
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-mid-grey truncate">{u.email}</p>
                    {u.phone && <p className="text-xs text-dark-grey mt-0.5">{u.phone}</p>}

                    {/* Estado de conexión en vivo y última conexión */}
                    <div className="mt-2 flex items-center gap-1.5 text-xs">
                      {online ? (
                        <span className="inline-flex items-center gap-1.5 font-bold text-success">
                          <span className="w-2 h-2 rounded-full bg-success animate-pulse" />
                          En línea ahora
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-mid-grey font-medium">
                          <Clock size={12} />
                          {u.last_seen_at
                            ? `Desconectado · Última conexión: ${new Date(
                                u.last_seen_at
                              ).toLocaleString('es-ES', {
                                dateStyle: 'short',
                                timeStyle: 'short',
                              })}`
                            : 'Desconectado · Sin conexiones registradas'}
                        </span>
                      )}
                    </div>

                    {/* Resumen visual de notificaciones y Push */}
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold rounded-sm ${
                          notifSummary.isMuted
                            ? 'bg-danger/10 text-danger'
                            : 'bg-off-white border border-border text-dark-grey'
                        }`}
                      >
                        <Bell size={10} /> {notifSummary.scopeLabel}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold rounded-sm bg-magenta/10 text-magenta">
                        <Smartphone size={10} /> {notifSummary.pushLabel}
                      </span>
                      {notifSummary.extraBadges.map((b) => (
                        <span
                          key={b}
                          className="px-2 py-0.5 text-[10px] font-semibold rounded-sm bg-navy/10 text-navy"
                        >
                          {b}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1 flex-shrink-0">
                    <span className="inline-flex items-center gap-1 px-2 py-1 bg-navy/10 text-navy text-xs font-bold rounded-sm">
                      {u.role === 'technician' ? <Wrench size={12} /> : <UserCheck size={12} />}
                      {getUserRoleDisplayLabel(u)}
                    </span>
                    {deptBadgeMeta && (
                      <span
                        className={`text-[10px] font-extrabold uppercase px-1.5 py-0.5 border rounded-xs ${deptBadgeMeta.badgeClass}`}
                      >
                        {deptBadgeMeta.label}
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-border flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-dark-grey">
                    Partes activos asignados: <strong>{activeTasks}</strong>
                  </span>

                  <div
                    className="flex flex-wrap items-center gap-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => openEditModal(u, 'activity')}
                      className="px-2.5 py-1.5 text-xs font-bold border border-navy/30 text-navy hover:bg-navy/5 inline-flex items-center gap-1"
                    >
                      <History size={13} /> Actividad
                    </button>

                    <button
                      type="button"
                      onClick={() => openEditModal(u, 'notifications')}
                      className="px-2.5 py-1.5 text-xs font-bold border border-magenta/40 text-magenta hover:bg-magenta/5 inline-flex items-center gap-1"
                    >
                      <Bell size={13} /> Notificaciones y Push
                    </button>

                    {(isAdmin || canManage) && (
                      <button
                        type="button"
                        onClick={() => openEditModal(u, 'password')}
                        className="px-2.5 py-1.5 text-xs font-bold border border-petrol/40 text-petrol hover:bg-petrol/5 inline-flex items-center gap-1"
                      >
                        <KeyRound size={13} /> Clave
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => openEditModal(u, 'profile')}
                      className="px-2.5 py-1.5 text-xs font-bold border border-border hover:bg-off-white inline-flex items-center gap-1 text-navy"
                    >
                      <Pencil size={13} /> Editar
                    </button>

                    {u.id !== profile.id && canManage && (
                      <>
                        <select
                          value={u.role}
                          onChange={(e) => changeRole(u, e.target.value as UserRole)}
                          className="text-xs bg-bg-input border border-border px-2 py-1.5"
                        >
                          <option value="technician">Técnico</option>
                          <option value="coordinator">Coordinador</option>
                          {isAdmin && <option value="admin">Admin</option>}
                        </select>

                        <button
                          type="button"
                          onClick={() => toggleActive(u)}
                          className="px-2.5 py-1.5 text-xs font-bold border border-border hover:bg-off-white inline-flex items-center gap-1"
                        >
                          {u.is_active ? (
                            <>
                              <UserX size={13} className="text-danger" /> Desactivar
                            </>
                          ) : (
                            <>
                              <UserCheck size={13} className="text-success" /> Activar
                            </>
                          )}
                        </button>

                        {canDeleteUser && (
                          <button
                            type="button"
                            onClick={() => openDeleteUserModal(u)}
                            className="px-2.5 py-1.5 text-xs font-bold border border-danger/40 text-danger hover:bg-danger/5 inline-flex items-center gap-1"
                            aria-label={`Eliminar usuario ${u.full_name}`}
                          >
                            <Trash2 size={13} /> Eliminar
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {showCreate && (
        <div className="fixed inset-0 z-50 bg-charcoal/75 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div
            className={`bg-white w-full ${
              editingUser ? 'sm:max-w-2xl' : 'sm:max-w-md'
            } rounded-t-lg sm:rounded-lg shadow-elevated overflow-hidden flex flex-col max-h-[92dvh]`}
          >
            <div className="bg-navy text-white px-5 py-4 flex items-center justify-between flex-shrink-0">
              <div className="min-w-0">
                <h2 className="text-base font-bold truncate">
                  {editingUser
                    ? `Editar Usuario · ${editingUser.full_name}`
                    : 'Alta de Nuevo Usuario'}
                </h2>
                {editingUser && (
                  <p className="text-[11px] text-white/70 truncate">
                    {getUserRoleDisplayLabel(editingUser)} · {editingUser.email}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="p-1 text-white/80 hover:text-white"
                aria-label="Cerrar ficha de usuario"
              >
                <X size={20} />
              </button>
            </div>

            {/* Pestañas + Resumen de información del usuario seleccionado */}
            {editingUser && (
              <>
                <div className="px-5 py-2.5 bg-off-white/80 border-b border-border flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-dark-grey flex-shrink-0">
                  <span>
                    Estado:{' '}
                    <strong className={editingUser.is_active ? 'text-success' : 'text-danger'}>
                      {editingUser.is_active ? 'Activo' : 'Desactivado'}
                    </strong>
                  </span>
                  <span>
                    Teléfono: <strong>{editingUser.phone || 'Sin especificar'}</strong>
                  </span>
                  <span>
                    Partes activos:{' '}
                    <strong>
                      {
                        tasks.filter(
                          (t) =>
                            t.assigned_to === editingUser.id &&
                            t.status !== 'completed' &&
                            t.status !== 'cancelled'
                        ).length
                      }
                    </strong>
                  </span>
                  <span>
                    Conexión:{' '}
                    <strong>
                      {editingUser.is_active &&
                      isUserRecentlyActive(editingUser, liveOnlineIds, profile.id)
                        ? 'En línea ahora'
                        : editingUser.last_seen_at
                        ? new Date(editingUser.last_seen_at).toLocaleString('es-ES', {
                            dateStyle: 'short',
                            timeStyle: 'short',
                          })
                        : 'Sin registro'}
                    </strong>
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 border-b border-border bg-off-white flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => setModalTab('profile')}
                    className={`py-2.5 px-2 text-xs font-bold flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                      modalTab === 'profile'
                        ? 'border-navy text-navy bg-white'
                        : 'border-transparent text-mid-grey hover:text-charcoal'
                    }`}
                  >
                    <Pencil size={13} /> <span className="truncate">Datos y Rol</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalTab('activity')}
                    className={`py-2.5 px-2 text-xs font-bold flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                      modalTab === 'activity'
                        ? 'border-navy text-navy bg-white'
                        : 'border-transparent text-mid-grey hover:text-charcoal'
                    }`}
                  >
                    <History size={13} /> <span className="truncate">Actividad</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalTab('notifications')}
                    className={`py-2.5 px-2 text-xs font-bold flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                      modalTab === 'notifications'
                        ? 'border-magenta text-magenta bg-white'
                        : 'border-transparent text-mid-grey hover:text-charcoal'
                    }`}
                  >
                    <Bell size={13} /> <span className="truncate">Alertas Push</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalTab('password')}
                    className={`py-2.5 px-2 text-xs font-bold flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                      modalTab === 'password'
                        ? 'border-petrol text-petrol bg-white'
                        : 'border-transparent text-mid-grey hover:text-charcoal'
                    }`}
                  >
                    <KeyRound size={13} /> <span className="truncate">Seguridad / Clave</span>
                  </button>
                </div>
              </>
            )}

            <form onSubmit={handleSave} className="flex flex-col flex-1 min-h-0">
              <div className="p-5 overflow-y-auto space-y-4 flex-1">
                {(!editingUser || modalTab === 'profile') && (
                  <>
                    <div>
                      <label className="block text-xs font-bold text-dark-grey uppercase mb-1">
                        Nombre completo *
                      </label>
                      <input
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Ej. Miguel Ángel Torres"
                        className="w-full px-3 py-2.5 bg-bg-input border border-border"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-dark-grey uppercase mb-1">
                        Correo electrónico *
                      </label>
                      <input
                        type="email"
                        required
                        disabled={Boolean(editingUser)}
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="miguel@empresa.com"
                        className="w-full px-3 py-2.5 bg-bg-input border border-border disabled:opacity-60"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-bold text-dark-grey uppercase mb-1">
                          Teléfono
                        </label>
                        <input
                          type="tel"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="+34 600..."
                          className="w-full px-3 py-2.5 bg-bg-input border border-border"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-dark-grey uppercase mb-1">
                          Rol *
                        </label>
                        <select
                          value={role}
                          disabled={editingUser?.id === profile.id}
                          onChange={(e) => setRole(e.target.value as UserRole)}
                          className="w-full px-3 py-2.5 bg-bg-input border border-border disabled:opacity-60"
                        >
                          <option value="technician">Técnico</option>
                          <option value="coordinator">Coordinador</option>
                          {isAdmin && <option value="admin">Administrador</option>}
                        </select>
                      </div>
                    </div>

                    {role === 'admin' ? (
                      <div className="p-2.5 bg-navy/5 border border-navy/20 text-xs text-navy font-semibold">
                        El usuario Administrador dispone de acceso Global a los departamentos Tech y Project.
                      </div>
                    ) : isAdmin ? (
                      <div>
                        <label className="block text-xs font-bold text-dark-grey uppercase mb-1">
                          Departamento *
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          {DEPARTMENT_ORDER.map((deptKey) => {
                            const active = department === deptKey;
                            return (
                              <button
                                key={deptKey}
                                type="button"
                                disabled={editingUser?.id === profile.id}
                                onClick={() => setDepartment(deptKey)}
                                className={`py-2 px-3 text-xs font-bold border rounded-xs transition-colors ${
                                  active
                                    ? deptKey === 'project'
                                      ? 'bg-petrol text-white border-petrol'
                                      : 'bg-plum text-white border-plum'
                                    : 'bg-bg-input text-charcoal border-border'
                                }`}
                              >
                                {DEPARTMENT_META[deptKey].label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      <div className="p-2.5 bg-off-white border border-border text-xs text-dark-grey">
                        Departamento asignado:{' '}
                        <strong>
                          {DEPARTMENT_META[resolveDepartment(profile.department)].label}
                        </strong>
                      </div>
                    )}

                    {editingUser && (
                      <button
                        type="button"
                        onClick={() => setModalTab('notifications')}
                        className="w-full px-3 py-2.5 text-xs font-bold border border-magenta/40 bg-magenta/5 text-magenta hover:bg-magenta/10 rounded-sm flex items-center justify-center gap-2"
                      >
                        <Bell size={14} /> Configurar notificaciones y Push de este usuario →
                      </button>
                    )}

                    {!editingUser && (
                      <div>
                        <label className="block text-xs font-bold text-dark-grey uppercase mb-1">
                          Contraseña inicial * (mín. 10 chars, letras y números)
                        </label>
                        <input
                          type="text"
                          required
                          minLength={10}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Clave temporal segura para entregar al usuario"
                          className="w-full px-3 py-2.5 bg-bg-input border border-border"
                        />
                      </div>
                    )}
                  </>
                )}

                {editingUser && modalTab === 'notifications' && notifDraft && (
                  <div className="space-y-6">
                    <NotificationPreferencesEditor
                      value={notifDraft}
                      onChange={setNotifDraft}
                      targetDepartment={role === 'admin' ? null : department}
                      showMorningDigest
                      isAdminView
                    />

                    {/* Dispositivos Push del usuario */}
                    <div className="border-t border-border pt-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-bold uppercase tracking-wider text-navy flex items-center gap-1.5">
                            <Smartphone size={14} className="text-magenta" /> Dispositivos Push
                            vinculados ({notifSubs.length})
                          </p>
                          <p className="text-[11px] text-mid-grey">
                            Envía un aviso de prueba o revoca dispositivos antiguos de este usuario.
                          </p>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={handleAdminSendTestPush}
                        >
                          <Send size={13} /> Enviar Push de prueba
                        </Button>
                      </div>

                      {notifSubs.length === 0 ? (
                        <p className="text-xs text-mid-grey bg-off-white p-3 border border-border rounded-sm">
                          Este usuario aún no ha vinculado ningún navegador o móvil para Web Push.
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {notifSubs.map((sub) => (
                            <div
                              key={sub.id}
                              className="flex items-center justify-between p-2.5 bg-off-white border border-border rounded-sm"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-charcoal truncate">
                                  {sub.device_label || 'Dispositivo registrado'}
                                </p>
                                <p className="text-[11px] text-mid-grey">
                                  Activo desde{' '}
                                  {new Date(sub.created_at).toLocaleDateString('es-ES')}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleAdminRevokeSub(sub.id)}
                                className="p-1.5 text-mid-grey hover:text-danger"
                                aria-label="Revocar dispositivo Push"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {notifFeedback && (
                      <div
                        className={`p-3 border-l-4 text-xs font-semibold ${
                          notifFeedback.type === 'ok'
                            ? 'bg-success/10 border-success text-success'
                            : 'bg-danger/10 border-danger text-danger'
                        }`}
                      >
                        {notifFeedback.text}
                      </div>
                    )}
                  </div>
                )}

                {editingUser && modalTab === 'password' && (
                  <div className="space-y-4">
                    <div className="p-3 bg-navy/5 border-l-4 border-navy text-xs text-charcoal space-y-1">
                      <p className="font-bold text-navy flex items-center gap-1.5">
                        <KeyRound size={14} /> Restablecimiento de contraseña para{' '}
                        {editingUser.full_name}
                      </p>
                      <p className="text-dark-grey">
                        Al guardar la nueva contraseña se <strong>cerrará automáticamente</strong> la
                        sesión activa de <strong>{editingUser.email}</strong> en todos sus
                        dispositivos y deberá acceder con la nueva clave.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleGenerateResetPassword}
                        className="inline-flex items-center gap-1.5 px-3 py-2 bg-navy text-white text-xs font-bold rounded-xs hover:bg-navy-dark"
                      >
                        <RefreshCw size={13} /> Generar clave segura
                      </button>

                      {resetPassword && (
                        <button
                          type="button"
                          onClick={() => void handleCopyResetPassword()}
                          className="inline-flex items-center gap-1.5 px-3 py-2 bg-off-white border border-border text-charcoal text-xs font-bold rounded-xs hover:border-navy"
                        >
                          {copiedResetPassword ? (
                            <>
                              <Check size={13} className="text-success" /> ¡Clave copiada!
                            </>
                          ) : (
                            <>
                              <Copy size={13} /> Copiar clave
                            </>
                          )}
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="admin-reset-password"
                          className="block text-xs font-bold text-dark-grey uppercase mb-1"
                        >
                          Nueva contraseña *
                        </label>
                        <div className="relative">
                          <input
                            id="admin-reset-password"
                            type={showResetPassword ? 'text' : 'password'}
                            autoComplete="new-password"
                            minLength={10}
                            value={resetPassword}
                            onChange={(e) => {
                              setResetPassword(e.target.value);
                              setCopiedResetPassword(false);
                              setPasswordFeedback(null);
                            }}
                            placeholder="Mín. 10 chars, letras y números"
                            className="w-full px-3 py-2.5 pr-10 bg-bg-input border border-border text-sm text-charcoal"
                          />
                          <button
                            type="button"
                            onClick={() => setShowResetPassword((prev) => !prev)}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-mid-grey hover:text-charcoal"
                            aria-label={
                              showResetPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'
                            }
                          >
                            {showResetPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                          </button>
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="admin-reset-password-confirm"
                          className="block text-xs font-bold text-dark-grey uppercase mb-1"
                        >
                          Confirmar contraseña *
                        </label>
                        <input
                          id="admin-reset-password-confirm"
                          type={showResetPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          minLength={10}
                          value={resetPasswordConfirm}
                          onChange={(e) => {
                            setResetPasswordConfirm(e.target.value);
                            setPasswordFeedback(null);
                          }}
                          placeholder="Repite la nueva contraseña"
                          className="w-full px-3 py-2.5 bg-bg-input border border-border text-sm text-charcoal"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2 text-[11px] font-semibold">
                      <span
                        className={`px-2 py-0.5 rounded-xs border ${
                          resetPassword.length >= 10
                            ? 'bg-success/10 border-success/40 text-success'
                            : 'bg-off-white border-border text-mid-grey'
                        }`}
                      >
                        {resetPassword.length >= 10 ? '✓' : '·'} Mín. 10 caracteres
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-xs border ${
                          /[a-zA-Z]/.test(resetPassword) && /\d/.test(resetPassword)
                            ? 'bg-success/10 border-success/40 text-success'
                            : 'bg-off-white border-border text-mid-grey'
                        }`}
                      >
                        {/[a-zA-Z]/.test(resetPassword) && /\d/.test(resetPassword) ? '✓' : '·'}{' '}
                        Letras y números
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-xs border ${
                          resetPassword.length > 0 && resetPassword === resetPasswordConfirm
                            ? 'bg-success/10 border-success/40 text-success'
                            : 'bg-off-white border-border text-mid-grey'
                        }`}
                      >
                        {resetPassword.length > 0 && resetPassword === resetPasswordConfirm
                          ? '✓'
                          : '·'}{' '}
                        Coinciden
                      </span>
                    </div>

                    {passwordFeedback && (
                      <div
                        role="alert"
                        className={`p-3 border-l-4 text-xs font-semibold ${
                          passwordFeedback.type === 'ok'
                            ? 'bg-success/10 border-success text-success'
                            : 'bg-danger/10 border-danger text-danger'
                        }`}
                      >
                        {passwordFeedback.text}
                      </div>
                    )}

                    <div className="pt-1 flex justify-end">
                      <Button
                        type="button"
                        variant="accent"
                        size="sm"
                        isLoading={savingPassword}
                        disabled={
                          !validatePasswordStrength(resetPassword).valid ||
                          resetPassword !== resetPasswordConfirm
                        }
                        onClick={() => void handleAdminResetPassword()}
                      >
                        <KeyRound size={14} /> Cambiar contraseña y cerrar sesión
                      </Button>
                    </div>

                    {isAdmin &&
                      canDeleteTargetUser(
                        profile,
                        editingUser,
                        users.filter(
                          (item) =>
                            item.id !== editingUser.id &&
                            item.role === 'admin' &&
                            item.is_active
                        ).length
                      ) && (
                        <div className="mt-4 pt-4 border-t border-danger/30 space-y-2">
                          <p className="text-xs font-extrabold uppercase tracking-wider text-danger flex items-center gap-1.5">
                            <Trash2 size={13} /> Eliminación permanente de cuenta
                          </p>
                          <p className="text-xs text-dark-grey">
                            Elimina por completo este usuario de la aplicación y su acceso en Auth.
                            Sus partes e historial permanecerán intactos.
                          </p>
                          <Button
                            type="button"
                            variant="danger"
                            size="sm"
                            onClick={() => openDeleteUserModal(editingUser)}
                          >
                            <Trash2 size={14} /> Eliminar usuario por completo...
                          </Button>
                        </div>
                      )}
                  </div>
                )}

                {editingUser && modalTab === 'activity' && (
                  <UserActivityTimeline
                    key={editingUser.id}
                    targetUser={editingUser}
                    viewer={profile}
                    onNavigateTask={() => setShowCreate(false)}
                    compact
                  />
                )}

                {formError && modalTab !== 'activity' && (
                  <p className="text-xs font-semibold text-danger bg-danger/10 p-2.5 border-l-4 border-danger">
                    {formError}
                  </p>
                )}
              </div>

              {(!editingUser || (modalTab !== 'password' && modalTab !== 'activity')) ? (
                <div className="px-5 py-3.5 bg-off-white border-t border-border grid grid-cols-2 gap-3 flex-shrink-0">
                  <Button type="button" variant="secondary" onClick={() => setShowCreate(false)}>
                    Cancelar
                  </Button>
                  <Button type="submit" variant="accent" isLoading={saving}>
                    {editingUser ? 'Guardar cambios' : 'Crear cuenta'}
                  </Button>
                </div>
              ) : (
                <div className="px-5 py-3.5 bg-off-white border-t border-border flex justify-end flex-shrink-0">
                  <Button type="button" variant="secondary" onClick={() => setShowCreate(false)}>
                    Cerrar
                  </Button>
                </div>
              )}
            </form>
          </div>
        </div>
      )}

      {deletingTarget && (
        <div
          className="fixed inset-0 z-[60] bg-charcoal/80 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => !deletingUser && setDeletingTarget(null)}
        >
          <div
            className="bg-white w-full sm:max-w-md rounded-t-lg sm:rounded-lg shadow-elevated overflow-hidden flex flex-col max-h-[90dvh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-danger text-white px-5 py-4 flex items-center justify-between">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle size={18} className="flex-shrink-0" />
                <h2 className="text-base font-bold truncate">Eliminar Usuario</h2>
              </div>
              <button
                type="button"
                disabled={deletingUser}
                onClick={() => setDeletingTarget(null)}
                className="p-1 text-white/80 hover:text-white disabled:opacity-50"
                aria-label="Cerrar confirmación de borrado"
              >
                <X size={20} />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              <div className="p-3 bg-danger/5 border-l-4 border-danger text-xs text-charcoal space-y-1">
                <p className="font-bold text-sm">{deletingTarget.full_name}</p>
                <p className="text-mid-grey">
                  {deletingTarget.email} · {getUserRoleDisplayLabel(deletingTarget)}
                </p>
                <p className="pt-1 leading-relaxed">
                  Esta acción revoca su acceso de inmediato y{' '}
                  <strong>envía la cuenta a la Papelera General durante 30 días naturales</strong>{' '}
                  antes de su borrado definitivo en Auth. Los partes, notas, adjuntos y clientes se
                  conservarán intactos.
                </p>
              </div>

              {getOpenTasksCountForUser(deletingTarget.id) > 0 && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="delete-user-reassign"
                    className="block text-xs font-bold uppercase text-dark-grey"
                  >
                    Tiene {getOpenTasksCountForUser(deletingTarget.id)} parte(s) abiertos asignados:
                  </label>
                  <select
                    id="delete-user-reassign"
                    value={reassignTechId}
                    onChange={(e) => setReassignTechId(e.target.value)}
                    disabled={deletingUser}
                    className="w-full px-3 py-2.5 bg-bg-input border border-border text-sm text-charcoal"
                  >
                    <option value="">Dejar sin técnico asignado</option>
                    {getDeleteReassignCandidates(deletingTarget).map((candidate) => (
                      <option key={candidate.id} value={candidate.id}>
                        Reasignar a: {candidate.full_name} ({getUserRoleDisplayLabel(candidate)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <label className="flex items-start gap-2.5 text-xs text-charcoal cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={deleteConfirmed}
                  disabled={deletingUser}
                  onChange={(e) => setDeleteConfirmed(e.target.checked)}
                  className="mt-0.5 accent-danger w-4 h-4 flex-shrink-0"
                />
                <span>
                  Entiendo que la cuenta se suspenderá y pasará a la Papelera General durante 30
                  días antes de su eliminación definitiva.
                </span>
              </label>

              {deleteError && (
                <div
                  role="alert"
                  className="p-3 bg-danger/10 border-l-4 border-danger text-xs font-semibold text-danger"
                >
                  {deleteError}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 bg-off-white border-t border-border grid grid-cols-2 gap-3">
              <Button
                type="button"
                variant="secondary"
                disabled={deletingUser}
                onClick={() => setDeletingTarget(null)}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant="danger"
                isLoading={deletingUser}
                disabled={!deleteConfirmed}
                onClick={() => void handleConfirmDeleteUser()}
              >
                <Trash2 size={15} /> Enviar a Papelera
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
