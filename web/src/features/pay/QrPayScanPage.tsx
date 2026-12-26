import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft, Keyboard, X } from 'lucide-react'
import { BackButton } from '@/components/ui/BackButton'
import { ApiError } from '@/lib/api'
import { resolvePayee, type ResolvedPayee } from './pay-adapter'

/**
 * Scan a shop's UPI QR and move to confirm (PRD §7.8).
 *
 * Scan is the primary flow (round `qr-scan-primary-2026-12-26`): the page
 * IS the scanner, so the camera starts on open rather than behind a button,
 * and the paste field lives in a sheet behind the header's keyboard icon —
 * the way a UPI app hides "enter UPI ID". `getUserMedia` needs a secure
 * context, so the camera starts on localhost and over HTTPS and fails on a
 * LAN IP; that failure is not an edge case but the whole desktop
 * experience, which is why it renders its own way into the same sheet.
 *
 * Whatever is scanned or pasted travels on to confirm untouched. It is the
 * shop's own QR, and the merchant who pays it is shown those exact bytes
 * rather than a code rebuilt from the VPA.
 *
 * A verifier outage is rendered and nothing else — no "continue anyway",
 * no cached name to fall back to. The only way forward is to try again once
 * the verifier is back.
 */
export function QrPayScanPage() {
  const navigate = useNavigate()
  const [payload, setPayload] = useState('')
  const [resolving, setResolving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [blocked, setBlocked] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)

  const videoRef = useRef<HTMLVideoElement | null>(null)
  const controlsRef = useRef<{ stop: () => void } | null>(null)
  // Set once the page is on its way out, so a reader that resolves after
  // unmount is stopped instead of holding the camera open.
  const goneRef = useRef(false)

  const stopCamera = () => {
    controlsRef.current?.stop()
    controlsRef.current = null
  }

  async function handlePayload(raw: string) {
    const trimmed = raw.trim()
    if (!trimmed) return
    stopCamera()
    setResolving(true)
    setError(null)
    setBlocked(false)
    try {
      const resolved: ResolvedPayee = await resolvePayee(trimmed)
      // `payload` rides along: the confirm screen hands it to the server so
      // the merchant can be shown this same QR.
      navigate('/customer/pay/confirm', { state: { resolved, payload: trimmed } })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'That could not be read.'
      setError(message)
      // The verifier being unavailable is refused on purpose (PRD §7.2): no
      // retry-around, no cached name. 503 is the only status that means this.
      if (err instanceof ApiError && err.status === 503) setBlocked(true)
    } finally {
      setResolving(false)
    }
  }

  // The camera is the page. Started once on mount, stopped on the way out.
  useEffect(() => {
    async function start() {
      try {
        const { BrowserQRCodeReader } = await import('@zxing/browser')
        const reader = new BrowserQRCodeReader()
        const controls = await reader.decodeFromVideoDevice(
          undefined,
          videoRef.current ?? undefined,
          (result) => {
            if (result) void handlePayload(result.getText())
          },
        )
        if (goneRef.current) controls.stop()
        else controlsRef.current = controls
      } catch {
        setCameraError('Camera access is not available. Type the UPI ID instead.')
      }
    }

    void start()
    return () => {
      goneRef.current = true
      stopCamera()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="max-w-lg mx-auto w-full flex-1 flex flex-col gap-3.5 min-w-0">
      <div className="flex items-center gap-2.5 pb-2.5 border-b border-slate-100 dark:border-slate-800/80">
        <BackButton fallback="/customer/dashboard" />
        <div>
          <h1 className="text-base font-black text-slate-900 dark:text-white">Pay a shop</h1>
          <p className="text-[11px] text-slate-500">Point the camera at their QR</p>
        </div>
        <button
          type="button"
          aria-label="Enter UPI ID manually"
          onClick={() => setSheetOpen(true)}
          className="ml-auto w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer"
        >
          <Keyboard className="w-4 h-4" />
        </button>
      </div>

      {/* The viewfinder, full-bleed, with the box a UPI scanner frames the
          code in. `object-cover` so the preview is never letterboxed. */}
      <div className="relative w-full flex-1 min-h-[22rem] rounded-[28px] bg-[#0b101b] overflow-hidden border border-slate-800/90">
        <video ref={videoRef} className="absolute inset-0 w-full h-full object-cover" playsInline muted />
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="relative w-56 h-56 sm:w-64 sm:h-64">
            <span className="absolute -top-px -left-px w-10 h-10 border-t-4 border-l-4 border-[#f7a83b] rounded-tl-2xl" />
            <span className="absolute -top-px -right-px w-10 h-10 border-t-4 border-r-4 border-[#f7a83b] rounded-tr-2xl" />
            <span className="absolute -bottom-px -left-px w-10 h-10 border-b-4 border-l-4 border-[#f7a83b] rounded-bl-2xl" />
            <span className="absolute -bottom-px -right-px w-10 h-10 border-b-4 border-r-4 border-[#f7a83b] rounded-br-2xl" />
          </div>
        </div>
        <p className="absolute bottom-4 inset-x-0 text-center text-[11px] text-slate-300/90 font-semibold">
          {resolving ? 'Checking...' : 'Hold the QR inside the box'}
        </p>
      </div>

      {cameraError && (
        <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2.5">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">{cameraError}</p>
          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            className="w-full py-2.5 rounded-xl bg-slate-900 dark:bg-slate-700 text-white font-bold text-xs cursor-pointer"
          >
            Enter UPI ID instead
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200/70 dark:border-rose-900/50 text-rose-700 dark:text-rose-300 text-xs font-semibold"
        >
          {error}
          {blocked && (
            <p className="mt-1 text-[11px] font-normal text-rose-600/90 dark:text-rose-400/80">
              Try again in a little while.
            </p>
          )}
        </div>
      )}

      {sheetOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void handlePayload(payload)
            }}
            className="w-full max-w-lg rounded-t-[28px] bg-white dark:bg-[#111827] p-4 space-y-2.5 border-t border-slate-100 dark:border-slate-800/90"
          >
            <div className="flex items-center justify-between">
              <label htmlFor="qr-payload" className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                Paste the QR text
              </label>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setSheetOpen(false)}
                className="w-7 h-7 rounded-lg text-slate-400 hover:text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              id="qr-payload"
              type="text"
              autoFocus
              value={payload}
              onChange={(e) => setPayload(e.target.value)}
              placeholder="upi://pay?pa=shop@okaxis&pn=Chai%20Point"
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-white"
            />
            <button
              type="submit"
              disabled={!payload.trim() || resolving}
              className="w-full py-3 rounded-2xl bg-[#f7a83b] hover:bg-[#f59e26] disabled:opacity-50 text-slate-950 font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4 rotate-180" />
              <span>{resolving ? 'Checking...' : 'Continue'}</span>
            </button>
          </form>
        </div>
      )}
    </div>
  )
}
