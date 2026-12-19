import { useState, useEffect, type ReactNode } from 'react'
import { Link, useNavigate, useLocation } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { motion, AnimatePresence } from 'framer-motion'
import { ShieldCheck, Zap, Clock, Mail, Lock, User, ArrowLeft, ArrowRight, CheckCircle2, RefreshCw, KeyRound, Check, AlertCircle, Store } from 'lucide-react'

import { Logo } from '@/components/brand/Logo'
import { ThemeToggle } from '@/components/brand/ThemeToggle'
import { Button } from '@/components/ui/button'
import { Input, OtpPinInput, PasswordInput } from '@/components/ui/input'
import { ApiError } from '@/lib/api'
import { useAuth, admits, homeFor, STAFF_ROLES, type OtpMode } from '@/lib/auth'
import { openDesk } from '@/features/merchant/merchant-orders-adapter'
import { GoogleSignInButton } from './GoogleSignInButton'
import {
  clearMerchantOnboarding,
  queueMerchantKycModal,
  readMerchantOnboarding,
  startMerchantOnboarding,
} from './merchant-onboarding'


export function AuthLayout({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle: string
  children: ReactNode
}) {
  return (
    <div className="min-h-dvh w-full overflow-x-hidden overflow-y-auto lg:h-dvh lg:max-h-dvh lg:overflow-hidden lg:grid lg:grid-cols-12 bg-nx-bg transition-colors duration-500 select-none">
      {/* Background Graphic Grid Mesh */}
      <div className="fixed inset-0 pointer-events-none opacity-30 dark:opacity-15 bg-[radial-gradient(#6366f1_1px,transparent_1px)] [background-size:24px_24px]" />

      {/* Left Visual Showcase Panel */}
      <div className="relative hidden lg:col-span-6 xl:col-span-7 lg:flex flex-col justify-between p-8 xl:p-10 overflow-hidden bg-gradient-to-br from-[#eef2fd] via-[#e5ecfb] to-[#f0ebfe] dark:from-[#0b0f1c] dark:via-[#10172e] dark:to-[#1a1236] text-slate-900 dark:text-white border-r border-indigo-100 dark:border-slate-800/80 transition-colors duration-500">
        {/* Ambient Glowing Orbs */}
        <div className="absolute -top-24 -left-24 w-96 h-96 rounded-full bg-indigo-500/20 dark:bg-indigo-600/30 blur-3xl pointer-events-none" />
        <div className="absolute bottom-10 right-10 w-96 h-96 rounded-full bg-emerald-400/20 dark:bg-emerald-500/20 blur-3xl pointer-events-none" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[450px] h-[450px] rounded-full bg-purple-500/15 dark:bg-purple-600/20 blur-3xl pointer-events-none" />

        {/* Top Header inside Auth Panel */}
        <div className="relative z-10 flex items-center justify-between">
          <Link to="/" className="transition hover:opacity-90">
            <Logo />
          </Link>
          <div className="flex items-center gap-3">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-indigo-600 dark:hover:text-indigo-400 rounded-full bg-white/80 dark:bg-white/10 hover:bg-white dark:hover:bg-white/20 border border-slate-200/80 dark:border-white/10 backdrop-blur-md transition-all duration-200 shadow-2xs group"
              title="Back to Landing Page"
            >
              <ArrowLeft className="w-3.5 h-3.5 transition-transform duration-200 group-hover:-translate-x-1 text-slate-500 dark:text-slate-400 group-hover:text-indigo-600 dark:group-hover:text-indigo-400" />
              <span>Back to Home</span>
            </Link>
            <ThemeToggle />
          </div>
        </div>

        {/* Middle Content Section */}
        <div className="relative z-10 my-auto max-w-lg">
          <motion.div
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
          >
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold tracking-widest uppercase bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border border-indigo-500/25 backdrop-blur-md">
              ROOTP2P WALLET
            </span>
            <h1 className="mt-3 text-3xl xl:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white leading-tight">
              Trade crypto instantly, anytime, anywhere.
            </h1>
          </motion.div>

          {/* Feature Highlights */}
          <div className="mt-5 space-y-2.5">
            {[
              {
                icon: ShieldCheck,
                title: 'Protected trades',
                desc: 'Funds held securely in escrow until both sides confirm',
              },
              {
                icon: Zap,
                title: 'About a minute',
                desc: 'Average time to complete a seamless P2P trade',
              },
              {
                icon: Clock,
                title: 'Market live 24x7',
                desc: 'Trade and settle any hour, any day without interruptions',
              },
            ].map(({ icon: Icon, title: t, desc: d }, idx) => (
              <motion.div
                key={t}
                initial={{ opacity: 0, x: -15 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.4, delay: 0.12 + idx * 0.08 }}
                className="flex items-center gap-3 p-2.5 px-3 rounded-2xl bg-white/70 dark:bg-white/5 border border-indigo-100/80 dark:border-white/10 backdrop-blur-md transition hover:bg-white dark:hover:bg-white/10 shadow-xs"
              >
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border border-indigo-400/25">
                  <Icon className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">{t}</p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300/80 mt-0.5">{d}</p>
                </div>
              </motion.div>
            ))}
          </div>

          {/* Pedestal Visual Graphic */}
          <div className="relative mt-5 flex items-center justify-center">
            <div className="relative w-full max-w-sm h-28 rounded-2xl bg-white/60 dark:bg-slate-900/60 border border-indigo-100 dark:border-white/15 backdrop-blur-xl p-3 flex items-center justify-around shadow-md">
              <div className="text-center">
                <div className="mx-auto flex h-9 w-9 items-center justify-center rounded-full bg-amber-500/20 text-amber-500 dark:text-amber-400 border border-amber-500/30 shadow-xs font-bold text-xs">
                  ₮
                </div>
                <p className="mt-1 text-[11px] font-bold text-slate-800 dark:text-white">USDT</p>
                <p className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold">+0.12%</p>
              </div>
              <div className="text-center scale-105">
                <img
                  src="/rootp2p-logo.jpg?v=2"
                  alt="Root P2P"
                  className="mx-auto h-12 w-12 rounded-xl object-cover shadow-md shadow-orange-500/30 ring-1 ring-orange-400/40"
                />
                <p className="mt-1.5 text-[11px] font-black tracking-tight text-indigo-600 dark:text-orange-300">RootP2P</p>
                <p className="text-[10px] text-slate-500 dark:text-slate-300">Live Rails</p>
              </div>
              <div className="text-center">
                <div className="mx-auto flex h-9 w-9 items-center justify-center rounded-full bg-orange-500/20 text-orange-500 dark:text-orange-400 border border-orange-500/30 shadow-xs font-bold text-xs">
                  ₿
                </div>
                <p className="mt-1 text-[11px] font-bold text-slate-800 dark:text-white">BTC</p>
                <p className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold">+1.4%</p>
              </div>
            </div>
          </div>
        </div>

        {/* Footer info in left panel */}
        <div className="relative z-10 text-[11px] text-slate-500 dark:text-slate-400/80">
          © {new Date().getFullYear()} RootP2P · Powered by simulated ledger engine.
        </div>
      </div>

      {/* Right Column Form Container */}
      <div className="min-h-dvh lg:min-h-0 lg:h-full lg:col-span-6 xl:col-span-5 flex flex-col justify-between p-4 sm:p-8 lg:p-8 relative bg-nx-bg transition-colors duration-500 overflow-y-auto pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        {/* Mobile Header (Hidden on desktop so only 1 Back to Home button is shown) */}
        <div className="flex items-center justify-between w-full mb-4 lg:hidden">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-indigo-600 dark:hover:text-indigo-400 rounded-full bg-white/80 dark:bg-slate-800/80 hover:bg-white dark:hover:bg-slate-700 border border-slate-200/80 dark:border-slate-700/80 backdrop-blur-md transition-all duration-200 shadow-2xs group"
            title="Back to Landing Page"
          >
            <ArrowLeft className="w-3.5 h-3.5 transition-transform duration-200 group-hover:-translate-x-1 text-slate-500 dark:text-slate-400 group-hover:text-indigo-600 dark:group-hover:text-indigo-400" />
            <span>Back to Home</span>
          </Link>

          <div className="flex items-center gap-2.5">
            <Link to="/" className="transition hover:opacity-90">
              <Logo compact />
            </Link>
            <ThemeToggle />
          </div>
        </div>

        <div className="my-auto mx-auto w-full max-w-sm sm:max-w-md">
          <motion.div
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.35 }}
            className="rounded-3xl bg-white/95 dark:bg-[#121829]/95 border border-slate-200/90 dark:border-slate-800/90 p-6 sm:p-7 shadow-xl dark:shadow-[0_25px_60px_rgba(0,0,0,0.6)] backdrop-blur-2xl transition-colors duration-500"
          >
            <div className="text-center mb-5">
              <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{title}</h2>
              <p className="mt-1 text-xs sm:text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>
            </div>

            {children}
          </motion.div>
        </div>

        {/* Mobile Footer */}
        <p className="mt-4 text-center text-[11px] text-slate-500 dark:text-slate-400 lg:hidden">
          © {new Date().getFullYear()} RootP2P · All rights reserved.
        </p>
      </div>
    </div>
  )
}

