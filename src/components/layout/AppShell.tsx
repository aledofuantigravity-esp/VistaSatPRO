'use client';

import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  BarChart3,
  Bell,
  Building2,
  CalendarClock,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  CloudOff,
  Home,
  LogOut,
  Menu,
  Package,
  PlusCircle,
  Printer,
  Search,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useNotifications } from '@/hooks/useNotifications';
import {
  DEPARTMENT_META,
  DEPARTMENT_ORDER,
  getEffectiveDepartmentScope,
  getUserRoleDisplayLabel,
  resolveDepartment,
} from '@/lib/departments';
import { getInstallationVocabulary } from '@/lib/task-type-labels';
import { getPendingOfflineActions } from '@/lib/offline-queue';
import { useAppCache } from '@/store/app-cache';
import { OfflineBanner } from '@/components/pwa/OfflineBanner';
import { SWUpdateBanner } from '@/components/pwa/SWUpdateBanner';
import { InstallBanner } from '@/components/pwa/InstallBanner';
import { InstallGuideSheet } from '@/components/pwa/InstallGuideSheet';
import { BrandLogo } from '@/components/ui/BrandLogo';
import { BackToTopButton } from '@/components/ui/BackToTopButton';
import { NotificationToast } from '@/components/ui/NotificationToast';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { NotificationsPopover } from '@/components/layout/NotificationsPopover';
import type { AdminDepartmentScope } from '@/types/database';

const GlobalSearch = dynamic(
  () => import('@/components/layout/GlobalSearch').then((m) => m.GlobalSearch),
  { ssr: false }
);

