import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  adsBananaArmFor,
  hashAdsBananaArm,
  parseAdsBananaAbSettings,
  rewardedAdDailyLimit,
  rewardedAdsRemaining,
  REWARDED_AD_STAGING_DAILY_LIMIT,
} from './ads-banana-ab';

describe('ads banana A/B', () => {
  const start = new Date('2026-12-20T00:00:00+07:00');
  const settings = { enabled: true, forceB: false, start };
  const after = new Date('2026-12-21T00:00:00+07:00');
  const mobile = { platform: 'ios', version: '1.0.370+370' };
  const production = { RAILWAY_PUBLIC_DOMAIN: 'banana-english-api-production.up.railway.app' };

  it('stays off until the switch is on, and keeps a stored arm', () => {
    const off = parseAdsBananaAbSettings('off', '', production);
    assert.equal(parseAdsBananaAbSettings('', '', production).enabled, true);
    assert.equal(off.enabled, false);
    assert.equal(off.forceB, false);
    assert.equal(
      adsBananaArmFor({ id: 'u1', createdAt: after }, off, false),
      null,
    );
    assert.equal(
      adsBananaArmFor(
        { id: 'u1', createdAt: after, adsBananaArm: 'B' },
        off,
        false,
      ),
      'B',
    );
  });

  it('does not assign users created before the start, or paid users', () => {
    assert.equal(
      adsBananaArmFor({ id: 'u1', createdAt: new Date('2026-12-01') }, settings, false),
      null,
    );
    assert.equal(
      adsBananaArmFor({ id: 'u1', createdAt: after }, settings, true),
      null,
    );
    const user = { id: 'u1', createdAt: after };
    assert.equal(adsBananaArmFor(user, settings, false), null);
    assert.equal(adsBananaArmFor(user, settings, false, { ...mobile, version: '1.0.369+369' }), null);
    assert.equal(adsBananaArmFor(user, settings, false, { ...mobile, platform: 'web' }), null);
    const arm = adsBananaArmFor(user, settings, false, mobile);
    assert.equal(arm, hashAdsBananaArm('u1'));
  });

  it('assigns about 20% of new users to A and 80% to B', () => {
    let a = 0;
    const n = 4000;
    for (let i = 0; i < n; i += 1) {
      if (hashAdsBananaArm(`user-${i}`) === 'A') a += 1;
    }
    const share = a / n;
    assert.ok(share > 0.16 && share < 0.24, `A share ${share}`);
    assert.equal(hashAdsBananaArm('user-0'), hashAdsBananaArm('user-0'));
  });

  it('allows three rewarded bananas per local day for arm B only', () => {
    assert.equal(rewardedAdsRemaining('B', false, '2026-12-21', 0, '2026-12-21'), 3);
    assert.equal(rewardedAdsRemaining('B', false, '2026-12-21', 3, '2026-12-21'), 0);
    assert.equal(rewardedAdsRemaining('B', false, '2026-12-20', 2, '2026-12-21'), 3);
    assert.equal(rewardedAdsRemaining('A', false, null, 0, '2026-12-21'), 0);
    assert.equal(rewardedAdsRemaining('B', true, null, 0, '2026-12-21'), 0);
  });

  it('puts every free staging learner on B, and leaves production on the split', () => {
    const staging = parseAdsBananaAbSettings('', '', {
      RAILWAY_PUBLIC_DOMAIN: 'banana-english-api-staging.up.railway.app',
    });
    assert.equal(staging.forceB, true);
    assert.equal(
      adsBananaArmFor(
        { id: 'old', createdAt: new Date('2026-12-01'), adsBananaArm: 'A' },
        staging,
        false,
      ),
      'B',
    );
    assert.equal(
      adsBananaArmFor({ id: 'paid', createdAt: after }, staging, true),
      null,
    );
    const forcedOff = parseAdsBananaAbSettings('off', '', {
      RAILWAY_ENVIRONMENT: 'staging',
    });
    assert.equal(forcedOff.forceB, false);
    assert.equal(forcedOff.enabled, false);
  });

  it('lets staging keep watching after the production daily cap', () => {
    const staging = {
      RAILWAY_PUBLIC_DOMAIN: 'banana-english-api-staging.up.railway.app',
    };
    assert.equal(rewardedAdDailyLimit(production), 3);
    assert.equal(rewardedAdDailyLimit(staging), REWARDED_AD_STAGING_DAILY_LIMIT);
    assert.equal(
      rewardedAdsRemaining(
        'B',
        false,
        '2026-12-21',
        2,
        '2026-12-21',
        rewardedAdDailyLimit(staging),
      ),
      REWARDED_AD_STAGING_DAILY_LIMIT - 2,
    );
  });
});
