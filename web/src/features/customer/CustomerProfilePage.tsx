import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BackButton } from '@/components/ui/BackButton'
import { TelegramAppIcon, XAppIcon } from '@/components/brand/SocialIcons'
import {
  User,
  Copy,
  Check,
  CreditCard,
  Building2,
  Globe,
  DollarSign,
  Moon,
  Sun,
  Send,
  Bell,
  TrendingUp,
  Compass,
  MessageSquare,
  FileText,
  LogOut,
  ChevronRight,
  ShieldCheck,
  CheckCircle2,
  Sparkles,
  HelpCircle,
  X,
  Plus,
  Trash2,
  Mail,
  Smartphone,
  Star,
  Eye,
  EyeOff,
  KeyRound,
  QrCode,
  Laptop,
  Edit3,
  Award,
  Share2,
  Lock,
  Calendar,
} from 'lucide-react'
import { useAuth, effectiveSecurityMethod, hasSecurityFactor, securityMethodLabel } from '@/lib/auth'
import { SecuritySetupModal } from './components/SecuritySetupModal'
import { useTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/lib/language'
import {
  addPaymentMethod,
  deletePaymentMethod,
  fetchPaymentMethods,
  methodDetails,
  validateUpi,
  type AddPaymentMethodInput,
} from './payment-methods-adapter'
import { fetchAllowlist, grp2, removeAllowlistAddress } from './wallet-adapter'
import { submitFeedback } from './feedback-adapter'
import {
  createRateAlert,
  deleteRateAlert,
  fetchRateAlerts,
} from './rate-alert-adapter'
import {
  EMAIL_CATEGORY_COPY,
  fetchNotificationPreferences,
  saveNotificationPreferences,
} from './notification-prefs-adapter'
import { isCooling } from './use-usdt-withdrawal'
import { ToastNotification } from '@/components/ui/ToastNotification'

type ModalType =
  | null
  | 'manage_payments'
  | 'buy_methods'
  | 'language'
  | 'display_currency'
  | 'withdraw_address'
  | 'notification_settings'
  | 'rate_alerts'
  | 'app_tour'
  | 'contact_support'
  | 'share_feedback'
  | 'privacy_policy'
  | 'logout_confirm'
  | '2fa_modal'
  | 'password_modal'
  | 'anti_phishing_modal'
  | 'sessions_modal'
  | 'vip_modal'
  | 'edit_name_modal'
  | 'market_overview_modal'

export function CustomerProfilePage({
  initialTab = 'my_info',
}: {
  initialTab?: 'my_info' | 'security' | 'preference' | 'general'
} = {}) {
  const {
    user,
    logout,
    requestPasswordChangeOtp,
    verifyPasswordChangeOtp,
    confirmPasswordChange,
  } = useAuth()
  const navigate = useNavigate()
  const { theme, toggle } = useTheme()
  const { language, setLanguage, t } = useLanguage()

  // State
  const [copiedUser, setCopiedUser] = useState(false)
  const [displayCurrency, setDisplayCurrency] = useState<'USDT' | 'INR' | 'USD' | 'EUR'>('USD')
  const [activeModal, setActiveModal] = useState<ModalType>(null)
  const [toastMessage, setToastMessage] = useState<string | null>(null)
  const [profileTab, setProfileTab] = useState<'my_info' | 'security' | 'preference' | 'general'>(initialTab)

  // Full User Info & Security states
  const [showFullEmail, setShowFullEmail] = useState(false)
  const [displayName, setDisplayName] = useState(user?.displayName || 'developer7699')
  const [nicknameInput, setNicknameInput] = useState('')
  const activeSecurityMethod = effectiveSecurityMethod(user)
  const securityConfigured = hasSecurityFactor(user)
  const [antiPhishingCode, setAntiPhishingCode] = useState('ROOT-SAFE-92')
  const [newAntiPhishingInput, setNewAntiPhishingInput] = useState('')
  const [passStep, setPassStep] = useState<'request' | 'verify' | 'password'>('request')
  const [passResetCode, setPassResetCode] = useState('')
  const [passVerifyToken, setPassVerifyToken] = useState('')
  const [passHasPassword, setPassHasPassword] = useState(true)
  const [passResetBusy, setPassResetBusy] = useState(false)
  const [passResetError, setPassResetError] = useState('')
  const [currPassInput, setCurrPassInput] = useState('')
  const [newPassInput, setNewPassInput] = useState('')
  const [confirmPassInput, setConfirmPassInput] = useState('')

  const resetPasswordModalState = () => {
    setPassStep('request')
    setPassResetCode('')
    setPassVerifyToken('')
    setPassHasPassword(true)
    setPassResetBusy(false)
    setPassResetError('')
    setCurrPassInput('')
    setNewPassInput('')
    setConfirmPassInput('')
  }
  const [sessions, setSessions] = useState([
    { id: 's1', device: 'Chrome on Windows 11', location: 'New Delhi, India', ip: '103.212.44.18', isCurrent: true, time: 'Active now' },
    { id: 's2', device: 'Safari on iPhone 15 Pro', location: 'Mumbai, India', ip: '49.36.120.91', isCurrent: false, time: 'Active 2h ago' },
  ])

  const userEmail = user?.email || 'customer@rootp2p.io'
  const emailParts = userEmail.split('@')
  const emailPrefix = emailParts[0] || 'customer'
  const emailDomain = emailParts[1] || 'rootp2p.io'
  const maskedPrefix = emailPrefix.length > 3
    ? `${emailPrefix.slice(0, 3)}${'*'.repeat(Math.max(4, emailPrefix.length - 3))}`
    : `${emailPrefix}***`
  const maskedEmail = `${maskedPrefix}@${emailDomain}`

  // Sub-states
  // 1. Manage Payments — fully live v1 (/wallet/payment-methods): list, add,
  // delete. Add carries holderName + bank/UPI fields (client-approved
  // 2026-12-02); a UPI id is verified server-side via POST .../validate-upi.
  const qc = useQueryClient()
  const { data: paymentMethods = [] } = useQuery({
    queryKey: ['payment-methods'],
    queryFn: fetchPaymentMethods,
  })
  const removeMethod = useMutation({
    mutationFn: (id: string) => deletePaymentMethod(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['payment-methods'] })
      showToast('Payment method removed.')
    },
    onError: (e: unknown) =>
      showToast(e instanceof Error ? e.message : 'Something went wrong. Please try again.'),
  })
  const [newPayType, setNewPayType] = useState<'UPI' | 'BANK'>('UPI')
  const [newPayLabel, setNewPayLabel] = useState('')
  const [newPayHolder, setNewPayHolder] = useState('')
  const [newPayDetails, setNewPayDetails] = useState('') // UPI VPA
  const [newPayAccount, setNewPayAccount] = useState('') // BANK account number
  const [newPayIfsc, setNewPayIfsc] = useState('') // BANK IFSC
  const [checkingUpi, setCheckingUpi] = useState(false)
  const [showAddPayForm, setShowAddPayForm] = useState(false)
  const addMethod = useMutation({
    mutationFn: (input: AddPaymentMethodInput) => addPaymentMethod(input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['payment-methods'] })
      showToast('Payment method saved.')
      setShowAddPayForm(false)
      setNewPayLabel('')
      setNewPayHolder('')
      setNewPayDetails('')
      setNewPayAccount('')
      setNewPayIfsc('')
    },
    onError: (e: unknown) =>
      showToast(e instanceof Error ? e.message : 'Could not save. Please try again.'),
  })

  // 2. Withdraw addresses — the engine's allowlist (PRD §8.4), not a local
  // list. Adding one needs a fresh security-factor code and starts a
  // cooldown, so that flow stays on the withdraw screen that owns it; this
  // screen shows what is saved and takes entries off again.
  const allowlist = useQuery({
    queryKey: ['allowlist'],
    queryFn: () => fetchAllowlist(),
    retry: false,
  })
  const withdrawAddresses = allowlist.data ?? []
  const removeAddress = useMutation({
    mutationFn: (id: string) => removeAllowlistAddress(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['allowlist'] })
      showToast('Address removed.')
    },
    onError: (e: unknown) =>
      showToast(e instanceof Error ? e.message : 'Could not remove that address.'),
  })

  // 3. Notifications — the engine's own preferences
  // (`/v1/notifications/preferences`). The four switches that used to live
  // here were local state over channels that either cannot be switched off
  // (the in-app record, security alerts) or do not exist (push, which left
  // v1 with the PWA). What remains is the one real choice: the email copy,
  // per category.
  const notifPrefs = useQuery({
    queryKey: ['notification-preferences'],
    queryFn: fetchNotificationPreferences,
    retry: false,
  })
  const saveNotifPrefs = useMutation({
    mutationFn: saveNotificationPreferences,
    onSuccess: (next) => {
      qc.setQueryData(['notification-preferences'], next)
      showToast('Notification preferences saved.')
    },
    onError: (e: unknown) =>
      showToast(e instanceof Error ? e.message : 'Could not save preferences.'),
  })

  const toggleEmailCategory = (category: string) => {
    const current = notifPrefs.data?.emailOptOut ?? []
    const next = current.includes(category)
      ? current.filter((c) => c !== category)
      : [...current, category]
    saveNotifPrefs.mutate(next)
  }

  // 4. Rate alerts — the engine's own (`/v1/rate-alerts`). The ₹88.50 that
  // used to be printed as the live price was a literal in the markup, and
  // the saved alert never left the browser.
  const [alertTargetPrice, setAlertTargetPrice] = useState('')
  const [alertType, setAlertType] = useState<'ABOVE' | 'BELOW'>('ABOVE')

  const rateAlerts = useQuery({
    queryKey: ['rate-alerts'],
    queryFn: fetchRateAlerts,
    retry: false,
  })
  const addRateAlert = useMutation({
    mutationFn: createRateAlert,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['rate-alerts'] })
      setAlertTargetPrice('')
      showToast('Alert set. We will tell you once, then switch it off.')
    },
    onError: (e: unknown) =>
      showToast(e instanceof Error ? e.message : 'Could not set that alert.'),
  })
  const removeRateAlert = useMutation({
    mutationFn: deleteRateAlert,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['rate-alerts'] })
      showToast('Alert removed.')
    },
    onError: (e: unknown) =>
      showToast(e instanceof Error ? e.message : 'Could not remove that alert.'),
  })

  // 5. App Tour
  const [tourStep, setTourStep] = useState(0)

  // 6. Share Feedback
  const [feedbackRating, setFeedbackRating] = useState(5)
  const [feedbackText, setFeedbackText] = useState('')

  const username = user?.displayName
    ? `@${user.displayName.toLowerCase().replace(/\s+/g, '')}`
    : user?.email
    ? `@${user.email.split('@')[0]}`
    : '@developer7699'

  const showToast = (msg: string) => {
    setToastMessage(msg)
    setTimeout(() => {
      setToastMessage(null)
    }, 3000)
  }

  const copyUsername = () => {
    navigator.clipboard.writeText(username)
    setCopiedUser(true)
    showToast('Username copied to clipboard!')
    setTimeout(() => setCopiedUser(false), 2500)
  }

  const handleAddPayment = async () => {
    if (!newPayLabel.trim() || !newPayHolder.trim()) {
      showToast('Please enter a label and the account holder name.')
      return
    }
    if (newPayType === 'BANK') {
      if (!newPayAccount.trim() || !newPayIfsc.trim()) {
        showToast('Enter the account number and IFSC.')
        return
      }
      addMethod.mutate({
        type: 'BANK',
        label: newPayLabel.trim(),
        holderName: newPayHolder.trim(),
        accountNumber: newPayAccount.trim(),
        ifsc: newPayIfsc.trim(),
      })
      return
    }
    // UPI: verify server-side first (the API calls the verifier, not the browser).
    const vpa = newPayDetails.trim()
    if (!vpa) {
      showToast('Enter the UPI ID.')
      return
    }
    setCheckingUpi(true)
    try {
      const res = await validateUpi(vpa)
      if (!res.valid && !res.unavailable) {
        showToast('That UPI ID looks invalid.')
        return
      }
      if (res.unavailable) showToast("Couldn't verify the name right now — saving anyway.")
      else if (res.holderName) showToast(`Verified: ${res.holderName}`)
      addMethod.mutate({
        type: 'UPI',
        label: newPayLabel.trim(),
        holderName: newPayHolder.trim(),
        upiVpa: vpa,
      })
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not validate the UPI ID.')
    } finally {
      setCheckingUpi(false)
    }
  }

  const handleDeletePayment = (id: string) => {
    removeMethod.mutate(id)
  }

  const handleDeleteWithdrawAddr = (id: string) => {
    removeAddress.mutate(id)
  }

  /**
   * This used to close the modal and thank the user for something it had
   * thrown away. It posts now, and only says thank you once the engine has
   * the row.
   */
  const sendFeedback = useMutation({
    mutationFn: () =>
      submitFeedback({ rating: feedbackRating, body: feedbackText.trim() }),
    onSuccess: () => {
      setActiveModal(null)
      setFeedbackText('')
      setFeedbackRating(5)
      showToast('Thank you — your feedback reached the product team.')
    },
    onError: (e: unknown) =>
      showToast(
        e instanceof Error ? e.message : 'Could not send your feedback.',
      ),
  })

  const handleSubmitFeedback = () => {
    if (!feedbackText.trim()) {
      showToast('Please type a brief feedback message.')
      return
    }
    sendFeedback.mutate()
  }

  const tourSlides = [
    {
      title: 'Welcome to RootP2P',
      desc: 'The smartest and safest P2P crypto platform for USDT buy, sell, and instant UPI transfers.',
      icon: Sparkles,
      color: 'bg-indigo-500/20 text-indigo-400',
    },
    {
      title: 'Instant Scan & Pay',
      desc: 'Pay any merchant or user instantly using QR code scanning backed by zero-slippage USDT settlement.',
      icon: Send,
      color: 'bg-emerald-500/20 text-emerald-400',
    },
    {
      title: 'Bank Grade Security',
      desc: 'All trades are protected by automated smart contract escrow with 24/7 anti-fraud monitoring.',
      icon: ShieldCheck,
      color: 'bg-blue-500/20 text-blue-400',
    },
    {
      title: 'Custom Rate Alerts',
      desc: 'Set custom price triggers and get instant notifications when USDT rates reach your target price.',
      icon: TrendingUp,
      color: 'bg-amber-500/20 text-amber-400',
    },
  ]

  return (
    <div className="space-y-4 w-full max-w-lg mx-auto pb-2 relative overflow-x-clip">
      {/* Toast Notification overlay */}
      <ToastNotification message={toastMessage} onClose={() => setToastMessage(null)} />

      {/* Top Header */}
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800">
        <BackButton fallback="/customer/dashboard" />
        <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white tracking-tight truncate">
          {t('profile.userCenter')}
        </h1>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              toggle(e)
              showToast(theme === 'dark' ? 'Switched to Light Mode' : 'Switched to Dark Mode')
            }}
            className="p-1.5 sm:p-2 rounded-full text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            title="Toggle Color Theme"
            aria-label="Toggle Color Theme"
          >
            {theme === 'dark' ? <Sun className="w-5 h-5 text-amber-400 stroke-[2]" /> : <Moon className="w-5 h-5 text-slate-700 stroke-[2]" />}
          </button>
          <button
            type="button"
            onClick={() => setActiveModal('language')}
            className="p-1.5 sm:p-2 rounded-full text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            title="Language"
            aria-label="Change Language"
          >
            <Globe className="w-5 h-5 stroke-[2]" />
          </button>
        </div>
      </div>

      {/* User Profile Header Card (White & Honey-Gold Theme) */}
      <div className="rounded-[24px] bg-gradient-to-br from-[#fff9eb] via-[#ffefc7]/65 to-white dark:from-[#171624] dark:via-[#221c12]/80 dark:to-[#111827] border border-[#f7a83b]/40 dark:border-[#f7a83b]/30 p-4 shadow-xs relative overflow-hidden">
        <div className="absolute -top-10 -right-10 w-32 h-32 bg-[#f7a83b]/20 dark:bg-[#f7a83b]/10 rounded-full blur-2xl pointer-events-none" />
        <div className="relative z-10 flex items-center gap-3.5">
          <div className="relative shrink-0">
            <div className="w-14 h-14 rounded-full bg-gradient-to-tr from-[#f7a83b] via-amber-300 to-amber-500 p-[2px] shadow-sm flex items-center justify-center">
              <div className="w-full h-full rounded-full bg-white dark:bg-slate-900 flex items-center justify-center text-amber-700 dark:text-[#f7a83b] font-black">
                <User className="w-7 h-7" />
              </div>
            </div>
            <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-[#f7a83b] text-slate-950 flex items-center justify-center text-[10px] font-black shadow-xs ring-2 ring-white dark:ring-[#111827]">
              ✓
            </span>
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center justify-between gap-1.5 w-full min-w-0">
              <h2 className="text-[13.5px] sm:text-sm font-black tracking-tight text-slate-900 dark:text-white font-mono truncate">
                {showFullEmail ? userEmail : maskedEmail}
              </h2>
              <button
                type="button"
                onClick={() => setShowFullEmail(!showFullEmail)}
                className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-white/70 dark:hover:bg-slate-800/80 transition-colors cursor-pointer shrink-0"
                title={showFullEmail ? 'Hide Email' : 'Show Full Email'}
                aria-label={showFullEmail ? 'Hide Email' : 'Show Full Email'}
              >
                {showFullEmail ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <div className="flex items-center flex-wrap gap-1.5">
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-900 dark:text-[#f7a83b] bg-white/80 dark:bg-[#f7a83b]/15 px-2 py-0.5 rounded-full border border-[#f7a83b]/35">
                {t('profile.siteGlobal')}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Segmented Tabs — fixed layout & uniform weights so switching tabs never shifts or wobbles */}
      <div
        role="tablist"
        aria-label="Profile sections"
        className="grid grid-cols-4 gap-1 p-1 rounded-2xl bg-slate-100/90 dark:bg-slate-800/75 border border-slate-200/70 dark:border-slate-700/60"
      >
        {(
          [
            { id: 'my_info', label: t('profile.tabMyInfo') },
            { id: 'security', label: t('profile.tabSecurity') },
            { id: 'preference', label: t('profile.tabPreference') },
            { id: 'general', label: t('profile.tabGeneral') },
          ] as const
        ).map((tab) => {
          const isActive = profileTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setProfileTab(tab.id)}
              className={cn(
                'py-2.5 px-1 rounded-xl text-[11px] min-[380px]:text-xs font-bold transition-colors cursor-pointer truncate select-none text-center',
                isActive
                  ? 'bg-white dark:bg-[#111827] text-slate-950 dark:text-[#f7a83b] shadow-xs ring-1 ring-[#f7a83b]/40'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              )}
            >
              {tab.label}
            </button>
          )
        })}
      </div>

      {/* Tab Content card sized cleanly to active tab content */}
      <div className="space-y-3.5">
        <div className="rounded-[24px] bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800/80 shadow-xs overflow-hidden">
          {profileTab === 'general' && (
            <div key="general" className="divide-y divide-slate-100 dark:divide-slate-800/60 animate-in fade-in duration-150">
              {/* 1. Language */}
              <button
                type="button"
                onClick={() => setActiveModal('language')}
                className="w-full min-h-[54px] flex items-center justify-between gap-3 py-3 px-4 hover:bg-amber-50/40 dark:hover:bg-slate-800/40 transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                    <Globe className="w-4 h-4" />
                  </span>
                  <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                    {t('profile.language')}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 shrink-0">
                  <span className="font-semibold">{language === 'hi' ? 'हिंदी' : 'English'}</span>
                  <ChevronRight className="w-4 h-4" />
                </div>
              </button>

              {/* 2. Currency Display */}
              <button
                type="button"
                onClick={() => setActiveModal('display_currency')}
                className="w-full min-h-[54px] flex items-center justify-between gap-3 py-3 px-4 hover:bg-amber-50/40 dark:hover:bg-slate-800/40 transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                    <DollarSign className="w-4 h-4" />
                  </span>
                  <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                    {t('profile.displayCurrency')}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 shrink-0">
                  <span className="font-semibold font-mono">{displayCurrency}</span>
                  <ChevronRight className="w-4 h-4" />
                </div>
              </button>

              {/* 3. Color Theme */}
              <button
                type="button"
                onClick={(e) => {
                  toggle(e)
                  showToast(theme === 'dark' ? t('header.themeLight') : t('header.themeDark'))
                }}
                className="w-full min-h-[54px] flex items-center justify-between gap-3 py-3 px-4 hover:bg-amber-50/40 dark:hover:bg-slate-800/40 transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-8 h-8 rounded-xl bg-amber-500/10 text-amber-600 dark:text-[#f7a83b] flex items-center justify-center shrink-0">
                    {theme === 'dark' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
                  </span>
                  <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                    {t('profile.appearance')}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 shrink-0">
                  <span className="font-semibold">
                    {theme === 'dark' ? t('profile.darkMode') : t('profile.whiteMode')}
                  </span>
                  <ChevronRight className="w-4 h-4" />
                </div>
              </button>

              {/* 4. Help Center */}
              <button
                type="button"
                onClick={() => navigate('/customer/support')}
                className="w-full min-h-[54px] flex items-center justify-between gap-3 py-3 px-4 hover:bg-amber-50/40 dark:hover:bg-slate-800/40 transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                    <HelpCircle className="w-4 h-4" />
                  </span>
                  <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                    {t('profile.helpCenter')}
                  </span>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>

              {/* 6. Trade market overview */}
              <button
                type="button"
                onClick={() => setActiveModal('market_overview_modal')}
                className="w-full min-h-[54px] flex items-center justify-between gap-3 py-3 px-4 hover:bg-amber-50/40 dark:hover:bg-slate-800/40 transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-8 h-8 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                    <TrendingUp className="w-4 h-4" />
                  </span>
                  <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                    {t('profile.tradeMarketOverview')}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-[#f7a83b] font-bold font-mono shrink-0">
                  <span>₹89.95</span>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </div>
              </button>

              {/* 7. Contact Support */}
              <button
                type="button"
                onClick={() => setActiveModal('contact_support')}
                className="w-full min-h-[54px] flex items-center justify-between gap-3 py-3 px-4 hover:bg-amber-50/40 dark:hover:bg-slate-800/40 transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                    <MessageSquare className="w-4 h-4" />
                  </span>
                  <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                    {t('profile.contactSupport')}
                  </span>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>

              {/* 8. User feedback */}
              <button
                type="button"
                onClick={() => setActiveModal('share_feedback')}
                className="w-full min-h-[54px] flex items-center justify-between gap-3 py-3 px-4 hover:bg-amber-50/40 dark:hover:bg-slate-800/40 transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                    <FileText className="w-4 h-4" />
                  </span>
                  <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                    {t('profile.userFeedback')}
                  </span>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>
            </div>
          )}

          {profileTab === 'security' && (
            <div key="security" className="flex flex-col animate-in fade-in duration-150">
              <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {/* 1. 2FA */}
                <button
                  type="button"
                  onClick={() => setActiveModal('2fa_modal')}
                  className="w-full min-h-[60px] flex items-center justify-between gap-3 py-3 px-4 hover:bg-amber-50/40 dark:hover:bg-slate-800/40 transition-colors cursor-pointer text-left"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-8 h-8 rounded-xl bg-amber-500/10 text-amber-700 dark:text-[#f7a83b] flex items-center justify-center shrink-0">
                      <ShieldCheck className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white block truncate">
                        {t('profile.twoFa')}
                      </span>
                      <span className="text-[11px] text-slate-400 block truncate">
                        {securityConfigured
                          ? securityMethodLabel(activeSecurityMethod)
                          : 'Tap to set up OTP, Authenticator, or Passcode'}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={cn(
                        'text-[11px] font-bold px-2.5 py-0.5 rounded-full',
                        securityConfigured
                          ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border border-emerald-500/25'
                          : 'text-amber-700 dark:text-[#f7a83b] bg-amber-500/10 border border-amber-500/30'
                      )}
                    >
                      {securityConfigured ? t('profile.active') : 'Not set'}
                    </span>
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  </div>
                </button>

                {/* 2. Login Password */}
                <button
                  type="button"
                  onClick={() => {
                    resetPasswordModalState()
                    setActiveModal('password_modal')
                  }}
                  className="w-full min-h-[60px] flex items-center justify-between gap-3 py-3 px-4 hover:bg-amber-50/40 dark:hover:bg-slate-800/40 transition-colors cursor-pointer text-left"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                      <KeyRound className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white block truncate">
                        {t('profile.loginPassword')}
                      </span>
                      <span className="text-[11px] text-slate-400 block truncate">{t('profile.loginPasswordSub')}</span>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                </button>

                {/* 3. Anti-Phishing Code */}
                <button
                  type="button"
                  onClick={() => setActiveModal('anti_phishing_modal')}
                  className="w-full min-h-[60px] flex items-center justify-between gap-3 py-3 px-4 hover:bg-amber-50/40 dark:hover:bg-slate-800/40 transition-colors cursor-pointer text-left"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                      <Lock className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white block truncate">
                        {t('profile.antiPhishing')}
                      </span>
                      <span className="text-[11px] text-slate-400 block truncate">{t('profile.antiPhishingSub')}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-xs font-bold text-slate-600 dark:text-slate-300 font-mono">
                      {antiPhishingCode}
                    </span>
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  </div>
                </button>

                {/* 4. Device Sessions */}
                <button
                  type="button"
                  onClick={() => setActiveModal('sessions_modal')}
                  className="w-full min-h-[60px] flex items-center justify-between gap-3 py-3 px-4 hover:bg-amber-50/40 dark:hover:bg-slate-800/40 transition-colors cursor-pointer text-left"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                      <Laptop className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white block truncate">
                        {t('profile.deviceMgmt')}
                      </span>
                      <span className="text-[11px] text-slate-400 block truncate">
                        {sessions.length} {t('profile.activeDevices')}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-xs text-emerald-600 dark:text-emerald-400 font-bold">{t('profile.online')}</span>
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  </div>
                </button>
              </div>

              <div className="m-4 mt-3 p-3 rounded-2xl bg-amber-50/70 dark:bg-[#f7a83b]/10 border border-[#f7a83b]/30 flex items-center gap-2.5 text-[11px] text-amber-900 dark:text-amber-200">
                <ShieldCheck className="w-4 h-4 text-[#f59e26] dark:text-[#f7a83b] shrink-0" />
                <span className="font-semibold leading-snug">
                  {securityConfigured
                    ? `${securityMethodLabel(activeSecurityMethod)} & anti-phishing protection active across sell & withdrawal actions. Changing your method requires email OTP.`
                    : 'Set up 2FA (Email OTP, Authenticator, or Passcode) to unlock Sell and Withdrawal actions.'}
                </span>
              </div>
            </div>
          )}

          {profileTab === 'my_info' && (
            <div key="my_info" className="divide-y divide-slate-100 dark:divide-slate-800/60 animate-in fade-in duration-150">
              {/* 1. Nickname */}
              <div className="min-h-[56px] flex items-center justify-between gap-3 py-3 px-4">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                    <User className="w-4 h-4" />
                  </span>
                  <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                    {t('profile.nickname')}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 max-w-[55%]">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-300 font-mono truncate">
                    @{displayName}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setNicknameInput(displayName)
                      setActiveModal('edit_name_modal')
                    }}
                    className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
                    title="Edit Display Name"
                    aria-label="Edit Display Name"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* 3. Email */}
              <div className="min-h-[56px] flex items-center justify-between gap-3 py-3 px-4">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                    <Mail className="w-4 h-4" />
                  </span>
                  <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                    {t('profile.emailAddress')}
                  </span>
                </div>
                <span className="text-xs font-mono text-slate-600 dark:text-slate-300 truncate max-w-[52%] text-right">
                  {showFullEmail ? userEmail : maskedEmail}
                </span>
              </div>

              {/* 4. VIP Level */}
              <button
                type="button"
                onClick={() => setActiveModal('vip_modal')}
                className="w-full min-h-[56px] flex items-center justify-between gap-3 py-3 px-4 hover:bg-amber-50/40 dark:hover:bg-slate-800/40 transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-8 h-8 rounded-xl bg-amber-500/10 text-amber-600 dark:text-[#f7a83b] flex items-center justify-center shrink-0">
                    <Award className="w-4 h-4" />
                  </span>
                  <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                    {t('profile.vipLevel')}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-xs font-bold text-amber-700 dark:text-[#f7a83b] bg-[#f7a83b]/15 border border-[#f7a83b]/30 px-2.5 py-0.5 rounded-full flex items-center gap-1">
                    <Award className="w-3 h-3" /> VIP 1
                  </span>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </div>
              </button>

              {/* 5. Account Status */}
              <div className="min-h-[56px] flex items-center justify-between gap-3 py-3 px-4">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-8 h-8 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-4 h-4" />
                  </span>
                  <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                    {t('profile.accountStatus')}
                  </span>
                </div>
                <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1 shrink-0">
                  <CheckCircle2 className="w-3.5 h-3.5" /> {t('profile.goodStanding')}
                </span>
              </div>

              {/* 6. Referral Code */}
              <div className="min-h-[56px] flex items-center justify-between gap-3 py-3 px-4">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-8 h-8 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                    <Share2 className="w-4 h-4" />
                  </span>
                  <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                    {t('profile.referralCode')}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-xs font-mono font-bold text-indigo-600 dark:text-indigo-400">RP-892019</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText('RP-892019')
                      showToast('Referral code copied to clipboard!')
                    }}
                    className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    title="Copy Referral Code"
                    aria-label="Copy Referral Code"
                  >
                    <Copy className="w-3.5 h-3.5 text-slate-400" />
                  </button>
                </div>
              </div>

              {/* 7. Registration Date */}
              <div className="min-h-[56px] flex items-center justify-between gap-3 py-3 px-4">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                    <Calendar className="w-4 h-4" />
                  </span>
                  <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                    {t('profile.regDate')}
                  </span>
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400 font-mono shrink-0">Nov 2026</span>
              </div>

              {/* 8. Payment Accounts (moved from Preference) */}
              <button
                type="button"
                onClick={() => setActiveModal('manage_payments')}
                className="w-full min-h-[58px] flex items-center justify-between gap-3 py-3 px-4 hover:bg-amber-50/40 dark:hover:bg-slate-800/40 transition-colors cursor-pointer text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                    <CreditCard className="w-4 h-4" />
                  </span>
                  <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                    {t('profile.paymentAccounts')}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 shrink-0">
                  <span className="font-semibold">
                    {paymentMethods.length} {t('profile.methods')}
                  </span>
                  <ChevronRight className="w-4 h-4" />
                </div>
              </button>
            </div>
          )}

          {profileTab === 'preference' && (
            <div key="preference" className="flex flex-col animate-in fade-in duration-150">
              <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
                <button
                  type="button"
                  onClick={() => setActiveModal('withdraw_address')}
                  className="w-full min-h-[58px] flex items-center justify-between gap-3 py-3 px-4 hover:bg-amber-50/40 dark:hover:bg-slate-800/40 transition-colors cursor-pointer text-left"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                      <Send className="w-4 h-4" />
                    </span>
                    <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                      {t('profile.withdrawAddresses')}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 shrink-0">
                    <span className="font-semibold">
                      {withdrawAddresses.length} {t('profile.saved')}
                    </span>
                    <ChevronRight className="w-4 h-4" />
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveModal('notification_settings')}
                  className="w-full min-h-[58px] flex items-center justify-between gap-3 py-3 px-4 hover:bg-amber-50/40 dark:hover:bg-slate-800/40 transition-colors cursor-pointer text-left"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-8 h-8 rounded-xl bg-amber-500/10 text-amber-600 dark:text-[#f7a83b] flex items-center justify-center shrink-0">
                      <Bell className="w-4 h-4" />
                    </span>
                    <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                      {t('profile.pushTradeNotifs')}
                    </span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                </button>

                <button
                  type="button"
                  onClick={() => setActiveModal('rate_alerts')}
                  className="w-full min-h-[58px] flex items-center justify-between gap-3 py-3 px-4 hover:bg-amber-50/40 dark:hover:bg-slate-800/40 transition-colors cursor-pointer text-left"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-8 h-8 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                      <TrendingUp className="w-4 h-4" />
                    </span>
                    <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                      {t('profile.customRateAlerts')}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                      {t('profile.active')}
                    </span>
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setTourStep(0)
                    setActiveModal('app_tour')
                  }}
                  className="w-full min-h-[58px] flex items-center justify-between gap-3 py-3 px-4 hover:bg-amber-50/40 dark:hover:bg-slate-800/40 transition-colors cursor-pointer text-left"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                      <Compass className="w-4 h-4" />
                    </span>
                    <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                      {t('profile.appTourOverview')}
                    </span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                </button>
              </div>

              <div className="m-4 mt-3 p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60 flex items-center gap-2.5 text-[11px] text-slate-600 dark:text-slate-300">
                <Sparkles className="w-4 h-4 text-[#f59e26] dark:text-[#f7a83b] shrink-0" />
                <span className="font-medium leading-snug">
                  {t('profile.preferenceNotice')}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Log Out Button at the Bottom */}
        <div className="pt-0.5 pb-2">
          <button
            type="button"
            onClick={() => setActiveModal('logout_confirm')}
            className="w-full py-3.5 rounded-2xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 dark:hover:bg-rose-500/15 border border-rose-200 dark:border-rose-500/20 text-rose-600 dark:text-rose-400 font-black text-xs sm:text-sm flex items-center justify-center gap-2 transition-all cursor-pointer shadow-xs active:scale-98"
          >
            <LogOut className="w-4 h-4" />
            <span>{t('profile.logout')}</span>
          </button>
        </div>
      </div>

      {/* ======================= MODALS POPUPS ======================= */}

      {/* 1. MANAGE PAYMENTS MODAL */}
      {activeModal === 'manage_payments' && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-[#121829] border border-slate-200 dark:border-slate-800 rounded-[28px] w-full max-w-[360px] p-4 sm:p-5 space-y-4 shadow-2xl relative max-h-[85%] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <CreditCard className="w-5 h-5 text-blue-500" />
                <h3 className="font-extrabold text-base text-slate-900 dark:text-white">Manage Payment Methods</h3>
              </div>
              <button
                onClick={() => setActiveModal(null)}
                className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              {paymentMethods.length === 0 ? (
                <div className="text-center py-6 text-slate-400 text-xs font-semibold">
                  No saved payment methods yet.
                </div>
              ) : (
                paymentMethods.map((method) => (
                  <div
                    key={method.id}
                    className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/60 flex items-center justify-between"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-extrabold text-slate-900 dark:text-white">{method.label}</span>
                        {method.isDefault && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-500/10 text-blue-600 dark:text-blue-400">
                            Default
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">{methodDetails(method)}</p>
                    </div>
                    <button
                      onClick={() => handleDeletePayment(method.id)}
                      className="p-2 rounded-xl text-rose-500 hover:bg-rose-500/10 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))
              )}

              {showAddPayForm ? (
                <div className="p-4 rounded-2xl border border-indigo-500/30 bg-indigo-500/5 space-y-3 pt-3">
                  <div className="flex justify-between items-center text-xs font-bold text-indigo-600 dark:text-indigo-400">
                    <span>Add New Method</span>
                    <button onClick={() => setShowAddPayForm(false)} className="text-slate-400 hover:text-slate-600">
                      Cancel
                    </button>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => setNewPayType('UPI')}
                      className={cn(
                        'flex-1 py-1.5 rounded-xl text-xs font-bold border transition-all',
                        newPayType === 'UPI'
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      )}
                    >
                      UPI ID
                    </button>
                    <button
                      onClick={() => setNewPayType('BANK')}
                      className={cn(
                        'flex-1 py-1.5 rounded-xl text-xs font-bold border transition-all',
                        newPayType === 'BANK'
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      )}
                    >
                      Bank Account
                    </button>
                  </div>
                  <input
                    type="text"
                    placeholder={newPayType === 'UPI' ? 'Label (e.g. Google Pay)' : 'Bank Name'}
                    value={newPayLabel}
                    onChange={(e) => setNewPayLabel(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-semibold focus:outline-hidden focus:ring-2 focus:ring-indigo-500 text-slate-900 dark:text-white"
                  />
                  <input
                    type="text"
                    placeholder="Account Holder Name"
                    value={newPayHolder}
                    onChange={(e) => setNewPayHolder(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-semibold focus:outline-hidden focus:ring-2 focus:ring-indigo-500 text-slate-900 dark:text-white"
                  />
                  {newPayType === 'UPI' ? (
                    <input
                      type="text"
                      placeholder="VPA (e.g. name@upi)"
                      value={newPayDetails}
                      onChange={(e) => setNewPayDetails(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono focus:outline-hidden focus:ring-2 focus:ring-indigo-500 text-slate-900 dark:text-white"
                    />
                  ) : (
                    <>
                      <input
                        type="text"
                        inputMode="numeric"
                        placeholder="Account Number"
                        value={newPayAccount}
                        onChange={(e) => setNewPayAccount(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono focus:outline-hidden focus:ring-2 focus:ring-indigo-500 text-slate-900 dark:text-white"
                      />
                      <input
                        type="text"
                        placeholder="IFSC (e.g. HDFC0001234)"
                        value={newPayIfsc}
                        onChange={(e) => setNewPayIfsc(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono focus:outline-hidden focus:ring-2 focus:ring-indigo-500 text-slate-900 dark:text-white"
                      />
                    </>
                  )}
                  <button
                    onClick={() => void handleAddPayment()}
                    disabled={checkingUpi || addMethod.isPending}
                    className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold transition-all shadow-md shadow-indigo-600/20"
                  >
                    {checkingUpi ? 'Validating…' : addMethod.isPending ? 'Saving…' : 'Save Method'}
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setShowAddPayForm(true)}
                  className="w-full py-3 rounded-2xl border-2 border-dashed border-slate-200 dark:border-slate-700 hover:border-indigo-500 text-slate-500 hover:text-indigo-600 dark:text-slate-400 flex items-center justify-center gap-2 text-xs font-bold transition-all"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add New Payment Method</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 2. BUY METHODS MODAL */}
      {activeModal === 'buy_methods' && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-[#121829] border border-slate-200 dark:border-slate-800 rounded-[28px] w-full max-w-[360px] p-4 sm:p-5 space-y-4 shadow-2xl relative max-h-[85%] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Building2 className="w-5 h-5 text-indigo-500" />
                <h3 className="font-extrabold text-base text-slate-900 dark:text-white">Buy Methods & Limits</h3>
              </div>
              <button
                onClick={() => setActiveModal(null)}
                className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center gap-3">
                <CheckCircle2 className="w-8 h-8 text-emerald-500 shrink-0" />
                <div className="space-y-0.5">
                  <h4 className="text-xs font-black text-emerald-700 dark:text-emerald-400">Level 1 Identity Verified</h4>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">
                    Instant P2P purchasing up to <b>$5,000 / day</b> enabled.
                  </p>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 space-y-2">
                <div className="flex justify-between items-center text-xs font-extrabold">
                  <span className="text-slate-900 dark:text-white">Level 2 Bank Verification</span>
                  <span className="text-amber-500 bg-amber-500/10 px-2 py-0.5 rounded-full text-[10px]">
                    Recommended
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Verify your primary bank account to unlock <b>$50,000 / day</b> P2P limits & zero-fee withdrawals.
                </p>
                <button
                  onClick={() => {
                    setActiveModal(null)
                    navigate('/customer/verification')
                  }}
                  className="w-full mt-1 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition-all"
                >
                  Verify Bank Account Now
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 3. LANGUAGE MODAL (ONLY ENGLISH & HINDI) */}
      {activeModal === 'language' && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-[#121829] border border-slate-200 dark:border-slate-800 rounded-[28px] w-full max-w-[360px] p-4 sm:p-5 space-y-4 shadow-2xl relative max-h-[85%] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Globe className="w-5 h-5 text-[#f59e26] dark:text-[#f7a83b]" />
                <h3 className="font-extrabold text-base text-slate-900 dark:text-white">
                  {t('modal.selectLanguage')}
                </h3>
              </div>
              <button
                onClick={() => setActiveModal(null)}
                className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              {[
                { id: 'en', code: 'EN', name: 'English', native: 'English (US)' },
                { id: 'hi', code: 'HI', name: 'हिंदी', native: 'Hindi (हिंदी)' },
              ].map((lang) => (
                <button
                  key={lang.id}
                  onClick={() => {
                    setLanguage(lang.id as 'en' | 'hi')
                    setActiveModal(null)
                    showToast(lang.id === 'hi' ? 'भाषा बदलकर हिंदी कर दी गई है' : 'Language set to English')
                  }}
                  className={cn(
                    'w-full p-3.5 rounded-2xl flex items-center justify-between text-xs font-bold transition-all cursor-pointer',
                    language === lang.id
                      ? 'bg-[#f7a83b]/15 text-amber-900 dark:text-[#f7a83b] border border-[#f7a83b]/50 shadow-xs'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-100 dark:border-slate-800'
                  )}
                >
                  <div className="flex items-center gap-3">
                    <span
                      className={cn(
                        'w-8 h-8 rounded-xl flex items-center justify-center text-[11px] font-black',
                        language === lang.id
                          ? 'bg-[#f7a83b] text-slate-950'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      )}
                    >
                      {lang.code}
                    </span>
                    <div className="text-left">
                      <span className="block font-black text-xs text-slate-900 dark:text-white">{lang.name}</span>
                      <span className="text-[10px] text-slate-400 font-normal">{lang.native}</span>
                    </div>
                  </div>
                  {language === lang.id && <Check className="w-4 h-4 text-[#f59e26] dark:text-[#f7a83b]" />}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 4. DISPLAY CURRENCY MODAL */}
      {activeModal === 'display_currency' && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-[#121829] border border-slate-200 dark:border-slate-800 rounded-[28px] w-full max-w-[360px] p-4 sm:p-5 space-y-4 shadow-2xl relative max-h-[85%] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <DollarSign className="w-5 h-5 text-emerald-500" />
                <h3 className="font-extrabold text-base text-slate-900 dark:text-white">Display Currency</h3>
              </div>
              <button
                onClick={() => setActiveModal(null)}
                className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              {[
                { code: 'USDT', symbol: '$', rate: '1.00 USDT' },
                { code: 'INR', symbol: '₹', rate: '88.50 INR / USDT' },
                { code: 'USD', symbol: '$', rate: '1.00 USD' },
                { code: 'EUR', symbol: '€', rate: '0.92 EUR / USDT' },
              ].map((curr) => (
                <button
                  key={curr.code}
                  onClick={() => {
                    setDisplayCurrency(curr.code as any)
                    setActiveModal(null)
                    showToast(`Display Currency updated to ${curr.code}`)
                  }}
                  className={cn(
                    'w-full p-3.5 rounded-2xl flex items-center justify-between text-xs font-bold transition-all cursor-pointer',
                    displayCurrency === curr.code
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
                  )}
                >
                  <div className="flex items-center gap-2.5">
                    <span className="w-7 h-7 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-bold">
                      {curr.symbol}
                    </span>
                    <span>{curr.code}</span>
                  </div>
                  <span className="text-[11px] font-mono text-slate-400">{curr.rate}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 6. WITHDRAW ADDRESS MODAL */}
      {activeModal === 'withdraw_address' && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-[#121829] border border-slate-200 dark:border-slate-800 rounded-[28px] w-full max-w-[360px] p-4 sm:p-5 space-y-4 shadow-2xl relative max-h-[85%] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Send className="w-5 h-5 text-emerald-500" />
                <h3 className="font-extrabold text-base text-slate-900 dark:text-white">Withdrawal Addresses</h3>
              </div>
              <button
                onClick={() => setActiveModal(null)}
                className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              {allowlist.isLoading ? (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center py-6">
                  Loading your saved addresses…
                </p>
              ) : allowlist.isError ? (
                <p className="text-[11px] text-rose-500 text-center py-6">
                  Could not load your withdrawal addresses.
                </p>
              ) : withdrawAddresses.length === 0 ? (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center py-6">
                  No withdrawal addresses saved yet.
                </p>
              ) : (
                withdrawAddresses.map((item) => {
                  // A newly added address waits out its cooldown before it can
                  // be paid to (PRD §8.4). Saying so here stops the withdraw
                  // screen from looking broken when the address is missing.
                  const cooling = isCooling(item.usableFrom)
                  return (
                    <div
                      key={item.id}
                      className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/60 flex items-center justify-between gap-2"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                            {item.label || 'Saved address'}
                          </span>
                          <span
                            className={cn(
                              'px-2 py-0.5 rounded-full text-[9px] font-mono font-bold shrink-0',
                              cooling
                                ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            )}
                          >
                            {cooling
                              ? `Usable ${new Date(item.usableFrom).toLocaleString([], {
                                  day: 'numeric',
                                  month: 'short',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}`
                              : 'BEP-20'}
                          </span>
                        </div>
                        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 break-all">
                          {item.address}
                        </p>
                      </div>
                      <button
                        onClick={() => handleDeleteWithdrawAddr(item.id)}
                        disabled={removeAddress.isPending}
                        className="p-2 rounded-xl text-rose-500 hover:bg-rose-500/10 transition-colors disabled:opacity-40 shrink-0"
                        aria-label={`Remove ${item.label || item.address}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )
                })
              )}

              {/* Adding one needs a fresh security-factor code, so it happens
                  on the withdraw screen that already owns that flow rather
                  than in a second copy of it here. */}
              <button
                onClick={() => {
                  setActiveModal(null)
                  navigate('/customer/wallet/withdraw')
                }}
                className="w-full py-3 rounded-2xl border-2 border-dashed border-slate-200 dark:border-slate-700 hover:border-emerald-500 text-slate-500 hover:text-emerald-600 dark:text-slate-400 flex items-center justify-center gap-2 text-xs font-bold transition-all"
              >
                <Plus className="w-4 h-4" />
                <span>Add Withdrawal Address</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 8. NOTIFICATION SETTINGS MODAL */}
      {activeModal === 'notification_settings' && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-[#121829] border border-slate-200 dark:border-slate-800 rounded-[28px] w-full max-w-[360px] p-4 sm:p-5 space-y-4 shadow-2xl relative max-h-[85%] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Bell className="w-5 h-5 text-amber-500" />
                <h3 className="font-extrabold text-base text-slate-900 dark:text-white">Notification Preferences</h3>
              </div>
              <button
                onClick={() => setActiveModal(null)}
                className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                These control the <strong>email copy</strong> only. The in-app
                centre always keeps a record of anything that moved your money,
                and security alerts are always sent.
              </p>

              {notifPrefs.isLoading ? (
                <p className="text-[11px] text-slate-400 text-center py-6">
                  Loading your preferences…
                </p>
              ) : notifPrefs.isError ? (
                <p className="text-[11px] text-rose-500 text-center py-6">
                  Could not load your notification preferences.
                </p>
              ) : (
                (notifPrefs.data?.optOutable ?? []).map((category) => {
                  const copy = EMAIL_CATEGORY_COPY[category] ?? {
                    label: category,
                    desc: 'An email copy of these notifications',
                  }
                  // The engine stores opt-OUTs; the switch reads as "send me
                  // these", so it is on when the category is absent.
                  const on = !(notifPrefs.data?.emailOptOut ?? []).includes(
                    category,
                  )
                  return (
                    <div
                      key={category}
                      className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/60 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                          {copy.label}
                        </h4>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {copy.desc}
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={on}
                        aria-label={copy.label}
                        disabled={saveNotifPrefs.isPending}
                        onClick={() => toggleEmailCategory(category)}
                        className={cn(
                          'w-11 h-6 rounded-full transition-colors relative p-0.5 cursor-pointer shrink-0 disabled:opacity-50',
                          on ? 'bg-amber-500' : 'bg-slate-300 dark:bg-slate-700'
                        )}
                      >
                        <div
                          className={cn(
                            'w-5 h-5 rounded-full bg-white transition-transform shadow-xs',
                            on ? 'translate-x-5' : 'translate-x-0'
                          )}
                        />
                      </button>
                    </div>
                  )
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* 9. RATE ALERTS MODAL */}
      {activeModal === 'rate_alerts' && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-[#121829] border border-slate-200 dark:border-slate-800 rounded-[28px] w-full max-w-[360px] p-4 sm:p-5 space-y-4 shadow-2xl relative max-h-[85%] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-5 h-5 text-emerald-500" />
                <h3 className="font-extrabold text-base text-slate-900 dark:text-white">USDT Rate Alerts</h3>
              </div>
              <button
                onClick={() => setActiveModal(null)}
                className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              {/* The engine's indicative rate — the same one the wallet uses
                  to decorate balances. The ₹88.50 that used to be printed
                  here was a literal in the markup. */}
              <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-center space-y-1">
                <p className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider">
                  Live Market Price
                </p>
                <p className="text-2xl font-black text-slate-900 dark:text-white font-mono">
                  {rateAlerts.data?.currentRateInr
                    ? `₹${grp2(rateAlerts.data.currentRateInr)} / USDT`
                    : '— / USDT'}
                </p>
                {rateAlerts.data && !rateAlerts.data.currentRateInr && (
                  <p className="text-[10px] text-amber-600 dark:text-amber-400">
                    Pricing is unavailable right now.
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="alert-target"
                  className="text-xs font-bold text-slate-700 dark:text-slate-300"
                >
                  Tell me when USDT…
                </label>
                <div className="flex gap-2">
                  <select
                    value={alertType}
                    onChange={(e) =>
                      setAlertType(e.target.value as 'ABOVE' | 'BELOW')
                    }
                    aria-label="Alert direction"
                    className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-white"
                  >
                    <option value="ABOVE">Rises above</option>
                    <option value="BELOW">Drops below</option>
                  </select>
                  <input
                    id="alert-target"
                    type="text"
                    inputMode="decimal"
                    value={alertTargetPrice}
                    onChange={(e) => setAlertTargetPrice(e.target.value)}
                    aria-label="Target price in rupees"
                    className="flex-1 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono font-bold text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  addRateAlert.mutate({
                    direction: alertType,
                    targetInr: alertTargetPrice.trim(),
                  })
                }
                disabled={addRateAlert.isPending || !alertTargetPrice.trim()}
                className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md shadow-emerald-600/20 disabled:opacity-50"
              >
                {addRateAlert.isPending ? 'Saving…' : 'Save Rate Alert'}
              </button>

              <p className="text-[10px] text-slate-400 leading-relaxed">
                An alert tells you once and then switches itself off, so a
                price hovering around your target cannot flood you.
              </p>

              {/* What is already set */}
              {(rateAlerts.data?.alerts.length ?? 0) > 0 && (
                <div className="space-y-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                  {rateAlerts.data!.alerts.map((a) => (
                    <div
                      key={a.id}
                      className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/60 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <span className="text-xs font-bold text-slate-900 dark:text-white block">
                          {a.direction === 'ABOVE' ? 'Above' : 'Below'} ₹
                          {grp2(a.targetInr)}
                        </span>
                        <span className="text-[10px] text-slate-400">
                          {a.active
                            ? 'Waiting'
                            : a.triggeredRateInr
                              ? `Fired at ₹${grp2(a.triggeredRateInr)}`
                              : 'Off'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeRateAlert.mutate(a.id)}
                        disabled={removeRateAlert.isPending}
                        aria-label={`Remove alert ${a.direction === 'ABOVE' ? 'above' : 'below'} ${a.targetInr}`}
                        className="p-2 rounded-xl text-rose-500 hover:bg-rose-500/10 disabled:opacity-40 shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 11. APP TOUR MODAL */}
      {activeModal === 'app_tour' && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-[#121829] border border-slate-200 dark:border-slate-800 rounded-[28px] w-full max-w-[360px] p-4 sm:p-5 text-center space-y-4 shadow-2xl relative max-h-[85%] overflow-y-auto">
            <button
              onClick={() => setActiveModal(null)}
              className="absolute top-4 right-4 p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400"
            >
              <X className="w-4 h-4" />
            </button>

            {/* Icon */}
            {(() => {
              const CurrentIcon = tourSlides[tourStep].icon
              return (
                <div
                  className={cn(
                    'w-16 h-16 rounded-2xl mx-auto flex items-center justify-center shadow-inner',
                    tourSlides[tourStep].color
                  )}
                >
                  <CurrentIcon className="w-8 h-8" />
                </div>
              )
            })()}

            <div className="space-y-2">
              <h3 className="text-base font-black text-slate-900 dark:text-white">
                {tourSlides[tourStep].title}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed px-2">
                {tourSlides[tourStep].desc}
              </p>
            </div>

            {/* Step Indicators */}
            <div className="flex justify-center gap-1.5 pt-2">
              {tourSlides.map((_, idx) => (
                <div
                  key={idx}
                  className={cn(
                    'h-1.5 rounded-full transition-all duration-300',
                    idx === tourStep ? 'w-6 bg-indigo-600' : 'w-2 bg-slate-300 dark:bg-slate-700'
                  )}
                />
              ))}
            </div>

            {/* Controls */}
            <div className="flex gap-2 pt-2">
              {tourStep > 0 && (
                <button
                  onClick={() => setTourStep((prev) => prev - 1)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300"
                >
                  Back
                </button>
              )}
              <button
                onClick={() => {
                  if (tourStep < tourSlides.length - 1) {
                    setTourStep((prev) => prev + 1)
                  } else {
                    setActiveModal(null)
                    showToast('Tour completed! You are ready to trade.')
                  }
                }}
                className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-md shadow-indigo-600/20"
              >
                {tourStep === tourSlides.length - 1 ? 'Finish Tour' : 'Next'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 11. CONTACT SUPPORT MODAL (EMAIL SUPPORT ONLY) */}
      {activeModal === 'contact_support' && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-[#121829] border border-slate-200 dark:border-slate-800 rounded-[28px] w-full max-w-[360px] p-5 space-y-4 shadow-2xl relative max-h-[85%] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-5 h-5 text-teal-500" />
                <h3 className="font-extrabold text-base text-slate-900 dark:text-white">
                  {t('modal.contactSupport')}
                </h3>
              </div>
              <button
                onClick={() => setActiveModal(null)}
                className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3.5">
              <div className="p-4.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 space-y-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-teal-500/10 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
                    <Mail className="w-4.5 h-4.5" />
                  </div>
                  <div>
                    <h4 className="text-xs font-black text-slate-900 dark:text-white">
                      {t('modal.emailSupport')}
                    </h4>
                    <p className="text-[10px] text-emerald-500 font-bold flex items-center gap-1 mt-0.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                      24/7 Priority Resolution Desk
                    </p>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-between gap-2">
                  <span className="text-xs font-mono font-bold text-slate-800 dark:text-slate-200 truncate">
                    support@rootp2p.com
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText('support@rootp2p.com')
                      showToast('Support email copied to clipboard!')
                    }}
                    className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold transition-all shrink-0 cursor-pointer flex items-center gap-1"
                    title="Copy Email"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span className="text-[10px]">Copy</span>
                  </button>
                </div>

                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  {t('modal.emailResponse')}
                </p>

                <a
                  href="mailto:support@rootp2p.com?subject=Support%20Request%20-%20RootP2P%20User"
                  className="w-full py-2.5 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 active:scale-95 text-white text-xs font-bold transition-all shadow-md shadow-teal-600/20 flex items-center justify-center gap-2"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{t('modal.sendEmail')}</span>
                </a>

                <a
                  href="https://t.me/Rootp2pofficial"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full py-2.5 px-4 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 active:scale-95 text-sky-700 dark:text-sky-300 text-xs font-bold transition-all flex items-center justify-center gap-2"
                >
                  <TelegramAppIcon className="w-4 h-4 shrink-0" />
                  <span>Join Telegram (@Rootp2pofficial)</span>
                </a>

                <a
                  href="https://x.com/ROOTP2P"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 active:scale-95 text-slate-800 dark:text-slate-100 text-xs font-bold transition-all flex items-center justify-center gap-2"
                >
                  <XAppIcon className="w-4 h-4 shrink-0" />
                  <span>Follow on X (@ROOTP2P)</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 13. SHARE FEEDBACK MODAL */}
      {activeModal === 'share_feedback' && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-[#121829] border border-slate-200 dark:border-slate-800 rounded-[28px] w-full max-w-[360px] p-4 sm:p-5 space-y-4 shadow-2xl relative max-h-[85%] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <HelpCircle className="w-5 h-5 text-amber-500" />
                <h3 className="font-extrabold text-base text-slate-900 dark:text-white">Share Your Feedback</h3>
              </div>
              <button
                onClick={() => setActiveModal(null)}
                className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              {/* Star Rating */}
              <div className="text-center space-y-1.5">
                <p className="text-xs font-bold text-slate-600 dark:text-slate-300">How would you rate RootP2P?</p>
                <div className="flex justify-center gap-2">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setFeedbackRating(star)}
                      aria-label={`Rate ${star} out of 5`}
                      aria-pressed={star === feedbackRating}
                      className="p-1 text-amber-400 hover:scale-110 transition-transform cursor-pointer"
                    >
                      <Star
                        className={cn('w-6 h-6', star <= feedbackRating ? 'fill-amber-400' : 'text-slate-300 dark:text-slate-700')}
                      />
                    </button>
                  ))}
                </div>
              </div>

              {/* Text area */}
              <textarea
                rows={3}
                placeholder="Tell us what you love or what we can improve..."
                value={feedbackText}
                onChange={(e) => setFeedbackText(e.target.value)}
                className="w-full p-3 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />

              <button
                onClick={handleSubmitFeedback}
                disabled={sendFeedback.isPending || !feedbackText.trim()}
                className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs shadow-md shadow-amber-500/20 disabled:opacity-50"
              >
                {sendFeedback.isPending ? 'Sending…' : 'Submit Feedback'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 14. PRIVACY POLICY MODAL */}
      {activeModal === 'privacy_policy' && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-[#121829] border border-slate-200 dark:border-slate-800 rounded-[28px] w-full max-w-[360px] p-4 sm:p-5 space-y-4 shadow-2xl relative max-h-[85%] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-slate-500" />
                <h3 className="font-extrabold text-base text-slate-900 dark:text-white">Privacy & Terms</h3>
              </div>
              <button
                onClick={() => setActiveModal(null)}
                className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              <h4 className="font-black text-slate-900 dark:text-white">1. Bank Level Data Encryption</h4>
              <p>
                All personal profile information, payment VPA keys, and KYC records are encrypted using AES-256 GCM standards and never shared with unverified third parties.
              </p>

              <h4 className="font-black text-slate-900 dark:text-white">2. Smart Escrow Security</h4>
              <p>
                RootP2P P2P trades utilize non-custodial smart escrow contracts. Assets are only locked during active trade windows and released upon confirmed bank verification.
              </p>

              <h4 className="font-black text-slate-900 dark:text-white">3. Zero-Slippage Guarantee</h4>
              <p>
                All USDT to fiat conversions locked at order creation time are guaranteed against market slippage.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* 15. LOGOUT CONFIRMATION MODAL */}
      {activeModal === 'logout_confirm' && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-[#121829] border border-slate-200 dark:border-slate-800 rounded-[28px] w-full max-w-[360px] p-4 sm:p-5 text-center space-y-4 shadow-2xl relative max-h-[85%] overflow-y-auto">
            <div className="w-12 h-12 rounded-full bg-rose-500/15 text-rose-500 mx-auto flex items-center justify-center">
              <LogOut className="w-6 h-6" />
            </div>

            <div className="space-y-1">
              <h3 className="font-extrabold text-base text-slate-900 dark:text-white">{t('modal.logoutTitle')}</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t('modal.logoutDesc')}
              </p>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                onClick={() => setActiveModal(null)}
                className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                {t('modal.cancel')}
              </button>
              <button
                onClick={async () => {
                  setActiveModal(null)
                  await logout()
                  navigate('/')
                }}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-md shadow-rose-600/20 cursor-pointer"
              >
                {t('modal.confirmLogout')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 16. 2FA VERIFICATION PREFERENCE MODAL (OTP-GATED CHANGE / FIRST-TIME SETUP) */}
      <SecuritySetupModal
        open={activeModal === '2fa_modal'}
        mode={securityConfigured ? 'change' : 'setup'}
        actionLabel="protect your sell & withdrawal actions"
        onClose={() => setActiveModal(null)}
        onComplete={(method) => {
          setActiveModal(null)
          showToast(`Verification preference updated to ${securityMethodLabel(method)}.`)
        }}
      />

      {/* 17. LOGIN PASSWORD MODAL */}
      {activeModal === 'password_modal' && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-[#121829] border border-slate-200 dark:border-slate-800 rounded-[28px] w-full max-w-[360px] p-4 sm:p-5 space-y-4 shadow-2xl relative max-h-[85%] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Lock className="w-5 h-5 text-indigo-500" />
                <h3 className="font-extrabold text-base text-slate-900 dark:text-white">Change Login Password</h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveModal(null)
                  resetPasswordModalState()
                }}
                className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 3-Step Mini Progress Indicator */}
            <div className="grid grid-cols-3 gap-1.5">
              {[
                { key: 'request', label: '1. Send OTP' },
                { key: 'verify', label: '2. Verify OTP' },
                { key: 'password', label: '3. Password' },
              ].map((s, idx) => {
                const curIdx = passStep === 'request' ? 0 : passStep === 'verify' ? 1 : 2
                const done = curIdx > idx
                const active = curIdx === idx
                return (
                  <div key={s.key} className="space-y-1 text-center">
                    <div
                      className={cn(
                        'h-1.5 rounded-full transition-colors',
                        done
                          ? 'bg-emerald-500'
                          : active
                            ? 'bg-indigo-500'
                            : 'bg-slate-200 dark:bg-slate-800',
                      )}
                    />
                    <span
                      className={cn(
                        'text-[10px] font-bold block',
                        done
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : active
                            ? 'text-indigo-600 dark:text-indigo-400'
                            : 'text-slate-400',
                      )}
                    >
                      {s.label}
                    </span>
                  </div>
                )
              })}
            </div>

            <div className="space-y-3 text-xs">
              {passStep === 'request' && (
                <>
                  <div className="p-3 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 block">
                      Gmail / Email Verification Required
                    </span>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                      First we will send a 6-digit OTP to{' '}
                      <strong className="font-mono text-slate-900 dark:text-white">{user?.email ?? userEmail}</strong>. After verifying the OTP, you can enter your current and new password.
                    </p>
                  </div>

                  {passResetError && (
                    <p className="text-[11px] text-rose-500 font-semibold bg-rose-500/10 p-2 rounded-xl border border-rose-500/20">
                      {passResetError}
                    </p>
                  )}

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveModal(null)
                        resetPasswordModalState()
                      }}
                      className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 font-bold text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={passResetBusy || !user?.email}
                      onClick={async () => {
                        setPassResetError('')
                        setPassResetBusy(true)
                        try {
                          await requestPasswordChangeOtp()
                          setPassStep('verify')
                          showToast('6-digit OTP sent to your email!')
                        } catch (err) {
                          setPassResetError(err instanceof Error ? err.message : 'Unable to send OTP.')
                        } finally {
                          setPassResetBusy(false)
                        }
                      }}
                      className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold cursor-pointer"
                    >
                      {passResetBusy ? 'Sending…' : 'Send Email OTP'}
                    </button>
                  </div>
                </>
              )}

              {passStep === 'verify' && (
                <>
                  <div className="p-3 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 space-y-1">
                    <p className="text-[11px] text-indigo-700 dark:text-indigo-300 leading-relaxed">
                      Enter the 6-digit OTP sent to <strong className="font-mono">{user?.email ?? userEmail}</strong> to unlock password update.
                    </p>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-bold text-slate-500">6-Digit Email OTP</label>
                      <button
                        type="button"
                        disabled={passResetBusy}
                        onClick={async () => {
                          setPassResetError('')
                          setPassResetBusy(true)
                          try {
                            await requestPasswordChangeOtp()
                            showToast('New OTP sent to your email.')
                          } catch (err) {
                            setPassResetError(err instanceof Error ? err.message : 'Could not resend OTP.')
                          } finally {
                            setPassResetBusy(false)
                          }
                        }}
                        className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                      >
                        Resend OTP
                      </button>
                    </div>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={passResetCode}
                      onChange={(e) => {
                        setPassResetCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                        setPassResetError('')
                      }}
                      placeholder="••••••"
                      className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-center font-mono text-base font-black tracking-[0.35em]"
                    />
                  </div>

                  {passResetError && (
                    <p className="text-[11px] text-rose-500 font-semibold bg-rose-500/10 p-2 rounded-xl border border-rose-500/20">
                      {passResetError}
                    </p>
                  )}

                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setPassStep('request')
                        setPassResetCode('')
                        setPassResetError('')
                      }}
                      className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 font-bold text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      disabled={passResetBusy || passResetCode.length < 6}
                      onClick={async () => {
                        if (passResetCode.length < 6) {
                          setPassResetError('Enter the 6-digit OTP from your email.')
                          return
                        }
                        setPassResetError('')
                        setPassResetBusy(true)
                        try {
                          const res = await verifyPasswordChangeOtp(passResetCode)
                          setPassVerifyToken(res.verificationToken)
                          setPassHasPassword(res.hasPassword)
                          setPassStep('password')
                        } catch (err) {
                          setPassResetError(err instanceof Error ? err.message : 'Invalid or expired OTP.')
                        } finally {
                          setPassResetBusy(false)
                        }
                      }}
                      className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold cursor-pointer"
                    >
                      {passResetBusy ? 'Verifying…' : 'Verify OTP'}
                    </button>
                  </div>
                </>
              )}

              {passStep === 'password' && (
                <>
                  <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 font-bold text-[11px] flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>
                      {passHasPassword
                        ? 'Email OTP verified! Enter current & new password.'
                        : 'Email OTP verified! Set a password for your account.'}
                    </span>
                  </div>

                  {passHasPassword && (
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-slate-500">Current Password</label>
                      <input
                        type="password"
                        value={currPassInput}
                        onChange={(e) => {
                          setCurrPassInput(e.target.value)
                          setPassResetError('')
                        }}
                        placeholder="Enter current password"
                        className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-xs"
                      />
                    </div>
                  )}

                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-500">New Password</label>
                    <input
                      type="password"
                      value={newPassInput}
                      onChange={(e) => {
                        setNewPassInput(e.target.value)
                        setPassResetError('')
                      }}
                      placeholder="Minimum 8 characters"
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-xs"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-500">Confirm New Password</label>
                    <input
                      type="password"
                      value={confirmPassInput}
                      onChange={(e) => {
                        setConfirmPassInput(e.target.value)
                        setPassResetError('')
                      }}
                      placeholder="Repeat new password"
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-xs"
                    />
                  </div>

                  {passResetError && (
                    <p className="text-[11px] text-rose-500 font-semibold bg-rose-500/10 p-2 rounded-xl border border-rose-500/20">
                      {passResetError}
                    </p>
                  )}

                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveModal(null)
                        resetPasswordModalState()
                      }}
                      className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 font-bold text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={
                        passResetBusy ||
                        (passHasPassword && !currPassInput) ||
                        newPassInput.length < 8 ||
                        newPassInput !== confirmPassInput
                      }
                      onClick={async () => {
                        if (!user?.email) return
                        if (passHasPassword && !currPassInput) {
                          setPassResetError('Enter your current password.')
                          return
                        }
                        if (newPassInput.length < 8) {
                          setPassResetError('New password must be at least 8 characters.')
                          return
                        }
                        if (newPassInput !== confirmPassInput) {
                          setPassResetError('New passwords do not match.')
                          return
                        }
                        setPassResetError('')
                        setPassResetBusy(true)
                        try {
                          await confirmPasswordChange({
                            verificationToken: passVerifyToken,
                            ...(passHasPassword ? { currentPassword: currPassInput } : {}),
                            newPassword: newPassInput,
                          })
                          resetPasswordModalState()
                          setActiveModal(null)
                          await logout()
                          navigate('/login', {
                            replace: true,
                            state: { resetSuccess: true, email: user.email },
                          })
                        } catch (err) {
                          setPassResetError(err instanceof Error ? err.message : 'Failed to update password.')
                        } finally {
                          setPassResetBusy(false)
                        }
                      }}
                      className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold cursor-pointer"
                    >
                      {passResetBusy ? 'Updating…' : 'Update Password'}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 19. ANTI-PHISHING CODE MODAL */}
      {activeModal === 'anti_phishing_modal' && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-[#121829] border border-slate-200 dark:border-slate-800 rounded-[28px] w-full max-w-[360px] p-4 sm:p-5 space-y-4 shadow-2xl relative max-h-[85%] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-amber-500" />
                <h3 className="font-extrabold text-base text-slate-900 dark:text-white">Anti-Phishing Code</h3>
              </div>
              <button onClick={() => setActiveModal(null)} className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                Your Anti-Phishing code is included in every genuine email from RootP2P. If an email does not contain this exact code, it is fraudulent.
              </p>

              <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-center space-y-1">
                <span className="text-[10px] uppercase font-bold text-amber-600">Active Anti-Phishing Code</span>
                <p className="text-xl font-mono font-black text-slate-900 dark:text-white">{antiPhishingCode}</p>
              </div>

              <div className="space-y-1 pt-1">
                <label className="text-[11px] font-bold text-slate-500">Change Custom Code</label>
                <input
                  type="text"
                  maxLength={16}
                  placeholder="Enter new 4-16 letter code"
                  value={newAntiPhishingInput}
                  onChange={(e) => setNewAntiPhishingInput(e.target.value.toUpperCase())}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-slate-900 dark:text-white text-xs font-bold"
                />
              </div>

              <button
                type="button"
                onClick={() => {
                  if (newAntiPhishingInput.trim().length >= 4) {
                    setAntiPhishingCode(newAntiPhishingInput.trim())
                    setNewAntiPhishingInput('')
                    setActiveModal(null)
                    showToast('Anti-phishing code updated!')
                  } else {
                    showToast('Code must be at least 4 characters.')
                  }
                }}
                className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs"
              >
                Save Code
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 20. SESSIONS MODAL */}
      {activeModal === 'sessions_modal' && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-[#121829] border border-slate-200 dark:border-slate-800 rounded-[28px] w-full max-w-[360px] p-4 sm:p-5 space-y-4 shadow-2xl relative max-h-[85%] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Laptop className="w-5 h-5 text-indigo-500" />
                <h3 className="font-extrabold text-base text-slate-900 dark:text-white">Active Device Sessions</h3>
              </div>
              <button onClick={() => setActiveModal(null)} className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs">
              {sessions.map((s) => (
                <div key={s.id} className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 space-y-1">
                  <div className="flex justify-between items-center">
                    <span className="font-extrabold text-slate-900 dark:text-white">{s.device}</span>
                    {s.isCurrent ? (
                      <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-emerald-500/10 text-emerald-600">Current</span>
                    ) : (
                      <span className="text-[10px] text-slate-400">{s.time}</span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400 font-mono">{s.location} · {s.ip}</p>
                </div>
              ))}

              <button
                type="button"
                onClick={() => {
                  setSessions(sessions.filter((s) => s.isCurrent))
                  showToast('All other device sessions terminated!')
                }}
                className="w-full mt-2 py-2.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/15 border border-rose-500/20 text-rose-600 font-bold text-xs"
              >
                Log Out All Other Devices
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 21. VIP MODAL */}
      {activeModal === 'vip_modal' && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-[#121829] border border-slate-200 dark:border-slate-800 rounded-[28px] w-full max-w-[360px] p-4 sm:p-5 space-y-4 shadow-2xl relative max-h-[85%] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Award className="w-5 h-5 text-amber-500" />
                <h3 className="font-extrabold text-base text-slate-900 dark:text-white">VIP Trader Perks</h3>
              </div>
              <button onClick={() => setActiveModal(null)} className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-4 rounded-2xl bg-gradient-to-r from-amber-500/15 via-orange-500/15 to-amber-500/10 border border-amber-500/30 space-y-1">
                <div className="flex justify-between items-center">
                  <span className="text-sm font-black text-amber-600 dark:text-amber-400">VIP Level 1</span>
                  <span className="px-2 py-0.5 rounded-full text-[9px] font-black bg-amber-500 text-slate-950">Active Tier</span>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  Qualified via 30-day volume & Tier 2 bank verification.
                </p>
              </div>

              <div className="space-y-2">
                {[
                  { label: '0% Maker Trading Fees', desc: 'No platform commission on standard P2P orders' },
                  { label: 'Tier 1 Local Vault Delivery', desc: 'Guaranteed local voucher fulfillment under 15 seconds' },
                  { label: '24/7 Dedicated Desk Support', desc: 'Average ticket resolution under 3 minutes' },
                  { label: 'Maximum Escrow Protection', desc: 'Triple check smart contract guarantee' },
                ].map((item, idx) => (
                  <div key={idx} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/60 flex items-start gap-2">
                    <Check className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-extrabold text-slate-900 dark:text-white block">{item.label}</span>
                      <span className="text-[10px] text-slate-400">{item.desc}</span>
                    </div>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="w-full py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 font-bold text-xs"
              >
                Got It
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 22. EDIT NICKNAME MODAL */}
      {activeModal === 'edit_name_modal' && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-[#121829] border border-slate-200 dark:border-slate-800 rounded-[28px] w-full max-w-[360px] p-4 sm:p-5 space-y-4 shadow-2xl relative max-h-[85%] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Edit3 className="w-5 h-5 text-indigo-500" />
                <h3 className="font-extrabold text-base text-slate-900 dark:text-white">Change Nickname</h3>
              </div>
              <button onClick={() => setActiveModal(null)} className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-500">New Display Name</label>
                <input
                  type="text"
                  maxLength={24}
                  value={nicknameInput}
                  onChange={(e) => setNicknameInput(e.target.value)}
                  placeholder="Enter custom nickname"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setActiveModal(null)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 font-bold text-slate-600 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (nicknameInput.trim()) {
                      setDisplayName(nicknameInput.trim())
                      setActiveModal(null)
                      showToast('Nickname updated!')
                    }
                  }}
                  className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
                >
                  Save
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 23. LIVE MARKET OVERVIEW MODAL */}
      {activeModal === 'market_overview_modal' && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-[#121829] border border-slate-200 dark:border-slate-800 rounded-[28px] w-full max-w-[360px] p-4 sm:p-5 space-y-4 shadow-2xl relative max-h-[85%] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-5 h-5 text-emerald-500" />
                <h3 className="font-extrabold text-base text-slate-900 dark:text-white">P2P Market Overview</h3>
              </div>
              <button onClick={() => setActiveModal(null)} className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-center">
                  <span className="text-[10px] font-bold text-emerald-600 uppercase block">Buy USDT</span>
                  <span className="text-lg font-black font-mono text-slate-900 dark:text-white">₹89.95</span>
                  <span className="text-[10px] text-emerald-500 font-bold">+0.12%</span>
                </div>
                <div className="p-3 rounded-2xl bg-blue-500/10 border border-blue-500/20 text-center">
                  <span className="text-[10px] font-bold text-blue-600 uppercase block">Sell USDT</span>
                  <span className="text-lg font-black font-mono text-slate-900 dark:text-white">₹89.80</span>
                  <span className="text-[10px] text-emerald-500 font-bold">+0.08%</span>
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 space-y-2">
                <div className="flex justify-between items-center text-[11px]">
                  <span className="text-slate-500 font-bold">24h P2P Volume</span>
                  <span className="font-mono font-bold text-slate-900 dark:text-white">$1,420,890 USDT</span>
                </div>
                <div className="flex justify-between items-center text-[11px]">
                  <span className="text-slate-500 font-bold">Avg. Escrow Release</span>
                  <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">42 seconds</span>
                </div>
                <div className="flex justify-between items-center text-[11px]">
                  <span className="text-slate-500 font-bold">Dispute Rate</span>
                  <span className="font-mono font-bold text-slate-900 dark:text-white">0.04% (Protected)</span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setActiveModal(null)
                  navigate('/customer/dashboard?tab=leaderboard')
                }}
                className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs"
              >
                Open Full Orderbook
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
