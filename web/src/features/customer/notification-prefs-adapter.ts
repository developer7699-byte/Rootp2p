import { api } from '@/lib/api'

/**
 * Notification preferences (`/v1/notifications/preferences`).
 *
 * Only the email copy is refusable, and only for some categories. Two
 * channels the old screen offered switches for do not exist to be switched:
 *
 * - the in-app row is the durable record of what happened to the user's
 *   money, written inside the transaction that moved it, so nothing turns it
 *   off;
 * - push left v1 along with the PWA, so a push toggle controls nothing.
 *
 * Security alerts and dispute messages are not in `optOutable` and the engine
 * refuses to suppress them — a security alert a thief can switch off is not
 * a control.
 */
export type NotificationPreferences = {
  /** Categories whose email copy is suppressed. */
  emailOptOut: string[]
  /** Categories the engine will accept an opt-out for. */
  optOutable: string[]
}

export async function fetchNotificationPreferences(): Promise<NotificationPreferences> {
  return api<NotificationPreferences>('/notifications/preferences')
}

export async function saveNotificationPreferences(
  emailOptOut: string[],
): Promise<NotificationPreferences> {
  return api<NotificationPreferences>('/notifications/preferences', {
    method: 'PUT',
    body: JSON.stringify({ emailOptOut }),
  })
}

/** Plain labels for the categories, so the screen does not print enum names. */
export const EMAIL_CATEGORY_COPY: Record<
  string,
  { label: string; desc: string }
> = {
  SETTLEMENT: {
    label: 'Trade receipts',
    desc: 'An email copy when an order settles',
  },
  DEPOSIT: {
    label: 'Deposits',
    desc: 'An email copy when USDT arrives',
  },
  WITHDRAWAL: {
    label: 'Withdrawals',
    desc: 'An email copy when USDT leaves',
  },
  GIFT_CARD: {
    label: 'Gift cards',
    desc: 'An email copy of voucher orders',
  },
  RECHARGE: {
    label: 'Recharges and bills',
    desc: 'An email copy of recharge and bill receipts',
  },
}
