import {
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { EMAIL_SENDER, type EmailSender } from '../auth/v1/email-sender';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';
import {
  TELEGRAM_INQUIRY_SENDER,
  type TelegramInquirySender,
} from './telegram-inquiry.sender';

type Db = NodePgDatabase<typeof schema>;

export type GiftCardApiInquiryInput = {
  name: string;
  email: string;
  message: string;
};

export type GiftCardApiInquiryResult = {
  emailed: true;
  telegramDelivered: boolean;
};

const DEFAULT_ADMIN_EMAIL = 'ajayproject23@gmail.com';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function adminEmail(
  env: Record<string, string | undefined> = process.env,
): string {
  return env.GIFT_CARD_API_ADMIN_EMAIL?.trim() || DEFAULT_ADMIN_EMAIL;
}

@Injectable()
export class GiftCardApiService {
  private readonly log = new Logger('GiftCardApi');

  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    @Inject(EMAIL_SENDER) private readonly email: EmailSender,
    @Inject(TELEGRAM_INQUIRY_SENDER)
    private readonly telegram: TelegramInquirySender,
  ) {}

  async submit(
    userId: string,
    input: GiftCardApiInquiryInput,
  ): Promise<GiftCardApiInquiryResult> {
    const [account] = await this.db
      .select({ email: schema.user.email })
      .from(schema.user)
      .where(eq(schema.user.id, userId))
      .limit(1);
    if (!account) throw new UnauthorizedException('Sign in required.');

    const name = input.name.trim();
    const email = input.email.trim().toLowerCase();
    const message = input.message.trim();
    const accountEmail = account.email.trim().toLowerCase();
    const to = adminEmail();

    const text = [
      'Gift Card API inquiry',
      '',
      `Name: ${name}`,
      `Reply email: ${email}`,
      `Account email: ${accountEmail}`,
      '',
      'Message:',
      message,
    ].join('\n');

    const html = [
      '<p><strong>Gift Card API inquiry</strong></p>',
      `<p>Name: ${escapeHtml(name)}<br/>`,
      `Reply email: ${escapeHtml(email)}<br/>`,
      `Account email: ${escapeHtml(accountEmail)}</p>`,
      `<p>${escapeHtml(message).replace(/\n/g, '<br/>')}</p>`,
    ].join('');

    try {
      await this.email.send(
        to,
        `Gift Card API inquiry from ${name}`,
        text,
        html,
      );
    } catch (err) {
      this.log.error(
        `Gift Card API inquiry email failed: ${err instanceof Error ? err.message : 'unknown error'}`,
      );
      throw new ServiceUnavailableException(
        'Could not send your query right now. Please try again.',
      );
    }

    const telegram = await this.telegram.send(text);
    if (!telegram.delivered) {
      this.log.warn(
        `Gift Card API inquiry emailed, Telegram delivery ${telegram.reason}.`,
      );
    }

    return { emailed: true, telegramDelivered: telegram.delivered };
  }
}
