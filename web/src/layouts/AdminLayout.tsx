import { Component, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  LayoutDashboard,
  Scale,
  ArrowLeftRight,
  Gift,
  Users,
  Wallet,
  ShieldCheck,
  Sliders,
  BookOpen,
  LogOut,
  X,
  Sun,
  Moon,
  ExternalLink,
  AlertTriangle,
  ArrowUpRight,
  Globe,
  RefreshCw,
  Bell,
  MoreHorizontal,
} from 'lucide-react'
import { Logo } from '@/components/brand/Logo'
import { useAuth } from '@/lib/auth'
import { useLanguage } from '@/lib/language'
import { useNotifications } from '@/lib/notifications'
import { useTheme } from '@/lib/theme'
import { fetchAdminWithdrawals, fetchOverview } from '@/features/admin/admin-adapter'
import { cn } from '@/lib/utils'

type NavItem = {
  to: string
  label: string
  icon: typeof LayoutDashboard
  badge?: string
  badgeColor?: string
  adminOnly?: boolean
}

class AdminRouteErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  render() {
    if (this.state.error) {
      return (
        <div className="p-8 rounded-3xl bg-nx-card border border-rose-500/30 text-center space-y-3">
          <AlertTriangle className="w-8 h-8 text-rose-500 mx-auto" />
          <h2 className="text-sm font-black text-nx-text">This admin view hit a rendering error</h2>
          <p className="text-xs text-nx-muted font-mono break-all max-w-lg mx-auto">
            {this.state.error.message}
          </p>
        </div>
      )
    }
    return this.props.children
  }
}

function pageTitle(pathname: string, t: (key: string) => string): string {
  if (pathname.startsWith('/admin/disputes')) return t('admin.navDisputesShort')
  if (pathname.startsWith('/admin/orders') || pathname.startsWith('/admin/escrow')) return t('admin.navOrdersShort')
  if (pathname.startsWith('/admin/gift-cards')) return t('admin.navGiftCards')
  if (pathname.startsWith('/admin/users') || pathname.startsWith('/admin/fraud-monitoring')) return t('admin.navUsers')
  if (pathname.startsWith('/admin/withdrawals') || pathname.startsWith('/admin/wallets') || pathname.startsWith('/admin/financials')) {
    return t('admin.navMoney')
  }
  if (pathname.startsWith('/admin/ledger') || pathname.startsWith('/admin/transactions')) return t('admin.navLedger')
  if (pathname.startsWith('/admin/audit') || pathname.startsWith('/admin/security')) return t('admin.navAudit')
  if (pathname.startsWith('/admin/settings')) return t('admin.navSettings')
  if (pathname.startsWith('/admin/notifications')) return t('admin.navNotifications')
  if (pathname.startsWith('/admin/profile')) return t('admin.navProfile')
  if (pathname.startsWith('/admin/merchants')) return t('admin.navMerchants')
  if (pathname.startsWith('/admin/settlements')) return t('admin.navSettlements')
  if (pathname.startsWith('/admin/support')) return t('admin.navSupport')
  return t('admin.navHome')
}

function NavList({
  groups,
  compact,
  onNavigate,
}: {
  groups: { title: string; items: NavItem[] }[]
  compact?: boolean
  onNavigate?: () => void
}) {
  return (
    <nav className="flex-1 space-y-4 overflow-y-auto no-scrollbar text-xs">
      {groups.map((group) => (
        <div key={group.title} className="space-y-1">
          {!compact && (
            <span className="text-[10px] font-black text-nx-muted uppercase tracking-wider px-2 block">
              {group.title}
            </span>
          )}
          <div className="space-y-0.5">
            {group.items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                title={item.label}
                onClick={onNavigate}
                className={({ isActive }) =>
                  cn(
                    'flex items-center justify-between gap-2 rounded-xl font-bold transition-all select-none',
                    compact ? 'px-2.5 py-2.5 justify-center lg:justify-between lg:px-3' : 'px-3 py-2.5',
                    isActive
                      ? 'bg-nx-accent text-white shadow-md shadow-indigo-600/20'
                      : 'text-nx-muted hover:text-nx-text hover:bg-nx-surface',
                  )
                }
              >
                <div className={cn('flex items-center gap-2.5 min-w-0', compact && 'lg:gap-2.5')}>
                  <item.icon className="w-4 h-4 shrink-0" />
                  <span className={cn('truncate', compact && 'hidden lg:inline')}>{item.label}</span>
                </div>
                {item.badge && (
                  <span
                    className={cn(
                      'text-[10px] font-black px-1.5 py-0.5 rounded-full shrink-0 leading-none',
                      compact && 'hidden lg:inline',
                      item.badgeColor || 'bg-nx-surface text-nx-text',
                    )}
                  >
                    {item.badge}
                  </span>
                )}
              </NavLink>
            ))}
          </div>
        </div>
      ))}
    </nav>
  )
}

