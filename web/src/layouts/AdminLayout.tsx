import { Component, useState, type ReactNode } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  LayoutDashboard,
  Scale,
  ArrowLeftRight,
  Gift,
  Users,
  // Store, // Demo module hidden
  // Building2, // Demo module hidden
  Wallet,
  ShieldCheck,
  Sliders,
  // Headphones, // Demo module hidden
  BookOpen,
  LogOut,
  Menu,
  X,
  Sun,
  Moon,
  ExternalLink,
  AlertTriangle,
  ArrowUpRight,
  Globe,
  RefreshCw,
  Bell,
} from 'lucide-react'
import { Logo } from '@/components/brand/Logo'
// import { DemoBadge } from '@/components/ui/DemoBadge'
import { useAuth } from '@/lib/auth'
import { useLanguage } from '@/lib/language'
import { useNotifications } from '@/lib/notifications'
import { useTheme } from '@/lib/theme'
// import { useAdminStore } from '@/lib/admin-store'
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

export function AdminLayout() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { pathname } = useLocation()
  const { theme, toggle } = useTheme()
  const { language, setLanguage, t } = useLanguage()
  const { unreadCount } = useNotifications()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [isSyncingAll, setIsSyncingAll] = useState(false)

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

  /* Demo store values commented out — only live engine modules shown in admin nav
  const {
    pendingSettlementsCount,
    pendingMerchantsCount,
    forwardedGiftCardsCount,
    settings,
  } = useAdminStore()
  */

  const rawGroups: { title: string; items: NavItem[] }[] = [
    {
      title: t('admin.groupCore'),
      items: [
        {
          to: '/admin/dashboard',
          label: t('admin.navOverview'),
          icon: LayoutDashboard,
        },
        {
          to: '/admin/disputes',
          label: t('admin.navDisputes'),
          icon: Scale,
          badge: liveOpenDisputes > 0 ? `${liveOpenDisputes}` : undefined,
          badgeColor: 'bg-rose-500 text-white animate-pulse',
        },
        {
          to: '/admin/orders',
          label: t('admin.navOrders'),
          icon: ArrowLeftRight,
        },
        {
          to: '/admin/gift-cards',
          label: t('admin.navGiftCards'),
          icon: Gift,
          // Demo router/forwarded badge commented out:
          // badge: forwardedGiftCardsCount > 0 ? `${forwardedGiftCardsCount} Fwd` : '3-Tier',
          // badgeColor: forwardedGiftCardsCount > 0 ? 'bg-amber-500 text-slate-950 font-bold' : 'bg-emerald-500/15 text-emerald-500',
        },
      ],
    },
    {
      title: t('admin.groupUsers'),
      items: [
        {
          to: '/admin/users',
          label: t('admin.navUsers'),
          icon: Users,
        },
        /* Demo-only modules commented out until live engine endpoints exist:
        {
          to: '/admin/merchants',
          label: t('admin.navMerchants'),
          icon: Store,
          badge: pendingMerchantsCount > 0 ? `${pendingMerchantsCount}` : undefined,
          badgeColor: 'bg-amber-500 text-slate-950',
        },
        {
          to: '/admin/settlements',
          label: t('admin.navSettlements'),
          icon: Building2,
          badge: pendingSettlementsCount > 0 ? `${pendingSettlementsCount}` : undefined,
          badgeColor: 'bg-blue-500 text-white',
        },
        */
      ],
    },
    {
      title: t('admin.groupFinancials'),
      items: [
        {
          to: '/admin/withdrawals',
          label: t('admin.navWithdrawals'),
          icon: ArrowUpRight,
          badge: queuedWithdrawalsCount > 0 ? `${queuedWithdrawalsCount}` : undefined,
          badgeColor: 'bg-amber-500 text-slate-950 font-bold animate-pulse',
        },
        {
          to: '/admin/ledger',
          label: t('admin.navLedger'),
          icon: BookOpen,
        },
        {
          to: '/admin/wallets',
          label: t('admin.navWallets'),
          icon: Wallet,
        },
        {
          to: '/admin/audit-logs',
          label: t('admin.navAudit'),
          icon: ShieldCheck,
          adminOnly: true,
        },
      ],
    },
    {
      title: t('admin.groupConfig'),
      items: [
        {
          to: '/admin/settings',
          label: t('admin.navSettings'),
          icon: Sliders,
          adminOnly: true,
        },
        /* Demo-only support ticket queue commented out:
        {
          to: '/admin/support',
          label: t('admin.navSupport'),
          icon: Headphones,
        },
        */
      ],
    },
  ]

  // Hide SUPER_ADMIN-only routes from SUPPORT operators (spec §7.1)
  const navGroups = rawGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => !item.adminOnly || isSuperAdmin),
    }))
    .filter((group) => group.items.length > 0)

  const closeMobileMenu = () => setMobileMenuOpen(false)

  return (
    <div className="h-screen overflow-hidden bg-nx-bg text-nx-text font-sans flex flex-col selection:bg-nx-accent selection:text-white transition-colors">
      {/* Top Admin Operational Strip */}
      <div className="bg-nx-bg2 border-b border-nx-border px-3 sm:px-5 py-1.5 flex flex-wrap items-center justify-between text-[11px] font-mono shrink-0 gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={cn(
              'w-2 h-2 rounded-full shrink-0',
              overview.isError
                ? 'bg-rose-500'
                : overview.isPending
                  ? 'bg-amber-400 animate-pulse'
                  : 'bg-emerald-500',
            )}
          />
          <span className="text-nx-muted font-bold hidden sm:inline">{t('admin.telemetry')}:</span>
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
          {/* Demo Ref Rate hidden until live quote ticker is wired to ops strip
          <span className="text-nx-muted/50 hidden md:inline">|</span>
          <span className="text-nx-muted hidden md:inline-flex items-center gap-1.5">
            Ref Rate: <span className="text-nx-text font-bold">₹{settings.baseUsdtRate.toFixed(2)}</span>
            <DemoBadge />
          </span>
          */}
        </div>

        <div className="flex items-center gap-2 sm:gap-3 shrink-0 ml-auto">
          {liveOpenDisputes > 0 && (
            <NavLink
              to="/admin/disputes"
              className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-500/15 border border-rose-500/35 text-rose-500 dark:text-rose-400 font-bold text-[10px] hover:bg-rose-500/25 transition-colors animate-pulse"
            >
              <AlertTriangle className="w-3 h-3 shrink-0" />
              <span className="hidden min-[420px]:inline">{liveOpenDisputes} {t('admin.actionRequired')}</span>
              <span className="min-[420px]:hidden">{liveOpenDisputes}</span>
            </NavLink>
          )}

          <NavLink
            to="/customer/dashboard"
            className="text-nx-muted hover:text-nx-text inline-flex items-center gap-1 text-[10px] sm:text-[11px] font-semibold px-2 py-0.5 rounded-lg hover:bg-nx-surface transition-colors whitespace-nowrap"
            title="Open Customer Portal"
          >
            <span>{t('admin.customerApp')}</span>
            <ExternalLink className="w-3 h-3 shrink-0" />
          </NavLink>
          <NavLink
            to="/merchant/dashboard"
            className="text-nx-muted hover:text-nx-text inline-flex items-center gap-1 text-[10px] sm:text-[11px] font-semibold px-2 py-0.5 rounded-lg hover:bg-nx-surface transition-colors whitespace-nowrap"
            title="Open Merchant Desk"
          >
            <span>{t('admin.merchantDesk')}</span>
            <ExternalLink className="w-3 h-3 shrink-0" />
          </NavLink>
        </div>
      </div>

      <div className="flex flex-1 min-h-0 relative overflow-hidden">
        {/* Desktop Sidebar (Left) */}
        <aside className="hidden lg:flex w-68 shrink-0 flex-col bg-nx-bg2 border-r border-nx-border p-4 space-y-5">
          {/* Logo & Console Badge */}
          <div className="space-y-1.5 pt-1">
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
            <p className="text-[10px] text-nx-muted font-mono pl-0.5">
              {t('admin.consoleSub')}
            </p>
          </div>

          {/* Navigation Links */}
          <nav className="flex-1 space-y-5 overflow-y-auto pr-1 no-scrollbar text-xs">
            {navGroups.map((group) => (
              <div key={group.title} className="space-y-1.5">
                <span className="text-[10px] font-black text-nx-muted uppercase tracking-wider px-2 block">
                  {group.title}
                </span>
                <div className="space-y-0.5">
                  {group.items.map((item) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      className={({ isActive }) =>
                        cn(
                          'flex items-center justify-between px-3 py-2.5 rounded-xl font-bold transition-all group select-none',
                          isActive
                            ? 'bg-nx-accent text-white shadow-md shadow-indigo-600/20'
                            : 'text-nx-muted hover:text-nx-text hover:bg-nx-surface',
                        )
                      }
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <item.icon className="w-4 h-4 shrink-0 transition-transform group-hover:scale-110" />
                        <span className="truncate">{item.label}</span>
                      </div>
                      {item.badge && (
                        <span
                          className={cn(
                            'text-[10px] font-black px-1.5 py-0.5 rounded-full shrink-0 shadow-xs leading-none',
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

          {/* Operator Profile Card & Logout */}
          <div className="pt-3 border-t border-nx-border space-y-2 shrink-0">
            <Link
              to="/admin/profile"
              className="p-2.5 rounded-2xl bg-nx-surface border border-nx-border hover:border-nx-accent/40 transition-colors flex items-center justify-between group"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-indigo-600 to-purple-600 text-white font-black text-xs flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                  {roleInitials}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-black text-nx-text truncate">{roleLabel}</p>
                  <p className="text-[10px] text-nx-muted font-mono truncate">{user?.email ?? '—'}</p>
                </div>
              </div>
            </Link>

            <button
              type="button"
              onClick={async () => {
                await logout()
                navigate('/login')
              }}
              className="w-full py-2 px-3 rounded-xl hover:bg-rose-500/10 text-rose-500 dark:text-rose-400 text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer border border-transparent hover:border-rose-500/20"
            >
              <LogOut className="w-4 h-4" />
              <span>{t('admin.signOut')}</span>
            </button>
          </div>
        </aside>

        {/* Mobile Slide-out Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div
              className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm transition-opacity"
              onClick={closeMobileMenu}
            />

            <div className="relative w-72 max-w-[80vw] bg-nx-bg2 border-r border-nx-border p-4 flex flex-col h-full z-10 space-y-4">
              <div className="flex items-center justify-between pb-2 border-b border-nx-border">
                <Logo />
                <button
                  type="button"
                  onClick={closeMobileMenu}
                  aria-label="Close navigation menu"
                  className="p-1.5 rounded-full text-nx-muted hover:text-nx-text hover:bg-nx-surface"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <nav className="flex-1 space-y-4 overflow-y-auto no-scrollbar text-xs">
                {navGroups.map((group) => (
                  <div key={group.title} className="space-y-1">
                    <span className="text-[10px] font-black text-nx-muted uppercase tracking-wider px-2 block">
                      {group.title}
                    </span>
                    <div className="space-y-0.5">
                      {group.items.map((item) => (
                        <NavLink
                          key={item.to}
                          to={item.to}
                          onClick={closeMobileMenu}
                          className={({ isActive }) =>
                            cn(
                              'flex items-center justify-between px-3 py-2 rounded-xl font-bold transition-all',
                              isActive
                                ? 'bg-nx-accent text-white shadow-md'
                                : 'text-nx-muted hover:text-nx-text hover:bg-nx-surface',
                            )
                          }
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <item.icon className="w-4 h-4 shrink-0" />
                            <span className="truncate">{item.label}</span>
                          </div>
                          {item.badge && (
                            <span
                              className={cn(
                                'text-[10px] font-black px-1.5 py-0.5 rounded-full shrink-0 leading-none',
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

              <div className="pt-3 border-t border-nx-border space-y-2 shrink-0">
                <Link
                  to="/admin/profile"
                  onClick={closeMobileMenu}
                  className="p-2.5 rounded-2xl bg-nx-surface border border-nx-border hover:border-nx-accent/40 transition-colors flex items-center gap-2.5 min-w-0"
                >
                  <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-indigo-600 to-purple-600 text-white font-black text-xs flex items-center justify-center shrink-0">
                    {roleInitials}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-black text-nx-text truncate">{roleLabel}</p>
                    <p className="text-[10px] text-nx-muted font-mono truncate">{user?.email ?? '—'}</p>
                  </div>
                </Link>

                <button
                  type="button"
                  onClick={async () => {
                    await logout()
                    navigate('/login')
                  }}
                  className="w-full py-2.5 rounded-xl bg-rose-500/10 text-rose-500 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  <span>{t('admin.logoutShort')}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Main Content Area */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-y-auto overflow-x-hidden">
          {/* Header Bar */}
          <header className="sticky top-0 z-30 bg-nx-bg/90 backdrop-blur-md border-b border-nx-border px-3.5 sm:px-6 py-2.5 sm:py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="p-2 rounded-xl bg-nx-surface border border-nx-border text-nx-muted hover:text-nx-text lg:hidden shrink-0"
                aria-label="Toggle menu"
              >
                <Menu className="w-4.5 h-4.5" />
              </button>

              <div className="flex items-center gap-2 min-w-0">
                <img
                  src="/rootp2p-icon.jpg?v=2"
                  alt="Root P2P"
                  className="w-7 h-7 rounded-lg object-cover ring-1 ring-orange-400/40 shadow-xs lg:hidden shrink-0"
                />
                <h1 className="text-xs sm:text-base font-extrabold text-nx-text tracking-tight flex items-center gap-2 min-w-0">
                  <span className="truncate">{t('admin.consoleTitle')}</span>
                  <span className="text-[9px] sm:text-[10px] font-mono text-nx-accent bg-nx-accent/10 px-2 py-0.5 rounded-full border border-nx-accent/25 shrink-0">
                    {roleLabel}
                  </span>
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <Link
                to="/admin/notifications"
                className="relative p-2 rounded-xl bg-nx-surface border border-nx-border text-nx-muted hover:text-nx-text transition-colors"
                title="Operator Notifications"
                aria-label="Operator Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-black flex items-center justify-center shadow-xs">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </Link>

              <button
                type="button"
                onClick={() => void handleGlobalRefresh()}
                disabled={isSyncingAll}
                className="p-2 rounded-xl bg-nx-surface border border-nx-border text-nx-muted hover:text-nx-text transition-colors cursor-pointer disabled:opacity-60"
                title="Refresh all console data"
                aria-label="Refresh all console data"
              >
                <RefreshCw className={cn('w-4 h-4', isSyncingAll && 'animate-spin text-nx-accent')} />
              </button>

              <button
                type="button"
                onClick={() => setLanguage(language === 'en' ? 'hi' : 'en')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-nx-surface border border-nx-border text-xs font-bold text-nx-text hover:opacity-85 transition-colors cursor-pointer"
                title={t('modal.selectLanguage')}
                aria-label="Toggle language"
              >
                <Globe className="w-3.5 h-3.5 text-nx-accent" />
                <span>{language === 'hi' ? 'हिंदी' : 'EN'}</span>
              </button>

              <button
                type="button"
                onClick={(e) => toggle(e)}
                className="p-2 rounded-xl bg-nx-surface border border-nx-border text-nx-muted hover:text-nx-text transition-colors cursor-pointer"
                title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
                aria-label="Toggle theme"
              >
                {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
              </button>

              <Link
                to="/admin/profile"
                className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-nx-surface border border-nx-border hover:border-nx-accent/40 text-xs transition-colors"
                title="View Operator Profile & Session"
              >
                <span className="text-nx-muted font-mono">{t('admin.operator')}:</span>
                <span className="font-bold text-nx-text font-mono truncate max-w-[140px]">
                  {user?.displayName || user?.email || '—'}
                </span>
              </Link>
            </div>
          </header>

          {/* Page Body */}
          <main className="flex-1 min-w-0 p-3.5 sm:p-5 lg:p-7 max-w-[1360px] w-full mx-auto space-y-5">
            <AdminRouteErrorBoundary key={pathname}>
              <Outlet />
            </AdminRouteErrorBoundary>
          </main>
        </div>
      </div>
    </div>
  )
}

