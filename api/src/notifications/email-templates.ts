import type { EmailAttachment } from '../auth/v1/email-sender';
import { formatNotificationAmounts } from '../money/money';
import {
  ROOTP2P_EMAIL_LOGO_ATTACHMENT,
  ROOTP2P_EMAIL_LOGO_CID,
} from './email-logo';

/**
 * Transactional & security email template engine (PRD §10).
 *
 * Designed using bulletproof email HTML principles:
 * - Table-based 600px centered container for Outlook, Gmail, Apple Mail, and mobile clients
 * - Preheader snippet + spacer text so inbox previews show meaningful context
 * - Inline CSS + system UI font stack with tabular monospace numerals for OTPs & money
 * - Strict HTML escaping on every interpolated value (zero raw user HTML injection)
 * - Plain-text counterpart returned alongside HTML for accessibility & deliverability
 * - Footer social media icon badges that render reliably even when clients block external images
 */

export type OtpEmailPurpose =
  | 'REGISTER'
  | 'LOGIN'
  | 'RESET_PASSWORD'
  | 'ADMIN_2FA'
  | 'SECURITY_CHANGE'
  | 'ACTION_2FA';

export type NotificationEventType =
  | 'DEPOSIT'
  | 'WITHDRAWAL'
  | 'SETTLEMENT'
  | 'DISPUTE'
  | 'GIFT_CARD'
  | 'RECHARGE'
  | 'SECURITY'
  | 'SYSTEM';

export interface SocialLinkItem {
  id: 'x' | 'telegram' | 'discord' | 'instagram' | 'linkedin';
  label: string;
  glyph: string;
  bgColor: string;
  url: string;
}

export interface EmailBrandConfig {
  platformName: string;
  appUrl: string;
  logoUrl: string;
  supportEmail: string;
  socialLinks: SocialLinkItem[];
}

export interface RenderedEmail {
  subject: string;
  preheader: string;
  text: string;
  html: string;
  attachments?: EmailAttachment[];
}

export interface OtpEmailInput {
  purpose: OtpEmailPurpose;
  code: string;
  ttlMinutes: number;
  recipientEmail: string;
  displayName?: string | null;
  /** The account's own code, printed so the reader can check this email. */
  antiPhishingCode?: string | null;
  config?: Partial<EmailBrandConfig>;
}

export interface NotificationEmailInput {
  type: string;
  title: string;
  body: string;
  recipientEmail: string;
  displayName?: string | null;
  antiPhishingCode?: string | null;
  createdAt?: Date | string | null;
  ctaLabel?: string;
  ctaPath?: string;
  config?: Partial<EmailBrandConfig>;
}

export interface WelcomeEmailInput {
  recipientEmail: string;
  displayName?: string | null;
  antiPhishingCode?: string | null;
  config?: Partial<EmailBrandConfig>;
}

interface EventTheme {
  badge: string;
  accentHex: string;
  badgeBg: string;
  badgeText: string;
  iconGlyph: string;
  ctaLabel: string;
  ctaPath: string;
  securityNote: string;
}

export const EMAIL_EVENT_CATALOG = [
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
] as const;

const OTP_META: Record<
  OtpEmailPurpose,
  {
    subject: (brand: string) => string;
    badge: string;
    headline: string;
    intro: (brand: string) => string;
    accentHex: string;
    badgeBg: string;
    badgeText: string;
    securityTip: string;
  }
