import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'

const THRESHOLD = 64
const MAX_PULL = 88

function scrollParent(start: HTMLElement | null): HTMLElement | null {
  const marked = start?.closest('[data-app-scroll]')
  if (marked instanceof HTMLElement) return marked
  let node = start?.parentElement ?? null
  while (node) {
    const overflowY = getComputedStyle(node).overflowY
    if (overflowY === 'auto' || overflowY === 'scroll') return node
    node = node.parentElement
  }
  return null
}

function atTop(scroller: HTMLElement | null): boolean {
  return !scroller || scroller.scrollTop <= 1
}

function resist(distance: number): number {
  return Math.min(MAX_PULL, Math.max(0, distance) * 0.45)
}

/** Pull down from the top of a list to refresh, including mouse-wheel overscroll. */
export function PullToRefresh({
  onRefresh,
  children,
}: {
  onRefresh: () => Promise<unknown>
  children: ReactNode
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const startY = useRef<number | null>(null)
  const pulling = useRef(false)
  const touchActive = useRef(false)
  const pointerHeld = useRef(false)
  const wheelPull = useRef(0)
  const wheelTimer = useRef<number | null>(null)
  const pullRef = useRef(0)
  const onRefreshRef = useRef(onRefresh)
  const [pull, setPull] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const refreshingRef = useRef(false)
  onRefreshRef.current = onRefresh

  function setPullBoth(next: number) {
    pullRef.current = next
    setPull(next)
  }

  async function runRefresh() {
    if (refreshingRef.current) return
    refreshingRef.current = true
    setRefreshing(true)
    setPullBoth(52)
    try {
      await onRefreshRef.current()
    } finally {
      refreshingRef.current = false
      setRefreshing(false)
      wheelPull.current = 0
      setPullBoth(0)
    }
  }

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const scroller = scrollParent(root)
    const target = scroller ?? root

    const begin = (clientY: number) => {
      if (refreshingRef.current || !atTop(scroller)) {
        startY.current = null
        pulling.current = false
        return
      }
      startY.current = clientY
      pulling.current = false
    }

    const move = (clientY: number, event: Event) => {
      if (startY.current === null || refreshingRef.current) return
      const delta = clientY - startY.current
      if (!atTop(scroller) || delta <= 0) {
        if (pulling.current) setPullBoth(0)
        pulling.current = false
        return
      }
      if (delta < 6 && !pulling.current) return
      pulling.current = true
      if (event.cancelable) event.preventDefault()
      setPullBoth(resist(delta))
    }

    const end = () => {
      const shouldRefresh = pulling.current && pullRef.current >= THRESHOLD
      startY.current = null
      pulling.current = false
      if (shouldRefresh) {
        void runRefresh()
        return
      }
      if (!refreshingRef.current) setPullBoth(0)
    }

    const onTouchStart = (event: TouchEvent) => {
      touchActive.current = true
      begin(event.touches[0]?.clientY ?? 0)
    }
    const onTouchMove = (event: TouchEvent) => {
      move(event.touches[0]?.clientY ?? 0, event)
    }
    const onTouchEnd = () => {
      end()
      touchActive.current = false
    }

    const onPointerDown = (event: PointerEvent) => {
      if (touchActive.current || event.pointerType === 'touch') return
      if (event.button !== 0) return
      pointerHeld.current = true
      begin(event.clientY)
    }
    const onPointerMove = (event: PointerEvent) => {
      if (touchActive.current || event.pointerType === 'touch') return
      if (!pointerHeld.current || startY.current === null) return
      move(event.clientY, event)
    }
    const onPointerUp = () => {
      if (touchActive.current) return
      if (!pointerHeld.current) return
      pointerHeld.current = false
      end()
    }

    const onWheel = (event: WheelEvent) => {
      if (refreshingRef.current || !atTop(scroller)) return
      // At the top, a swipe/scroll that tries to go further up is the refresh gesture.
      if (event.deltaY >= 0) {
        if (wheelPull.current > 0 && !refreshingRef.current) {
          wheelPull.current = 0
          setPullBoth(0)
        }
        return
      }
      if (event.cancelable) event.preventDefault()
      wheelPull.current += -event.deltaY
      const next = resist(wheelPull.current)
      setPullBoth(next)
      if (wheelTimer.current !== null) window.clearTimeout(wheelTimer.current)
      wheelTimer.current = window.setTimeout(() => {
        wheelTimer.current = null
        if (pullRef.current >= THRESHOLD) {
          void runRefresh()
          return
        }
        wheelPull.current = 0
        if (!refreshingRef.current) setPullBoth(0)
      }, 80)
    }

    target.addEventListener('touchstart', onTouchStart, { passive: true })
    target.addEventListener('touchmove', onTouchMove, { passive: false })
    target.addEventListener('touchend', onTouchEnd)
    target.addEventListener('touchcancel', onTouchEnd)
    target.addEventListener('pointerdown', onPointerDown)
    target.addEventListener('pointermove', onPointerMove, { passive: false })
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)
    target.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      target.removeEventListener('touchstart', onTouchStart)
      target.removeEventListener('touchmove', onTouchMove)
      target.removeEventListener('touchend', onTouchEnd)
      target.removeEventListener('touchcancel', onTouchEnd)
      target.removeEventListener('pointerdown', onPointerDown)
      target.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
      target.removeEventListener('wheel', onWheel)
      if (wheelTimer.current !== null) window.clearTimeout(wheelTimer.current)
    }
  }, [])

  const progress = Math.min(1, pull / THRESHOLD)
  const showIndicator = refreshing || pull > 4

  return (
    <div ref={rootRef} className="relative">
      <div
        className="pointer-events-none sticky top-0 z-20 flex justify-center overflow-hidden"
        style={{ height: showIndicator ? Math.max(pull, refreshing ? 44 : 28) : 0 }}
        aria-hidden={!showIndicator}
      >
        <span
          className={cn(
            'mt-1 flex h-8 w-8 items-center justify-center rounded-full bg-white shadow-md ring-1 ring-slate-200 dark:bg-[#111827] dark:ring-slate-700',
            showIndicator ? 'opacity-100' : 'opacity-0',
          )}
        >
          <Loader2
            className={cn(
              'h-4 w-4 text-amber-600 dark:text-[#ffd166]',
              refreshing && 'animate-spin',
            )}
            style={refreshing ? undefined : { transform: `rotate(${progress * 280}deg)` }}
          />
        </span>
      </div>

      <div
        className={cn((refreshing || pull === 0) && 'transition-transform duration-200 ease-out')}
        style={{ transform: pull === 0 ? undefined : `translateY(${Math.min(pull, 36)}px)` }}
      >
        {children}
      </div>
    </div>
  )
}