function UnreadPulseBadge({
  count,
  cap = 99,
  className = '',
  compact = false,
}: {
  count: number;
  cap?: number;
  className?: string;
  compact?: boolean;
}) {
  const text = count > cap ? `${cap}+` : String(count);
  return (
    <span className={`relative inline-flex items-center justify-center ${className}`}>
      <span
        aria-hidden="true"
        className="absolute inset-0 rounded-full bg-magenta opacity-75 animate-ping pointer-events-none"
      />
      <span
        className={`relative bg-magenta text-white font-extrabold rounded-full text-center flex items-center justify-center notif-badge-glow ${
          compact
            ? 'text-[10px] px-1 min-w-[18px] h-[18px] leading-none'
            : 'text-xs px-2 py-0.5 min-w-[22px]'
        }`}
      >
        {text}
      </span>
    </span>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { profile, isLoading, signOut } = useAuth();
  const { unreadCount, toastQueue, dismissToast, markRead } = useNotifications();
  const adminDepartmentScope = useAppCache((s) => s.adminDepartmentScope);
  const setAdminDepartmentScope = useAppCache((s) => s.setAdminDepartmentScope);
  const pathname = usePathname();
  const router = useRouter();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [pendingQueueCount, setPendingQueueCount] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [notifPopoverOpen, setNotifPopoverOpen] = useState(false);
  const [mobileScopeOpen, setMobileScopeOpen] = useState(false);
  const [microToast, setMicroToast] = useState<string | null>(null);
  const mobileBellRef = useRef<HTMLButtonElement | null>(null);
  const desktopBellRef = useRef<HTMLButtonElement | null>(null);
  const microToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const onMicroToast = (ev: Event) => {
      const msg = (ev as CustomEvent<{ message?: string }>).detail?.message;
      if (!msg) return;
      setMicroToast(msg);
      if (microToastTimerRef.current) clearTimeout(microToastTimerRef.current);
      microToastTimerRef.current = setTimeout(() => setMicroToast(null), 2600);
    };
    window.addEventListener('vistasat:toast', onMicroToast);
    return () => {
      window.removeEventListener('vistasat:toast', onMicroToast);
      if (microToastTimerRef.current) clearTimeout(microToastTimerRef.current);
    };
  }, []);

  const redirectedRef = useRef(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!isLoading && !profile && !redirectedRef.current) {
      redirectedRef.current = true;
      router.replace('/login');
    }
  }, [isLoading, profile, router]);

  useEffect(() => {
    const refreshQueue = async () => {
      const items = await getPendingOfflineActions();
      setPendingQueueCount(items.length);
    };
    refreshQueue();
    window.addEventListener('vistasat:offline-queue-changed', refreshQueue);
    window.addEventListener('online', refreshQueue);
    return () => {
      window.removeEventListener('vistasat:offline-queue-changed', refreshQueue);
      window.removeEventListener('online', refreshQueue);
    };
  }, []);

  if (isLoading || !profile) {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center bg-navy text-white p-6">
        <div className="w-12 h-12 border-4 border-white/30 border-t-magenta rounded-full animate-spin mb-4" />
        <p className="text-sm font-semibold tracking-wide">Cargando VistaSatPRO...</p>
      </div>
    );
  }

  const isCoord = profile.role === 'admin' || profile.role === 'coordinator';
  const isAdmin = profile.role === 'admin';
  const effectiveScope = getEffectiveDepartmentScope(profile, adminDepartmentScope);
  const canSeeEquipments = isAdmin
    ? effectiveScope !== 'project'
    : resolveDepartment(profile.department) === 'tech';
  const instVocab = getInstallationVocabulary(effectiveScope);
  const userDeptMeta = !isAdmin ? DEPARTMENT_META[resolveDepartment(profile.department)] : null;
  const scopeOptions: Array<{ value: AdminDepartmentScope; label: string }> = [
    { value: 'all', label: 'Global' },
    ...DEPARTMENT_ORDER.map((d) => ({ value: d, label: DEPARTMENT_META[d].label })),
  ];

  type DesktopNavLink = {
    href: string;
    label: string;
    icon: typeof Home;
    show: boolean;
    badge?: number;
  };

  const desktopSections: Array<{ title: string; items: DesktopNavLink[] }> = [
    {
      title: 'Operativa',
      items: [
        { href: '/dashboard', label: 'Panel General', icon: Home, show: true },
        {
          href: '/tasks',
          label: isCoord ? 'Todas las Tareas' : 'Mis Tareas',
          icon: ClipboardList,
          show: true,
        },
        { href: '/installations', label: instVocab.plural, icon: CalendarClock, show: true },
        { href: '/calendar', label: 'Calendario', icon: CalendarDays, show: isCoord },
        { href: '/tasks/new', label: 'Nueva Tarea', icon: PlusCircle, show: true },
      ].filter((l) => l.show),
    },
    {
      title: 'Gestión',
      items: [
        { href: '/customers', label: 'Clientes', icon: Building2, show: true },
        { href: '/equipment', label: 'Parque / Reparaciones', icon: Printer, show: canSeeEquipments },
        { href: '/parts', label: 'Productos / Servicios', icon: Package, show: true },
        { href: '/users', label: 'Usuarios y Roles', icon: Users, show: isCoord },
        { href: '/reports', label: 'Informes', icon: BarChart3, show: isCoord },
      ].filter((l) => l.show),
    },
    {
      title: 'Cuenta',
      items: [
        {
          href: '/notifications',
          label: 'Notificaciones',
          icon: Bell,
          badge: unreadCount,
          show: true,
        },
        { href: '/trash', label: 'Papelera', icon: Trash2, show: true },
        { href: '/profile', label: 'Mi Perfil', icon: User, show: true },
      ].filter((l) => l.show),
    },
  ].filter((sec) => sec.items.length > 0);

  const mobileTabs = [
    { href: '/dashboard', label: 'Inicio', icon: Home },
    { href: '/tasks', label: 'Tareas', icon: ClipboardList },
    { href: '/tasks/new', label: 'Nueva', icon: PlusCircle },
    { href: '/installations', label: instVocab.mobileNav, icon: CalendarClock },
  ];

  const moreLinks = [
    { href: '/calendar', label: 'Calendario', icon: CalendarDays, show: isCoord },
    { href: '/customers', label: 'Clientes', icon: Building2, show: true },
    { href: '/equipment', label: 'Parque / Reparaciones', icon: Printer, show: canSeeEquipments },
    { href: '/parts', label: 'Productos / Servicios', icon: Package, show: true },
    { href: '/notifications', label: 'Notificaciones', icon: Bell, badge: unreadCount, show: true },
    { href: '/trash', label: 'Papelera', icon: Trash2, show: true },
    { href: '/reports', label: 'Informes', icon: BarChart3, show: isCoord },
    { href: '/users', label: 'Usuarios y Roles', icon: Users, show: isCoord },
    { href: '/profile', label: 'Mi Perfil', icon: User, show: true },
  ].filter((l) => l.show);

  const isActive = (href: string) =>
    href === '/tasks'
      ? pathname === '/tasks' || (pathname.startsWith('/tasks/') && pathname !== '/tasks/new')
      : pathname === href || pathname.startsWith(`${href}/`);

  const isMoreActive = moreLinks.some((item) => isActive(item.href));
  const isTaskDetailRoute = /^\/tasks\/[^/]+$/.test(pathname) && pathname !== '/tasks/new';
  const isNewTaskRoute = pathname === '/tasks/new';
  const hideMobileTabBar = isTaskDetailRoute || isNewTaskRoute;

  const breadcrumbLabel = (() => {
    if (pathname.startsWith('/tasks/new')) return 'Nueva tarea';
    if (/^\/tasks\/[^/]+$/.test(pathname)) return 'Ficha del parte';
    if (pathname.startsWith('/tasks')) return isCoord ? 'Todas las tareas' : 'Mis tareas';
    if (pathname.startsWith('/installations')) return instVocab.plural;
    if (pathname.startsWith('/calendar')) return 'Calendario operativo';
    if (pathname.startsWith('/customers')) return 'Directorio de clientes';
    if (pathname.startsWith('/equipment')) return 'Parque / Reparaciones';
    if (pathname.startsWith('/parts')) return 'Productos / Servicios';
    if (pathname.startsWith('/users')) return 'Usuarios y roles';
    if (pathname.startsWith('/reports')) return 'Informes operativos';
    if (pathname.startsWith('/notifications')) return 'Notificaciones';
    if (pathname.startsWith('/trash')) return 'Papelera';
    if (pathname.startsWith('/profile')) return 'Mi perfil';
    return 'Panel general';
  })();

  return (
    <div className="min-h-dvh bg-[#FAFAFB] flex flex-col lg:flex-row">
      <OfflineBanner />
      <SWUpdateBanner />

      {/* ─── SIDEBAR ESCRITORIO (Colapsable) ─────────────────────────────── */}
      <aside
        className={`hidden lg:flex flex-col bg-navy text-white flex-shrink-0 sticky top-0 h-dvh transition-all duration-200 ${
          sidebarCollapsed ? 'w-20' : 'w-64'
        }`}
      >
        {/* Cabecera azul corporativa en PC con VistaSatPRO en blanco y magenta */}
        <div
          className={`h-16 bg-navy text-white border-b border-white/10 flex items-center flex-shrink-0 ${
            sidebarCollapsed ? 'px-2 justify-between gap-1' : 'px-4 justify-between'
          }`}
        >
          <Link href="/dashboard" aria-label="Ir al inicio">
            <BrandLogo variant={sidebarCollapsed ? 'collapsed' : 'dark'} />
          </Link>
          <button
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            className="p-1.5 rounded-[3px] text-white/85 hover:text-white hover:bg-white/10 transition-colors"
            aria-label={sidebarCollapsed ? 'Expandir menú' : 'Colapsar menú'}
          >
            {sidebarCollapsed ? <ChevronRight size={17} /> : <ChevronLeft size={17} />}
          </button>
        </div>

        {/* Acceso rápido a búsqueda solo cuando la barra lateral está colapsada */}
        {sidebarCollapsed && (
          <div className="px-2 pt-3">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="w-full flex items-center justify-center py-2.5 bg-white/10 hover:bg-white/15 border border-white/15 text-white rounded-[3px] transition-colors"
              aria-label="Buscar en toda la aplicación (Ctrl+K)"
              title="Buscar en todo (Ctrl+K)"
            >
              <Search size={16} className="text-magenta" />
            </button>
          </div>
        )}

        {/* Links agrupados */}
        <nav className="flex-1 py-3 px-2 overflow-y-auto no-scrollbar">
          {desktopSections.map((section, secIdx) => (
            <div key={section.title} className={secIdx > 0 ? 'mt-2' : ''}>
              {sidebarCollapsed ? (
                secIdx > 0 && <div className="border-t border-white/10 my-2 mx-2" />
              ) : (
                <p
                  className={`text-[10px] font-bold uppercase tracking-[0.14em] text-white/45 px-3 pb-1 ${
                    secIdx === 0 ? 'pt-1' : 'pt-2.5 border-t border-white/10'
                  }`}
                >
                  {section.title}
                </p>
              )}
              <div className="space-y-0.5">
                {section.items.map((item) => {
                  const Icon = item.icon;
                  const active = isActive(item.href);
                  const isNewTaskLink = item.href === '/tasks/new';
                  const isNotifLink = item.href === '/notifications';
                  const hasUnread = isNotifLink && Boolean(item.badge && item.badge > 0);

                  const linkClass = isNewTaskLink
                    ? active
                      ? 'mt-1.5 bg-magenta text-white ring-2 ring-inset ring-white/40 shadow-xs rounded-[3px]'
                      : 'mt-1.5 bg-magenta text-white hover:bg-magenta-dark shadow-xs rounded-[3px]'
                    : hasUnread
                    ? active
                      ? 'bg-magenta/30 text-white border-l-4 border-magenta ring-1 ring-inset ring-magenta/60 shadow-[0_0_16px_rgba(213,8,86,0.32)] rounded-xs'
                      : 'bg-magenta/20 text-white border-l-4 border-magenta ring-1 ring-inset ring-magenta/45 shadow-[0_0_16px_rgba(213,8,86,0.28)] hover:bg-magenta/30 rounded-xs'
                    : active
                    ? 'bg-white/15 text-white border-l-4 border-magenta rounded-xs'
                    : 'text-white/75 hover:bg-white/10 hover:text-white rounded-xs';

                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      title={sidebarCollapsed ? item.label : undefined}
                      className={`group flex items-center gap-3 px-3 py-2.5 text-sm font-semibold transition-all relative ${linkClass}`}
                    >
                      <Icon
                        size={19}
                        className={`flex-shrink-0 transition-colors ${
                          isNewTaskLink
                            ? 'text-white'
                            : hasUnread
                            ? 'notif-bell-ring text-white'
                            : active
                            ? 'text-magenta'
                            : 'group-hover:text-magenta'
                        }`}
                      />
                      {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                      {item.badge && item.badge > 0 ? (
                        <UnreadPulseBadge
                          count={item.badge}
                          className={sidebarCollapsed ? 'absolute top-1.5 right-1.5' : 'ml-auto'}
                          compact={sidebarCollapsed}
                        />
                      ) : null}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Footer usuario */}
        <div className="p-3 border-t border-white/10 space-y-1.5">
          {sidebarCollapsed ? (
            <div className="flex justify-center py-1">
              <UserAvatar
                name={profile.full_name}
                size="sm"
                className="ring-2 ring-white/20"
              />
            </div>
          ) : (
            <div className="px-2 py-1.5 mb-0.5 flex items-center gap-2.5">
              <UserAvatar
                name={profile.full_name}
                size="sm"
                className="ring-2 ring-white/20"
              />
              <div className="min-w-0">
                <p className="text-sm font-bold truncate">{profile.full_name}</p>
                <p className="text-xs text-white/60 truncate">{getUserRoleDisplayLabel(profile)}</p>
              </div>
            </div>
          )}
          <button
            onClick={signOut}
            title={sidebarCollapsed ? 'Cerrar sesión' : undefined}
            className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-semibold text-white/80 hover:bg-magenta hover:text-white transition-colors rounded-xs ${
              sidebarCollapsed ? 'justify-center' : ''
            }`}
          >
            <LogOut size={18} />
            {!sidebarCollapsed && <span>Cerrar sesión</span>}
          </button>
        </div>
      </aside>

      {/* ─── ÁREA PRINCIPAL ──────────────────────────────────────────────── */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Header móvil estilo limpio shop.vistalegre.com */}
        <header
          className="lg:hidden sticky top-0 z-30 bg-white text-charcoal border-b-2 border-navy px-4 flex items-center justify-between shadow-nav"
          style={{
            paddingTop: 'var(--safe-top)',
            minHeight: 'calc(56px + var(--safe-top))',
          }}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <Link href="/dashboard" className="flex-shrink-0">
              <BrandLogo variant="light" />
            </Link>
            {isAdmin ? (
              <div className="relative flex-shrink-0">
                <button
                  type="button"
                  onClick={() => setMobileScopeOpen((prev) => !prev)}
                  aria-expanded={mobileScopeOpen}
                  aria-label="Cambiar ámbito de departamento"
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-wide text-white ${
                    adminDepartmentScope === 'project'
                      ? 'bg-petrol'
                      : adminDepartmentScope === 'tech'
                      ? 'bg-plum'
                      : 'bg-navy'
                  }`}
                >
                  <span>
                    {scopeOptions.find((o) => o.value === adminDepartmentScope)?.label ||
                      'Global'}
                  </span>
                  <ChevronDown size={11} />
                </button>
                {mobileScopeOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-40"
                      onClick={() => setMobileScopeOpen(false)}
                      aria-hidden="true"
                    />
                    <div className="absolute left-0 top-8 z-50 w-36 bg-white border border-border rounded-lg shadow-elevated py-1 text-xs">
                      {scopeOptions.map((opt) => {
                        const active = adminDepartmentScope === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => {
                              setAdminDepartmentScope(opt.value);
                              setMobileScopeOpen(false);
                            }}
                            className={`w-full text-left px-3 py-2 flex items-center justify-between font-bold ${
                              active ? 'bg-navy/5 text-navy' : 'text-charcoal hover:bg-off-white'
                            }`}
                          >
                            <span>{opt.label}</span>
                            {active && <Check size={13} className="text-magenta" />}
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            ) : (
              userDeptMeta && (
                <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded-[2px] bg-[#F4F4F4] text-navy-dark border border-border">
                  {userDeptMeta.label}
                </span>
              )
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {pendingQueueCount > 0 && (
              <span
                title={`${pendingQueueCount} cambios pendientes de sincronizar`}
                className="inline-flex items-center gap-1 px-2 py-1 bg-warning text-charcoal text-xs font-bold rounded-full"
              >
                <CloudOff size={13} />
                {pendingQueueCount}
              </span>
            )}

            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-[#F7F7F7] hover:bg-white border border-[#CCCCCC] text-charcoal text-xs font-medium rounded-[3px] transition-colors"
              aria-label="Búsqueda global"
            >
              <Search size={14} className="text-magenta" />
              <span>Buscar</span>
            </button>

            <button
              ref={mobileBellRef}
              type="button"
              onClick={() => setNotifPopoverOpen((prev) => !prev)}
              aria-expanded={notifPopoverOpen}
              className={`relative p-2 rounded-full transition-colors ${
                unreadCount > 0
                  ? 'text-magenta bg-magenta/10 hover:bg-magenta/15'
                  : 'text-charcoal hover:text-magenta hover:bg-off-white'
              }`}
              aria-label="Notificaciones"
            >
              <Bell size={20} className={unreadCount > 0 ? 'notif-bell-ring' : ''} />
              {unreadCount > 0 && (
                <UnreadPulseBadge
                  count={unreadCount}
                  cap={9}
                  compact
                  className="absolute top-0.5 right-0.5"
                />
              )}
            </button>
          </div>
        </header>

        {/* Cabecera superior escritorio estilo shop.vistalegre.com */}
        <div className="hidden lg:flex sticky top-0 z-20 h-16 bg-white border-b border-border px-6 items-center justify-between gap-6">
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="max-w-xl w-full flex items-stretch group cursor-pointer text-left"
            aria-label="Abrir búsqueda global"
          >
            <span className="flex-1 flex items-center gap-2.5 px-3.5 h-10 bg-[#F7F7F7] group-hover:bg-white border border-[#CCCCCC] border-r-0 rounded-l-[3px] text-xs text-mid-grey transition-colors min-w-0">
              <span className="truncate">
                Buscar partes, parque (S/N), albarán CRM, productos o clientes...
              </span>
              <kbd className="ml-auto text-[10px] font-semibold px-1.5 py-0.5 bg-white border border-border text-dark-grey rounded-[2px] flex-shrink-0">
                Ctrl+K
              </kbd>
            </span>
            <span className="px-5 h-10 bg-magenta group-hover:bg-magenta-dark text-white text-xs font-medium tracking-wide rounded-r-[3px] inline-flex items-center gap-1.5 transition-colors flex-shrink-0">
              <Search size={14} />
              <span>Buscar</span>
            </span>
          </button>

          <div className="flex items-center gap-4 flex-shrink-0">
            <button
              ref={desktopBellRef}
              type="button"
              onClick={() => setNotifPopoverOpen((prev) => !prev)}
              aria-expanded={notifPopoverOpen}
              className="relative p-2 text-charcoal hover:text-magenta transition-colors cursor-pointer"
              aria-label="Notificaciones"
              title="Notificaciones rápidas"
            >
              <Bell size={20} className={unreadCount > 0 ? 'notif-bell-ring text-magenta' : ''} />
              {unreadCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-magenta text-white text-[10px] font-bold flex items-center justify-center leading-none">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </button>

            <Link
              href="/profile"
              className="flex items-center gap-2.5 max-w-[280px] hover:opacity-85 transition-opacity"
              title="Mi perfil"
            >
              <UserAvatar name={profile.full_name} size="sm" />
              <span className="text-xs font-medium text-dark-grey truncate">
                {profile.full_name} · <span className="text-mid-grey">{getUserRoleDisplayLabel(profile)}</span>
              </span>
            </Link>
          </div>
        </div>

        {/* Franja de migas de pan y ámbito (#F4F4F4, con Ámbito centrado) */}
        <div className="hidden lg:grid grid-cols-3 items-center gap-4 bg-[#F4F4F4] border-b border-border px-6 py-2 text-xs">
          <nav
            aria-label="Ruta actual"
            className="justify-self-start flex items-center gap-1.5 text-mid-grey"
          >
            <Link href="/dashboard" className="hover:text-magenta transition-colors">
              Inicio
            </Link>
            <span>/</span>
            <span className="text-navy-dark font-medium">{breadcrumbLabel}</span>
          </nav>

          <div className="justify-self-center">
            {isAdmin && (
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-medium uppercase tracking-wider text-mid-grey">
                  Ámbito
                </span>
                <div
                  role="group"
                  aria-label="Filtro global de departamento"
                  className="inline-flex items-center rounded-[3px] border border-border bg-white p-0.5 gap-0.5"
                >
                  {scopeOptions.map((opt) => {
                    const active = adminDepartmentScope === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setAdminDepartmentScope(opt.value)}
                        className={`px-2.5 py-0.5 text-[11px] font-semibold rounded-[2px] transition-colors ${
                          active
                            ? opt.value === 'project'
                              ? 'bg-petrol text-white'
                              : opt.value === 'tech'
                              ? 'bg-plum text-white'
                              : 'bg-navy text-white'
                            : 'text-mid-grey hover:text-charcoal'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="justify-self-end">
            {!isAdmin && userDeptMeta && (
              <span className="text-[11px] font-semibold text-navy-dark">
                División {userDeptMeta.label}
              </span>
            )}
          </div>
        </div>

        {/* Contenido */}
        <main className="flex-1 pb-24 lg:pb-8 max-w-6xl w-full mx-auto">
          {children}
        </main>
      </div>

      {/* ─── TAB BAR INFERIOR MÓVIL (Fija; en ficha del parte o nueva tarea se reemplaza por barra contextual) ─ */}
      {!hideMobileTabBar && (
        <nav
          className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white border-t border-border shadow-nav grid"
          style={{
            gridTemplateColumns: `repeat(${mobileTabs.length + 1}, minmax(0, 1fr))`,
            paddingBottom: 'var(--safe-bottom)',
          }}
        >
          {mobileTabs.map((tab) => {
            const Icon = tab.icon;
            const active = isActive(tab.href);
            const isNewTaskTab = tab.href === '/tasks/new';
            return (
              <Link
                key={tab.href}
                href={tab.href}
                onClick={() => setMoreMenuOpen(false)}
                className={`flex flex-col items-center justify-center py-2 min-h-[60px] relative transition-colors ${
                  isNewTaskTab
                    ? 'text-magenta font-bold'
                    : active
                    ? 'text-navy font-bold'
                    : 'text-mid-grey font-medium'
                }`}
              >
                {active && (
                  <span className="absolute top-0 left-3 right-3 h-0.5 bg-magenta" />
                )}
                <Icon size={21} strokeWidth={active || isNewTaskTab ? 2.2 : 1.9} />
                <span className="text-[11px] mt-1 leading-none">{tab.label}</span>
              </Link>
            );
          })}

          <button
            type="button"
            onClick={() => setMoreMenuOpen((prev) => !prev)}
            className={`flex flex-col items-center justify-center py-2 min-h-[60px] relative transition-colors ${
              moreMenuOpen || isMoreActive
                ? 'text-navy font-bold'
                : 'text-mid-grey font-medium'
            }`}
            aria-label="Más opciones"
          >
            {(moreMenuOpen || isMoreActive) && (
              <span className="absolute top-0 left-3 right-3 h-0.5 bg-magenta" />
            )}
            <div className="relative">
              {moreMenuOpen ? <X size={21} strokeWidth={2.4} /> : <Menu size={21} strokeWidth={1.9} />}
              {unreadCount > 0 && (
                <UnreadPulseBadge
                  count={unreadCount}
                  cap={9}
                  compact
                  className="absolute -top-1.5 -right-2.5"
                />
              )}
            </div>
            <span className="text-[11px] mt-1 leading-none">Más</span>
          </button>
        </nav>
      )}

      {/* Menú "Más" móvil con todas las tarjetas restantes */}
      {moreMenuOpen && (
        <div
          className="lg:hidden fixed inset-0 z-40 bg-charcoal/70 flex items-end"
          onClick={() => setMoreMenuOpen(false)}
        >
          <div
            className="w-full bg-white rounded-t-lg shadow-elevated p-5 space-y-4 toast-enter"
            style={{ paddingBottom: 'max(var(--safe-bottom), 20px)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <p className="text-sm font-extrabold text-charcoal">Más secciones</p>
                <p className="text-xs text-mid-grey">
                  {profile.full_name} · {getUserRoleDisplayLabel(profile)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMoreMenuOpen(false)}
                className="p-1.5 text-mid-grey hover:text-charcoal"
                aria-label="Cerrar menú más"
              >
                <X size={20} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {moreLinks.map((item) => {
                const Icon = item.icon;
                const active = isActive(item.href);
                const isNotifCard = item.href === '/notifications';
                const hasUnread = isNotifCard && Boolean(item.badge && item.badge > 0);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMoreMenuOpen(false)}
                    className={`px-3 py-2.5 min-h-[54px] rounded-md border flex items-center gap-2.5 transition-all relative ${
                      active
                        ? 'bg-navy text-white border-navy'
                        : hasUnread
                        ? 'bg-magenta/10 text-charcoal border-magenta shadow-[0_0_12px_rgba(207,9,94,0.16)]'
                        : 'bg-off-white text-charcoal border-border hover:border-navy'
                    }`}
                  >
                    <Icon
                      size={18}
                      className={`flex-shrink-0 ${
                        hasUnread
                          ? `notif-bell-ring ${active ? 'text-white' : 'text-magenta'}`
                          : active
                          ? 'text-magenta'
                          : 'text-navy'
                      }`}
                    />
                    <span className="text-xs font-bold leading-tight line-clamp-2">{item.label}</span>
                    {item.badge && item.badge > 0 ? (
                      <UnreadPulseBadge count={item.badge} compact className="ml-auto flex-shrink-0" />
                    ) : null}
                  </Link>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => {
                setMoreMenuOpen(false);
                void signOut();
              }}
              className="w-full py-3 bg-danger/10 text-danger border border-danger/30 text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 rounded-sm"
            >
              <LogOut size={15} /> Cerrar sesión
            </button>
          </div>
        </div>
      )}

      {searchOpen && (
        <GlobalSearch isOpen={searchOpen} onClose={() => setSearchOpen(false)} />
      )}
      <NotificationsPopover
        open={notifPopoverOpen}
        onClose={() => setNotifPopoverOpen(false)}
        anchorRefs={[mobileBellRef, desktopBellRef]}
      />
      <NotificationToast
        toasts={toastQueue}
        onDismiss={dismissToast}
        onMarkRead={markRead}
      />
      {!hideMobileTabBar && <BackToTopButton />}
      {microToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-24 lg:bottom-6 left-1/2 -translate-x-1/2 z-[60] px-4 py-2 rounded-full bg-charcoal text-white text-xs font-bold shadow-elevated flex items-center gap-2 toast-enter pointer-events-none"
        >
          <Check size={14} className="text-emerald-400" />
          <span>{microToast}</span>
        </div>
      )}
      <InstallBanner />
      <InstallGuideSheet />
    </div>
  );
}
