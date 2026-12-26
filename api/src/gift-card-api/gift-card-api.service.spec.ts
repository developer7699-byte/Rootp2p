import { ServiceUnavailableException } from '@nestjs/common';
import type { EmailSender } from '../auth/v1/email-sender';
import { GiftCardApiService } from './gift-card-api.service';
import { TelegramInquirySender } from './telegram-inquiry.sender';

type FetchCall = [
  string,
  { method: string; headers: Record<string, string>; body: string },
];

function emailStub(): { sender: EmailSender; send: jest.Mock } {
  const send = jest.fn().mockResolvedValue(undefined);
  return { sender: { send }, send };
}

function dbStub(email = 'Login@Example.com') {
  return {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: () => Promise.resolve([{ email }]),
        }),
      }),
    }),
  } as never;
}

describe('GiftCardApiService', () => {
  const input = {
    name: '  Ajay Sharma ',
    email: ' Ajay@Example.com ',
    message: '  Need gift card API access for checkout. ',
  };

  it('emails the admin and posts the same inquiry to Telegram', async () => {
    const email = emailStub();
    const sendTelegram = jest.fn().mockResolvedValue({ delivered: true });
    const telegram = { send: sendTelegram } as unknown as TelegramInquirySender;
    const service = new GiftCardApiService(dbStub(), email.sender, telegram);

    const result = await service.submit('user-1', input);

    expect(result).toEqual({ emailed: true, telegramDelivered: true });
    expect(email.send).toHaveBeenCalledTimes(1);
    const sent = email.send.mock.calls[0] as [string, string, string, string];
    expect(sent[0]).toBe('ajayproject23@gmail.com');
    expect(sent[1]).toBe('Gift Card API inquiry from Ajay Sharma');
    expect(sent[2]).toContain('Reply email: ajay@example.com');
    expect(sent[2]).toContain('Account email: login@example.com');
    expect(sent[2]).toContain('Need gift card API access for checkout.');
    expect(sent[3]).toContain('ajay@example.com');
    expect(sendTelegram).toHaveBeenCalledWith(sent[2]);
  });

  it('escapes customer text in the HTML email', async () => {
    const email = emailStub();
    const telegram = {
      send: jest.fn().mockResolvedValue({ delivered: true }),
    } as unknown as TelegramInquirySender;
    const service = new GiftCardApiService(dbStub(), email.sender, telegram);

    await service.submit('user-1', {
      ...input,
      name: 'Ajay <script>',
      message: 'Need <b>API</b> access & docs.',
    });

    const html = (
      email.send.mock.calls[0] as [string, string, string, string]
    )[3];
    expect(html).toContain('Ajay &lt;script&gt;');
    expect(html).toContain('Need &lt;b&gt;API&lt;/b&gt; access &amp; docs.');
    expect(html).not.toContain('<script>');
  });

  it('still reports the email when Telegram is not configured', async () => {
    const email = emailStub();
    const telegram = new TelegramInquirySender({});
    const service = new GiftCardApiService(dbStub(), email.sender, telegram);

    await expect(service.submit('user-1', input)).resolves.toEqual({
      emailed: true,
      telegramDelivered: false,
    });
  });

  it('does not claim success when the admin email fails', async () => {
    const email = emailStub();
    email.send.mockRejectedValue(new Error('provider down'));
    const sendTelegram = jest.fn();
    const telegram = { send: sendTelegram } as unknown as TelegramInquirySender;
    const service = new GiftCardApiService(dbStub(), email.sender, telegram);

    await expect(service.submit('user-1', input)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(sendTelegram).not.toHaveBeenCalled();
  });
});

describe('TelegramInquirySender', () => {
  it('posts to the RootP2P channel when a bot token is set', async () => {
    const fetchImpl = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: () => Promise.resolve(''),
    });
    const sender = new TelegramInquirySender(
      { TELEGRAM_BOT_TOKEN: 'test-token' },
      fetchImpl,
    );

    await expect(sender.send('Gift Card API inquiry')).resolves.toEqual({
      delivered: true,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const call = fetchImpl.mock.calls[0] as FetchCall;
    expect(call[0]).toBe('https://api.telegram.org/bottest-token/sendMessage');
    expect(JSON.parse(call[1].body)).toEqual({
      chat_id: '@Rootp2pofficial',
      text: 'Gift Card API inquiry',
      disable_web_page_preview: true,
    });
  });

  it('does not call Telegram when the bot token is missing', async () => {
    const fetchImpl = jest.fn();
    const sender = new TelegramInquirySender({}, fetchImpl);

    await expect(sender.send('hello')).resolves.toEqual({
      delivered: false,
      reason: 'not_configured',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
