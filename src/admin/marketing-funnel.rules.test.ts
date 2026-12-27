import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { marketingChannel, marketingRatios, validMarketingDay } from './marketing-funnel.rules';

test('marketing dates reject invalid calendar dates', () => {
  assert.equal(validMarketingDay('2026-02-30'), false);
  assert.equal(validMarketingDay('2026-02-28'), true);
  assert.equal(validMarketingDay('2026-2-8'), false);
});
test('missing spend and installs are not treated as zero', () => {
  assert.deepEqual(marketingRatios(null, null, 10, 50), {
    spend: null, cpi: null, costPerSignup: null, revenueToSpend: null,
  });
  assert.deepEqual(marketingRatios(10000, 20, 10, 150), {
    spend: 100, cpi: 5, costPerSignup: 10, revenueToSpend: 1.5,
  });
  assert.equal(marketingRatios(0, 0, 0, 0).cpi, null);
});
test('unknown survey answers remain separate', () => {
  assert.equal(marketingChannel(null), 'unknown');
  assert.equal(marketingChannel(' TikTok '), 'tiktok');
  assert.equal(marketingChannel('friend_line'), 'friend_line');
});
