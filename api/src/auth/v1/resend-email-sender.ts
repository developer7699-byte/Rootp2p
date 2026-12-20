import { Injectable, Logger } from '@nestjs/common';
import {
  type EmailAttachment,
  type EmailSender,
  PermanentEmailError,
} from './email-sender';

export interface ResendConfig {
  apiKey: string;
  /**
   * The envelope sender. Without a verified domain this must be Resend's
   * shared `onboarding@resend.dev`, which only delivers to the address that
   * owns the account.
   */
  from: string;
  /** Resend's documented default is 2 requests per second. */
  minIntervalMs?: number;
}

type FetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
  },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

const ENDPOINT = 'https://api.resend.com/emails';

/**
 * Resend, behind the narrow interface the rest of the system sees
 * (`docs/DEPENDENCIES.md` §1.3).
 *
 * Two provider facts are handled here rather than leaking into the outbox,
 * because they are this provider's problem and not the queue's:
 *
 * **Which failures are worth retrying.** A 429 or a 5xx is the provider
 * having a moment; anything else in the 4xx range is the provider telling us
 * something that will be just as true in an hour. Only the first kind is
 * thrown as an ordinary error — the rest become `PermanentEmailError`, which
 * the delivery job dead-letters immediately instead of spending five attempts
 * on.
 *
 * **The rate limit.** The account default is two requests a second, and a
 * drained batch would otherwise walk straight into a wall of 429s, burning a
 * retry on each row for no reason. Sends are paced here, in the adapter that
 * owns the constraint.
 */
@Injectable()
export class ResendEmailSender implements EmailSender {
  private readonly log = new Logger('Email');
  private readonly minIntervalMs: number;
  private nextSendAt = 0;

  constructor(
    private readonly config: ResendConfig,
    private readonly fetchImpl: FetchLike = globalThis.fetch,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((r) => setTimeout(r, ms)),
    private readonly now: () => number = () => Date.now(),
  ) {
    this.minIntervalMs = config.minIntervalMs ?? 550;
  }

  async send(
    to: string,
    subject: string,
    body: string,
    html?: string,
    attachments?: EmailAttachment[],
  ): Promise<void> {
    await this.pace();

    const resendAttachments = attachments?.length
      ? attachments.map((a) => ({
          filename: a.filename,
          content: a.content,
          content_type: a.contentType,
          ...(a.contentId ? { content_id: a.contentId } : {}),
        }))
      : undefined;

    const res = await this.fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: this.config.from,
        to: [to],
        subject,
        text: body,
        ...(html ? { html } : {}),
        ...(resendAttachments ? { attachments: resendAttachments } : {}),
      }),
    });

    if (res.ok) return;

    const detail = await res.text().catch(() => '');
    const message = `Resend refused the message to ${to} (${res.status}): ${detail}`;

    // 429 and 5xx are worth another attempt. Everything else is an answer.
    if (res.status === 429 || res.status >= 500) throw new Error(message);

    this.log.warn(message);
    throw new PermanentEmailError(message);
  }

  private async pace(): Promise<void> {
    const wait = this.nextSendAt - this.now();
    if (wait > 0) await this.sleep(wait);
    this.nextSendAt = this.now() + this.minIntervalMs;
  }
}