> = {
  REGISTER: {
    subject: (brand) => `Verify your ${brand} email address`,
    badge: 'EMAIL VERIFICATION',
    headline: 'Confirm your email address',
    intro: (brand) =>
      `Welcome to ${brand}. Enter the 6-digit verification code below to activate your account and continue setting up two-factor security.`,
    accentHex: '#6366f1',
    badgeBg: '#eef2ff',
    badgeText: '#4338ca',
    securityTip:
      'If you did not create a new account, you can safely ignore this email — no account will be activated without this code.',
  },
  LOGIN: {
    subject: (brand) => `Your ${brand} sign-in verification code`,
    badge: 'SIGN-IN CODE',
    headline: 'Approve your sign-in request',
    intro: (brand) =>
      `Use the one-time verification code below to finish signing in to your ${brand} account.`,
    accentHex: '#f59e0b',
    badgeBg: '#fef3c7',
    badgeText: '#b45309',
    securityTip:
      'Never share this verification code with anyone, including support staff. If you did not attempt to sign in, reset your password immediately.',
  },
  RESET_PASSWORD: {
    subject: (brand) => `Reset your ${brand} password`,
    badge: 'PASSWORD RESET',
    headline: 'Password reset verification',
    intro: (brand) =>
      `We received a request to reset the password on your ${brand} account. Enter the security code below to set a new password.`,
    accentHex: '#e11d48',
    badgeBg: '#ffe4e6',
    badgeText: '#be123c',
    securityTip:
      'If you did not request a password reset, your password has not changed. Secure your mailbox and contact support if this repeats.',
  },
  ADMIN_2FA: {
    subject: (brand) => `${brand} Admin Console verification code`,
    badge: 'PRIVILEGED ACCESS',
    headline: 'Confirm admin session access',
    intro: (brand) =>
      `Enter the verification code below to authenticate your ${brand} Admin Console session.`,
    accentHex: '#7c3aed',
    badgeBg: '#f3e8ff',
    badgeText: '#6d28d9',
    securityTip:
      'Admin authentication attempts are audit-logged. If you did not initiate this request, lock the staff account immediately.',
  },
  SECURITY_CHANGE: {
    subject: (brand) => `Verify your ${brand} security preference change`,
    badge: 'SECURITY CHANGE',
    headline: 'Confirm verification method update',
    intro: (brand) =>
      `Enter the 6-digit code below to unlock changing your 2-factor verification method on ${brand}.`,
    accentHex: '#f59e0b',
    badgeBg: '#fef3c7',
    badgeText: '#b45309',
    securityTip:
      'If you did not request to change your 2FA preference, do not share this code and review your active sessions right away.',
  },
  ACTION_2FA: {
    subject: (brand) => `Your ${brand} withdrawal verification code`,
    badge: 'TRANSACTION 2FA',
    headline: 'Authorize your money action',
    intro: (brand) =>
      `Use the one-time code below to authorize your withdrawal or payout address change on ${brand}.`,
    accentHex: '#0ea5e9',
    badgeBg: '#e0f2fe',
    badgeText: '#0369a1',
    securityTip:
      'Never share this code with anyone. If you did not initiate this withdrawal or address change, change your password immediately.',
  },
};

const NOTIFICATION_THEMES: Record<NotificationEventType, EventTheme> = {
  DEPOSIT: {
    badge: 'DEPOSIT CREDITED',
    accentHex: '#10b981',
    badgeBg: '#d1fae5',
    badgeText: '#047857',
    iconGlyph: '↓',
    ctaLabel: 'Open Wallet Vault',
    ctaPath: '/customer/wallet',
    securityNote:
      'On-chain BEP-20 deposits are credited after finalized block confirmation on BNB Smart Chain.',
  },
  WITHDRAWAL: {
    badge: 'WITHDRAWAL UPDATE',
    accentHex: '#0ea5e9',
    badgeBg: '#e0f2fe',
    badgeText: '#0369a1',
    iconGlyph: '↑',
    ctaLabel: 'Check Withdrawal Status',
    ctaPath: '/customer/wallet',
    securityNote:
      'Only withdraw to verified BEP-20 addresses on your allowlist. Report unrecognized withdrawal requests immediately.',
  },
  SETTLEMENT: {
    badge: 'P2P SETTLEMENT',
    accentHex: '#059669',
    badgeBg: '#d1fae5',
    badgeText: '#065f46',
    iconGlyph: '⇄',
    ctaLabel: 'View Order Receipt',
    ctaPath: '/customer/orders',
    securityNote:
      'Your escrow ledger balance has updated automatically. Keep your UTR and order ID handy for accounting.',
  },
  DISPUTE: {
    badge: 'DISPUTE RESOLUTION',
    accentHex: '#e11d48',
    badgeBg: '#ffe4e6',
    badgeText: '#be123c',
    iconGlyph: '⚖',
    ctaLabel: 'Inspect Dispute Outcome',
    ctaPath: '/customer/orders',
    securityNote:
      'All arbitration rulings are final, backed by ledger journals, and recorded in the platform audit trail.',
  },
  GIFT_CARD: {
    badge: 'DIGITAL VOUCHER',
    accentHex: '#f59e0b',
    badgeBg: '#fef3c7',
    badgeText: '#b45309',
    iconGlyph: '🎁',
    ctaLabel: 'View My Vouchers',
    ctaPath: '/customer/gift-cards/orders',
    securityNote:
      'For your protection, sealed gift card codes and PINs are never sent in email text — reveal them safely inside your account.',
  },
  RECHARGE: {
    badge: 'BILL & RECHARGE',
    accentHex: '#d97706',
    badgeBg: '#fef3c7',
    badgeText: '#b45309',
    iconGlyph: '⚡',
    ctaLabel: 'View Bill Receipt',
    ctaPath: '/customer/bills',
    securityNote:
      'Operator reference IDs and USDT conversion rates are stored permanently in your recharge history.',
  },
  SECURITY: {
    badge: 'SECURITY ALERT',
    accentHex: '#dc2626',
    badgeBg: '#fee2e2',
    badgeText: '#b91c1c',
    iconGlyph: '🛡',
    ctaLabel: 'Review Account Security',
    ctaPath: '/customer/profile',
    securityNote:
      'If you did not authorize this security event, change your password, revoke active sessions, and contact support immediately.',
  },
  SYSTEM: {
    badge: 'PLATFORM NOTICE',
    accentHex: '#4f46e5',
    badgeBg: '#eef2ff',
    badgeText: '#3730a3',
    iconGlyph: '★',
    ctaLabel: 'Open Dashboard',
    ctaPath: '/customer/dashboard',
    securityNote:
      'You are receiving this operational notice because email notifications are enabled for your account.',
  },
};

