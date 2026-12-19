import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { api } from '@/lib/api'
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
 */

const GSI_SRC = 'https://accounts.google.com/gsi/client'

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
  const [ready, setReady] = useState(false)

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
      try {
        const config = await api<{ configured: boolean; clientId: string }>(
          '/auth/google/config',
        )
        if (cancelled || !config.configured) return

        const gsi = await loadGsi()
        if (cancelled || !slot.current) return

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
        setReady(true)
      } catch {
        // An unreachable API or a blocked Google script leaves the email form,
        // which works on its own. Nothing to say here.
      }
    })()

    return () => {
      cancelled = true
    }
  }, [navigate])

  return (
    <>
      <div className="flex w-full justify-center">
        <div
          ref={slot}
          style={{ colorScheme: 'light' }}
          className="flex w-full max-w-[400px] items-center justify-center overflow-hidden rounded-full [&>div]:!w-full [&_iframe]:!block"
        />
      </div>
      {ready && (
        <div className="relative my-5 flex items-center justify-center">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-slate-200 dark:border-slate-800" />
          </div>
          <span className="relative bg-white dark:bg-[#121829] px-3 text-[10px] sm:text-[11px] font-medium uppercase tracking-wider text-slate-400 dark:text-slate-500">
            {dividerLabel}
          </span>
        </div>
      )}
    </>
  )
}
