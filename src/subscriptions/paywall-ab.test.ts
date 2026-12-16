import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  hashPaywallArm,
  PAYWALL_A_WEIGHT_PCT,
  PAYWALL_ARMS,
  paywallArmFor,
  parsePaywallAbSettings,
} from './paywall-ab';

describe('paywall A/B', () => {
  const on = parsePaywallAbSettings('', '2026-12-01T17:30:00+07:00');
  const after = new Date('2026-12-01T18:00:00+07:00');

  it('splits new users about 30% A and 70% B, stable per user', () => {
    const counts = { A: 0, B: 0, C: 0 };
    for (let i = 0; i < 3000; i++) counts[hashPaywallArm(`u${i}`)]++;
    assert.equal(counts.C, 0);
    assert.ok(counts.A > 780 && counts.A < 1020, `A=${counts.A}`);
    assert.equal(counts.A + counts.B, 3000);
    assert.equal(PAYWALL_A_WEIGHT_PCT, 30);
    assert.equal(hashPaywallArm('abc'), hashPaywallArm('abc'));
    assert.notEqual(hashPaywallArm('abc'), 'C');
  });

  it('keeps stored A and B, and moves stored C to B', () => {
    assert.equal(
      paywallArmFor({ id: 'x', paywallArm: 'A', paywallArmAt: after }, on, after),
      'A',
    );
    assert.equal(
      paywallArmFor({ id: 'x', paywallArm: 'B', paywallArmAt: after }, on, after),
      'B',
    );
    assert.equal(
      paywallArmFor({ id: 'x', paywallArm: 'C', paywallArmAt: after }, on, after),
      'B',
    );
    assert.equal(paywallArmFor({ id: 'x' }, on, new Date('2026-11-20T00:00:00Z')), null);
    assert.equal(
      paywallArmFor(
        { id: 'x', paywallArm: 'B', paywallArmAt: after },
        parsePaywallAbSettings('off'),
        after,
      ),
      null,
    );
  });

  it('re-rolls arms assigned before this experiment start', () => {
    const oldAt = new Date('2026-11-25T00:00:00+07:00');
    const rolled = paywallArmFor(
      { id: 'fresh-user-42', paywallArm: 'B', paywallArmAt: oldAt },
      on,
      after,
    );
    assert.equal(rolled, hashPaywallArm('fresh-user-42'));
  });

  it('clamps a stale PAYWALL_AB_START up to this experiment default', () => {
    const s = parsePaywallAbSettings('on', '2026-11-24T00:00:00+07:00');
    assert.equal(s.start.toISOString(), new Date('2026-12-01T17:30:00+07:00').toISOString());
  });

  it('arms map to Pro yearly / Pro Max yearly / retired Pro Max monthly', () => {
    assert.deepEqual(
      Object.values(PAYWALL_ARMS).map((a) => a.productId),
      ['pro_yearly', 'promax_yearly', 'promax_monthly'],
    );
  });
});