export function emailBrandConfigFrom(
  env: Record<string, string | undefined> = process.env,
  overrides?: Partial<EmailBrandConfig>,
): EmailBrandConfig {
  const platformName =
    overrides?.platformName?.trim() ||
    env.PLATFORM_NAME?.trim() ||
    'RootP2P';
  const rawAppUrl =
    overrides?.appUrl?.trim() ||
    env.APP_URL?.trim() ||
    env.WEB_URL?.trim() ||
    'https://rootp2p.app';
  const appUrl = rawAppUrl.replace(/\/+$/, '');
  const logoUrl =
    overrides?.logoUrl?.trim() ||
    env.LOGO_URL?.trim() ||
    `cid:${ROOTP2P_EMAIL_LOGO_CID}`;
  const supportEmail =
    overrides?.supportEmail?.trim() ||
    env.SUPPORT_EMAIL?.trim() ||
    'support@rootp2p.com';

  const defaultSocials: SocialLinkItem[] = [
    {
      id: 'x',
      label: 'X',
      glyph: '𝕏',
      bgColor: '#0f172a',
      url: env.SOCIAL_X_URL?.trim() || 'https://x.com/ROOTP2P',
    },
    {
      id: 'telegram',
      label: 'Telegram',
      glyph: '✈',
      bgColor: '#229ED9',
      url: env.SOCIAL_TELEGRAM_URL?.trim() || 'https://t.me/Rootp2pofficial',
    },
    {
      id: 'discord',
      label: 'Discord',
      glyph: '◈',
      bgColor: '#5865F2',
      url: env.SOCIAL_DISCORD_URL?.trim() || 'https://discord.gg/rootp2p',
    },
    {
      id: 'instagram',
      label: 'Instagram',
      glyph: '◎',
      bgColor: '#E1306C',
      url:
        env.SOCIAL_INSTAGRAM_URL?.trim() ||
        'https://instagram.com/rootp2p',
    },
    {
      id: 'linkedin',
      label: 'LinkedIn',
      glyph: 'in',
      bgColor: '#0A66C2',
      url:
        env.SOCIAL_LINKEDIN_URL?.trim() ||
        'https://linkedin.com/company/rootp2p',
    },
  ];

  return {
    platformName,
    appUrl,
    logoUrl,
    supportEmail,
    socialLinks: overrides?.socialLinks ?? defaultSocials,
  };
}

/**
 * The plain-text half of the anti-phishing check.
 *
 * A reader on a text-only client is exactly the reader a phishing email
 * hopes for, so the code goes in both renderings or in neither. Empty when
 * no code is set, which spreads to nothing.
 */
