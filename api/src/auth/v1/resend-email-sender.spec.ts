import { PermanentEmailError } from './email-sender';
import { ResendEmailSender } from './resend-email-sender';

interface Call {
  url: string;
  body: Record<string, unknown>;
  auth: string;
}

function senderWith(
  responses: { ok: boolean; status: number; text?: string }[],
) {
  const calls: Call[] = [];
  const slept: number[] = [];
  let clock = 0;
  let i = 0;

  const sender = new ResendEmailSender(
    { apiKey: 'test-key', from: 'FundFusion <onboarding@resend.dev>' },
    (url, init) => {
      calls.push({
        url,
        body: JSON.parse(init.body) as Record<string, unknown>,
        auth: init.headers.Authorization,
      });
      const r = responses[Math.min(i++, responses.length - 1)];
      return Promise.resolve({
        ok: r.ok,
        status: r.status,
        text: () => Promise.resolve(r.text ?? ''),
      });
    },
    (ms) => {
      slept.push(ms);
      clock += ms;
      return Promise.resolve();
    },
    () => clock,
  );

  return { sender, calls, slept };
}

const okOnce = [{ ok: true, status: 200 }];

describe('sending through Resend', () => {
  it('posts the message with the key and the configured sender', async () => {
    const { sender, calls } = senderWith(okOnce);

    await sender.send('reader@example.test', 'Deposit credited', 'body text');

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.resend.com/emails');
    expect(calls[0].auth).toBe('Bearer test-key');
    expect(calls[0].body).toEqual({
      from: 'FundFusion <onboarding@resend.dev>',
      to: ['reader@example.test'],
      subject: 'Deposit credited',
      text: 'body text',
    });
  });

  it('includes inline CID attachments in Resend API payload format', async () => {
    const { sender, calls } = senderWith(okOnce);

    await sender.send(
      'reader@example.test',
      'Deposit credited',
      'body text',
      '<img src="cid:rootp2p-logo" />',
      [
        {
          filename: 'rootp2p-email-logo.jpg',
          content: 'AQID',
          contentType: 'image/jpeg',
          contentId: 'rootp2p-logo',
        },
      ],
    );

    expect(calls[0].body).toEqual({
      from: 'FundFusion <onboarding@resend.dev>',
      to: ['reader@example.test'],
      subject: 'Deposit credited',
      text: 'body text',
      html: '<img src="cid:rootp2p-logo" />',
      attachments: [
        {
          filename: 'rootp2p-email-logo.jpg',
          content: 'AQID',
          content_type: 'image/jpeg',
          content_id: 'rootp2p-logo',
        },
      ],
    });
  });

  it('paces sends so a drained batch does not walk into the rate limit', async () => {
    const { sender, slept } = senderWith(okOnce);

    await sender.send('a@example.test', 's', 'b');
    await sender.send('b@example.test', 's', 'b');
    await sender.send('c@example.test', 's', 'b');

    expect(slept).toEqual([550, 550]);
  });
});

describe('which failures are worth retrying', () => {
  it('treats a 429 as transient', async () => {
    const { sender } = senderWith([
      { ok: false, status: 429, text: 'Too many requests' },
    ]);

    const err = await sender
      .send('reader@example.test', 's', 'b')
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(PermanentEmailError);
  });

  it('treats a 5xx as transient', async () => {
    const { sender } = senderWith([{ ok: false, status: 503 }]);

    const err = await sender
      .send('reader@example.test', 's', 'b')
      .catch((e: unknown) => e);

    expect(err).not.toBeInstanceOf(PermanentEmailError);
  });

  /**
   * The case this project actually hits today: with no verified domain,
   * Resend accepts mail only to the address that owns the account. Retrying
   * that four more times answers nothing.
   */
  it('treats "you can only send to your own address" as permanent', async () => {
    const { sender } = senderWith([
      {
        ok: false,
        status: 403,
        text: 'You can only send testing emails to your own email address',
      },
    ]);

    const err = await sender
      .send('customer@demo.test', 's', 'b')
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(PermanentEmailError);
    expect((err as Error).message).toContain('customer@demo.test');
  });

  it('treats a rejected key as permanent', async () => {
    const { sender } = senderWith([
      { ok: false, status: 401, text: 'API key is invalid' },
    ]);

    await expect(
      sender.send('r@example.test', 's', 'b'),
    ).rejects.toBeInstanceOf(PermanentEmailError);
  });
});
