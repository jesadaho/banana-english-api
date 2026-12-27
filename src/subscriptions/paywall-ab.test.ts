import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hashPaywallArm, PAYWALL_A_WEIGHT_PCT, paywallArmFor, parsePaywallAbSettings } from './paywall-ab';

describe('paywall annual A/B', () => {
  const settings = parsePaywallAbSettings('', '2026-12-25T00:00:00Z');
  const now = new Date('2026-12-25T12:00:00Z');
  it('splits iOS evenly and assigns Android to A', () => {
    assert.equal(PAYWALL_A_WEIGHT_PCT, 50);
    let a = 0;
    for (let i = 0; i < 5000; i++) {
      const id = `u${i}`;
      const arm = hashPaywallArm(id, 'ios');
      assert.ok(arm === 'A' || arm === 'B');
      assert.equal(arm, hashPaywallArm(id, 'ios'));
      assert.equal(hashPaywallArm(id, 'android'), 'A');
      if (arm === 'A') a++;
    }
    assert.ok(a > 2300 && a < 2700);
  });
  it('moves existing Android B to A while preserving iOS B', () => {
    const user = { id: 'x', paywallArm: 'B', paywallArmAt: now };
    assert.equal(paywallArmFor(user, settings, now, 'android'), 'A');
    assert.equal(paywallArmFor(user, settings, now, 'ios'), 'B');
    assert.equal(paywallArmFor({ id: 'x', paywallArm: 'D', paywallArmAt: now }, settings, now), hashPaywallArm('x'));
    assert.equal(paywallArmFor({ id: 'x' }, parsePaywallAbSettings('off'), now), null);
  });
  it('clamps stale start dates', () => {
    assert.equal(parsePaywallAbSettings('', '2026-12-01').start.toISOString(), '2026-12-25T00:00:00.000Z');
  });
});
