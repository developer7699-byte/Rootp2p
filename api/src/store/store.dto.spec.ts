import { type ClassConstructor, plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { BuyGiftCardDto, ResolveHeldOrderDto, SetMarginDto } from './store.dto';

/**
 * The validation rules the `ValidationPipe` applies to the engine proxy's
 * bodies, tested where they are declared.
 *
 * These are not decoration. `ResolveHeldOrderDto` guards the one admin action
 * that can mark a customer's order delivered, and a guard that exists only in
 * the browser is not a guard: `curl`, a stale tab, or any regression on the
 * screen reaches the route directly.
 */
async function errorsOn<T extends object>(
  cls: ClassConstructor<T>,
  body: Record<string, unknown>,
): Promise<string[]> {
  const dto = plainToInstance(cls, body);
  const errors = await validate(dto, { whitelist: true });
  return errors.map((e) => e.property);
}

describe('ResolveHeldOrderDto', () => {
  it('accepts a COMPLETED resolution with no code, which the route decides on', async () => {
    // Resolving a *voucher* as delivered with nothing to deliver debits the
    // customer and seals nothing, and the engine does not catch it for us:
    // `resolve_manual_review` is `if code: order.encrypted_code = ...`
    // (`order_engine.py:794`). But a *top-up* has no code to type, so the
    // requirement cannot be decided from the body alone — it is enforced in
    // `StoreController.resolveHeldOrder`, where the row says which kind of
    // order this is. Both cases are covered in `store.controller.spec.ts`.
    await expect(
      errorsOn(ResolveHeldOrderDto, {
        status: 'COMPLETED',
        note: 'delivered by hand',
        reason: 'delivered by hand',
      }),
    ).resolves.toEqual([]);
  });

  it('refuses a COMPLETED resolution whose code is blank', async () => {
    await expect(
      errorsOn(ResolveHeldOrderDto, {
        status: 'COMPLETED',
        code: '   ',
        note: 'delivered by hand',
        reason: 'delivered by hand',
      }),
    ).resolves.toContain('code');
  });

  it('accepts a COMPLETED resolution with a code', async () => {
    await expect(
      errorsOn(ResolveHeldOrderDto, {
        status: 'COMPLETED',
        code: 'AMZN-GIFT-7781',
        note: 'delivered by hand',
        reason: 'delivered by hand',
      }),
    ).resolves.toEqual([]);
  });

  it('accepts a FAILED resolution with no code, which is the normal case', async () => {
    // A refund needs nothing to deliver, so the code requirement must key on
    // the status rather than being unconditional.
    await expect(
      errorsOn(ResolveHeldOrderDto, {
        status: 'FAILED',
        note: 'provider never delivered',
        reason: 'provider never delivered',
      }),
    ).resolves.toEqual([]);
  });

  it('still requires a reason, for the audit row', async () => {
    await expect(
      errorsOn(ResolveHeldOrderDto, { status: 'FAILED', note: 'n' }),
    ).resolves.toContain('reason');
  });
});

describe('BuyGiftCardDto', () => {
  /**
   * Shape only. Whether a player ID is *required* depends on the pack, which
   * validation cannot see — `PurchaseService.buy` enforces that, where the
   * pack has been read.
   */
  const buy = {
    optionId: 'free-fire:100.00',
    shownPriceInr: '99.00',
    shownUsdt: '0.94',
  };

  it('accepts a buy with no gamingUid, which is every voucher', async () => {
    await expect(errorsOn(BuyGiftCardDto, buy)).resolves.toEqual([]);
  });

  it('accepts a plausible player ID', async () => {
    await expect(
      errorsOn(BuyGiftCardDto, { ...buy, gamingUid: '1700000001' }),
    ).resolves.toEqual([]);
  });

  it('refuses a gamingUid that is blank after trimming', async () => {
    await expect(
      errorsOn(BuyGiftCardDto, { ...buy, gamingUid: '   ' }),
    ).resolves.toContain('gamingUid');
  });

  it('refuses a gamingUid longer than the bound', async () => {
    await expect(
      errorsOn(BuyGiftCardDto, { ...buy, gamingUid: '1'.repeat(65) }),
    ).resolves.toContain('gamingUid');
  });

  it('refuses a gamingUid carrying characters no player ID has', async () => {
    // Both games issue digits today. The band refuses obvious nonsense —
    // markup, quotes, spaces inside — without inventing a format the
    // provider does not document.
    await expect(
      errorsOn(BuyGiftCardDto, { ...buy, gamingUid: '<script>' }),
    ).resolves.toContain('gamingUid');
  });

  it('accepts an optionId pinned to a specific packId for colliding plans', async () => {
    await expect(
      errorsOn(BuyGiftCardDto, { ...buy, optionId: 'youtube-premium:89.00:7200' }),
    ).resolves.toEqual([]);
  });

  it('refuses an optionId with a non-numeric packId suffix', async () => {
    await expect(
      errorsOn(BuyGiftCardDto, { ...buy, optionId: 'youtube-premium:89.00:abc' }),
    ).resolves.toContain('optionId');
  });

  it('accepts a custom-amount optionId with whole rupees', async () => {
    await expect(
      errorsOn(BuyGiftCardDto, { ...buy, optionId: 'bigbasket-gift-cards:custom:250' }),
    ).resolves.toEqual([]);
  });

  it('refuses a custom-amount optionId with decimals', async () => {
    await expect(
      errorsOn(BuyGiftCardDto, { ...buy, optionId: 'bigbasket-gift-cards:custom:25.50' }),
    ).resolves.toContain('optionId');
  });
});

describe('SetMarginDto', () => {
  it('refuses a margin above the engine’s own bound', async () => {
    await expect(
      errorsOn(SetMarginDto, { marginPercent: 60, reason: 'fat finger' }),
    ).resolves.toContain('marginPercent');
  });

  it('accepts a margin inside the bound', async () => {
    await expect(
      errorsOn(SetMarginDto, { marginPercent: 2.5, reason: 'provider moved' }),
    ).resolves.toEqual([]);
  });
});