export function AdminLayout() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { pathname } = useLocation()
  const { theme, toggle } = useTheme()
  const { language, setLanguage, t } = useLanguage()
  const { unreadCount } = useNotifications()
  const [moreOpen, setMoreOpen] = useState(false)
  const [isSyncingAll, setIsSyncingAll] = useState(false)

  useEffect(() => {
    setMoreOpen(false)
  }, [pathname])

  const handleGlobalRefresh = async () => {
    if (isSyncingAll) return
    setIsSyncingAll(true)
    try {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['admin'] }),
        new Promise((r) => setTimeout(r, 500)),
      ])
    } finally {
      setIsSyncingAll(false)
    }
  }

  const isSuperAdmin = !!user?.roles.includes('SUPER_ADMIN')
  const roleLabel = isSuperAdmin ? 'Super Admin' : 'Support Staff'
  const roleShort = isSuperAdmin ? 'SUPER_ADMIN' : 'SUPPORT'
  const roleInitials = isSuperAdmin ? 'SA' : 'SP'
  const title = pageTitle(pathname, t)

  const overview = useQuery({
    queryKey: ['admin', 'overview'],
    queryFn: fetchOverview,
    retry: false,
  })
  const liveOpenDisputes = overview.data?.openDisputes ?? 0

  const withdrawals = useQuery({
    queryKey: ['admin', 'withdrawals'],
    queryFn: fetchAdminWithdrawals,
    retry: false,
  })
  const queuedWithdrawalsCount = withdrawals.data?.length ?? 0

  const rawGroups: { title: string; items: NavItem[] }[] = [
    {
      title: t('admin.groupCore'),
      items: [
        { to: '/admin/dashboard', label: t('admin.navOverview'), icon: LayoutDashboard },
        {
          to: '/admin/disputes',
          label: t('admin.navDisputes'),
          icon: Scale,
          badge: liveOpenDisputes > 0 ? `${liveOpenDisputes}` : undefined,
          badgeColor: 'bg-rose-500 text-white',
        },
        { to: '/admin/orders', label: t('admin.navOrders'), icon: ArrowLeftRight },
        { to: '/admin/gift-cards', label: t('admin.navGiftCards'), icon: Gift },
      ],
    },
    {
      title: t('admin.groupUsers'),
      items: [{ to: '/admin/users', label: t('admin.navUsers'), icon: Users }],
    },
    {
      title: t('admin.groupFinancials'),
      items: [
        {
          to: '/admin/withdrawals',
          label: t('admin.navWithdrawals'),
          icon: ArrowUpRight,
          badge: queuedWithdrawalsCount > 0 ? `${queuedWithdrawalsCount}` : undefined,
          badgeColor: 'bg-amber-500 text-slate-950 font-bold',
        },
        { to: '/admin/ledger', label: t('admin.navLedger'), icon: BookOpen },
        { to: '/admin/wallets', label: t('admin.navWallets'), icon: Wallet },
        { to: '/admin/audit-logs', label: t('admin.navAudit'), icon: ShieldCheck, adminOnly: true },
      ],
    },
    {
      title: t('admin.groupConfig'),
      items: [{ to: '/admin/settings', label: t('admin.navSettings'), icon: Sliders, adminOnly: true }],
    },
  ]

  const navGroups = rawGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => !item.adminOnly || isSuperAdmin),
    }))
    .filter((group) => group.items.length > 0)

  const moreItems = useMemo(
    () => navGroups.flatMap((group) => group.items).filter((item) => {
      return !['/admin/dashboard', '/admin/disputes', '/admin/orders', '/admin/withdrawals'].includes(item.to)
    }),
    [navGroups],
  )

  const bottomItems = [
    { to: '/admin/dashboard', label: t('admin.navHome'), icon: LayoutDashboard },
    {
      to: '/admin/disputes',
      label: t('admin.navDisputesShort'),
      icon: Scale,
      badge: liveOpenDisputes > 0 ? liveOpenDisputes : 0,
    },
    { to: '/admin/orders', label: t('admin.navOrdersShort'), icon: ArrowLeftRight },
    {
      to: '/admin/withdrawals',
      label: t('admin.navMoney'),
      icon: Wallet,
      badge: queuedWithdrawalsCount > 0 ? queuedWithdrawalsCount : 0,
    },
  ]

  const moreActive = moreItems.some((item) => pathname.startsWith(item.to)) || pathname.startsWith('/admin/profile') || pathname.startsWith('/admin/notifications')

  const signOut = async () => {
    await logout()
    navigate('/login')
  }

  return (
    <div className="h-dvh overflow-hidden bg-nx-bg text-nx-text font-sans flex flex-col selection:bg-nx-accent selection:text-white transition-colors">
      <div className="bg-nx-bg2 border-b border-nx-border px-3 sm:px-5 py-1.5 flex items-center justify-between text-[11px] font-mono shrink-0 gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={cn(
              'w-2 h-2 rounded-full shrink-0',
              overview.isError ? 'bg-rose-500' : overview.isPending ? 'bg-amber-400 animate-pulse' : 'bg-emerald-500',
            )}
          />
          <span
            className={cn(
              'font-bold truncate',
              overview.isError
                ? 'text-rose-500'
                : overview.isPending
                  ? 'text-amber-500'
                  : 'text-emerald-600 dark:text-emerald-400',
            )}
          >
            {overview.isError
              ? t('admin.engineUnreachable')
              : overview.isPending
                ? t('admin.syncingEngine')
                : t('admin.liveConnected')}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {liveOpenDisputes > 0 && (
            <NavLink
              to="/admin/disputes"
              className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-500/15 border border-rose-500/35 text-rose-500 dark:text-rose-400 font-bold text-[10px]"
            >
              <AlertTriangle className="w-3 h-3 shrink-0" />
              <span>{liveOpenDisputes}</span>
            </NavLink>
          )}
          <NavLink
            to="/customer/dashboard"
            className="hidden sm:inline-flex text-nx-muted hover:text-nx-text items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-lg hover:bg-nx-surface"
          >
            <span>{t('admin.customerApp')}</span>
            <ExternalLink className="w-3 h-3" />
          </NavLink>
          <NavLink
            to="/merchant/dashboard"
            className="hidden sm:inline-flex text-nx-muted hover:text-nx-text items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-lg hover:bg-nx-surface"
          >
            <span>{t('admin.merchantDesk')}</span>
            <ExternalLink className="w-3 h-3" />
          </NavLink>
        </div>
      </div>

      <div className="flex flex-1 min-h-0 relative overflow-hidden">
        <aside className="hidden md:flex w-[4.5rem] lg:w-64 shrink-0 flex-col bg-nx-bg2 border-r border-nx-border p-2 lg:p-4 gap-4">
          <div className="hidden lg:block space-y-1.5 pt-1 px-1">
            <div className="flex items-center justify-between gap-2">
              <Logo />
              <span
                className={cn(
                  'text-[9px] font-black px-2 py-0.5 rounded-md border uppercase tracking-wider',
                  isSuperAdmin
                    ? 'bg-nx-accent/15 text-nx-accent border-nx-accent/30'
                    : 'bg-sky-500/15 text-sky-500 border-sky-500/30',
                )}
              >
                {roleShort}
              </span>
            </div>
            <p className="text-[10px] text-nx-muted font-mono">{t('admin.consoleSub')}</p>
          </div>
          <div className="lg:hidden flex justify-center pt-1">
            <img
              src="/rootp2p-icon.jpg?v=2"
              alt="Root P2P"
              className="w-8 h-8 rounded-lg object-cover ring-1 ring-orange-400/40"
            />
          </div>

          <NavList groups={navGroups} compact />

          <div className="pt-2 border-t border-nx-border space-y-2 shrink-0">
            <Link
              to="/admin/profile"
              className="p-2 rounded-2xl bg-nx-surface border border-nx-border hover:border-nx-accent/40 flex items-center justify-center lg:justify-start gap-2.5"
              title={roleLabel}
            >
              <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-indigo-600 to-purple-600 text-white font-black text-xs flex items-center justify-center shrink-0">
                {roleInitials}
              </div>
              <div className="hidden lg:block min-w-0">
                <p className="text-xs font-black text-nx-text truncate">{roleLabel}</p>
                <p className="text-[10px] text-nx-muted font-mono truncate">{user?.email ?? '—'}</p>
              </div>
            </Link>
            <button
              type="button"
              onClick={() => void signOut()}
              className="w-full py-2 px-2 rounded-xl hover:bg-rose-500/10 text-rose-500 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden lg:inline">{t('admin.signOut')}</span>
            </button>
          </div>
        </aside>

        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-y-auto overflow-x-hidden">
          <header className="sticky top-0 z-30 bg-nx-bg/90 backdrop-blur-md border-b border-nx-border px-3 sm:px-5 py-2.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src="/rootp2p-icon.jpg?v=2"
                alt="Root P2P"
                className="w-8 h-8 rounded-xl object-cover ring-1 ring-orange-400/40 md:hidden shrink-0"
              />
              <div className="min-w-0">
                <h1 className="text-sm sm:text-base font-extrabold text-nx-text tracking-tight truncate">{title}</h1>
                <p className="text-[10px] text-nx-muted font-semibold truncate md:hidden">{roleLabel}</p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <Link
                to="/admin/notifications"
                className="relative min-h-10 min-w-10 inline-flex items-center justify-center rounded-xl bg-nx-surface border border-nx-border text-nx-muted hover:text-nx-text"
                aria-label={t('admin.navNotifications')}
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-black flex items-center justify-center">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </Link>
              <button
                type="button"
                onClick={() => void handleGlobalRefresh()}
                disabled={isSyncingAll}
                className="min-h-10 min-w-10 inline-flex items-center justify-center rounded-xl bg-nx-surface border border-nx-border text-nx-muted hover:text-nx-text cursor-pointer disabled:opacity-60"
                aria-label="Refresh all console data"
              >
                <RefreshCw className={cn('w-4 h-4', isSyncingAll && 'animate-spin text-nx-accent')} />
              </button>
              <button
                type="button"
                onClick={() => setLanguage(language === 'en' ? 'hi' : 'en')}
                className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-nx-surface border border-nx-border text-xs font-bold text-nx-text cursor-pointer"
                aria-label="Toggle language"
              >
                <Globe className="w-3.5 h-3.5 text-nx-accent" />
                <span>{language === 'hi' ? 'हिंदी' : 'EN'}</span>
              </button>
              <button
                type="button"
                onClick={(e) => toggle(e)}
                className="hidden md:inline-flex min-h-10 min-w-10 items-center justify-center rounded-xl bg-nx-surface border border-nx-border text-nx-muted hover:text-nx-text cursor-pointer"
                aria-label="Toggle theme"
              >
                {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
              </button>
            </div>
          </header>

          <main className="flex-1 min-w-0 p-3 sm:p-5 lg:p-7 pb-28 md:pb-7 max-w-[1360px] w-full mx-auto">
            <AdminRouteErrorBoundary key={pathname}>
              <Outlet />
            </AdminRouteErrorBoundary>
          </main>
        </div>
      </div>

      <nav
        className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-nx-border bg-nx-bg2/95 backdrop-blur-md px-1 pt-1 pb-[max(0.4rem,env(safe-area-inset-bottom))]"
        aria-label="Admin"
      >
        <div className="grid grid-cols-5">
          {bottomItems.map((item) => {
            const active = pathname.startsWith(item.to)
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={cn(
                  'relative flex flex-col items-center justify-center gap-0.5 min-h-12 rounded-xl text-[10px] font-bold',
                  active ? 'text-nx-accent' : 'text-nx-muted',
                )}
              >
                <item.icon className="w-5 h-5" />
                <span>{item.label}</span>
                {item.badge ? (
                  <span className="absolute top-0.5 right-[18%] min-w-4 h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-black flex items-center justify-center">
                    {item.badge > 9 ? '9+' : item.badge}
                  </span>
                ) : null}
              </NavLink>
            )
          })}
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            className={cn(
              'flex flex-col items-center justify-center gap-0.5 min-h-12 rounded-xl text-[10px] font-bold cursor-pointer',
              moreActive || moreOpen ? 'text-nx-accent' : 'text-nx-muted',
            )}
            aria-label={t('admin.navMore')}
          >
            <MoreHorizontal className="w-5 h-5" />
            <span>{t('admin.navMore')}</span>
          </button>
        </div>
      </nav>

      {moreOpen && (
        <div className="md:hidden fixed inset-0 z-50 flex items-end">
          <button
            type="button"
            className="absolute inset-0 bg-slate-950/70"
            aria-label="Close menu"
            onClick={() => setMoreOpen(false)}
          />
          <div className="relative w-full max-h-[82dvh] overflow-y-auto rounded-t-3xl bg-nx-bg2 border-t border-nx-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-4">
            <div className="mx-auto h-1 w-10 rounded-full bg-nx-border" />
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-black text-nx-text">{t('admin.moreTitle')}</h2>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                className="min-h-10 min-w-10 inline-flex items-center justify-center rounded-full text-nx-muted"
                aria-label="Close menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <Link
              to="/admin/profile"
              onClick={() => setMoreOpen(false)}
              className="p-3 rounded-2xl bg-nx-surface border border-nx-border flex items-center gap-3"
            >
              <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-indigo-600 to-purple-600 text-white font-black text-xs flex items-center justify-center">
                {roleInitials}
              </div>
              <div className="min-w-0">
                <p className="text-sm font-black text-nx-text truncate">{roleLabel}</p>
                <p className="text-[11px] text-nx-muted font-mono truncate">{user?.email ?? '—'}</p>
              </div>
            </Link>

            <div className="grid grid-cols-2 gap-2">
              {moreItems.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={() => setMoreOpen(false)}
                  className={({ isActive }) =>
                    cn(
                      'min-h-14 rounded-2xl border px-3 py-2.5 flex items-center gap-2 text-xs font-bold',
                      isActive
                        ? 'bg-nx-accent text-white border-transparent'
                        : 'bg-nx-card border-nx-border text-nx-text',
                    )
                  }
                >
                  <item.icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </NavLink>
              ))}
              <NavLink
                to="/admin/notifications"
                onClick={() => setMoreOpen(false)}
                className={({ isActive }) =>
                  cn(
                    'min-h-14 rounded-2xl border px-3 py-2.5 flex items-center gap-2 text-xs font-bold',
                    isActive ? 'bg-nx-accent text-white border-transparent' : 'bg-nx-card border-nx-border text-nx-text',
                  )
                }
              >
                <Bell className="w-4 h-4 shrink-0" />
                <span>{t('admin.navNotifications')}</span>
              </NavLink>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={(e) => toggle(e)}
                className="min-h-12 rounded-2xl border border-nx-border bg-nx-card px-3 text-xs font-bold text-nx-text flex items-center justify-center gap-2 cursor-pointer"
              >
                {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
                {t('admin.appearance')}
              </button>
              <button
                type="button"
                onClick={() => setLanguage(language === 'en' ? 'hi' : 'en')}
                className="min-h-12 rounded-2xl border border-nx-border bg-nx-card px-3 text-xs font-bold text-nx-text flex items-center justify-center gap-2 cursor-pointer"
              >
                <Globe className="w-4 h-4 text-nx-accent" />
                {language === 'hi' ? 'हिंदी' : 'English'}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Link
                to="/customer/dashboard"
                onClick={() => setMoreOpen(false)}
                className="min-h-11 rounded-2xl border border-nx-border bg-nx-surface px-3 text-xs font-bold text-nx-text flex items-center justify-center gap-1"
              >
                {t('admin.customerApp')}
                <ExternalLink className="w-3 h-3" />
              </Link>
              <Link
                to="/merchant/dashboard"
                onClick={() => setMoreOpen(false)}
                className="min-h-11 rounded-2xl border border-nx-border bg-nx-surface px-3 text-xs font-bold text-nx-text flex items-center justify-center gap-1"
              >
                {t('admin.merchantDesk')}
                <ExternalLink className="w-3 h-3" />
              </Link>
            </div>

            <button
              type="button"
              onClick={() => void signOut()}
              className="w-full min-h-12 rounded-2xl bg-rose-500/10 text-rose-500 text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              {t('admin.logoutShort')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
