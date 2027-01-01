import { api, ApiError } from '@/lib/api'

/**
 * Merchant identity documents (`/v1/p2p/merchant/documents`).
 *
 * A desk opened after 2026-12-29 holds a DENY on `P2P_BUY` and `P2P_SELL`
 * until an admin has read both of these. The desk is not told "you have no
 * orders" — the feed is genuinely empty for it — so this status is the only
 * place the merchant can learn why, which is why the dashboard blocks on it
 * rather than tucking it behind a dismissible prompt.
 */
export type MerchantDocumentKind = 'AADHAAR' | 'BANK_PASSBOOK'

export type MerchantDocumentStatus = {
  /** APPLIED, UNDER_REVIEW, REJECTED or ACTIVE. */
  status: string
  /** Why the last review refused it, when it did. */
  reviewNote: string | null
  aadhaarUploadedAt: string | null
  bankPassbookUploadedAt: string | null
  /**
   * Short-lived signed URLs for the desk's own images. Only the admin could
   * open these, so a merchant refused over a blurred passbook could not see
   * which image the admin had been looking at. Optional so an engine that
   * predates the field reads as "no preview" rather than crashing.
   */
  aadhaarUrl?: string | null
  bankPassbookUrl?: string | null
  tradingUnlocked: boolean
}

export async function fetchMerchantDocuments(): Promise<MerchantDocumentStatus> {
  return api<MerchantDocumentStatus>('/p2p/merchant/documents')
}

/**
 * Multipart, so it does its own `fetch` rather than going through `api()`,
 * exactly as `uploadQrPaymentEvidence` does: setting a JSON content type on
 * a FormData body is what breaks the boundary header.
 */
export async function uploadMerchantDocument(
  kind: MerchantDocumentKind,
  file: File | Blob,
): Promise<MerchantDocumentStatus> {
  const API_BASE = import.meta.env.VITE_API_URL ?? '/api/v1'
  const token = localStorage.getItem('nx.access')
  const headers = new Headers()
  if (token) headers.set('Authorization', `Bearer ${token}`)

  const form = new FormData()
  form.append('file', file)

  const res = await fetch(`${API_BASE}/p2p/merchant/documents/${kind}`, {
    method: 'POST',
    headers,
    body: form,
  })
  const body = (await res.json().catch(() => ({}))) as {
    success: boolean
    data?: MerchantDocumentStatus
    error?: { code: string; message: string }
  }
  if (!res.ok || !body.success) {
    throw new ApiError(
      res.status,
      body.error?.code ?? 'ERROR',
      body.error?.message ?? 'That image could not be uploaded.',
      body,
    )
  }
  return body.data as MerchantDocumentStatus
}

/** What the merchant is told, per state. The copy is the whole feature here. */
export function documentStatusCopy(status: MerchantDocumentStatus): {
  title: string
  body: string
  tone: 'locked' | 'waiting' | 'rejected' | 'clear'
} {
  if (status.tradingUnlocked) {
    return {
      title: 'Desk verified',
      body: 'Your documents were approved. Your desk is live and can take orders.',
      tone: 'clear',
    }
  }
  if (status.status === 'REJECTED') {
    return {
      title: 'Documents not accepted',
      body:
        status.reviewNote ??
        'Your documents were not accepted. Upload clearer images to try again.',
      tone: 'rejected',
    }
  }
  /**
   * The platform stopped this desk — the dispute tracker pauses one that
   * has defaulted too often. It used to write the reason only to the audit
   * log, so the merchant saw a desk that had quietly stopped taking orders
   * and no explanation anywhere in the panel.
   */
  if (status.status === 'INACTIVE') {
    return {
      title: 'Your desk has been paused',
      body:
        status.reviewNote ??
        'The platform has paused your desk. Contact support to have it reviewed.',
      tone: 'rejected',
    }
  }
  if (status.status === 'UNDER_REVIEW') {
    return {
      title: 'Documents under review',
      body: 'Both documents are in. An admin is checking them — your desk starts taking orders once they approve.',
      tone: 'waiting',
    }
  }
  return {
    title: 'Verify your desk to start trading',
    body: 'Upload your Aadhaar card and your bank passbook. Your desk cannot buy or sell until both are approved.',
    tone: 'locked',
  }
}
