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
  const on = parsePaywallAbSettings('', '2026-12-21T13:30:00+07:00');
  const after = new Date('2026-12-21T14:00:00+07:00');

  it('splits Android evenly between A and D, and never assigns B', () => {
    const counts = { A: 0, B: 0, C: 0, D: 0 };
    for (let i = 0; i < 3000; i++) counts[hashPaywallArm(`u${i}`, 'android')]++;
    assert.equal(counts.B, 0);
    assert.equal(counts.C, 0);
    assert.ok(counts.A > 1350 && counts.A < 1650, `A=${counts.A}`);
    assert.equal(counts.A + counts.D, 3000);
    assert.equal(hashPaywallArm('abc', 'android'), hashPaywallArm('abc', 'android'));
  });

  it('keeps iOS and unknown platforms on 30% A and 70% B', () => {
    for (const platform of ['ios', 'other'] as const) {
      const counts = { A: 0, B: 0, C: 0, D: 0 };
      for (let i = 0; i < 3000; i++) counts[hashPaywallArm(`u${i}`, platform)]++;
      assert.equal(counts.C, 0);
      assert.equal(counts.D, 0);
      assert.ok(counts.A > 780 && counts.A < 1020, `${platform} A=${counts.A}`);
      assert.equal(counts.A + counts.B, 3000);
    }
    assert.equal(PAYWALL_A_WEIGHT_PCT, 30);
  });

  it('keeps a stored arm only while that platform still uses it', () => {
    assert.equal(
      paywallArmFor({ id: 'x', paywallArm: 'A', paywallArmAt: after }, on, after, 'android'),
      'A',
    );
    assert.equal(
      paywallArmFor({ id: 'x', paywallArm: 'D', paywallArmAt: after }, on, after, 'android'),
      'D',
    );
    assert.equal(
      paywallArmFor({ id: 'x', paywallArm: 'B', paywallArmAt: after }, on, after, 'android'),
      hashPaywallArm('x', 'android'),
    );
    assert.equal(
      paywallArmFor({ id: 'x', paywallArm: 'B', paywallArmAt: after }, on, after, 'ios'),
      'B',
    );
    assert.equal(
      paywallArmFor({ id: 'x', paywallArm: 'D', paywallArmAt: after }, on, after, 'ios'),
      hashPaywallArm('x', 'ios'),
    );
    assert.equal(
      paywallArmFor({ id: 'x', paywallArm: 'C', paywallArmAt: after }, on, after, 'ios'),
      hashPaywallArm('x', 'ios'),
    );
    assert.equal(paywallArmFor({ id: 'x' }, on, new Date('2026-12-21T13:00:00+07:00'), 'android'), null);
    assert.equal(
      paywallArmFor(
        { id: 'x', paywallArm: 'D', paywallArmAt: after },
        parsePaywallAbSettings('off'),
        after,
        'android',
      ),
      null,
    );
  });

  it('re-rolls arms assigned before this experiment start', () => {
    const oldAt = new Date('2026-12-20T00:00:00+07:00');
    const rolled = paywallArmFor(
      { id: 'fresh-user-42', paywallArm: 'B', paywallArmAt: oldAt },
      on,
      after,
      'android',
    );
    assert.equal(rolled, hashPaywallArm('fresh-user-42', 'android'));
    assert.notEqual(rolled, 'B');
  });

  it('clamps a stale PAYWALL_AB_START up to this experiment default', () => {
    const s = parsePaywallAbSettings('on', '2026-12-01T17:30:00+07:00');
    assert.equal(s.start.toISOString(), new Date('2026-12-21T13:30:00+07:00').toISOString());
  });

  it('arms map to Pro yearly, Pro Max yearly, retired monthly, and Pro Max quarterly', () => {
    assert.deepEqual(
      Object.values(PAYWALL_ARMS).map((a) => a.productId),
      ['pro_yearly', 'promax_yearly', 'promax_monthly', 'promax_quarterly'],
    );
    assert.equal(PAYWALL_ARMS.D.period, 'month3');
    assert.equal(PAYWALL_ARMS.D.plan, 'promax');
  });
});
