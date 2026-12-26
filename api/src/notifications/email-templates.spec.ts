import {
  EMAIL_EVENT_CATALOG,
  renderNotificationEmail,
  renderOtpEmail,
  renderWelcomeEmail,
  type NotificationEventType,
  type OtpEmailPurpose,
} from './email-templates';

describe('email-templates (multi-event mail system)', () => {
  it('documents every supported email event in the catalog', () => {
    expect(EMAIL_EVENT_CATALOG).toEqual([
      'OTP:REGISTER',
      'OTP:LOGIN',
      'OTP:RESET_PASSWORD',
      'OTP:ADMIN_2FA',
      'OTP:SECURITY_CHANGE',
      'OTP:ACTION_2FA',
      'DEPOSIT',
      'WITHDRAWAL',
      'SETTLEMENT',
      'DISPUTE',
      'GIFT_CARD',
      'RECHARGE',
      'SECURITY',
      'SYSTEM',
      'WELCOME',
    ]);
  });

  describe('OTP verification templates', () => {
    const purposes: OtpEmailPurpose[] = [
      'REGISTER',
      'LOGIN',
      'RESET_PASSWORD',
      'ADMIN_2FA',
    ];

    it.each(purposes)(
      'renders bulletproof HTML and plain text for %s',
      (purpose) => {
        const res = renderOtpEmail({
          purpose,
          code: '482913',
          ttlMinutes: 10,
          recipientEmail: 'user@example.com',
          displayName: 'Aarav',
        });

        expect(res.subject).toContain('RootP2P');
        expect(res.preheader).toContain('482913');
        expect(res.text).toMatch(/^482913 —/);
        expect(res.text).toContain('expires in 10 minutes');
        expect(res.html).toContain('<!DOCTYPE html>');
        expect(res.html).toContain('role="presentation"');
        expect(res.html).toContain('482913');
        expect(res.html).toContain('Hi Aarav,');
        expect(res.html).toContain('Security Notice');
        expect(res.html).toContain('Connect With RootP2P');
      },
    );
  });

  /**
   * The anti-phishing code (questions round profilemock1, Q1).
   *
   * The profile screen promised that an email without this exact code is
   * fraudulent. Nothing printed one, so the promise was false for every
   * message. These are the templates that make it true.
   */
  describe('the anti-phishing code', () => {
    const purposes: OtpEmailPurpose[] = [
      'REGISTER',
      'LOGIN',
      'RESET_PASSWORD',
      'ADMIN_2FA',
    ];

    it.each(purposes)('prints the account\'s code in a %s email', (purpose) => {
      const res = renderOtpEmail({
        purpose,
        code: '482913',
        ttlMinutes: 10,
        recipientEmail: 'user@example.com',
        displayName: 'Aarav',
        antiPhishingCode: 'ROOT-SAFE-92',
      });

      expect(res.html).toContain('ROOT-SAFE-92');
      expect(res.html).toContain('Anti-phishing code');
      expect(res.text).toContain('ROOT-SAFE-92');
    });

    it('prints it in a notification email too', () => {
      const res = renderNotificationEmail({
        type: 'ORDER_COMPLETED',
        title: 'Order complete',
        body: 'Your order settled.',
        recipientEmail: 'user@example.com',
        displayName: 'Neha',
        antiPhishingCode: 'NEHA-99',
      });

      expect(res.html).toContain('NEHA-99');
      expect(res.text).toContain('NEHA-99');
    });

    it('prints it in the welcome email', () => {
      const res = renderWelcomeEmail({
        recipientEmail: 'user@example.com',
        displayName: 'Rohan',
        antiPhishingCode: 'ROHAN-7',
      });

      expect(res.html).toContain('ROHAN-7');
      expect(res.text).toContain('ROHAN-7');
    });

    /** An account that set none must not be told to look for one. */
    it('claims nothing when the account has not set a code', () => {
      const res = renderOtpEmail({
        purpose: 'LOGIN',
        code: '482913',
        ttlMinutes: 10,
        recipientEmail: 'user@example.com',
        displayName: 'Aarav',
      });

      expect(res.html).not.toContain('Anti-phishing code');
      expect(res.text.toLowerCase()).not.toContain('anti-phishing');
    });

    /** It lands in the email as markup; a crafted code must not. */
    it('escapes the code rather than trusting it', () => {
      const res = renderOtpEmail({
        purpose: 'LOGIN',
        code: '482913',
        ttlMinutes: 10,
        recipientEmail: 'user@example.com',
        antiPhishingCode: '<b>X</b>',
      });

      expect(res.html).not.toContain('<b>X</b>');
      expect(res.html).toContain('&lt;b&gt;X&lt;/b&gt;');
    });
  });

  describe('transactional & operational notification templates', () => {
    const events: {
      type: NotificationEventType;
      expectedBadge: string;
      expectedPath: string;
    }[] = [
      {
        type: 'DEPOSIT',
        expectedBadge: 'DEPOSIT CREDITED',
        expectedPath: '/customer/wallet',
      },
      {
        type: 'WITHDRAWAL',
        expectedBadge: 'WITHDRAWAL UPDATE',
        expectedPath: '/customer/wallet',
      },
      {
        type: 'SETTLEMENT',
        expectedBadge: 'P2P SETTLEMENT',
        expectedPath: '/customer/orders',
      },
      {
        type: 'DISPUTE',
        expectedBadge: 'DISPUTE RESOLUTION',
        expectedPath: '/customer/orders',
      },
      {
        type: 'GIFT_CARD',
        expectedBadge: 'DIGITAL VOUCHER',
        expectedPath: '/customer/gift-cards',
      },
      {
        type: 'RECHARGE',
        expectedBadge: 'BILL & RECHARGE',
        expectedPath: '/customer/bills',
      },
      {
        type: 'SECURITY',
        expectedBadge: 'SECURITY ALERT',
        expectedPath: '/customer/profile',
      },
      {
        type: 'SYSTEM',
        expectedBadge: 'PLATFORM NOTICE',
        expectedPath: '/customer/dashboard',
      },
    ];

    it.each(events)(
      'renders tailored theme, badge, and CTA route for $type',
      ({ type, expectedBadge, expectedPath }) => {
        const res = renderNotificationEmail({
          type,
          title: `${type} event update`,
          body: '250.00 USDT settled successfully.',
          recipientEmail: 'trader@example.com',
          displayName: 'Neha',
          createdAt: '2026-12-18T01:30:00.000Z',
          config: { appUrl: 'https://app.rootp2p.test' },
        });

        expect(res.subject).toBe(`${type} event update`);
        expect(res.html).toContain(expectedBadge.replaceAll('&', '&amp;'));
        expect(res.html).toContain(`https://app.rootp2p.test${expectedPath}`);
        expect(res.html).toContain('2026-12-18 01:30:00 UTC');
        expect(res.text).toContain(`[${expectedBadge}]`);
        expect(res.text).toContain(`https://app.rootp2p.test${expectedPath}`);
      },
    );

    it('gracefully falls back to SYSTEM styling for unknown event types', () => {
      const res = renderNotificationEmail({
        type: 'CUSTOM_FUTURE_EVENT',
        title: 'Custom alert',
        body: 'Details here.',
        recipientEmail: 'user@example.com',
      });

      expect(res.html).toContain('PLATFORM NOTICE');
      expect(res.html).toContain('Hello,');
    });
  });

  describe('footer social media icons & links', () => {
    it('includes X, Telegram, Discord, Instagram, and LinkedIn icons and links in the bottom footer', () => {
      const res = renderWelcomeEmail({
        recipientEmail: 'newuser@example.com',
        displayName: 'Rohan',
      });

      for (const network of [
        'X',
        'Telegram',
        'Discord',
        'Instagram',
        'LinkedIn',
      ]) {
        expect(res.html).toContain(`aria-label="${network}"`);
        expect(res.text).toContain(`- ${network}:`);
      }

      expect(res.html).toContain('https://x.com/ROOTP2P');
      expect(res.html).toContain('https://t.me/Rootp2pofficial');
      expect(res.html).toContain('https://discord.gg/rootp2p');
      expect(res.html).toContain('https://instagram.com/rootp2p');
      expect(res.html).toContain('https://linkedin.com/company/rootp2p');
      expect(res.html).toContain('mailto:support@rootp2p.com');
      expect(res.text).toContain('Support: support@rootp2p.com');
    });
  });

  describe('inline CID logo attachment', () => {
    it('references cid:rootp2p-logo and attaches the bundled JPEG by default', () => {
      const res = renderOtpEmail({
        purpose: 'LOGIN',
        code: '123456',
        ttlMinutes: 10,
        recipientEmail: 'user@example.com',
      });

      expect(res.html).toContain('src="cid:rootp2p-logo"');
      expect(res.attachments).toHaveLength(1);
      expect(res.attachments?.[0]).toMatchObject({
        filename: 'rootp2p-email-logo.jpg',
        contentType: 'image/jpeg',
        contentId: 'rootp2p-logo',
      });
      expect(res.attachments?.[0].content.length).toBeGreaterThan(1000);
    });

    it('uses an explicit logoUrl override without attaching the bundled logo', () => {
      const res = renderWelcomeEmail({
        recipientEmail: 'user@example.com',
        config: { logoUrl: 'https://app.rootp2p.com/custom-logo.png' },
      });

      expect(res.html).toContain('src="https://app.rootp2p.com/custom-logo.png"');
      expect(res.attachments).toBeUndefined();
    });
  });

  describe('XSS safety', () => {
    it('escapes HTML tags across user-controlled and event-controlled strings', () => {
      const res = renderNotificationEmail({
        type: 'DISPUTE',
        title: '<script>alert(1)</script>',
        body: 'Reason: <img src=x onerror=alert(2)>',
        recipientEmail: 'x@example.com',
        displayName: '<b>Admin</b>',
      });

      expect(res.html).not.toContain('<script>');
      expect(res.html).not.toContain('<img src=x');
      expect(res.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
      expect(res.html).toContain('&lt;b&gt;Admin&lt;/b&gt;');
    });
  });
});
