import { api } from '@/lib/api'

/**
 * Product feedback (`POST /v1/feedback`).
 *
 * Sent once and not replied to. Anything that needs an answer is a support
 * ticket, which is a different surface with a different promise attached.
 */
export async function submitFeedback(input: {
  rating: number
  body: string
}): Promise<{ id: string; createdAt: string }> {
  return api<{ id: string; createdAt: string }>('/feedback', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}
