'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, Lock } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { InstallBanner } from '@/components/pwa/InstallBanner';
import { InstallGuideSheet } from '@/components/pwa/InstallGuideSheet';
import { BrandLogo } from '@/components/ui/BrandLogo';
import { Button } from '@/components/ui/Button';

export default function LoginPage() {
  const { profile, isLoading: authLoading, signIn } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const reason = new URLSearchParams(window.location.search).get('reason');
      if (reason === 'password_changed') {
        const t = setTimeout(() => {
          setSessionNotice(
            'Tu contraseña ha sido actualizada por el Administrador y tu sesión anterior se ha cerrado por seguridad. Inicia sesión con la nueva contraseña.'
          );
        }, 0);
        return () => clearTimeout(t);
      }
    }
  }, []);

  useEffect(() => {
    if (!authLoading && profile) {
      router.replace('/dashboard');
    }
  }, [authLoading, profile, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsLoading(true);
    const res = await signIn(email, password);
    if (res.error) {
      setError(res.error);
      setIsLoading(false);
    }
  };

  return (
    <>
      <main
        className="min-h-dvh flex flex-col bg-[#F7F7F7]"
        style={{ paddingTop: 'var(--safe-top)' }}
      >
        {/* Franja superior corporativa (#012067 + detalle #D50856) */}
        <div className="h-1.5 bg-navy relative">
          <div className="h-full w-28 bg-magenta" />
        </div>

        <div
          className="flex-1 px-4 py-8 flex flex-col items-center justify-center"
          style={{ paddingBottom: 'max(var(--safe-bottom), 32px)' }}
        >
          <div className="w-full max-w-md bg-white border border-border rounded-[6px] shadow-card p-6 sm:p-8">
            <div className="text-center pb-5 mb-6 border-b border-border">
              <div className="inline-flex items-center justify-center mb-2">
                <BrandLogo variant="login" />
              </div>
              <p className="text-xs font-medium text-mid-grey">
                Gestión Integral de Servicio Técnico
              </p>
            </div>

            <h1 className="text-lg font-semibold text-navy-dark mb-1">Iniciar sesión</h1>
            <p className="text-xs text-mid-grey mb-5">
              Accede con tu cuenta corporativa asignada
            </p>

            {sessionNotice && (
              <div className="mb-4 p-3 bg-navy/5 border-l-4 border-navy text-xs font-medium text-navy">
                {sessionNotice}
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              <div>
                <label
                  htmlFor="email"
                  className="block text-xs font-semibold text-dark-grey mb-1.5"
                >
                  Correo electrónico
                </label>
                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nombre@empresa.com"
                  className="w-full px-3.5 py-2.5 bg-[#F7F7F7] border border-[#D1D1D1] rounded-[3px] text-charcoal placeholder:text-light-grey focus:bg-white focus:outline-none focus:ring-2 focus:ring-navy/20 focus:border-navy transition-colors"
                />
              </div>

              <div>
                <label
                  htmlFor="password"
                  className="block text-xs font-semibold text-dark-grey mb-1.5"
                >
                  Contraseña
                </label>
                <div className="relative">
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3.5 py-2.5 pr-12 bg-[#F7F7F7] border border-[#D1D1D1] rounded-[3px] text-charcoal placeholder:text-light-grey focus:bg-white focus:outline-none focus:ring-2 focus:ring-navy/20 focus:border-navy transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-mid-grey hover:text-charcoal"
                    aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>

              {error && (
                <div className="p-3 bg-danger/10 border-l-4 border-danger text-sm text-danger font-medium">
                  {error}
                </div>
              )}

              <Button
                type="submit"
                variant="accent"
                size="lg"
                isLoading={isLoading}
                disabled={!email || !password}
                className="w-full"
              >
                {isLoading ? 'Accediendo...' : 'Acceder'}
              </Button>
            </form>

            {/* Aviso cuando el backend no tiene credenciales configuradas */}
            {!isSupabaseConfigured() && (
              <div className="mt-6 p-4 bg-warning/10 border-l-4 border-warning text-xs text-charcoal space-y-1">
                <p className="font-semibold text-navy flex items-center gap-1.5">
                  <Lock size={14} /> Servicio en mantenimiento
                </p>
                <p className="text-mid-grey leading-relaxed">
                  No hay conexión configurada con el servidor de autenticación en este momento.
                  Contacta con el administrador del sistema para habilitar el acceso.
                </p>
              </div>
            )}

            <div className="mt-6 pt-4 border-t border-border text-center space-y-1">
              <p className="text-xs font-medium text-mid-grey">
                Portal interno de gestión técnica · VistaSatPRO
              </p>
              <p className="text-[11px] text-light-grey leading-relaxed">
                Uso exclusivo para personal autorizado de asistencia técnica. Conexión cifrada TLS.
              </p>
            </div>
          </div>
        </div>
      </main>

      <InstallBanner />
      <InstallGuideSheet />
    </>
  );
}
