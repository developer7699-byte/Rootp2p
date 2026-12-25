import { api } from '@/lib/api'

/**
 * Support tickets (`/v1/support/tickets`), shared by both panels.
 *
 * The engine scopes every query to the caller, so there is no user id to
 * pass and no way to ask for someone else's thread.
 */
export const TICKET_CATEGORIES = [
  { value: 'ORDER', label: 'A P2P order' },
  { value: 'DEPOSIT', label: 'A deposit' },
  { value: 'WITHDRAWAL', label: 'A withdrawal' },
  { value: 'ACCOUNT', label: 'My account or sign-in' },
  { value: 'MERCHANT_DESK', label: 'My merchant desk' },
  { value: 'OTHER', label: 'Something else' },
] as const

export type TicketCategory = (typeof TICKET_CATEGORIES)[number]['value']

export type TicketSummary = {
  id: string
  /** The TKT… number, which is what support asks for. */
  displayId: string
  category: string
  subject: string
  status: 'OPEN' | 'IN_PROGRESS' | 'WAITING_FOR_USER' | 'RESOLVED' | 'CLOSED'
  messageCount: number
  lastMessageAt: string | null
  createdAt: string
  updatedAt: string
}

export type TicketMessage = {
  id: string
  body: string
  createdAt: string
  mine: boolean
  fromSupport: boolean
}

export type TicketThread = TicketSummary & { messages: TicketMessage[] }

export async function fetchTickets(): Promise<TicketSummary[]> {
  return api<TicketSummary[]>('/support/tickets')
}

export async function fetchTicket(id: string): Promise<TicketThread> {
  return api<TicketThread>(`/support/tickets/${id}`)
}

export async function openTicket(input: {
  category: TicketCategory
  subject: string
  body: string
}): Promise<TicketSummary> {
  return api<TicketSummary>('/support/tickets', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export async function replyToTicket(
  id: string,
  body: string,
): Promise<TicketMessage> {
  return api<TicketMessage>(`/support/tickets/${id}/messages`, {
    method: 'POST',
    body: JSON.stringify({ body }),
  })
}

/** Closed tickets take no more replies, so the composer hides itself. */
export function isTicketClosed(status: TicketSummary['status']): boolean {
  return status === 'RESOLVED' || status === 'CLOSED'
}

export const TICKET_STATUS_LABEL: Record<TicketSummary['status'], string> = {
  OPEN: 'Open',
  IN_PROGRESS: 'With support',
  WAITING_FOR_USER: 'Needs your reply',
  RESOLVED: 'Resolved',
  CLOSED: 'Closed',
}
