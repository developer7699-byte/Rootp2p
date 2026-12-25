import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Camera, ChevronLeft, QrCode } from 'lucide-react'
import { BackButton } from '@/components/ui/BackButton'
import { ApiError } from '@/lib/api'
import { resolvePayee, type ResolvedPayee } from './pay-adapter'

/**
 * Scan (or paste) a shop's UPI QR and move to confirm (PRD §7.8).
 *
 * The paste path is primary, not a fallback: a desktop user has no camera,
 * and this is also how the tests drive the flow. The camera, via
 * `@zxing/browser`, is a convenience layered on top of the same
 * `handlePayload` the paste form calls.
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
  const [cameraActive, setCameraActive] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)

  const videoRef = useRef<HTMLVideoElement | null>(null)
  const controlsRef = useRef<{ stop: () => void } | null>(null)

  const stopCamera = () => {
    controlsRef.current?.stop()
    controlsRef.current = null
    setCameraActive(false)
  }

  useEffect(() => () => stopCamera(), [])

  async function handlePayload(raw: string) {
    const trimmed = raw.trim()
    if (!trimmed) return
    stopCamera()
    setResolving(true)
    setError(null)
    setBlocked(false)
    try {
      const resolved: ResolvedPayee = await resolvePayee(trimmed)
      navigate('/customer/pay/confirm', { state: { resolved } })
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

  async function startCamera() {
    setCameraError(null)
    try {
      const { BrowserQRCodeReader } = await import('@zxing/browser')
      const reader = new BrowserQRCodeReader()
      setCameraActive(true)
      const controls = await reader.decodeFromVideoDevice(
        undefined,
        videoRef.current ?? undefined,
        (result) => {
          if (result) {
            const text = result.getText()
            stopCamera()
            void handlePayload(text)
          }
        },
      )
      controlsRef.current = controls
    } catch {
      setCameraActive(false)
      setCameraError('Camera access is not available. Paste the QR text instead.')
    }
  }

  return (
    <div className="max-w-lg mx-auto w-full flex-1 flex flex-col gap-3.5 min-w-0">
      <div className="flex items-center gap-2.5 pb-2.5 border-b border-slate-100 dark:border-slate-800/80">
        <BackButton fallback="/customer/dashboard" />
        <div>
          <h1 className="text-base font-black text-slate-900 dark:text-white">Pay a shop</h1>
          <p className="text-[11px] text-slate-500">Scan or paste their UPI QR</p>
        </div>
      </div>

      <div className="rounded-[28px] bg-white dark:bg-[#111827] p-4 space-y-3 border border-slate-100 dark:border-slate-800/90 shadow-sm">
        <div className="relative w-full aspect-[4/3] rounded-2xl bg-[#0b101b] overflow-hidden border border-slate-800/90 flex items-center justify-center">
          <video ref={videoRef} className={cameraActive ? 'w-full h-full object-cover' : 'hidden'} playsInline muted />
          {!cameraActive && (
            <div className="text-center space-y-2 px-6 py-3">
              <Camera className="w-7 h-7 text-slate-500 mx-auto" />
              <p className="text-[11px] text-slate-400">Camera is off</p>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => (cameraActive ? stopCamera() : startCamera())}
          className="w-full py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <QrCode className="w-4 h-4" />
          <span>{cameraActive ? 'Stop camera' : 'Use camera'}</span>
        </button>
        {cameraError && (
          <p className="text-[11px] text-rose-600 dark:text-rose-400">{cameraError}</p>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          void handlePayload(payload)
        }}
        className="rounded-[28px] bg-white dark:bg-[#111827] p-4 space-y-2.5 border border-slate-100 dark:border-slate-800/90 shadow-sm"
      >
        <label htmlFor="qr-payload" className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
          Paste the QR text
        </label>
        <input
          id="qr-payload"
          type="text"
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
    </div>
  )
}
