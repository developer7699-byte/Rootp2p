import { api } from '@/lib/api'

/**
 * The gift-card sourcing desk (`/v1/merchant/giftcard/*`).
 *
 * These routes have existed since store slice 3 and no screen called them,
 * so the work they offer was invisible to every desk on the platform.
 *
 * Note what is absent: the customer. A desk buys a card and pastes a code;
 * the code reaches the buyer through the platform, so the desk never learns
 * who it is for.
 */
export type SourcingOffer = {
  id: string
  brandSlug: string
  productName: string
  faceValueInr: string
  packLabel: string
  /** What the desk is paid, and what it must bond to accept. */
  payoutUsdt: string
  secondsLeft: number
}

export type AcceptedJob = SourcingOffer & {
  bondUsdt: string
  acceptedAt: string
}

export async function fetchSourcingFeed(): Promise<SourcingOffer[]> {
  return api<SourcingOffer[]>('/merchant/giftcard/feed')
}

export async function fetchAcceptedJobs(): Promise<AcceptedJob[]> {
  return api<AcceptedJob[]>('/merchant/giftcard/accepted')
}

/**
 * Work this desk has finished with, either way.
 *
 * `accepted` returns ACCEPTED rows only, so a job disappeared the moment it
 * was delivered — a desk could see what it owed and never what it had done,
 * nor whether a bond on a delivered card had come back yet.
 */
export type FinishedJob = {
  id: string
  brandSlug: string
  productName: string
  faceValueInr: string
  packLabel: string
  payoutUsdt: string
  bondUsdt: string
  status: 'DELIVERED' | 'CANCELLED'
  acceptedAt: string | null
  deliveredAt: string | null
  /** Null while the complaint window is still open on a delivered card. */
  bondReleasedAt: string | null
  /** Which clock ran out, or that the desk gave it up. Null on a delivery. */
  cancelReason: string | null
}

export async function fetchSourcingHistory(): Promise<FinishedJob[]> {
  return api<FinishedJob[]>('/merchant/giftcard/history')
}

/** Money mutation: the engine requires an Idempotency-Key (400 without). */
export async function acceptSourcing(
  id: string,
  idempotencyKey: string,
): Promise<void> {
  await api<{ accepted: string }>(`/merchant/giftcard/${id}/accept`, {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
  })
}

export async function deliverSourcing(
  id: string,
  input: { code: string; pin?: string; expiresAt?: string },
  idempotencyKey: string,
): Promise<void> {
  await api<{ delivered: string }>(`/merchant/giftcard/${id}/deliver`, {
    method: 'POST',
    body: JSON.stringify(input),
    headers: { 'Idempotency-Key': idempotencyKey },
  })
}

/** Giving a job up early, rather than burning the customer's clock. */
export async function cancelSourcing(id: string): Promise<void> {
  await api<{ cancelled: string }>(`/merchant/giftcard/${id}/cancel`, {
    method: 'POST',
  })
}

/** mm:ss from a countdown the engine computed, so no clock drifts apart. */
export function countdown(seconds: number): string {
  const safe = Math.max(0, seconds)
  const m = Math.floor(safe / 60)
  const s = safe % 60
  return `${m}:${String(s).padStart(2, '0')}`
}
