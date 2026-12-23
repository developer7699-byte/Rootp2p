import { useState } from 'react'
import { Bell, CheckCheck, ShieldAlert, ArrowLeftRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useNotifications } from '@/lib/notifications'
import { ToastNotification } from '@/components/ui/ToastNotification'
import { AdminFilterTabs, AdminPageHeader } from './AdminUi'

export function AdminNotices() {
  const { notifications, unreadCount, markAllAsRead, markAsRead } = useNotifications()
  const [filter, setFilter] = useState<'ALL' | 'ORDERS' | 'SYSTEM'>('ALL')
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  const filtered = notifications.filter((n) => filter === 'ALL' || n.type === filter)

  const handleMarkAll = () => {
    markAllAsRead()
    setToastMessage('All operator notifications marked as read.')
    setTimeout(() => setToastMessage(null), 3000)
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      {toastMessage && <ToastNotification message={toastMessage} onClose={() => setToastMessage(null)} />}

      <AdminPageHeader
        icon={<Bell className="w-5 h-5" />}
        tone="accent"
        title="Operator Notifications & Live Alerts"
        subtitle="Live account security & operational alerts for the signed-in operator."
        right={
          <button
            type="button"
            onClick={handleMarkAll}
            disabled={unreadCount === 0}
            className={cn(
              'w-full sm:w-auto min-h-11 inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold border transition-all cursor-pointer',
              unreadCount > 0
                ? 'bg-nx-accent text-white border-transparent hover:opacity-90'
                : 'bg-nx-surface text-nx-muted border-nx-border opacity-60 cursor-default',
            )}
          >
            <CheckCheck className="w-4 h-4" />
            <span>{unreadCount > 0 ? `Mark ${unreadCount} Read` : 'All Caught Up'}</span>
          </button>
        }
      />

      <div className="min-w-0 overflow-hidden">
        <AdminFilterTabs
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'ALL', label: 'All Alerts', count: notifications.length },
            { value: 'ORDERS', label: 'ORDERS', count: notifications.filter((n) => n.type === 'ORDERS').length },
            { value: 'SYSTEM', label: 'SYSTEM', count: notifications.filter((n) => n.type === 'SYSTEM').length },
          ]}
        />
      </div>

      <div className="rounded-2xl bg-nx-card border border-nx-border shadow-sm overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center text-nx-muted">
            <Bell className="w-8 h-8 mx-auto mb-2 opacity-40" />
            <p className="text-xs font-semibold">No notifications in this view.</p>
          </div>
        ) : (
          <div className="divide-y divide-nx-border">
            {filtered.map((n) => (
              <div
                key={n.id}
                onClick={() => {
                  if (n.unread) markAsRead(n.id)
                }}
                className={cn(
                  'p-3.5 sm:p-5 transition-colors flex items-start justify-between gap-3 cursor-pointer',
                  n.unread ? 'bg-nx-accent/5 hover:bg-nx-accent/10' : 'hover:bg-nx-surface/40',
                )}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-nx-surface border border-nx-border flex items-center justify-center shrink-0 text-nx-accent">
                    {n.type === 'SYSTEM' ? <ShieldAlert className="w-4 h-4" /> : <ArrowLeftRight className="w-4 h-4" />}
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold text-nx-text">{n.title}</span>
                      {n.unread && (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-black bg-nx-accent text-white">
                          NEW
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-nx-muted leading-relaxed">{n.body}</p>
                  </div>
                </div>
                <span className="text-[11px] font-mono text-nx-muted shrink-0">{n.time}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
