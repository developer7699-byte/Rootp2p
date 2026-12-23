import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

interface AdminModalProps {
  open: boolean
  onClose: () => void
  title: string
  subtitle?: string
  icon?: ReactNode
  iconClassName?: string
  maxWidth?: 'sm' | 'md' | 'lg'
  children: ReactNode
}

/**
 * Accessible admin modal dialog (Escape-to-close, backdrop click, focus restore,
 * and nx-* Light/Dark theming).
 */
export function AdminModal({
  open,
  onClose,
  title,
  subtitle,
  icon,
  iconClassName,
  maxWidth = 'md',
  children,
}: AdminModalProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  /**
   * The handler, reachable from an effect that must not depend on it. A
   * caller writes `onClose={() => setTarget(null)}` — a new function on every
   * render — and with that in the dependency list the effect below re-ran on
   * each one, pulling focus out of whatever field the operator was typing in
   * and dropping every character after the first.
   */
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!open) return
    previousFocusRef.current = document.activeElement as HTMLElement | null
    panelRef.current?.focus()

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onCloseRef.current()
        return
      }
      if (e.key === 'Tab' && panelRef.current) {
        const focusable = panelRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        )
        if (focusable.length === 0) {
          e.preventDefault()
          return
        }
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        if (e.shiftKey) {
          if (document.activeElement === first || document.activeElement === panelRef.current) {
            e.preventDefault()
            last.focus()
          }
        } else if (document.activeElement === last) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      previousFocusRef.current?.focus?.()
    }
    // Opening is what moves focus — never a re-render of the screen behind.
  }, [open])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/75 p-0 backdrop-blur-sm animate-in fade-in duration-200 sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={cn(
          'w-full bg-nx-card text-nx-text rounded-t-3xl border border-nx-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl space-y-4 max-h-[92dvh] overflow-y-auto focus:outline-none sm:rounded-3xl sm:p-6 sm:pb-6 sm:max-h-[90vh]',
          maxWidth === 'sm' ? 'sm:max-w-sm' : maxWidth === 'lg' ? 'sm:max-w-lg' : 'sm:max-w-md',
        )}
      >
        <div className="mx-auto mb-1 h-1 w-10 rounded-full bg-nx-border sm:hidden" aria-hidden />
        <div className="flex items-center justify-between pb-3 border-b border-nx-border gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {icon && (
              <div
                className={cn(
                  'w-9 h-9 rounded-xl flex items-center justify-center shrink-0',
                  iconClassName ?? 'bg-nx-accent/15 text-nx-accent',
                )}
              >
                {icon}
              </div>
            )}
            <div className="min-w-0">
              <h3 className="font-extrabold text-sm text-nx-text truncate">{title}</h3>
              {subtitle && <p className="text-xs text-nx-muted truncate">{subtitle}</p>}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="min-h-10 min-w-10 inline-flex items-center justify-center rounded-full text-nx-muted hover:text-nx-text hover:bg-nx-surface transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {children}
      </div>
    </div>
  )
}
