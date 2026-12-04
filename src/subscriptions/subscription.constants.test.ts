import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  beamSignatureMatches,
  effectiveSubscriptionTier,
  FOUNDER_PRESALE_CLOSES_AT,
  FOUNDER_PRESALE_OPENS_AT,
  FOUNDER_PRESALE_PRICE_THB,
  presaleChargeAmountOk,
  presaleIsClosed,
  presaleSeatsRemaining,
  proBananaTopUp,
} from './subscription.constants';

const future = new Date(Date.now() + 86_400_000);
const past = new Date(Date.now() - 86_400_000);

describe('proBananaTopUp', () => {
  it('fills an empty pool to the Pro cap', () => {
    assert.equal(proBananaTopUp(0), 25);
  });

  it('tops up whatever free bananas are already there', () => {
    assert.equal(proBananaTopUp(5), 20);
  });

  it('adds nothing once the pool is already full', () => {
    assert.equal(proBananaTopUp(25), 0);
    assert.equal(proBananaTopUp(30), 0);
  });
});

describe('effectiveSubscriptionTier', () => {
  it('keeps an unexpired Pro Max grant', () => {
    assert.equal(
      effectiveSubscriptionTier({ subscriptionTier: 'PRO_MAX', subscriptionExpiresAt: future }),
      'PRO_MAX',
    );
  });

  it('falls back to free after expiry', () => {
    assert.equal(
      effectiveSubscriptionTier({ subscriptionTier: 'PRO', subscriptionExpiresAt: past }),
      'FREE',
    );
  });

  it('ignores a tier with no expiry', () => {
    assert.equal(
      effectiveSubscriptionTier({ subscriptionTier: 'PRO_MAX', subscriptionExpiresAt: null }),
      'FREE',
    );
  });
});

describe('presaleSeatsRemaining', () => {
  it('does not cap the public sale by remaining seats', () => {
    assert.equal(presaleSeatsRemaining(0), 21);
  });
});

describe('FOUNDER_PRESALE_PRICE_THB', () => {
  it('charges 700 baht for the promotion round', () => {
    assert.equal(FOUNDER_PRESALE_PRICE_THB, 700);
  });
});

describe('FOUNDER_PRESALE_OPENS_AT', () => {
  it('opens Sunday 18 Oct 2026 at 21:00 Bangkok', () => {
    assert.equal(FOUNDER_PRESALE_OPENS_AT.toISOString(), '2026-10-18T14:00:00.000Z');
  });
});

describe('FOUNDER_PRESALE_CLOSES_AT', () => {
  it('runs through end of December 2026 Bangkok', () => {
    assert.equal(FOUNDER_PRESALE_CLOSES_AT.toISOString(), '2026-12-31T17:00:00.000Z');
    assert.equal(presaleIsClosed(new Date('2026-12-31T16:59:59.000Z')), false);
    assert.equal(presaleIsClosed(new Date('2026-12-31T17:00:00.000Z')), true);
  });
});

describe('presaleChargeAmountOk', () => {
  it('accepts promotion and prior PromptPay amounts', () => {
    assert.equal(presaleChargeAmountOk(70000), true);
    assert.equal(presaleChargeAmountOk(700), true);
    assert.equal(presaleChargeAmountOk(74000), true);
    assert.equal(presaleChargeAmountOk(740), true);
    assert.equal(presaleChargeAmountOk(25000), true);
    assert.equal(presaleChargeAmountOk(250), true);
    assert.equal(presaleChargeAmountOk(15000), true);
    assert.equal(presaleChargeAmountOk(12000), false);
  });
});

describe('beamSignatureMatches', () => {
  it('accepts Beam’s published webhook sample', () => {
    const body = Buffer.from(
      '{"chargeId":"ch_30GtUweMWec7r2hHIsV5xxQeJKp","merchantId":"m_2sHxsByPwESKYM4nMwdEBdhubPS","referenceId":"order#10001","status":"SUCCEEDED","currency":"THB","amount":3000000,"source":"PAYMENT_LINK","sourceId":"57Iot6c11o","transactionTime":"2025-07-23T10:16:12Z","paymentMethod":{"paymentMethodType":"CARD","card":{"last4":"1111","brand":"VISA"},"cardInstallments":null,"cardNetworkToken":null,"qrPromptPay":null,"alipay":null,"weChatPay":null,"trueMoney":null,"linePay":null,"shopeePay":null,"bangkokBankApp":null,"kPlus":null,"scbEasy":null,"krungsriApp":null},"failureCode":"","customer":{"primaryPhone":{"countryCode":"+66","number":"0958051075"},"email":"","deliveryAddress":{"contactName":"","phone":{"countryCode":"","number":""},"address":{"streetAddress":"","city":"","country":"","postCode":""}}},"createdAt":"2025-07-23T10:15:56.102401Z","updatedAt":"2025-07-23T10:16:17.418991Z"}',
    );
    const secret = 'KOFELguf5L1ltuDlkDHGUkPPnQhrgYYijTR4Fqh7APc=';
    const signature = '1XzWtJHZ9Y1tmjkA/XZUIn1ZHrUQp1d0Ms0oDQfJBto=';
    assert.equal(beamSignatureMatches(body, signature, secret), true);
    assert.equal(beamSignatureMatches(body, signature, 'other-key-value'), false);
    assert.equal(beamSignatureMatches(body, 'not-the-signature', secret), false);
  });
});