const SHOW_DEMO_LOGINS =
  !import.meta.env.PROD && import.meta.env.VITE_ENABLE_DEMO_LOGIN === 'true'

const DEMO_OTP_CODE = '246810'

const DEMO_ACCOUNTS = [
  {
    id: 'user',
    label: 'User',
    email: 'customer@demo.test',
    password: 'Example!Demo1',
    hoverClass: 'hover:bg-indigo-500/20 hover:text-indigo-500',
  },
  {
    id: 'merchant',
    label: 'Merchant',
    email: 'merchant@demo.test',
    password: 'Example!Demo1',
    hoverClass: 'hover:bg-emerald-500/20 hover:text-emerald-500',
  },
  {
    id: 'admin',
    label: 'Admin',
    email: 'admin@demo.test',
    password: 'Example!Demo1',
    hoverClass: 'hover:bg-purple-500/20 hover:text-purple-500',
  },
] as const

const loginSchema = z.object({
  email: z.string().email('Please enter a valid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
})

export function LoginPage() {
  const { user, login } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const loginState =
    (location.state as { resetSuccess?: boolean; email?: string } | null) ?? null
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  // Redirect immediately if already authenticated
  useEffect(() => {
    if (user) {
      navigate(homeFor(user), { replace: true })
    }
  }, [user, navigate])

  const form = useForm({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: loginState?.email ?? '', password: '' },
  })

  const fillDemo = (email: string, pass: string) => {
    form.setValue('email', email, { shouldValidate: true, shouldDirty: true })
    form.setValue('password', pass, { shouldValidate: true, shouldDirty: true })
    setError('')
  }

  return (
    <AuthLayout title="Welcome back" subtitle="Sign in to your RootP2P account.">
      {loginState?.resetSuccess && (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>Password updated. Sign in with your new password.</span>
        </div>
      )}

      {/* Drawn by Google, and only when the API has a client id. */}
      <GoogleSignInButton onError={setError} />

      {/* Form */}
      <form
        className="space-y-3.5"
        onSubmit={form.handleSubmit(async (v) => {
          setError('')
          setLoading(true)
          try {
            await login(v.email, v.password)
            navigate('/verify-otp', { state: { email: v.email, mode: 'login' } })
          } catch (e) {
            setError(e instanceof Error ? e.message : 'Sign in failed')
          } finally {
            setLoading(false)
          }
        })}
      >
        <div className="space-y-1">
          <div className="relative">
            <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 dark:text-slate-500" />
            <Input
              placeholder="Email address"
              type="email"
              className="pl-10 h-10 text-xs sm:text-sm rounded-xl bg-slate-50 dark:bg-[#0c101d] border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-indigo-500 focus:bg-white dark:focus:bg-[#0c101d] transition-all"
              {...form.register('email')}
            />
          </div>
          {form.formState.errors.email && (
            <p className="text-xs text-rose-500 pl-1">{form.formState.errors.email.message}</p>
          )}
        </div>

        <div className="space-y-1">
          <PasswordInput
            placeholder="Password"
            autoComplete="current-password"
            leftIcon={<Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 dark:text-slate-500 pointer-events-none" />}
            className="pl-10 h-10 text-xs sm:text-sm rounded-xl bg-slate-50 dark:bg-[#0c101d] border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-indigo-500 focus:bg-white dark:focus:bg-[#0c101d] transition-all"
            {...form.register('password')}
          />
          {form.formState.errors.password && (
            <p className="text-xs text-rose-500 pl-1">{form.formState.errors.password.message}</p>
          )}
        </div>

        {error && (
          <p className="text-xs text-rose-500 text-center font-medium bg-rose-500/10 p-2 rounded-xl border border-rose-500/20">
            {error}
          </p>
        )}

        <div className="flex items-center justify-end text-xs pt-0.5">
          <Link
            to="/forgot-password"
            state={{ email: form.watch('email') }}
            className="text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 font-medium transition"
          >
            Forgot password?
          </Link>
          {SHOW_DEMO_LOGINS && (
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              <span>Demo:</span>
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.id}
                  type="button"
                  onClick={() => fillDemo(acc.email, acc.password)}
                  className={`px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 ${acc.hoverClass} font-medium transition cursor-pointer`}
                >
                  {acc.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <Button
          type="submit"
          disabled={loading}
          className="w-full h-11 rounded-full font-semibold text-sm sm:text-base bg-gradient-to-r from-indigo-600 via-purple-600 to-indigo-600 text-white shadow-[0_4px_18px_rgba(99,102,241,0.35)] hover:shadow-[0_6px_22px_rgba(99,102,241,0.55)] hover:scale-[1.01] active:scale-[0.99] transition-all cursor-pointer"
        >
          {loading ? 'Signing in...' : 'Sign in'}
        </Button>
      </form>

      {/* Become a merchant CTA */}
      <div className="mt-4 pt-4 border-t border-slate-200/80 dark:border-slate-800/80">
        <Link
          to="/become-merchant"
          className="w-full h-10 rounded-full border border-indigo-500/35 bg-indigo-500/10 hover:bg-indigo-500/20 hover:border-indigo-500/50 text-indigo-700 dark:text-indigo-300 text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-all hover:scale-[1.01] active:scale-[0.99]"
        >
          <Store className="h-4 w-4" />
          <span>Become a merchant</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {/* Footer link */}
      <p className="mt-4 text-center text-xs sm:text-sm text-slate-500 dark:text-slate-400">
        New to RootP2P?{' '}
        <Link to="/register" className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline">
          Create an account
        </Link>
      </p>

      {/* Risk disclosure footnote */}
      <p className="mt-4 text-center text-[10px] sm:text-[11px] text-slate-400 dark:text-slate-500 leading-relaxed">
        By continuing you accept our <span className="underline cursor-pointer hover:text-slate-600 dark:hover:text-slate-300">Terms</span>,{' '}
        <span className="underline cursor-pointer hover:text-slate-600 dark:hover:text-slate-300">Privacy Policy</span> and{' '}
        <span className="underline cursor-pointer hover:text-slate-600 dark:hover:text-slate-300">Risk Disclosure</span>.
      </p>
    </AuthLayout>
  )
}

const registerSchema = loginSchema.extend({
  displayName: z.string().min(2, 'Name must be at least 2 characters'),
})

export function RegisterPage() {
  const { register } = useAuth()
  const navigate = useNavigate()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const form = useForm({
    resolver: zodResolver(registerSchema),
    defaultValues: { email: '', password: '', displayName: '' },
  })

  return (
    <AuthLayout title="Create your account" subtitle="Start your crypto journey in less than 60 seconds.">
      {/* Google creates the account outright — no code follows it. */}
      <GoogleSignInButton onError={setError} dividerLabel="Or register with email" />

      <form
        className="space-y-3.5"
        onSubmit={form.handleSubmit(async (v) => {
          setError('')
          setLoading(true)
          try {
            await register(v)
            navigate('/verify-otp', { state: { email: v.email, mode: 'register' } })
          } catch (e) {
            setError(e instanceof Error ? e.message : 'Registration failed')
          } finally {
            setLoading(false)
          }
        })}
      >
        <div className="space-y-1">
          <div className="relative">
            <User className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 dark:text-slate-500" />
            <Input
              placeholder="Display Name"
              className="pl-10 h-10 text-xs sm:text-sm rounded-xl bg-slate-50 dark:bg-[#0c101d] border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-indigo-500 focus:bg-white dark:focus:bg-[#0c101d] transition-all"
              {...form.register('displayName')}
            />
          </div>
          {form.formState.errors.displayName && (
            <p className="text-xs text-rose-500 pl-1">{form.formState.errors.displayName.message}</p>
          )}
        </div>

        <div className="space-y-1">
          <div className="relative">
            <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 dark:text-slate-500" />
            <Input
              placeholder="Email address"
              type="email"
              className="pl-10 h-10 text-xs sm:text-sm rounded-xl bg-slate-50 dark:bg-[#0c101d] border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-indigo-500 focus:bg-white dark:focus:bg-[#0c101d] transition-all"
              {...form.register('email')}
            />
          </div>
          {form.formState.errors.email && (
            <p className="text-xs text-rose-500 pl-1">{form.formState.errors.email.message}</p>
          )}
        </div>

        <div className="space-y-1">
          <PasswordInput
            placeholder="Password (6+ characters)"
            autoComplete="new-password"
            leftIcon={<Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 dark:text-slate-500 pointer-events-none" />}
            className="pl-10 h-10 text-xs sm:text-sm rounded-xl bg-slate-50 dark:bg-[#0c101d] border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-indigo-500 focus:bg-white dark:focus:bg-[#0c101d] transition-all"
            {...form.register('password')}
          />
          {form.formState.errors.password && (
            <p className="text-xs text-rose-500 pl-1">{form.formState.errors.password.message}</p>
          )}
        </div>

        {error && (
          <p className="text-xs text-rose-500 text-center font-medium bg-rose-500/10 p-2 rounded-xl border border-rose-500/20">
            {error}
          </p>
        )}

        <Button
          type="submit"
          disabled={loading}
          className="w-full h-11 rounded-full font-semibold text-sm sm:text-base bg-gradient-to-r from-indigo-600 via-purple-600 to-indigo-600 text-white shadow-[0_4px_18px_rgba(99,102,241,0.35)] hover:shadow-[0_6px_22px_rgba(99,102,241,0.55)] hover:scale-[1.01] active:scale-[0.99] transition-all cursor-pointer"
        >
          {loading ? 'Creating account...' : 'Get started'}
        </Button>
      </form>

      {/* Become a merchant CTA */}
      <div className="mt-4 pt-4 border-t border-slate-200/80 dark:border-slate-800/80">
        <Link
          to="/become-merchant"
          className="w-full h-10 rounded-full border border-indigo-500/35 bg-indigo-500/10 hover:bg-indigo-500/20 hover:border-indigo-500/50 text-indigo-700 dark:text-indigo-300 text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-all hover:scale-[1.01] active:scale-[0.99]"
        >
          <Store className="h-4 w-4" />
          <span>Become a merchant</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {/* Footer link */}
      <p className="mt-4 text-center text-xs sm:text-sm text-slate-500 dark:text-slate-400">
        Already have an account?{' '}
        <Link to="/login" className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline">
          Sign in
        </Link>
      </p>

      {/* Risk disclosure footnote */}
      <p className="mt-4 text-center text-[10px] sm:text-[11px] text-slate-400 dark:text-slate-500 leading-relaxed">
        By registering you accept our <span className="underline cursor-pointer hover:text-slate-600 dark:hover:text-slate-300">Terms</span>,{' '}
        <span className="underline cursor-pointer hover:text-slate-600 dark:hover:text-slate-300">Privacy Policy</span> and{' '}
        <span className="underline cursor-pointer hover:text-slate-600 dark:hover:text-slate-300">Risk Disclosure</span>.
      </p>
    </AuthLayout>
  )
}

const merchantRegisterSchema = registerSchema.extend({
  deskName: z.string().max(80, 'Desk name must be 80 characters or fewer').optional(),
})

export function BecomeMerchantPage() {
  const { register } = useAuth()
  const navigate = useNavigate()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const form = useForm({
    resolver: zodResolver(merchantRegisterSchema),
    defaultValues: { displayName: '', deskName: '', email: '', password: '' },
  })

  return (
    <AuthLayout
      title="Become a merchant"
      subtitle="Set up your OTC desk in 2 quick steps: details and email OTP."
    >
      {/* Step indicator */}
      <div className="mb-4 flex items-center justify-center gap-1.5 text-[10px] font-bold">
        {[
          { step: '1', label: 'Details', active: true },
          { step: '2', label: 'Email OTP', active: false },
        ].map(({ step, label, active }, idx) => (
          <div key={step} className="flex items-center gap-1.5">
            {idx > 0 && <span className="w-4 h-px bg-slate-200 dark:bg-slate-700" />}
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border ${
                active
                  ? 'bg-amber-500/15 text-amber-800 dark:text-[#f7a83b] border-amber-500/40'
                  : 'bg-slate-50 dark:bg-slate-800/60 text-slate-400 dark:text-slate-500 border-slate-200 dark:border-slate-700/70'
              }`}
            >
              <span>{step}.</span>
              <span>{label}</span>
            </span>
          </div>
        ))}
      </div>

      <form
        className="space-y-3.5"
        onSubmit={form.handleSubmit(async (v) => {
          setError('')
          setLoading(true)
          const cleanName = v.displayName.trim()
          const deskName = (v.deskName?.trim() || `${cleanName}'s Desk`).slice(0, 80)
          try {
            await register({
              displayName: cleanName,
              email: v.email.trim(),
              password: v.password,
            })
            startMerchantOnboarding({ deskName, displayName: cleanName })
            navigate('/verify-otp', {
              state: {
                email: v.email.trim(),
                mode: 'register',
                merchantOnboarding: true,
                deskName,
              },
            })
          } catch (e) {
            setError(e instanceof Error ? e.message : 'Merchant registration failed')
          } finally {
            setLoading(false)
          }
        })}
      >
        <div className="space-y-1">
          <div className="relative">
            <User className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 dark:text-slate-500" />
            <Input
              placeholder="Full Name"
              className="pl-10 h-10 text-xs sm:text-sm rounded-xl bg-slate-50 dark:bg-[#0c101d] border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-amber-500 transition-all"
              {...form.register('displayName')}
            />
          </div>
          {form.formState.errors.displayName && (
            <p className="text-xs text-rose-500 pl-1">{form.formState.errors.displayName.message}</p>
          )}
        </div>

        <div className="space-y-1">
          <div className="relative">
            <Store className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 dark:text-slate-500" />
            <Input
              placeholder="Desk Name (optional)"
              className="pl-10 h-10 text-xs sm:text-sm rounded-xl bg-slate-50 dark:bg-[#0c101d] border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-amber-500 transition-all"
              {...form.register('deskName')}
            />
          </div>
          {form.formState.errors.deskName && (
            <p className="text-xs text-rose-500 pl-1">{form.formState.errors.deskName.message}</p>
          )}
        </div>

        <div className="space-y-1">
          <div className="relative">
            <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 dark:text-slate-500" />
            <Input
              placeholder="Email address"
              type="email"
              className="pl-10 h-10 text-xs sm:text-sm rounded-xl bg-slate-50 dark:bg-[#0c101d] border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-amber-500 transition-all"
              {...form.register('email')}
            />
          </div>
          {form.formState.errors.email && (
            <p className="text-xs text-rose-500 pl-1">{form.formState.errors.email.message}</p>
          )}
        </div>

        <div className="space-y-1">
          <PasswordInput
            placeholder="Password (6+ characters)"
            autoComplete="new-password"
            leftIcon={<Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 dark:text-slate-500 pointer-events-none" />}
            className="pl-10 h-10 text-xs sm:text-sm rounded-xl bg-slate-50 dark:bg-[#0c101d] border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-amber-500 transition-all"
            {...form.register('password')}
          />
          {form.formState.errors.password && (
            <p className="text-xs text-rose-500 pl-1">{form.formState.errors.password.message}</p>
          )}
        </div>

        {error && (
          <p className="text-xs text-rose-500 text-center font-medium bg-rose-500/10 p-2 rounded-xl border border-rose-500/20">
            {error}
          </p>
        )}

        <Button
          type="submit"
          disabled={loading}
          className="w-full h-11 rounded-full font-black text-sm sm:text-base bg-gradient-to-r from-[#f7a83b] via-amber-500 to-orange-500 text-slate-950 shadow-[0_4px_18px_rgba(245,158,11,0.35)] hover:shadow-[0_6px_22px_rgba(245,158,11,0.5)] hover:scale-[1.01] active:scale-[0.99] transition-all cursor-pointer"
        >
          {loading ? 'Creating merchant account...' : 'Continue to OTP'}
          {!loading && <ArrowRight className="h-4 w-4" />}
        </Button>
      </form>

      <p className="mt-4 text-center text-xs sm:text-sm text-slate-500 dark:text-slate-400">
        Already have an account?{' '}
        <Link to="/login" className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline">
          Sign in
        </Link>
      </p>

      <p className="mt-2 text-center text-[11px] text-slate-400 dark:text-slate-500">
        Looking for a personal account?{' '}
        <Link to="/register" className="font-semibold text-slate-600 dark:text-slate-300 hover:underline">
          Customer sign up
        </Link>
      </p>
    </AuthLayout>
  )
}

function passwordStrength(pw: string) {
  let score = 0
  if (pw.length >= 8) score += 1
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score += 1
  if (/\d/.test(pw) || /[^A-Za-z0-9]/.test(pw)) score += 1
  if (pw.length >= 12 && score >= 2) score += 1

  if (!pw) return { score: 0, label: '', color: 'bg-slate-200 dark:bg-slate-800', text: 'text-slate-400' }
  if (score <= 1) return { score: 1, label: 'Weak', color: 'bg-rose-500', text: 'text-rose-500' }
  if (score === 2) return { score: 2, label: 'Fair', color: 'bg-amber-500', text: 'text-amber-500' }
  if (score === 3) return { score: 3, label: 'Good', color: 'bg-indigo-500', text: 'text-indigo-500' }
  return { score: 4, label: 'Strong', color: 'bg-emerald-500', text: 'text-emerald-500' }
}

export function ForgotPasswordPage() {
  const { forgotPassword, resetPassword } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const prefilledEmail =
    ((location.state as { email?: string } | null)?.email ?? '').trim()

  const [step, setStep] = useState<'request' | 'reset' | 'done'>('request')
  const [email, setEmail] = useState(prefilledEmail)
  const [code, setCode] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [loading, setLoading] = useState(false)
  const [resending, setResending] = useState(false)
  const [cooldown, setCooldown] = useState(0)

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = window.setInterval(() => {
      setCooldown((c) => (c <= 1 ? 0 : c - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [cooldown])

  const strength = passwordStrength(newPassword)
  const hasMinLen = newPassword.length >= 8
  const passwordsMatch = !!confirmPassword && newPassword === confirmPassword

  const handleRequestCode = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = email.trim()
    if (!trimmed) return
    setError('')
    setInfo('')
    setLoading(true)
    try {
      await forgotPassword(trimmed)
      setEmail(trimmed)
      setStep('reset')
      setCooldown(30)
      setInfo(`We sent a 6-digit verification code to ${trimmed}.`)
    } catch (err) {
      if (err instanceof ApiError && (err.status === 404 || err.message.includes('Cannot POST'))) {
        setError('API server needs a quick restart to load password recovery routes.')
      } else {
        setError(err instanceof Error ? err.message : 'Unable to send recovery code.')
      }
    } finally {
      setLoading(false)
    }
  }

  const handleResend = async () => {
    if (resending || cooldown > 0 || !email.trim()) return
    setError('')
    setInfo('')
    setResending(true)
    try {
      await forgotPassword(email.trim())
      setCooldown(30)
      setInfo('A fresh 6-digit verification code is on its way.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resend verification code.')
    } finally {
      setResending(false)
    }
  }

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setInfo('')
    if (code.length < 6) {
      setError('Enter the 6-digit verification code from your email.')
      return
    }
    if (!hasMinLen) {
      setError('New password must be at least 8 characters.')
      return
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.')
      return
    }
    setLoading(true)
    try {
      await resetPassword({ email: email.trim(), code, newPassword })
      setStep('done')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update password.')
    } finally {
      setLoading(false)
    }
  }

  const stepIndex = step === 'request' ? 1 : step === 'reset' ? 2 : 3

  const title =
    step === 'done'
      ? 'Password updated'
      : step === 'reset'
        ? 'Check your inbox'
        : 'Reset your password'

  const subtitle =
    step === 'done'
      ? 'Your account credentials have been secured.'
      : step === 'reset'
        ? 'Enter the 6-digit code sent to your email and set a new password.'
        : 'Enter your account email and we will send a 6-digit verification code.'

  return (
    <AuthLayout title={title} subtitle={subtitle}>
      {/* Clean Enterprise 3-Step Horizontal Stepper */}
      <div className="mb-6 flex items-center justify-between gap-2">
        {[
          { num: 1, label: 'Email' },
          { num: 2, label: 'Verify & Set' },
          { num: 3, label: 'Done' },
        ].map((item, idx) => {
          const isComplete = stepIndex > item.num || step === 'done'
          const isCurrent = stepIndex === item.num && step !== 'done'
          return (
            <div key={item.num} className="flex flex-1 items-center gap-2">
              <div className="flex items-center gap-1.5 shrink-0">
                <div
                  className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold transition-all ${
                    isComplete
                      ? 'bg-emerald-500 text-white shadow-xs shadow-emerald-500/30'
                      : isCurrent
                        ? 'bg-indigo-600 text-white ring-4 ring-indigo-500/20'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {isComplete ? <Check className="h-3.5 w-3.5 stroke-[2.5]" /> : item.num}
                </div>
                <span
                  className={`text-[11px] font-semibold whitespace-nowrap ${
                    isComplete
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : isCurrent
                        ? 'text-slate-900 dark:text-white'
                        : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  {item.label}
                </span>
              </div>
              {idx < 2 && (
                <div
                  className={`h-[2px] flex-1 rounded-full transition-colors ${
                    stepIndex > item.num ? 'bg-emerald-500/70' : 'bg-slate-200 dark:bg-slate-800'
                  }`}
                />
              )}
            </div>
          )
        })}
      </div>

      <AnimatePresence mode="wait">
        {step === 'request' && (
          <motion.form
            key="request"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.2 }}
            className="space-y-4"
            onSubmit={handleRequestCode}
          >
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 pl-0.5 block">
                Account email address
              </label>
              <div className="relative">
                <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 dark:text-slate-500" />
                <Input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value)
                    if (error) setError('')
                  }}
                  placeholder="name@example.com"
                  className="pl-10 h-11 text-xs sm:text-sm rounded-xl bg-slate-50 dark:bg-[#0c101d] border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-indigo-500 transition-all"
                />
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400 dark:text-slate-500 pl-0.5 pt-0.5">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                <span>6-digit OTP expires in 10 min • Active sessions revoke on reset</span>
              </div>
            </div>

            {error && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 p-3 text-xs font-medium text-rose-600 dark:text-rose-400">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <Button
              type="submit"
              disabled={loading || !email.trim()}
              className="w-full h-11 rounded-full font-semibold text-sm bg-gradient-to-r from-indigo-600 via-purple-600 to-indigo-600 text-white shadow-[0_4px_18px_rgba(99,102,241,0.35)] hover:shadow-[0_6px_22px_rgba(99,102,241,0.55)] cursor-pointer flex items-center justify-center gap-2"
            >
              <span>{loading ? 'Sending verification code...' : 'Send verification code'}</span>
              {!loading && <ArrowRight className="h-4 w-4" />}
            </Button>

            <p className="text-center text-[11px] text-slate-500 dark:text-slate-400 pt-1">
              Use Google Sign-In?{' '}
              <Link to="/login" className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline">
                Continue with Google
              </Link>
            </p>
          </motion.form>
        )}

        {step === 'reset' && (
          <motion.form
            key="reset"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.2 }}
            className="space-y-3.5"
            onSubmit={handleResetSubmit}
          >
            <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0c101d] px-3 py-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-500 shrink-0">
                  <Mail className="h-3.5 w-3.5" />
                </span>
                <span className="truncate font-semibold text-slate-700 dark:text-slate-200">{email}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setStep('request')
                  setCode('')
                  setError('')
                  setInfo('')
                }}
                className="shrink-0 font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
              >
                Edit
              </button>
            </div>

            {info && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>{info}</span>
                </span>
                <span className="shrink-0 font-mono text-[10px] opacity-80">10m TTL</span>
              </div>
            )}

            <OtpPinInput
              value={code}
              onChange={(val) => {
                setCode(val)
                if (error) setError('')
              }}
              label="6-digit verification code"
              ariaLabelPrefix="Recovery code digit"
              name="resetCode"
              autoFocus={false}
              disabled={loading}
              showStatus
            />

            <div className="space-y-2.5">
              <PasswordInput
                placeholder="New password (8+ characters)"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value)
                  if (error) setError('')
                }}
                leftIcon={<Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 dark:text-slate-500 pointer-events-none" />}
                className="pl-10 h-10 text-xs sm:text-sm rounded-xl bg-slate-50 dark:bg-[#0c101d] border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-indigo-500 transition-all"
              />

              {newPassword && (
                <div className="space-y-1 px-1">
                  <div className="grid grid-cols-4 gap-1">
                    {[1, 2, 3, 4].map((bar) => (
                      <div
                        key={bar}
                        className={`h-1 rounded-full transition-colors ${
                          strength.score >= bar ? strength.color : 'bg-slate-200 dark:bg-slate-800'
                        }`}
                      />
                    ))}
                  </div>
                  <div className="flex items-center justify-between text-[10px] font-semibold">
                    <span className={hasMinLen ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}>
                      {hasMinLen ? '✓ 8+ characters' : 'Minimum 8 characters'}
                    </span>
                    <span className={strength.text}>{strength.label}</span>
                  </div>
                </div>
              )}

              <PasswordInput
                placeholder="Confirm new password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value)
                  if (error) setError('')
                }}
                leftIcon={<Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 dark:text-slate-500 pointer-events-none" />}
                className="pl-10 h-10 text-xs sm:text-sm rounded-xl bg-slate-50 dark:bg-[#0c101d] border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-indigo-500 transition-all"
              />

              {confirmPassword && (
                <p
                  className={`text-[10px] font-semibold pl-1 ${
                    passwordsMatch ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {passwordsMatch ? '✓ Passwords match' : 'Passwords do not match yet'}
                </p>
              )}
            </div>

            {error && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 p-2.5 text-xs font-medium text-rose-600 dark:text-rose-400">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <Button
              type="submit"
              disabled={loading || code.length < 6 || !hasMinLen || !passwordsMatch}
              className="w-full h-11 rounded-full font-semibold text-sm bg-gradient-to-r from-indigo-600 via-purple-600 to-indigo-600 text-white shadow-[0_4px_18px_rgba(99,102,241,0.35)] hover:shadow-[0_6px_22px_rgba(99,102,241,0.55)] cursor-pointer flex items-center justify-center gap-2"
            >
              <span>{loading ? 'Updating password...' : 'Reset password'}</span>
              {!loading && <ArrowRight className="h-4 w-4" />}
            </Button>

            <div className="flex items-center justify-between text-[11px] pt-0.5 px-1">
              <span className="text-slate-400 dark:text-slate-500">Check Spam if not in Inbox</span>
              <button
                type="button"
                disabled={resending || cooldown > 0}
                onClick={handleResend}
                className="inline-flex items-center gap-1 font-semibold text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-50 disabled:no-underline cursor-pointer disabled:cursor-not-allowed"
              >
                <RefreshCw className={`h-3 w-3 ${resending ? 'animate-spin' : ''}`} />
                <span>
                  {resending
                    ? 'Sending...'
                    : cooldown > 0
                      ? `Resend (${cooldown}s)`
                      : 'Resend code'}
                </span>
              </button>
            </div>
          </motion.form>
        )}

        {step === 'done' && (
          <motion.div
            key="done"
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.25 }}
            className="space-y-4"
          >
            <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/10 p-4 space-y-2 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              <div className="flex items-center gap-2 font-bold text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>Password reset successful</span>
              </div>
              <p>
                Password for <strong className="text-slate-900 dark:text-white">{email}</strong> was updated, all prior sessions were signed out, and a security alert was mailed.
              </p>
            </div>

            <Button
              type="button"
              onClick={() => navigate('/login', { replace: true, state: { resetSuccess: true, email } })}
              className="w-full h-11 rounded-full font-semibold bg-gradient-to-r from-indigo-600 via-purple-600 to-indigo-600 text-white shadow-[0_4px_18px_rgba(99,102,241,0.35)] hover:shadow-[0_6px_22px_rgba(99,102,241,0.55)] cursor-pointer flex items-center justify-center gap-2"
            >
              <span>Continue to Sign in</span>
              <ArrowRight className="h-4 w-4" />
            </Button>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="mt-5 text-center text-sm">
        <Link to="/login" className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline">
          Back to Sign in
        </Link>
      </div>
    </AuthLayout>
  )
}

export function VerifyOtpPage() {
  const { verifyLogin, verifyRegister, resetPassword, refreshUser } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const otpState =
    (location.state as {
      email?: string
      mode?: OtpMode
      merchantOnboarding?: boolean
      deskName?: string
    } | null) ?? null
  const mode = otpState?.mode ?? 'login'
  const isReset = mode === 'reset'
  const [email, setEmail] = useState(otpState?.email ?? '')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState('')
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(false)

  return (
    <AuthLayout
      title={isReset ? 'Choose a new password' : 'Verify OTP Code'}
      subtitle={
        isReset
          ? 'Enter the code we emailed, then your new password.'
          : 'Enter the code sent to your email.'
      }
    >
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault()
          setMessage('')
          setLoading(true)
          try {
            if (isReset) {
              await resetPassword({ email, code, newPassword: password })
              // Deliberately no session: the reset revoked every one that
              // existed, and the new password signs in through the ordinary
              // two-step login (questions round pwreset1, Q4).
              navigate('/login', { replace: true })
              return
            }
            const me =
              mode === 'register'
                ? await verifyRegister(email, code)
                : await verifyLogin(email, code)
            // Only admins (SUPPORT / SUPER_ADMIN) require TOTP immediately at
            // sign-in (PRD §9.4). Customers and merchants skip TOTP during
            // onboarding and set up a 2FA factor when selling/withdrawing.
            if (!me.mfaEnrolledAt && admits(me, STAFF_ROLES)) {
              navigate('/enrol')
              return
            }
            const pendingMerchant = readMerchantOnboarding()
            if (pendingMerchant || otpState?.merchantOnboarding) {
              const deskName = (
                pendingMerchant?.deskName ||
                otpState?.deskName ||
                (me.displayName ? `${me.displayName}'s Desk` : 'Merchant Desk')
              ).slice(0, 80)
              try {
                await openDesk(deskName)
              } catch (deskErr) {
                const msg = deskErr instanceof Error ? deskErr.message : ''
                if (!/already has a merchant desk|409/i.test(msg)) throw deskErr
              }
              const updatedMe = await refreshUser()
              clearMerchantOnboarding()
              queueMerchantKycModal()
              navigate(homeFor(updatedMe), { replace: true })
              return
            }
            navigate(homeFor(me))
          } catch (err) {
            setMessage(err instanceof Error ? err.message : 'Verification failed')
          } finally {
            setLoading(false)
          }
        }}
      >
        <div className="relative">
          <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 dark:text-slate-500" />
          <Input
            name="email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email address"
            className="pl-10 h-11 rounded-xl bg-slate-50 dark:bg-[#0c101d] border-slate-200 dark:border-slate-800"
          />
        </div>

        <OtpPinInput
          value={code}
          onChange={(val) => {
            setCode(val)
            if (message) setMessage('')
            if (notice) setNotice('')
          }}
          label="6-digit OTP code"
          ariaLabelPrefix="OTP code digit"
          name="code"
          autoFocus={false}
          disabled={loading}
          showStatus
        />

        {message && (
          <p className="text-sm text-center font-medium bg-rose-500/10 text-rose-600 dark:text-rose-400 p-2.5 rounded-xl border border-rose-500/20">
            {message}
          </p>
        )}

        <Button
          type="submit"
          disabled={
            loading ||
            !email ||
            code.length < 6 ||
            (isReset && password.length < 8)
          }
          className="w-full h-11 rounded-full font-semibold text-sm bg-gradient-to-r from-indigo-600 via-purple-600 to-indigo-600 text-white shadow-[0_6px_22px_rgba(99,102,241,0.38)] hover:shadow-[0_8px_26px_rgba(99,102,241,0.55)] enabled:hover:scale-[1.01] enabled:active:scale-[0.99] transition-all cursor-pointer"
        >
          <span>
            {loading
              ? isReset
                ? 'Resetting...'
                : 'Verifying...'
              : isReset
                ? 'Reset password'
                : 'Verify & Continue'}
          </span>
          {!loading && <ArrowRight className="h-4 w-4" />}
        </Button>
      </form>

      <div className="mt-6 text-center text-sm">
        <Link to="/login" className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline">
          Back to Sign in
        </Link>
      </div>
    </AuthLayout>
  )
}


