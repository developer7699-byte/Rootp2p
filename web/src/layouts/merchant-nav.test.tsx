import { expect, it } from 'vitest'
import type { SessionUser } from '@/lib/auth'
import { merchantLinks, merchantLinksFor } from './DeskLayout'

/**
 * A gift card order that neither our stock nor Rooter can serve is
 * broadcast to approved desks (`/merchant/gift-card-desk`), but nothing in
 * the merchant nav linked to it — no desk could reach it by clicking. The
 * link must show only for a desk an admin has granted GIFT_CARD_SOURCE.
 */
const merchant: SessionUser = {
  id: 'merchant-1',
  email: 'desk@example.com',
  displayName: 'Desk',
  roles: ['MERCHANT'],
  status: 'ACTIVE',
}

it('shows the gift card desk to a desk that holds the capability', () => {
  const links = merchantLinksFor({ ...merchant, capabilities: ['GIFT_CARD_SOURCE'] })
  expect(links).toContainEqual(['/merchant/gift-card-desk', 'Gift card desk'])
})

it('hides it from a merchant without the capability', () => {
  expect(merchantLinksFor({ ...merchant, capabilities: [] })).not.toContainEqual([
    '/merchant/gift-card-desk',
    'Gift card desk',
  ])
})

it('hides it when the session has no capabilities at all', () => {
  expect(merchantLinksFor(null)).toHaveLength(merchantLinks.length)
})
