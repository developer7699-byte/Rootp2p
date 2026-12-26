import { useState } from 'react'
import { CheckCircle2, Gift, Send, X } from 'lucide-react'
import { useAuth } from '@/lib/auth'
import { submitGiftCardApiInquiry } from '../gift-card-api-adapter'

const TELEGRAM_URL = 'https://t.me/Rootp2pofficial'

export function GiftCardApiModal({
  isOpen,
  onClose,
}: {
  isOpen: boolean
  onClose: () => void
}) {
  const { user } = useAuth()
  const [name, setName] = useState(user?.displayName?.trim() || '')
  const [email, setEmail] = useState(user?.email?.trim() || '')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState<{ telegramDelivered: boolean } | null>(null)

  if (!isOpen) return null

  const submit = async () => {
    const nextName = name.trim()
    const nextEmail = email.trim()
    const nextMessage = message.trim()
    if (nextName.length < 2) {
      setError('Enter your name.')
      return
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
      setError('Enter a valid email address.')
      return
    }
    if (nextMessage.length < 10) {
      setError('Write your query in at least 10 characters.')
      return
    }

    setBusy(true)
    setError('')
    try {
      const result = await submitGiftCardApiInquiry({
        name: nextName,
        email: nextEmail,
        message: nextMessage,
      })
      setSent({ telegramDelivered: result.telegramDelivered })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send your query.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/65 backdrop-blur-sm animate-in fade-in duration-200">
      <div
        className="w-full max-w-[360px] bg-white dark:bg-[#111827] rounded-[28px] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[85%]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-amber-500/10 text-amber-600 dark:text-[#f7a83b] flex items-center justify-center font-bold">
              <Gift className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                Gift Card API
              </h3>
              <p className="text-[11px] text-slate-500">Send a business query</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto space-y-3 text-xs">
          {sent ? (
            <div className="space-y-3">
              <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-center space-y-2">
                <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
                <p className="text-sm font-black text-slate-900 dark:text-white">
                  Query sent
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                  {sent.telegramDelivered
                    ? 'Your query reached the admin email and the RootP2P Telegram channel.'
                    : 'Your query was emailed to the admin. Telegram delivery is not available yet.'}
                </p>
              </div>
              {!sent.telegramDelivered && (
                <a
                  href={TELEGRAM_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full py-2.5 rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-700 dark:text-sky-300 text-xs font-bold flex items-center justify-center"
                >
                  Open Telegram @Rootp2pofficial
                </a>
              )}
              <button
                type="button"
                onClick={onClose}
                className="w-full py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-xs font-bold"
              >
                Done
              </button>
            </div>
          ) : (
            <form
              className="space-y-2.5"
              onSubmit={(e) => {
                e.preventDefault()
                void submit()
              }}
            >
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Your query goes to the admin email and Telegram.
              </p>

              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  Customer name
                </span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={80}
                  autoComplete="name"
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-white"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  Customer email
                </span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  maxLength={254}
                  autoComplete="email"
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-white"
                />
                <span className="text-[10px] text-slate-400">
                  From your login. You can change it.
                </span>
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  Your query
                </span>
                <textarea
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  maxLength={2000}
                  rows={3}
                  placeholder="Write the Gift Card API query you want the admin to see."
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white resize-none"
                />
              </label>

              {error && (
                <p className="text-[11px] font-semibold text-rose-500">{error}</p>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 rounded-xl bg-[#f7a83b] hover:bg-amber-500 disabled:opacity-50 text-slate-950 text-xs font-black flex items-center justify-center gap-2"
              >
                <Send className="w-3.5 h-3.5" />
                {busy ? 'Sending…' : 'Send query'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
