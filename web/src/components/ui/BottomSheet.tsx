import { useEffect, useRef, type ReactNode } from 'react'
import { AnimatePresence, motion, useDragControls } from 'framer-motion'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

interface BottomSheetProps {
  open: boolean
  onClose: () => void
  title: string
  subtitle?: string
  headerRight?: ReactNode
  footer?: ReactNode
  children: ReactNode
  /** Disable backdrop click, swipe-down, and Escape closing (e.g. while a transaction is in flight). */
  dismissible?: boolean
  /** Optional header close button (hidden by default; users dismiss by swiping down or tapping outside). */
  showCloseButton?: boolean
  /** Accessible dialog label; defaults to `title`. */
  ariaLabel?: string
  className?: string
  bodyClassName?: string
}

/**
 * Animated bottom-to-top drawer / bottom sheet.
 * Always anchors to the bottom edge (including inside the desktop mobile
 * simulator frame, where viewport width exceeds `sm:`).
 * Swipe/drag down from the handle or header to dismiss.
 */
export function BottomSheet({
  open,
  onClose,
  title,
  subtitle,
  headerRight,
  footer,
  children,
  dismissible = true,
  showCloseButton = false,
  ariaLabel,
  className,
  bodyClassName,
}: BottomSheetProps) {
  const sheetRef = useRef<HTMLDivElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const dragControls = useDragControls()

  useEffect(() => {
    if (!open) return
    previousFocusRef.current = document.activeElement as HTMLElement | null

    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    // Move focus into the dialog container on open.
    sheetRef.current?.focus()

    return () => {
      document.body.style.overflow = prevOverflow
      previousFocusRef.current?.focus?.()
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dismissible) {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, dismissible, onClose])

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="bottom-sheet-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, pointerEvents: 'none', transition: { duration: 0.18 } }}
          transition={{ duration: 0.22, ease: 'easeOut' }}
          onClick={(e) => {
            if (dismissible && e.target === e.currentTarget) onClose()
          }}
          className="fixed inset-0 z-50 flex items-end justify-center p-0 bg-slate-950/70 backdrop-blur-sm"
        >
          <motion.div
            key="bottom-sheet-panel"
            ref={sheetRef}
            role="dialog"
            aria-modal="true"
            aria-label={ariaLabel ?? title}
            tabIndex={-1}
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%', transition: { duration: 0.2, ease: [0.4, 0, 1, 1] } }}
            transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
            drag={dismissible ? 'y' : false}
            dragControls={dragControls}
            dragListener={false}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.9 }}
            onDragEnd={(_, info) => {
              if (dismissible && (info.offset.y > 90 || info.velocity.y > 500)) {
                onClose()
              }
            }}
            className={cn(
              'w-full max-w-lg bg-white dark:bg-[#111827] text-slate-900 dark:text-white rounded-t-[30px] border-t border-slate-200/80 dark:border-slate-800 shadow-[0_-16px_48px_rgba(0,0,0,0.45)] overflow-hidden flex flex-col max-h-[88%] outline-none',
              className,
            )}
          >
            {/* Swipe-down drag zone: handle notch + header */}
            <div
              onPointerDown={(e) => {
                if (dismissible) dragControls.start(e)
              }}
              className={cn(
                'shrink-0 select-none touch-none border-b border-slate-100 dark:border-slate-800',
                dismissible && 'cursor-grab active:cursor-grabbing',
              )}
            >
              {/* Drag handle notch */}
              <div className="pt-3 pb-1 flex justify-center">
                <div
                  aria-hidden="true"
                  className="w-12 h-1.5 rounded-full bg-slate-300 dark:bg-slate-600"
                />
              </div>

              {/* Sheet Header */}
              <div className="px-4 sm:px-5 pt-2 pb-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-sm sm:text-base font-black text-slate-900 dark:text-white tracking-tight truncate">
                    {title}
                  </h2>
                  {subtitle && (
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                      {subtitle}
                    </p>
                  )}
                </div>

                {(headerRight || showCloseButton) && (
                  <div className="flex items-center gap-2 shrink-0">
                    {headerRight}
                    {showCloseButton && (
                      <button
                        type="button"
                        onClick={onClose}
                        disabled={!dismissible}
                        aria-label="Close"
                        className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Scrollable Body */}
            <div
              className={cn(
                'flex-1 overflow-y-auto overscroll-contain px-4 sm:px-5 py-4 space-y-4 min-h-0',
                bodyClassName,
              )}
            >
              {children}
            </div>

            {/* Sticky Footer */}
            {footer && (
              <div className="shrink-0 px-4 sm:px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] bg-white/95 dark:bg-[#111827]/95 backdrop-blur-md border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                {footer}
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
