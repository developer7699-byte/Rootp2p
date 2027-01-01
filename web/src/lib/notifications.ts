import { useCallback } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './api'

export interface AppNotification {
  id: string
  title: string
  body: string
  time: string
  type: 'ORDERS' | 'SYSTEM'
  rawType: string
  unread: boolean
  actionTo?: string
  actionLabel?: string
}

interface ServerNotification {
  id: string
  type: string
  title: string
  body: string
  readAt: string | null
  createdAt: string
}

interface NotificationsResponse {
  rows: ServerNotification[]
  unreadCount: number
}

/**
 * The notification centre, on the engine (PRD §10).
 *
 * The rows are written inside the transaction that moved the money, so this
 * is a plain read of a durable record — there is nothing to reconcile and no
 * local copy to keep. The old seeded array is gone, including the gift-card
 * row, which advertised a feature PRD §3 excludes from v1.
 *
 * It polls, like every other live screen here. A bell is not a countdown, so
 * the interval is slower than the order screens on purpose.
 */
const POLL_MS = 20_000

/** The engine's vocabulary, mapped onto the two groups the UI renders. */
function group(type: string): AppNotification['type'] {
  return type === 'SETTLEMENT' ||
    type === 'DEPOSIT' ||
    type === 'DISPUTE' ||
    type === 'GIFT_CARD' ||
    type === 'RECHARGE' ||
    type === 'WITHDRAWAL' ||
    type === 'RATE_ALERT'
    ? 'ORDERS'
    : 'SYSTEM'
}

const MIN_AMOUNT_DECIMALS = 2
const MAX_AMOUNT_DECIMALS = 6

function formatMoneyDisplay(raw: string): string {
  const match = raw.match(/^(-?\d+)\.(\d+)$/)
  if (!match) return raw
  const [, whole, frac] = match
  const trimmed = frac.slice(0, MAX_AMOUNT_DECIMALS).replace(/0+$/, '')
  const finalFrac =
    trimmed.length >= MIN_AMOUNT_DECIMALS
      ? trimmed
      : trimmed.padEnd(MIN_AMOUNT_DECIMALS, '0')
  return finalFrac.length > 0 ? `${whole}.${finalFrac}` : whole
}

function formatNotificationAmounts(text: string): string {
  return text.replace(/(?<!\w)(-?\d+\.\d{3,})(?!\w)/g, formatMoneyDisplay)
}

function formatNotificationBody(body: string): string {
  return formatNotificationAmounts(
    body.replace(
      /\s*View it at \/v1\/store\/orders\/[a-zA-Z0-9-]+\/code\.?/gi,
      ' Open My Vouchers to reveal and redeem your code.',
    ),
  ).trim()
}

function ago(iso: string): string {
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (seconds < 60) return 'just now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

function toAppNotification(row: ServerNotification): AppNotification {
  const isReadyVoucher =
    row.type === 'GIFT_CARD' &&
    (/ready/i.test(row.title) || /\/v1\/store\/orders\//i.test(row.body))

  return {
    id: row.id,
    title: formatNotificationAmounts(row.title),
    body: formatNotificationBody(row.body),
    time: ago(row.createdAt),
    type: group(row.type),
    rawType: row.type,
    unread: row.readAt === null,
    ...(isReadyVoucher
      ? {
          actionTo: /game|uid|top-?up/i.test(`${row.title} ${row.body}`)
            ? '/customer/game-topup/orders'
            : '/customer/gift-cards/orders',
          actionLabel: /game|uid|top-?up/i.test(`${row.title} ${row.body}`) ? 'View game order' : 'Reveal Voucher',
        }
      : {}),
  }
}

export function useNotifications() {
  const client = useQueryClient()

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api<NotificationsResponse>('/notifications'),
    refetchInterval: POLL_MS,
  })

  const invalidate = useCallback(() => {
    void client.invalidateQueries({ queryKey: ['notifications'] })
  }, [client])

  const readOne = useMutation({
    mutationFn: (id: string) =>
      api(`/notifications/${id}/read`, { method: 'POST' }),
    onSuccess: invalidate,
  })

  const readAll = useMutation({
    mutationFn: () => api('/notifications/read-all', { method: 'POST' }),
    onSuccess: invalidate,
  })

  const markAsRead = useCallback(
    (id: string) => readOne.mutate(id),
    [readOne],
  )
  /**
   * Resolves to whether the engine actually took it. It used to be
   * fire-and-forget, so a screen could congratulate the merchant on
   * clearing a bell the server never heard about. The promise never
   * rejects — `onClick={markAllAsRead}` is a legitimate call site and must
   * not become an unhandled rejection.
   */
  const markAllAsRead = useCallback(
    () => readAll.mutateAsync().then(() => true, () => false),
    [readAll],
  )

  return {
    notifications: (data?.rows ?? []).map(toAppNotification),
    unreadCount: data?.unreadCount ?? 0,
    isLoading,
    isError,
    refetch,
    markAllAsRead,
    markAsRead,
    /**
     * Kept so the centre's existing control still compiles. The server has
     * no un-read: a notification that has been seen has been seen, and
     * inventing a local toggle would put a state the engine does not hold
     * back on the screen.
     */
    toggleRead: markAsRead,
  }
}
