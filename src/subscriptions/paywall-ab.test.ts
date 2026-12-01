import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hashPaywallArm, PAYWALL_ARMS, paywallArmFor, parsePaywallAbSettings } from './paywall-ab';

describe('paywall A/B', () => {
  const on = parsePaywallAbSettings('', '2026-12-01T17:30:00+07:00');
  const after = new Date('2026-12-01T18:00:00+07:00');

  it('splits users about 1/3 each, stable per user', () => {
    const counts = { A: 0, B: 0, C: 0 };
    for (let i = 0; i < 3000; i++) counts[hashPaywallArm(`u${i}`)]++;
    for (const k of ['A', 'B', 'C'] as const) assert.ok(counts[k] > 900 && counts[k] < 1100, `${k}=${counts[k]}`);
    assert.equal(hashPaywallArm('abc'), hashPaywallArm('abc'));
  });

  it('serves the stored arm from this experiment; nothing before start or when off', () => {
    assert.equal(
      paywallArmFor(
        { id: 'x', paywallArm: 'C', paywallArmAt: after },
        on,
        after,
      ),
      'C',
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

    it('arms map to Pro yearly / Pro Max yearly / Pro Max monthly', () => {
    assert.deepEqual(
      Object.values(PAYWALL_ARMS).map((a) => a.productId),
      ['pro_yearly', 'promax_yearly', 'promax_monthly'],
    );
  });
});
