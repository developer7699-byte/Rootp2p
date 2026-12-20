import { Injectable, Logger } from '@nestjs/common';

/**
 * Sending an email. Narrow on purpose: a provider swap (Resend is the pick in
 * `docs/DEPENDENCIES.md` §1.3) touches this file and nothing else.
 */
export const EMAIL_SENDER = Symbol('EMAIL_SENDER');

export interface EmailAttachment {
  filename: string;
  /** Base64-encoded file bytes. */
  content: string;
  contentType: string;
  /** Content-ID referenced by `<img src="cid:...">` for inline images. */
  contentId?: string;
}

export interface EmailSender {
  send(
    to: string,
    subject: string,
    body: string,
    html?: string,
    attachments?: EmailAttachment[],
  ): Promise<void>;
}

/**
 * A failure that retrying cannot fix: a rejected address, a blocked
 * recipient, a key the provider will not accept.
 *
 * The distinction is not cosmetic. An outbox that retries everything spends
 * five attempts and an hour of backoff discovering what the provider said
 * plainly the first time, and buries the real reason under four repeats of
 * it. A transient failure — a timeout, a 429, a 5xx — is the one worth
 * retrying; everything else is a dead letter the moment it is read.
 */
export class PermanentEmailError extends Error {
  readonly permanent = true as const;

  constructor(message: string) {
    super(message);
    this.name = 'PermanentEmailError';
  }
}

export function isPermanent(err: unknown): boolean {
  return err instanceof PermanentEmailError;
}

/**
 * Development: the code goes to the log, never to a response body.
 *
 * A development shortcut that leaks into an API response is the same shortcut
 * in production — and this one would hand an account to anyone who could call
 * the endpoint.
 */
@Injectable()
export class LoggingEmailSender implements EmailSender {
  private readonly log = new Logger('Email');

  send(
    to: string,
    subject: string,
    body: string,
    _html?: string,
    _attachments?: EmailAttachment[],
  ): Promise<void> {
    this.log.log(`To ${to} — ${subject}: ${body}`);
    return Promise.resolve();
  }
}
