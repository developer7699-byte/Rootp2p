import { makeTestDb, seedUser, type TestDb } from '../../ledger/test-db';
import { assertOtpConfig, EmailOtpService } from './email-otp.service';
import type { EmailSender } from './email-sender';

let t: TestDb;
let otp: EmailOtpService;
let sent: { to: string; body: string }[];
let userId: string;

const EMAIL = 'person@example.test';
const CODE = '246810';

beforeAll(() => {
  process.env.OTP_STATIC_DEV = CODE;
  t = makeTestDb();
}, 30000);

beforeEach(async () => {
  await t.reset();
  sent = [];
  const mail: EmailSender = {
    send: (to, _subject, body) => {
      sent.push({ to, body });
      return Promise.resolve();
    },
  };
  otp = new EmailOtpService(t.db, mail);
  userId = await seedUser(t.pool, EMAIL);
});

afterAll(async () => {
  await t.close();
});

describe('sending a code (PRD §9.1)', () => {
  it('emails it to the address that asked', async () => {
    await otp.request(userId, EMAIL, 'LOGIN');

    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(EMAIL);
    expect(sent[0].body).toContain(CODE);
  });

  /**
   * The anti-phishing check, on the first email an account ever gets.
   *
   * The code is issued by a column default at sign-up, so it exists before
   * the verification email is rendered — which is the point: "verify your
   * address" and "here is your sign-in code" are the two messages a
   * phishing kit most wants to imitate, and they are the two an account
   * receives before it has configured anything.
   */
  it("carries the account's anti-phishing code", async () => {
    const { rows } = await t.pool.query<{ anti_phishing_code: string }>(
      `SELECT anti_phishing_code FROM "user" WHERE id = $1`,
      [userId],
    );
    const code = rows[0].anti_phishing_code;
    expect(code).toMatch(/^SAFE/);

    await otp.request(userId, EMAIL, 'REGISTER');

    expect(sent[0].body).toContain(code);
  });

  /** A development shortcut in a response body is the same in production. */
  it('never returns the code', async () => {
    const result = await otp.request(userId, EMAIL, 'LOGIN');

    expect(JSON.stringify(result)).not.toContain(CODE);
  });

  it('stores only a hash of it', async () => {
    await otp.request(userId, EMAIL, 'LOGIN');

    const r = await t.pool.query<{ code_hash: string }>(
      `SELECT code_hash FROM otp_challenge`,
    );
    expect(r.rows[0].code_hash).not.toContain(CODE);
  });
});

describe('refusing a development shortcut in production (PRD §9.1)', () => {
  /**
   * The generator short-circuits to a fixed code when OTP_STATIC_DEV is set —
   * right for `demo:seed`, which reads the code out of the log. Carried into
   * a production environment file it hands every account the same sign-in
   * code, and the financial gate is simply open. A warning in a log nobody
   * reads is how that reaches production; refusing to boot is not ignorable.
   */
  it('refuses a production boot with a fixed code configured', () => {
    expect(() =>
      assertOtpConfig({ NODE_ENV: 'production', OTP_STATIC_DEV: '246810' }),
    ).toThrow(/OTP_STATIC_DEV/);
  });

  /**
   * What actually happened on 2026-12-18: `OTP_STATIC_DEV=true` in a dev
   * .env, and every OTP email carried the word "true" as the code while the
   * six-digit screen had nothing to accept.
   */
  it('refuses a boot where the fixed code is a flag, not a code', () => {
    expect(() =>
      assertOtpConfig({ NODE_ENV: 'development', OTP_STATIC_DEV: 'true' }),
    ).toThrow(/not a flag/);
    expect(() =>
      assertOtpConfig({ NODE_ENV: 'development', OTP_STATIC_DEV: '1234' }),
    ).toThrow(/six digits/);
  });

  it('allows a six-digit code anywhere but production', () => {
    expect(() =>
      assertOtpConfig({ NODE_ENV: 'development', OTP_STATIC_DEV: '246810' }),
    ).not.toThrow();
    expect(() => assertOtpConfig({ OTP_STATIC_DEV: '246810' })).not.toThrow();
  });

  it('allows production with no fixed code', () => {
    expect(() => assertOtpConfig({ NODE_ENV: 'production' })).not.toThrow();
    expect(() =>
      assertOtpConfig({ NODE_ENV: 'production', OTP_STATIC_DEV: '  ' }),
    ).not.toThrow();
  });
});

describe('purging spent challenges', () => {
  async function challengeAgedDays(days: number, consumed: boolean) {
    await otp.request(userId, EMAIL, 'LOGIN');
    await t.pool.query(
      `UPDATE otp_challenge
          SET created_at = now() - ($1 || ' days')::interval,
              expires_at = now() - ($1 || ' days')::interval,
              consumed_at = CASE WHEN $2 THEN now() ELSE NULL END
        WHERE consumed_at IS NULL`,
      [String(days), consumed],
    );
  }

  async function remaining() {
    const r = await t.pool.query(
      `SELECT count(*)::int AS n FROM otp_challenge`,
    );
    return (r.rows[0] as { n: number }).n;
  }

  it('deletes challenges past the retention window', async () => {
    await challengeAgedDays(31, true);

    const purged = await otp.purgeOlderThan(30);

    expect(purged).toBe(1);
    expect(await remaining()).toBe(0);
  });

  it('keeps recent history, which is the brute-force signal', async () => {
    await challengeAgedDays(2, true);

    expect(await otp.purgeOlderThan(30)).toBe(0);
    expect(await remaining()).toBe(1);
  });

  /** An old row still open is still evidence; age alone decides. */
  it('deletes an old challenge whether or not it was ever used', async () => {
    await challengeAgedDays(31, false);

    expect(await otp.purgeOlderThan(30)).toBe(1);
  });
});

