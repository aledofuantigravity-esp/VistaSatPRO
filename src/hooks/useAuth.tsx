'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import { useRouter } from 'next/navigation';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import {
  sendPresenceHeartbeat,
  syncOfflineActions,
} from '@/lib/data-service';
import { clearOfflineQueue } from '@/lib/offline-queue';
import { getJwtIssuedAtMs, isSessionRevokedByTimestamp } from '@/lib/security';
import { recordClientSecurityEvent } from '@/lib/security-audit';
import { useAppCache } from '@/store/app-cache';
import type { Profile } from '@/types/database';

const PROFILE_HINT_KEY = 'vistasat_profile_hint_v1';

function readProfileHint(): Profile | null {
  if (typeof window === 'undefined' || !isSupabaseConfigured()) return null;
  try {
    const raw = sessionStorage.getItem(PROFILE_HINT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Profile | null;
    if (parsed && parsed.id && parsed.is_active) return parsed;
  } catch {
    // Silencioso
  }
  return null;
}

function writeProfileHint(prof: Profile | null) {
  if (typeof window === 'undefined' || !isSupabaseConfigured()) return;
  try {
    if (prof && prof.is_active) {
      sessionStorage.setItem(PROFILE_HINT_KEY, JSON.stringify(prof));
    } else {
      sessionStorage.removeItem(PROFILE_HINT_KEY);
    }
  } catch {
    // Silencioso
  }
}

interface AuthContextValue {
  profile: Profile | null;
  isLoading: boolean;
  onlineUserIds: string[];
  signIn: (email: string, password: string) => Promise<{ error?: string }>;
  signOut: () => Promise<void>;
  signOutAllDevices: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

async function purgeClientSessionData() {
  useAppCache.getState().resetAll();
  try {
    await clearOfflineQueue();
  } catch {
    // Silencioso
  }
  if (typeof window !== 'undefined') {
    Object.keys(localStorage).forEach((k) => {
      if (k.startsWith('vistasat')) {
        localStorage.removeItem(k);
      }
    });
    try {
      sessionStorage.removeItem(PROFILE_HINT_KEY);
    } catch {
      // Silencioso
    }
    if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_USER_CACHES' });
    }
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);
  const router = useRouter();

  const loadCurrentUser = useCallback(async () => {
    await Promise.resolve();
    const supabase = getSupabaseBrowserClient();

    if (!supabase) {
      writeProfileHint(null);
      setProfile(null);
      setIsLoading(false);
      return;
    }

    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        writeProfileHint(null);
        setProfile(null);
        setIsLoading(false);
        return;
      }

      const { data: prof } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .single();

      const typedProf = (prof as Profile) || null;
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const jwtIatMs = getJwtIssuedAtMs(session?.access_token);
      const isRevoked = isSessionRevokedByTimestamp(
        jwtIatMs,
        typedProf?.session_revoked_at
      );

      if ((typedProf && !typedProf.is_active) || isRevoked) {
        await supabase.auth.signOut({ scope: 'local' });
        await purgeClientSessionData();
        setProfile(null);
        setIsLoading(false);
        if (isRevoked) {
          router.replace('/login?reason=password_changed');
        }
        return;
      }

      writeProfileHint(typedProf);
      setProfile((prev) => {
        if (
          prev &&
          typedProf &&
          prev.id === typedProf.id &&
          prev.updated_at === typedProf.updated_at &&
          prev.role === typedProf.role &&
          prev.notification_level === typedProf.notification_level &&
          prev.full_name === typedProf.full_name
        ) {
          return prev;
        }
        return typedProf;
      });
    } catch {
      writeProfileHint(null);
      setProfile(null);
    } finally {
      setIsLoading(false);
    }
  }, [router]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const hint = readProfileHint();
      if (hint) {
        setProfile((prev) => prev || hint);
        setIsLoading(false);
      }
      void loadCurrentUser();
    });

    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      return () => {
        active = false;
      };
    }

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(() => {
      void loadCurrentUser();
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [loadCurrentUser]);

  // Sincronización automática de acciones offline al recuperar red o mediante Background Sync del SW
  useEffect(() => {
    if (!profile) return;
    const handleOnline = () => {
      void syncOfflineActions(profile);
    };
    const handleSwSync = (event: MessageEvent) => {
      if (event.data?.type === 'SYNC_OFFLINE_QUEUE') {
        void syncOfflineActions(profile);
      }
    };
    window.addEventListener('online', handleOnline);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwSync);
    }
    if (navigator.onLine) {
      void syncOfflineActions(profile);
    }
    return () => {
      window.removeEventListener('online', handleOnline);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwSync);
      }
    };
  }, [profile]);

  // Presencia en tiempo real + heartbeat de última conexión
  const profileId = profile?.id;
  useEffect(() => {
    if (!profileId) return;

    void sendPresenceHeartbeat(profileId, true);

    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void sendPresenceHeartbeat(profileId, true);
      }
    }, 45000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void sendPresenceHeartbeat(profileId, true);
      } else {
        void sendPresenceHeartbeat(profileId, false, true);
      }
    };

    const handlePageHide = () => {
      void sendPresenceHeartbeat(profileId, false, true);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);

    const supabase = getSupabaseBrowserClient();
    let presenceChannel: ReturnType<NonNullable<typeof supabase>['channel']> | null = null;
    let securityChannel: ReturnType<NonNullable<typeof supabase>['channel']> | null = null;
    let revokedHandled = false;

    if (supabase) {
      presenceChannel = supabase.channel('presence:online-users', {
        config: { presence: { key: profileId } },
      });
      presenceChannel
        .on('presence', { event: 'sync' }, () => {
          const state = presenceChannel?.presenceState() || {};
          setOnlineUserIds(Object.keys(state));
        })
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            void presenceChannel?.track({
              user_id: profileId,
              online_at: new Date().toISOString(),
            });
          }
        });

      // Cierre inmediato en tiempo real si el Administrador revoca acceso o cambia contraseña
      securityChannel = supabase
        .channel(`profile-security:${profileId}`)
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'profiles',
            filter: `id=eq.${profileId}`,
          },
          (payload) => {
            if (revokedHandled) return;
            const nextRow = payload.new as Partial<Profile> | undefined;
            if (!nextRow) return;
            void (async () => {
              const {
                data: { session },
              } = await supabase.auth.getSession();
              const jwtIatMs = getJwtIssuedAtMs(session?.access_token);
              const revokedByPass = isSessionRevokedByTimestamp(
                jwtIatMs,
                nextRow.session_revoked_at
              );
              const deactivated = nextRow.is_active === false;

              if (revokedByPass || deactivated) {
                revokedHandled = true;
                await supabase.auth.signOut({ scope: 'local' });
                await purgeClientSessionData();
                setProfile(null);
                router.replace(
                  revokedByPass ? '/login?reason=password_changed' : '/login'
                );
              }
            })();
          }
        )
        .subscribe();
    }

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      if (presenceChannel && supabase) {
        void supabase.removeChannel(presenceChannel);
      }
      if (securityChannel && supabase) {
        void supabase.removeChannel(securityChannel);
      }
    };
  }, [profileId, router]);

  const signIn = async (email: string, password: string) => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      return {
        error:
          'El servicio de autenticación no está disponible en este momento. Contacta con el administrador.',
      };
    }

    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      return { error: 'Correo o contraseña incorrectos o cuenta desactivada.' };
    }
    await loadCurrentUser();
    recordClientSecurityEvent({
      eventType: 'session_login',
      summary: `Inicio de sesión correcto (${email})`,
    });
    router.push('/dashboard');
    return {};
  };

  const signOut = async () => {
    if (profile?.id) {
      await sendPresenceHeartbeat(profile.id, false);
    }
    await purgeClientSessionData();

    const supabase = getSupabaseBrowserClient();
    if (supabase) {
      await supabase.auth.signOut();
    }
    setProfile(null);
    router.push('/login');
  };

  const signOutAllDevices = async () => {
    if (profile?.id) {
      recordClientSecurityEvent({
        eventType: 'sessions_revoked_all',
        summary: `Cierre global de sesiones solicitado por ${profile.full_name}`,
      });
      await sendPresenceHeartbeat(profile.id, false);
    }
    await purgeClientSessionData();

    const supabase = getSupabaseBrowserClient();
    if (supabase) {
      await supabase.auth.signOut({ scope: 'global' });
    }
    setProfile(null);
    router.push('/login');
  };

  return (
    <AuthContext.Provider
      value={{
        profile,
        isLoading,
        onlineUserIds,
        signIn,
        signOut,
        signOutAllDevices,
        refreshProfile: loadCurrentUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth debe usarse dentro de AuthProvider');
  return ctx;
}