function antiPhishingLines(code?: string | null): string[] {
  if (!code) return [];
  return [``, `Anti-phishing code: ${code} — an email from us without it is not from us.`];
}

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHref(url: string): string {
  const trimmed = url.trim();
  if (/^(https?:\/\/|mailto:)/i.test(trimmed)) return escapeHtml(trimmed);
  return '#';
}

function safeImgSrc(url: string): string {
  const trimmed = url.trim();
  if (/^(https?:\/\/|cid:[A-Za-z0-9._-]+$)/i.test(trimmed)) {
    return escapeHtml(trimmed);
  }
  return '#';
}

function attachmentsForBrand(
  brand: EmailBrandConfig,
): EmailAttachment[] | undefined {
  if (brand.logoUrl === `cid:${ROOTP2P_EMAIL_LOGO_CID}`) {
    return [ROOTP2P_EMAIL_LOGO_ATTACHMENT];
  }
  return undefined;
}

function greetingLine(displayName?: string | null): string {
  const clean = displayName?.trim();
  if (!clean) return 'Hello,';
  return `Hi ${clean},`;
}

function resolveTheme(rawType: string): EventTheme {
  const normalized = rawType.trim().toUpperCase() as NotificationEventType;
  return NOTIFICATION_THEMES[normalized] ?? NOTIFICATION_THEMES.SYSTEM;
}

function sanitizeEmailBody(rawBody: string, platformName: string): string {
  const withFriendlyPaths = rawBody
    .replace(
      /View it at \/v1\/store\/orders\/[A-Za-z0-9-]+\/code\.?/gi,
      `Open My Vouchers in your ${platformName} account to reveal your code securely.`,
    )
    .replace(
      /\/v1\/store\/orders\/[A-Za-z0-9-]+\/code/gi,
      `My Vouchers`,
    );
  return formatNotificationAmounts(withFriendlyPaths);
}

function formatUtcTimestamp(input?: Date | string | null): string {
  const date = input ? new Date(input) : new Date();
  if (Number.isNaN(date.getTime())) return new Date().toISOString();
  return `${date.toISOString().replace('T', ' ').slice(0, 19)} UTC`;
}

function renderSocialFooterHtml(brand: EmailBrandConfig): string {
  const cells = brand.socialLinks
    .map(
      (item) => `
      <td align="center" valign="top" class="social-cell" style="padding: 0 6px;">
        <a href="${safeHref(item.url)}" target="_blank" rel="noopener noreferrer" style="text-decoration: none; display: inline-block; text-align: center;" aria-label="${escapeHtml(item.label)}">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin: 0 auto;">
            <tr>
              <td align="center" valign="middle" width="34" height="34" style="width: 34px; height: 34px; border-radius: 999px; background-color: ${escapeHtml(item.bgColor)}; color: #ffffff; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 13px; font-weight: 800; line-height: 34px; text-align: center;">
                ${escapeHtml(item.glyph)}
              </td>
            </tr>
            <tr>
              <td align="center" style="padding-top: 5px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 10px; font-weight: 600; color: #64748b; letter-spacing: 0.01em; white-space: nowrap;">
                ${escapeHtml(item.label)}
              </td>
            </tr>
          </table>
        </a>
      </td>`,
    )
    .join('');

  return `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin: 0 auto; max-width: 100%;">
      <tr>${cells}</tr>
    </table>`;
}