describe('how the code is generated', () => {
  // Captured per test, not when the describe body runs: at that point
  // `beforeAll` has not set it yet, so the restore below used to write the
  // string "undefined" and every later test got a code it could not predict.
  let fixed: string | undefined;
  beforeEach(() => {
    fixed = process.env.OTP_STATIC_DEV;
    delete process.env.OTP_STATIC_DEV;
  });
  afterEach(() => {
    if (fixed === undefined) delete process.env.OTP_STATIC_DEV;
    else process.env.OTP_STATIC_DEV = fixed;
  });

  /**
   * `Math.random` is xorshift128+ in V8: unpredictable to a casual reader,
   * recoverable to anyone who collects enough outputs — and collecting them
   * costs nothing, because anyone can request codes to their own address.
   * This code is the gate in front of money (PRD §9.1), so it comes from the
   * CSPRNG.
   */
  it('never draws the code from Math.random', async () => {
    const spy = jest.spyOn(Math, 'random');

    await otp.request(userId, 'reader@example.test', 'LOGIN');

    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('is always six digits', async () => {
    for (let i = 0; i < 25; i++) {
      await otp.request(userId, 'reader@example.test', 'LOGIN');
    }

    expect(sent.length).toBe(25);
    for (const m of sent) {
      expect(m.body).toMatch(/^\d{6} —/);
    }
  });
});

describe('consuming a code', () => {
  it('accepts the right code', async () => {
    await otp.request(userId, EMAIL, 'LOGIN');

    await expect(
      otp.consume(userId, EMAIL, 'LOGIN', CODE),
    ).resolves.toBeUndefined();
  });

  it('refuses the same code twice', async () => {
    await otp.request(userId, EMAIL, 'LOGIN');
    await otp.consume(userId, EMAIL, 'LOGIN', CODE);

    await expect(otp.consume(userId, EMAIL, 'LOGIN', CODE)).rejects.toThrow(
      /invalid|new one/i,
    );
  });

  it('refuses a wrong code', async () => {
    await otp.request(userId, EMAIL, 'LOGIN');

    await expect(otp.consume(userId, EMAIL, 'LOGIN', '000000')).rejects.toThrow(
      /invalid/i,
    );
  });

  /** A login code must not complete a registration, or the reverse. */
  it('refuses a code issued for a different purpose', async () => {
    await otp.request(userId, EMAIL, 'REGISTER');

    await expect(otp.consume(userId, EMAIL, 'LOGIN', CODE)).rejects.toThrow(
      /invalid|new one/i,
    );
  });

  it('refuses an expired code', async () => {
    await otp.request(userId, EMAIL, 'LOGIN');
    await t.pool.query(
      `UPDATE otp_challenge SET expires_at = now() - interval '1 hour'`,
    );

    await expect(otp.consume(userId, EMAIL, 'LOGIN', CODE)).rejects.toThrow(
      /expired/i,
    );
  });

  it('stops guessing after five attempts', async () => {
    await otp.request(userId, EMAIL, 'LOGIN');
    for (let n = 0; n < 5; n++) {
      await expect(
        otp.consume(userId, EMAIL, 'LOGIN', '000000'),
      ).rejects.toThrow();
    }

    await expect(otp.consume(userId, EMAIL, 'LOGIN', CODE)).rejects.toThrow(
      /too many/i,
    );
  });
});

describe('resending a code', () => {
  async function expireOpenChallenge() {
    await t.pool.query(
      `UPDATE otp_challenge SET expires_at = now() - interval '1 minute'
        WHERE consumed_at IS NULL`,
    );
  }

  it('mails a new code for a challenge that is open', async () => {
    await otp.request(userId, EMAIL, 'LOGIN');
    sent = [];

    await otp.resend(EMAIL, 'LOGIN');

    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(EMAIL);
    expect(sent[0].body).toContain(CODE);
  });

  /** The reason the button exists: the first code ran out of time. */
  it('gives a working code after the previous one expired', async () => {
    await otp.request(userId, EMAIL, 'LOGIN');
    await expireOpenChallenge();

    await otp.resend(EMAIL, 'LOGIN');

    await expect(
      otp.consume(userId, EMAIL, 'LOGIN', CODE),
    ).resolves.toBeUndefined();
  });

  /**
   * No open challenge means no credential check ever happened for this
   * address. Mailing anyway would both spam a stranger and answer "does this
   * address have an account" — which `login` is careful never to answer.
   */
  it('mails nothing, and does not throw, for an address with no challenge', async () => {
    await expect(
      otp.resend('nobody@example.test', 'LOGIN'),
    ).resolves.toEqual({ sent: true });
    expect(sent).toHaveLength(0);
  });

  it('mails nothing once the challenge has been used', async () => {
    await otp.request(userId, EMAIL, 'LOGIN');
    await otp.consume(userId, EMAIL, 'LOGIN', CODE);
    sent = [];

    await otp.resend(EMAIL, 'LOGIN');

    expect(sent).toHaveLength(0);
  });

  /** A resend must not hand out a code for the other flow's challenge. */
  it('ignores an open challenge of a different purpose', async () => {
    await otp.request(userId, EMAIL, 'REGISTER');
    sent = [];

    await otp.resend(EMAIL, 'LOGIN');

    expect(sent).toHaveLength(0);
  });
});
