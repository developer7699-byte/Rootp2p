import { Injectable, Logger } from '@nestjs/common';

export const TELEGRAM_INQUIRY_SENDER = Symbol('TELEGRAM_INQUIRY_SENDER');

export type TelegramDelivery =
  | { delivered: true }
  | { delivered: false; reason: 'not_configured' | 'send_failed' };

type FetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
  },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

/**
 * Posts a Gift Card API inquiry to the RootP2P Telegram channel.
 *
 * A public channel cannot receive a customer message on its own. Delivery
 * needs a bot token, and that bot must be an administrator of the channel.
 * The token stays on the server. The customer app never sees it.
 */
@Injectable()
export class TelegramInquirySender {
  private readonly log = new Logger('TelegramInquiry');

  constructor(
    private readonly env: Record<string, string | undefined> = process.env,
    private readonly fetchImpl: FetchLike = globalThis.fetch,
  ) {}

  configured(): boolean {
    return Boolean(this.env.TELEGRAM_BOT_TOKEN?.trim());
  }

  /**
   * The numeric id of the "Rootp2p" channel. A channel can be renamed and its
   * @username reassigned; the id cannot, so it keeps pointing at the channel
   * this bot was actually made an administrator of.
   */
  chatId(): string {
    return this.env.TELEGRAM_INQUIRY_CHAT_ID?.trim() || '-1005634241233';
  }

  async send(text: string): Promise<TelegramDelivery> {
    const token = this.env.TELEGRAM_BOT_TOKEN?.trim();
    if (!token) return { delivered: false, reason: 'not_configured' };

    try {
      const res = await this.fetchImpl(
        `https://api.telegram.org/bot${token}/sendMessage`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: this.chatId(),
            text,
            disable_web_page_preview: true,
          }),
        },
      );

      if (res.ok) return { delivered: true };

      const detail = await res.text().catch(() => '');
      this.log.warn(
        `Telegram refused the inquiry (${res.status}): ${detail.slice(0, 300)}`,
      );
      return { delivered: false, reason: 'send_failed' };
    } catch (err) {
      this.log.warn(
        `Telegram inquiry send failed: ${err instanceof Error ? err.message : 'unknown error'}`,
      );
      return { delivered: false, reason: 'send_failed' };
    }
  }
}
