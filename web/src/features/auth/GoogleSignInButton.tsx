import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { ApiError, api } from '@/lib/api'
import { useAuth, admits, homeFor, STAFF_ROLES } from '@/lib/auth'

/**
 * Google sign-in (questions round oauth1).
 *
 * Google renders its own button. Ours cannot replace it: the ID token is only
 * issued to a button Google drew, and a custom one that merely looks the part
 * would have nothing to hand the API.
 *
 * The button is absent — not disabled, not a dead-end — whenever the API has
 * no client ID. A visible button that cannot work is how the demo mock
 * misled: it looked exactly like a working one.
 *
 * Because Google draws it, it arrives late — a config round trip, then a
 * script from Google, then an iframe. So the space it will occupy is reserved
 * at first paint and a pulsing pill holds it, and the divider below appears
 * with that space rather than with the button. The alternative is what this
 * replaced: the email form sits high, then gets shoved down twice while
 * someone is already reaching for it.
 *
 * The script and the config are fetched together rather than in sequence.
 * That costs one cached request from Google on a deployment that has no
 * client ID, and saves a round trip on every one that does.
 */

const GSI_SRC = 'https://accounts.google.com/gsi/client'

/** Waited out across ~15 s, then given up on. */
const RETRY_DELAYS_MS = [500, 1_000, 2_000, 4_000, 8_000]

/**
 * Whether nobody answered, as opposed to an answer we did not like.
 *
 * A dev API still compiling, or a deploy rolling, is a proxy with nothing
 * behind it — Vite answers 502 and a load balancer answers 502 or 503. That
 * is worth waiting out. A 404 or a 500 from an API that *is* listening is a
 * real answer, and retrying it five times just makes the same mistake slower.
 */
function unreachable(e: unknown): boolean {
  return !(e instanceof ApiError) || [502, 503, 504].includes(e.status)
}

/**
 * The config, waited out rather than asked for once.
 *
 * Asking once is why the button went missing: open the page while the API is
 * still booting and the single fetch fails, the button is written off as
 * unconfigured, and only a reload brings it back.
 */
async function googleConfig(cancelled: () => boolean) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await api<{ configured: boolean; clientId: string }>('/auth/google/config')
    } catch (e) {
      if (attempt >= RETRY_DELAYS_MS.length || cancelled() || !unreachable(e)) throw e
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]))
      if (cancelled()) throw e
    }
  }
}

type Gsi = {
  accounts: {
    id: {
      initialize: (config: {
        client_id: string
        callback: (response: { credential: string }) => void
      }) => void
      renderButton: (parent: HTMLElement, options: Record<string, unknown>) => void
    }
  }
}

declare global {
  interface Window {
    google?: Gsi
  }
}

/** One script tag per page, however many buttons ask for it. */
function loadGsi(): Promise<Gsi> {
  if (window.google?.accounts?.id) return Promise.resolve(window.google)

  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GSI_SRC}"]`)
    const script = existing ?? document.createElement('script')
    const done = () =>
      window.google?.accounts?.id
        ? resolve(window.google)
        : reject(new Error('Google sign-in failed to load'))

    script.addEventListener('load', done, { once: true })
    script.addEventListener('error', () => reject(new Error('Google sign-in failed to load')), {
      once: true,
    })

    if (!existing) {
      script.src = GSI_SRC
      script.async = true
      document.head.appendChild(script)
    }
  })
}

export function GoogleSignInButton({
  onError,
  dividerLabel = 'Or continue with email',
}: {
  onError?: (message: string) => void
  dividerLabel?: string
}) {
  const { signInWithGoogle } = useAuth()
  const navigate = useNavigate()
  const slot = useRef<HTMLDivElement>(null)
  const [phase, setPhase] = useState<'loading' | 'absent' | 'ready'>('loading')

  // Held in refs so a re-render never re-initializes GSI, and written in an
  // effect rather than during render.
  const signIn = useRef(signInWithGoogle)
  const report = useRef(onError)
  useEffect(() => {
    signIn.current = signInWithGoogle
    report.current = onError
  })

  useEffect(() => {
    let cancelled = false

    void (async () => {
      // Both at once: neither needs the other's answer.
      const loading = loadGsi()
      loading.catch(() => undefined)

      try {
        const config = await googleConfig(() => cancelled)
        if (cancelled) return
        if (!config.configured) {
          setPhase('absent')
          return
        }

        const gsi = await loading
        if (cancelled) return
        if (!slot.current) {
          setPhase('absent')
          return
        }

        gsi.accounts.id.initialize({
          client_id: config.clientId,
          callback: ({ credential }) => {
            void (async () => {
              try {
                const me = await signIn.current(credential)
                // Only admins require TOTP immediately at sign-in (PRD §9.4).
                // Customers and merchants go straight to their home surface.
                navigate(
                  !me.mfaEnrolledAt && admits(me, STAFF_ROLES) ? '/enrol' : homeFor(me),
                  { replace: true },
                )
              } catch (e) {
                report.current?.(e instanceof Error ? e.message : 'Google sign in failed')
              }
            })()
          },
        })

        const width = Math.min(Math.max(slot.current.offsetWidth || 320, 200), 400)
        gsi.accounts.id.renderButton(slot.current, {
          theme: 'outline',
          size: 'large',
          shape: 'pill',
          width,
          text: 'continue_with',
        })
        setPhase('ready')
      } catch {
        // An unreachable API or a blocked Google script leaves the email form,
        // which works on its own. Nothing to say here — but the reserved space
        // goes, or it would hold a gap open for a button that never comes.
        if (!cancelled) setPhase('absent')
      }
    })()

    return () => {
      cancelled = true
    }
  }, [navigate])

  // Absent means absent: no reserved space, no divider, no gap held open for
  // something that is not coming.
  if (phase === 'absent') return null

  return (
    <>
      <div className="flex w-full justify-center">
        {/* 40px is what GSI's `size: 'large'` draws, so the real button lands
            in exactly the box the placeholder held. */}
        <div className="relative h-10 w-full max-w-[400px]" aria-busy={phase === 'loading'}>
          <div
            ref={slot}
            style={{ colorScheme: 'light' }}
            className="absolute inset-0 flex items-center justify-center overflow-hidden rounded-full [&>div]:!w-full [&_iframe]:!block"
          />
          {phase === 'loading' && (
            // Not a button and not clickable — a placeholder that looked
            // pressable would be the demo mock again.
            <div
              aria-hidden
              data-testid="google-button-placeholder"
              className="pointer-events-none absolute inset-0 animate-pulse rounded-full border border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-800/50"
            />
          )}
        </div>
      </div>
      {/* Appears with the reserved space, not with the button: gating it on
          the button is a second shift right under the first. */}
      <div className="relative my-5 flex items-center justify-center">
        <div className="absolute inset-0 flex items-center">
          <div className="w-full border-t border-slate-200 dark:border-slate-800" />
        </div>
        <span className="relative bg-white dark:bg-[#121829] px-3 text-[10px] sm:text-[11px] font-medium uppercase tracking-wider text-slate-400 dark:text-slate-500">
          {dividerLabel}
        </span>
      </div>
    </>
  )
}
