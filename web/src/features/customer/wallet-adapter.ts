import { api } from '@/lib/api'
import type { WalletSnap } from './wallet-flows'

/** The engine's /wallet/summary (INT-1/INT-2). Money is strings. */
type Summary = {
  balances: { AVAILABLE: string; LOCKED: string; BONDED: string; PENDING: string }
  usdtInrRate: string | null
  total: string
  totalInr: string | null
  address: string | null
  network: string
}

export type ActivityRow = {
  /** The short readable code the server owns; what every panel shows. */
  displayId: string
  id: string
  type: string
  status: string
  amount: string
  assetSymbol: string
  createdAt: string
  /** DEBIT / CREDIT, carried through from the ledger entry for display. */
  direction?: string
  /** The server's indicative ₹ value for this row, as a string. Null when the
   *  rate feed is down or the entry is not USDT — the screen then shows the
   *  asset amount alone rather than inventing a rate. */
  amountInr?: string | null
}

/** The raw /wallet/activity row as the v1 engine returns it (api
 *  activity.service.ts): kind/direction/bucket/memo, not type/status. The
 *  timestamp is `createdAt` — `at` is only that service's internal SQL select
 *  alias for ledgerTransaction.createdAt, and never reaches the wire. */
type RawActivityRow = {
  id: string
  displayId?: string
  kind: string
  bucket: string
  direction: 'DEBIT' | 'CREDIT'
  amount: string
  assetSymbol: string
  memo: string
  createdAt: string
  amountInr?: string | null
}

// Normalise the engine's activity row onto the web shape every consumer reads.
// A ledger entry is final once posted, so status is COMPLETED, and kind becomes
// the displayed type. Without this, r.type is undefined on real rows. The
// timestamp passes through under its own name: reading a field the engine does
// not send leaves it undefined, and `new Date(undefined)` renders the literal
// string "Invalid Date" on every row instead of throwing.
function toActivityRow(r: RawActivityRow): ActivityRow {
  return {
    displayId: r.displayId ?? r.id,
    id: r.id,
    type: r.kind,
    status: 'COMPLETED',
    amount: r.amount,
    assetSymbol: r.assetSymbol,
    createdAt: r.createdAt,
    direction: r.direction,
    amountInr: r.amountInr ?? null,
  }
}

export type CustomerOverview = {
  simulated: boolean
  usdtInrRate: string
  wallet: { availableUsdt: string; lockedUsdt: string; totalUsdt: string; inrEstimate: string }
  totals: { transactions: number }
  recent: ActivityRow[]
}

// Trim an 18-dp money string to 2 dp for display, by string slicing only —
// never Number()/parseFloat on money (PRD §5.1).
export function dp2(s: string): string {
  const [whole, frac = ''] = (s || '0').split('.')
  return `${whole}.${(frac + '00').slice(0, 2)}`
}

// dp2 plus en-IN digit grouping (10,088.50), still string-only: the integer
// part is grouped as a substring, never through Number().
export function grp2(s: string): string {
  const [whole, frac] = dp2(s).split('.')
  const neg = whole.startsWith('-')
  const d = neg ? whole.slice(1) : whole
  const g = d.length > 3 ? d.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + d.slice(-3) : d
  return `${neg ? '-' : ''}${g}.${frac}`
}

async function load(): Promise<{ s: Summary; activity: ActivityRow[] }> {
  const [s, raw] = await Promise.all([
    api<Summary>('/wallet/summary'),
    api<RawActivityRow[]>('/wallet/activity'),
  ])
  return { s, activity: raw.map(toActivityRow) }
}

const walletView = (s: Summary) => ({
  availableUsdt: s.balances.AVAILABLE,
  lockedUsdt: s.balances.LOCKED,
  // A merchant's collateral reserve against a rupee obligation (BONDED on a
  // SELL accept; LOCKED carries a BUY accept). Customers read 0. Excluded from
  // the server `total` by design (api wallet-totals.ts) — surfaced for display
  // only, never summed client-side (PRD §5.1, no decimal lib on the web).
  bondedUsdt: s.balances.BONDED,
  totalUsdt: s.total,
  // Server-computed; empty when the feed is down, which the UI reads as
  // "show USDT only". The UI never multiplies money (PRD §5.1).
  inrEstimate: s.totalInr ?? '',
})

