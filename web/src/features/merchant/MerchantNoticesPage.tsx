import { useState } from 'react'
import { CheckCheck } from 'lucide-react'
import { BackButton } from '@/components/ui/BackButton'
import { cn } from '@/lib/utils'
import { useNotifications } from '@/lib/notifications'
import { t } from '@/lib/copy'
import { ToastNotification } from '@/components/ui/ToastNotification'

/**
 * The merchant's alerts, on the notification centre (PRD §10, M6).
 *
 * The same durable rows the bell reads: each one was written inside the
 * transaction that moved the money, so there is nothing here to reconcile
 * and no local copy to keep. The seeded notices — including a commission
 * credit nothing pays — are gone, and so is the per-notice deep link: the
 * engine's rows carry no destination, and inventing one would mean guessing
 * which order a message was about.
 */
export function MerchantNotices() {
  const {
    notifications,
    markAllAsRead,
    markAsRead,
    unreadCount: unreadNoticesCount,
  } = useNotifications()
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  const showToast = (msg: string) => {
    setToastMessage(msg)
    setTimeout(() => setToastMessage(null), 3000)
  }

  const handleMarkAllRead = () => {
    markAllAsRead()
    showToast(t('merchantAlerts.toastMarked'))
  }

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-4 relative">
      {/* Toast Notification */}
      <ToastNotification message={toastMessage} onClose={() => setToastMessage(null)} />

      {/* Top Header */}
      <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <BackButton fallback="/merchant/dashboard" />
          <div>
            <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
              {t('merchantAlerts.title')}
            </h1>
            <p className="text-[11px] text-slate-500">{t('merchantAlerts.subtitle')}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleMarkAllRead}
          disabled={unreadNoticesCount === 0}
          className={cn(
            'text-xs font-bold flex items-center gap-1 transition-all',
            unreadNoticesCount > 0
              ? 'text-amber-700 dark:text-[#f7a83b] hover:underline cursor-pointer'
              : 'text-slate-400 dark:text-slate-500 cursor-default opacity-80'
          )}
        >
          <CheckCheck className="w-3.5 h-3.5" />
          <span>{unreadNoticesCount > 0 ? t('merchantAlerts.markAllRead') : t('merchantAlerts.allRead')}</span>
        </button>
      </div>

      {/* Notices List */}
      <div className="space-y-2.5">
        {notifications.map((n) => (
          <div
            key={n.id}
            onClick={() => n.unread && markAsRead(n.id)}
            className={cn(
              'p-4 rounded-3xl border transition-all space-y-2 shadow-2xs',
              n.unread
                ? 'bg-white dark:bg-[#111827] border-[#f7a83b]/55 shadow-xs cursor-pointer'
                : 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-100 dark:border-slate-800/80 opacity-75'
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                {n.unread && (
                  <span className="w-2 h-2 rounded-full bg-[#f7a83b] shrink-0 animate-pulse" />
                )}
                <h3 className={cn(
                  'text-xs font-black',
                  n.unread ? 'text-slate-900 dark:text-white' : 'text-slate-700 dark:text-slate-300'
                )}>
                  {n.title}
                </h3>
              </div>
              <span className="text-[10px] text-slate-400 font-mono shrink-0">{n.time}</span>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{n.body}</p>
          </div>
        ))}
      </div>
    </div>
  )
}