function wrapEmailShell(params: {
  brand: EmailBrandConfig;
  subject: string;
  preheader: string;
  badgeText: string;
  badgeBg: string;
  badgeColor: string;
  accentHex: string;
  greeting: string;
  headline: string;
  intro: string;
  centerBlockHtml: string;
  cta?: { label: string; url: string; colorHex: string };
  securityTip: string;
  /**
   * Printed under the security notice when the account has set one. Absent
   * means absent: an email that tells the reader to look for a code they
   * never chose teaches them to wave the check through.
   */
  antiPhishingCode?: string | null;
  recipientEmail: string;
}): string {
  const {
    brand,
    subject,
    preheader,
    badgeText,
    badgeBg,
    badgeColor,
    accentHex,
    greeting,
    headline,
    intro,
    centerBlockHtml,
    cta,
    securityTip,
    antiPhishingCode,
    recipientEmail,
  } = params;

  const year = new Date().getUTCFullYear();
  const appHref = safeHref(brand.appUrl);
  const supportHref = safeHref(`mailto:${brand.supportEmail}`);
  const securityHref = safeHref(`${brand.appUrl}/customer/profile`);

  /**
   * The account's own word, in the one box a reader already looks at for
   * safety advice. Nothing is printed when no code is set — see the field's
   * note on the parameter.
   */
  const antiPhishingHtml = antiPhishingCode
    ? `<div style="margin-top: 10px; padding-top: 10px; border-top: 1px solid #fde68a; font-size: 12px; line-height: 1.55; color: #78350f;">
                      Anti-phishing code:
                      <strong style="font-family: 'SFMono-Regular', Consolas, monospace; letter-spacing: 0.08em;">${escapeHtml(antiPhishingCode)}</strong>
                      — an email from us without it is not from us.
                    </div>`
    : '';

  const ctaHtml = cta
    ? `
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin: 22px 0 6px 0;">
        <tr>
          <td align="left">
            <a href="${safeHref(cta.url)}" target="_blank" rel="noopener noreferrer" class="cta-btn" style="display: inline-block; background-color: ${escapeHtml(cta.colorHex)}; color: #0b1020; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 14px; font-weight: 800; line-height: 1.2; text-decoration: none; padding: 14px 26px; border-radius: 12px; letter-spacing: 0.01em; text-align: center; box-sizing: border-box;">
              ${escapeHtml(cta.label)} &rarr;
            </a>
          </td>
        </tr>
      </table>`
    : '';

  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <meta name="color-scheme" content="light" />
  <meta name="supported-color-schemes" content="light" />
  <title>${escapeHtml(subject)}</title>
  <style type="text/css">
    body, table, td, p, a { -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
    img { -ms-interpolation-mode: bicubic; border: 0; outline: none; text-decoration: none; }
    @media only screen and (max-width: 480px) {
      .email-outer { padding: 14px 8px !important; }
      .email-card { border-radius: 16px !important; }
      .email-pad { padding: 20px 16px !important; }
      .email-header { padding: 16px !important; }
      .email-h1 { font-size: 20px !important; }
      .cta-btn { display: block !important; width: 100% !important; padding: 14px 18px !important; }
      .social-cell { padding: 0 4px !important; }
      .otp-code { font-size: 28px !important; letter-spacing: 6px !important; padding-left: 6px !important; }
    }
  </style>
</head>
<body style="margin: 0; padding: 0; background-color: #f1f5f9; -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale;">
  <!-- Hidden Preheader Text -->
  <div style="display: none; font-size: 1px; color: #f1f5f9; line-height: 1px; max-height: 0px; max-width: 0px; opacity: 0; overflow: hidden;">
    ${escapeHtml(preheader)}
    &nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;
  </div>

  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" class="email-outer" style="background-color: #f1f5f9; padding: 24px 12px;">
    <tr>
      <td align="center" valign="top">
        <!-- Main 600px Email Card -->
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" class="email-card" style="max-width: 600px; width: 100%; background-color: #ffffff; border-radius: 20px; overflow: hidden; border: 1px solid #e2e8f0; box-shadow: 0 8px 24px rgba(15, 23, 42, 0.06);">
          <!-- Top Accent Bar -->
          <tr>
            <td height="5" style="height: 5px; background-color: ${escapeHtml(accentHex)}; font-size: 0; line-height: 0;">&nbsp;</td>
          </tr>

          <!-- Masthead Header (matches website RootP2P logo cleanly on mobile & desktop) -->
          <tr>
            <td class="email-header" style="background-color: #0b1020; padding: 20px 24px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
                <tr>
                  <td align="left" valign="middle">
                    <a href="${appHref}" target="_blank" rel="noopener noreferrer" style="text-decoration: none; display: inline-block;">
                      <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                        <tr>
                          <td align="center" valign="middle" width="40" height="40" style="width: 40px; height: 40px;">
                            <img src="${safeImgSrc(brand.logoUrl)}" alt="${escapeHtml(brand.platformName)}" width="40" height="40" style="display: block; width: 40px; height: 40px; border-radius: 10px; object-fit: cover; border: 1px solid rgba(251, 146, 60, 0.45);" />
                          </td>
                          <td style="padding-left: 12px;" valign="middle">
                            <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 19px; font-weight: 900; color: #f8fafc; letter-spacing: -0.03em; line-height: 1.15;">
                              Root<span style="color: #f59e0b;">P2P</span>
                            </div>
                            <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 10px; font-weight: 700; color: #94a3b8; letter-spacing: 0.14em; text-transform: uppercase; margin-top: 2px;">
                              P2P Liquidity
                            </div>
                          </td>
                        </tr>
                      </table>
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Primary Content Area -->
          <tr>
            <td class="email-pad" style="padding: 26px 24px 22px 24px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
              <div style="margin: 0 0 14px 0;">
                <span style="display: inline-block; padding: 5px 11px; border-radius: 999px; background-color: ${escapeHtml(badgeBg)}; color: ${escapeHtml(badgeColor)}; font-size: 10px; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; white-space: nowrap;">
                  ${escapeHtml(badgeText)}
                </span>
              </div>
              <p style="margin: 0 0 6px 0; font-size: 14px; font-weight: 600; color: #64748b;">
                ${escapeHtml(greeting)}
              </p>
              <h1 class="email-h1" style="margin: 0 0 12px 0; font-size: 22px; font-weight: 800; color: #0f172a; line-height: 1.3; letter-spacing: -0.02em;">
                ${escapeHtml(headline)}
              </h1>
              <p style="margin: 0 0 22px 0; font-size: 15px; line-height: 1.6; color: #475569;">
                ${escapeHtml(intro)}
              </p>

              ${centerBlockHtml}

              ${ctaHtml}

              <!-- Security & Anti-Phishing Notice -->
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-top: 24px; background-color: #fffbeb; border: 1px solid #fde68a; border-radius: 12px;">
                <tr>
                  <td style="padding: 14px 16px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
                    <div style="font-size: 11px; font-weight: 800; color: #92400e; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 4px;">
                      Security Notice
                    </div>
                    <p style="margin: 0; font-size: 12px; line-height: 1.55; color: #78350f;">
                      ${escapeHtml(securityTip)}
                    </p>
                    ${antiPhishingHtml}
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Footer with Social Media Icons & Platform Links -->
          <tr>
            <td class="email-pad" style="background-color: #f8fafc; border-top: 1px solid #e2e8f0; padding: 24px 24px; text-align: center; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
              <p style="margin: 0 0 14px 0; font-size: 11px; font-weight: 800; color: #475569; text-transform: uppercase; letter-spacing: 0.08em;">
                Connect With ${escapeHtml(brand.platformName)}
              </p>

              ${renderSocialFooterHtml(brand)}

              <p style="margin: 20px 0 12px 0; font-size: 12px; color: #64748b; line-height: 1.6;">
                <a href="${appHref}" target="_blank" rel="noopener noreferrer" style="color: #4f46e5; text-decoration: none; font-weight: 600;">Open App</a>
                &nbsp;&middot;&nbsp;
                <a href="${securityHref}" target="_blank" rel="noopener noreferrer" style="color: #4f46e5; text-decoration: none; font-weight: 600;">Security Center</a>
                &nbsp;&middot;&nbsp;
                <a href="${supportHref}" style="color: #4f46e5; text-decoration: none; font-weight: 600;">Contact Support</a>
              </p>

              <p style="margin: 0 0 6px 0; font-size: 11px; color: #94a3b8; line-height: 1.5;">
                Sent to <span style="color: #64748b; font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace;">${escapeHtml(recipientEmail)}</span> as an automated account &amp; transaction notice.
              </p>
              <p style="margin: 0; font-size: 11px; color: #94a3b8;">
                &copy; ${year} ${escapeHtml(brand.platformName)}. All rights reserved.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function buildSocialPlainTextFooter(brand: EmailBrandConfig): string {
  const socialLines = brand.socialLinks
    .map((s) => `  - ${s.label}: ${s.url}`)
    .join('\n');
  return [
    `---`,
    `Connect with ${brand.platformName}:`,
    socialLines,
    ``,
    `App: ${brand.appUrl}`,
    `Support: ${brand.supportEmail}`,
  ].join('\n');
}

/**
 * Render an OTP / authentication verification email for REGISTER, LOGIN,
 * RESET_PASSWORD, or ADMIN_2FA.
 */
export function renderOtpEmail(input: OtpEmailInput): RenderedEmail {
  const brand = emailBrandConfigFrom(process.env, input.config);
  const meta = OTP_META[input.purpose];
  const subject = meta.subject(brand.platformName);
  const preheader = `Your ${brand.platformName} code is ${input.code}. Valid for ${input.ttlMinutes} minutes.`;
  const intro = meta.intro(brand.platformName);

  const centerBlockHtml = `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: #f8fafc; border: 1.5px dashed #cbd5e1; border-radius: 16px;">
      <tr>
        <td align="center" style="padding: 24px 20px;">
          <div style="font-size: 11px; font-weight: 800; color: #64748b; text-transform: uppercase; letter-spacing: 0.1em; margin-bottom: 10px;">
            One-Time Verification Code
          </div>
          <div class="otp-code" style="font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace; font-size: 34px; font-weight: 900; letter-spacing: 8px; color: #0f172a; line-height: 1.2; padding-left: 8px;">
            ${escapeHtml(input.code)}
          </div>
          <div style="margin-top: 12px;">
            <span style="display: inline-block; padding: 4px 12px; border-radius: 999px; background-color: #ffffff; border: 1px solid #e2e8f0; font-size: 12px; font-weight: 700; color: #475569;">
              Expires in ${input.ttlMinutes} minutes
            </span>
          </div>
        </td>
      </tr>
    </table>`;

  const html = wrapEmailShell({
    brand,
    subject,
    preheader,
    badgeText: meta.badge,
    badgeBg: meta.badgeBg,
    badgeColor: meta.badgeText,
    accentHex: meta.accentHex,
    greeting: greetingLine(input.displayName),
    headline: meta.headline,
    intro,
    centerBlockHtml,
    securityTip: meta.securityTip,
    antiPhishingCode: input.antiPhishingCode,
    recipientEmail: input.recipientEmail,
  });

  const text = [
    `${input.code} — it expires in ${input.ttlMinutes} minutes. If you did not ask for this, ignore it.`,
    ``,
    `${meta.headline}`,
    `${intro}`,
    ``,
    `Security Notice: ${meta.securityTip}`,
    ...antiPhishingLines(input.antiPhishingCode),
    ``,
    buildSocialPlainTextFooter(brand),
  ].join('\n');

  return {
    subject,
    preheader,
    text,
    html,
    attachments: attachmentsForBrand(brand),
  };
}

/**
 * Render an event notification email (DEPOSIT, WITHDRAWAL, SETTLEMENT,
 * DISPUTE, GIFT_CARD, RECHARGE, SECURITY, SYSTEM).
 */
export function renderNotificationEmail(
  input: NotificationEmailInput,
): RenderedEmail {
  const brand = emailBrandConfigFrom(process.env, input.config);
  const theme = resolveTheme(input.type);
  const cleanTitle = formatNotificationAmounts(input.title);
  const cleanBody = sanitizeEmailBody(input.body, brand.platformName);
  const subject = cleanTitle;
  const preheader = cleanBody.slice(0, 140);
  const ctaLabel = input.ctaLabel ?? theme.ctaLabel;
  const ctaUrl = `${brand.appUrl}${input.ctaPath ?? theme.ctaPath}`;
  const timestamp = formatUtcTimestamp(input.createdAt);

  const centerBlockHtml = `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-left: 4px solid ${escapeHtml(theme.accentHex)}; border-radius: 14px;">
      <tr>
        <td style="padding: 18px 20px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
          <div style="margin-bottom: 10px;">
            <span style="display: inline-block; padding: 3px 9px; border-radius: 999px; background-color: ${escapeHtml(theme.badgeBg)}; color: ${escapeHtml(theme.badgeText)}; font-size: 10px; font-weight: 800; letter-spacing: 0.05em;">
              ${escapeHtml(theme.iconGlyph)}&nbsp;&nbsp;${escapeHtml(theme.badge)}
            </span>
          </div>
          <p style="margin: 0 0 12px 0; font-size: 15px; line-height: 1.65; font-weight: 600; color: #0f172a;">
            ${escapeHtml(cleanBody)}
          </p>
          <div style="font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace; font-size: 11px; color: #64748b; border-top: 1px solid #e2e8f0; padding-top: 10px;">
            ${escapeHtml(timestamp)}
          </div>
        </td>
      </tr>
    </table>`;

  const html = wrapEmailShell({
    brand,
    subject,
    preheader,
    badgeText: theme.badge,
    badgeBg: theme.badgeBg,
    badgeColor: theme.badgeText,
    accentHex: theme.accentHex,
    greeting: greetingLine(input.displayName),
    headline: cleanTitle,
    intro: `Here is the latest update on your ${brand.platformName} account:`,
    centerBlockHtml,
    cta: {
      label: ctaLabel,
      url: ctaUrl,
      colorHex: theme.accentHex,
    },
    securityTip: theme.securityNote,
    antiPhishingCode: input.antiPhishingCode,
    recipientEmail: input.recipientEmail,
  });

  const text = [
    `${greetingLine(input.displayName)}`,
    ``,
    `[${theme.badge}] ${cleanTitle}`,
    `Time: ${timestamp}`,
    ``,
    `${cleanBody}`,
    ``,
    `${ctaLabel}: ${ctaUrl}`,
    ``,
    `Note: ${theme.securityNote}`,
    ...antiPhishingLines(input.antiPhishingCode),
    ``,
    buildSocialPlainTextFooter(brand),
  ].join('\n');

  return {
    subject,
    preheader,
    text,
    html,
    attachments: attachmentsForBrand(brand),
  };
}

/**
 * Render an onboarding welcome email once a user completes registration or
 * Google verification.
 */
export function renderWelcomeEmail(input: WelcomeEmailInput): RenderedEmail {
  const brand = emailBrandConfigFrom(process.env, input.config);
  const subject = `Welcome to ${brand.platformName} — your account is ready`;
  const preheader = `Start trading P2P USDT, redeeming gift cards, and managing your BEP-20 wallet.`;
  const ctaUrl = `${brand.appUrl}/customer/dashboard`;

  const centerBlockHtml = `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 14px;">
      <tr>
        <td style="padding: 18px 20px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
          <p style="margin: 0 0 10px 0; font-size: 13px; font-weight: 800; color: #0f172a; text-transform: uppercase; letter-spacing: 0.05em;">
            Getting Started Checklist
          </p>
          <p style="margin: 0 0 8px 0; font-size: 14px; color: #334155; line-height: 1.5;">
            1. <strong>Enable Authenticator (2FA)</strong> to unlock deposits, withdrawals, and P2P escrow.
          </p>
          <p style="margin: 0 0 8px 0; font-size: 14px; color: #334155; line-height: 1.5;">
            2. <strong>Deposit USDT (BEP-20)</strong> or buy instantly through verified P2P merchant desks.
          </p>
          <p style="margin: 0; font-size: 14px; color: #334155; line-height: 1.5;">
            3. <strong>Explore Gift Cards &amp; Bill Pay</strong> using your live USDT balance.
          </p>
        </td>
      </tr>
    </table>`;

  const html = wrapEmailShell({
    brand,
    subject,
    preheader,
    badgeText: 'WELCOME',
    badgeBg: '#eef2ff',
    badgeColor: '#4338ca',
    accentHex: '#6366f1',
    greeting: greetingLine(input.displayName),
    headline: `Welcome to ${brand.platformName}`,
    intro: `Your account is active. You now have access to escrow-backed P2P liquidity, a BEP-20 USDT vault, gift cards, and instant bill payments.`,
    centerBlockHtml,
    cta: {
      label: `Launch ${brand.platformName}`,
      url: ctaUrl,
      colorHex: '#4f46e5',
    },
    securityTip: `Protect your funds by enrolling a TOTP authenticator app inside your Security Center before your first withdrawal.`,
    antiPhishingCode: input.antiPhishingCode,
    recipientEmail: input.recipientEmail,
  });

  const text = [
    `${greetingLine(input.displayName)}`,
    ``,
    `Welcome to ${brand.platformName}!`,
    `Your account is active. Enable 2FA in Security Center to unlock full wallet and P2P escrow features.`,
    ``,
    `Launch ${brand.platformName}: ${ctaUrl}`,
    ...antiPhishingLines(input.antiPhishingCode),
    ``,
    buildSocialPlainTextFooter(brand),
  ].join('\n');

  return {
    subject,
    preheader,
    text,
    html,
    attachments: attachmentsForBrand(brand),
  };
}