export async function fetchOverview(): Promise<CustomerOverview> {
  const { s, activity } = await load()
  return {
    simulated: true,
    usdtInrRate: s.usdtInrRate ?? '',
    wallet: walletView(s),
    totals: { transactions: activity.length },
    recent: activity.slice(0, 5),
  }
}

export async function fetchWallet(): Promise<WalletSnap> {
  const { s, activity } = await load()
  return {
    simulated: true,
    label: 'Wallet',
    usdtInrRate: s.usdtInrRate ?? '',
    wallet: walletView(s),
    // USDT only this slice (no BTC/ETH — memory #5).
    assets: [
      { symbol: 'USDT', available: s.balances.AVAILABLE, locked: s.balances.LOCKED, total: s.total },
    ],
    addresses: s.address
      ? [{ id: s.address, network: s.network, address: s.address, isDefault: true }]
      : [],
    activity,
  }
}

/** Display label for the backend network code: `BEP20` on mainnet, `BEP20 Testnet` on testnet. */
export function networkLabel(networkCode?: string): string {
  if (networkCode === 'BSC_TESTNET') return 'BEP20 Testnet'
  if (networkCode === 'BSC_MAINNET' || !networkCode) return 'BEP20'
  return networkCode
}

/** The user's stable BEP20 deposit address. Rejects (403) until MFA-enrolled,
 *  or throws when the server has no chain configuration. */
export async function fetchAddress(): Promise<{ address: string; network: string }> {
  return api<{ address: string; network: string }>('/wallet/address')
}

export async function fetchActivity(id: string): Promise<ActivityRow> {
  const raw = await api<RawActivityRow[]>('/wallet/activity')
  const row = raw.find((r) => r.id === id)
  if (!row) throw new Error('Transaction not found')
  return toActivityRow(row)
}

export type AllowlistEntry = {
  id: string
  address: string
  label: string | null
  /** ISO timestamp from which the address may receive withdrawals. */
  usableFrom: string
}

export type WithdrawalReceipt = {
  id: string
  amount: string
  fee: string
  address: string
  status: 'QUEUED' | 'APPROVED' | 'SENT' | 'REJECTED'
  txHash: string | null
  createdAt: string
}

export async function fetchAllowlist(): Promise<AllowlistEntry[]> {
  return api<AllowlistEntry[]>('/wallet/allowlist')
}

export async function addAllowlistAddress(input: {
  address: string
  code: string
  label?: string
}): Promise<AllowlistEntry> {
  return api<AllowlistEntry>('/wallet/allowlist', { method: 'POST', body: JSON.stringify(input) })
}

/** Takes an address off the allowlist. No authenticator code: unlike adding
 *  one, removing can only narrow where money may go. */
export async function removeAllowlistAddress(id: string): Promise<void> {
  await api<{ id: string }>(`/wallet/allowlist/${id}`, { method: 'DELETE' })
}

/** Money mutation: the server requires an Idempotency-Key (400 without). */
export async function requestWithdrawal(
  input: { address: string; amount: string; code: string },
  idempotencyKey: string,
): Promise<WithdrawalReceipt> {
  return api<WithdrawalReceipt>('/wallet/withdrawals', {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(input),
  })
}

/** One withdrawal, any status (`GET /wallet/withdrawals`). */
export type WithdrawalRow = {
  id: string
  displayId: string
  amount: string
  fee: string
  address: string
  status: string
  txHash: string | null
  createdAt: string
}

/** This user's own withdrawals, every status, newest first. */
export async function fetchWithdrawals(): Promise<WithdrawalRow[]> {
  return api<WithdrawalRow[]>('/wallet/withdrawals')
}
