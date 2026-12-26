import { api } from '@/lib/api'

export type GiftCardApiInquiryResult = {
  emailed: true
  telegramDelivered: boolean
}

export async function submitGiftCardApiInquiry(input: {
  name: string
  email: string
  message: string
}): Promise<GiftCardApiInquiryResult> {
  return api<GiftCardApiInquiryResult>('/gift-card-api/inquiries', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}
