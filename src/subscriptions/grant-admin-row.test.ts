import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { grantOs, playDaysBeforePurchase } from './grant-admin-row';

describe('grant admin row', () => {
  it('prefers the store platform and falls back to the last app open', () => {
    assert.equal(grantOs('ios', 'android'), 'ios');
    assert.equal(grantOs(null, 'android'), 'android');
    assert.equal(grantOs('', 'web'), 'web');
    assert.equal(grantOs(null, null), null);
  });

  it('counts app-open days up to the purchase day', () => {
    const days = [
      new Date('2026-12-01T00:00:00Z'),
      new Date('2026-12-03T00:00:00Z'),
      new Date('2026-12-03T00:00:00Z'),
      new Date('2026-12-10T00:00:00Z'),
    ];
    assert.equal(playDaysBeforePurchase(days, new Date('2026-12-03T18:00:00Z')), 2);
    assert.equal(playDaysBeforePurchase([], new Date('2026-12-03T18:00:00Z')), null);
  });
});
