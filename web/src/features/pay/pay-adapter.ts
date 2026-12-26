import { api, ApiError } from '@/lib/api'

/**
 * UPI QR Pay — the browser half of `api/src/pay/` (PRD §7.8).
 *
 * Underneath, a QR pay is an ordinary P2P sell order. Nothing in this file,
 * nor in any screen built on it, may say so: no customer-facing string here
 * may contain "sell", "order book", "escrow", "merchant", "locked" or
 * "trade". A customer sees "Paying Chai Point · ₹500", never a trade.
 *
 * Every money figure is a string the server computed, printed as it
 * arrived — a JavaScript `number` never holds money.
 */

/**
 * What the customer sees before they type an amount and confirm. Mirrors
 * the engine's `ResolvedPayee` (`api/src/pay/pay.service.ts`).
 */
export type ResolvedPayee = {
  vpa: string
  /** The QR sticker's own claim. Advisory only — a sticker can say anything. */
  payeeName: string | null
  /** The bank's own answer. This, not `payeeName`, is what the customer reads. */
  verifiedName: string
  /** A fixed amount the QR carried, when it had one. Never pre-filled (PRD §7.2 step 3). */
  amountInr: string | null
}

/** `POST /v1/pay/payee` — resolve a scanned (or pasted) `upi://` payload. */
export async function resolvePayee(payload: string): Promise<ResolvedPayee> {
  return api<ResolvedPayee>('/pay/payee', {
    method: 'POST',
    body: JSON.stringify({ payload }),
  })
}

export type CreateQrPaymentInput = {
  /** The VPA `resolvePayee` already resolved. No name travels with it — the
   *  server re-verifies, never trusts a client-supplied name. */
  vpa: string
  amountInr: string
  /** "I need proof of payment." Defaults to `false` server-side when absent. */
  evidenceRequired?: boolean
  /**
   * The QR this payment was scanned (or pasted) from, byte for byte, so the
   * merchant can be shown the shop's own code rather than one rebuilt from
   * `vpa` — a rebuilt one loses `mc`, `tr` and `sign` and scans as a plain
   * transfer. The server refuses a payload whose own `pa` is not `vpa`.
   */
  payload?: string
}

/** Mirrors the engine's `PayPaymentView`. */
export type QrPaymentView = {
  id: string
  displayId: string
  status: string
  payeeName: string | null
  vpa: string | null
  amountInr: string
  usdtAmount: string
}

/** `POST /v1/pay/payments` — money mutation: the server requires an Idempotency-Key. */
export async function createQrPayment(
  input: CreateQrPaymentInput,
  idempotencyKey: string,
): Promise<QrPaymentView> {
  return api<QrPaymentView>('/pay/payments', {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(input),
  })
}

/** One row in the customer's own QR payment list. Never a trading-history row. */
export type QrPaymentListItem = QrPaymentView & { createdAt: string }

/** `GET /v1/pay/payments` — the customer's own QR payments, newest first. */
export async function fetchQrPayments(): Promise<QrPaymentListItem[]> {
  return api<QrPaymentListItem[]>('/pay/payments')
}

/** Mirrors the engine's `PayPaymentDetail`. */
export type QrPaymentDetail = QrPaymentListItem & {
  /** Who the shop's soundbox will announce — filled in only once accepted. */
  paidBy: { holderName: string; upiVpa: string | null } | null
  utr: string | null
  hasEvidence: boolean
}

/** `GET /v1/pay/payments/:id` — one QR payment, for its own customer only. */
export async function fetchQrPayment(id: string): Promise<QrPaymentDetail> {
  return api<QrPaymentDetail>(`/pay/payments/${id}`)
}

/** `GET /v1/pay/payments/:id/evidence` — a signed URL, valid 5 minutes. */
export async function fetchQrPaymentEvidenceUrl(id: string): Promise<{ url: string }> {
  return api<{ url: string }>(`/pay/payments/${id}/evidence`)
}

/**
 * `POST /v1/pay/payments/:id/evidence` — the merchant's screenshot upload.
 *
 * Multipart, so this cannot go through `api()`: that helper always sets
 * `Content-Type: application/json`, which would corrupt a file body. This
 * does its own fetch instead, reusing the same stored access token.
 */
export async function uploadQrPaymentEvidence(
  id: string,
  file: File | Blob,
): Promise<{ uploaded: true }> {
  const API_BASE = import.meta.env.VITE_API_URL ?? '/api/v1'
  const token = localStorage.getItem('nx.access')
  const headers = new Headers()
  if (token) headers.set('Authorization', `Bearer ${token}`)

  const form = new FormData()
  form.append('file', file)

  const res = await fetch(`${API_BASE}/pay/payments/${id}/evidence`, {
    method: 'POST',
    headers,
    body: form,
  })
  const body = (await res.json().catch(() => ({}))) as {
    success: boolean
    data?: { uploaded: true }
    error?: { code: string; message: string }
  }
  if (!res.ok || !body.success) {
    throw new ApiError(
      res.status,
      body.error?.code ?? 'ERROR',
      body.error?.message ?? 'That file could not be uploaded.',
      body,
    )
  }
  return body.data as { uploaded: true }
}
