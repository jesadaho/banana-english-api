import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  chunkDayRange,
  facebookCredentials,
  facebookInsightsRange,
  facebookInsightsUrl,
  normalizeAdAccountId,
  insightsFresh,
  parseAccount,
  parseInsightPage,
  rollFacebookSpendByMonth,
  spendToSatangThb,
} from './facebook-ad-spend';
import { USD_THB_FALLBACK } from './monthly-costs';

describe('Facebook ad spend', () => {
  it('rolls daily satang into Bangkok months across a month boundary', () => {
    const months = rollFacebookSpendByMonth([
      { day: '2026-11-30', spendSatang: 12550 },
      { day: '2026-12-01', spendSatang: 20000 },
      { day: '2026-12-09', spendSatang: 4550 },
    ]);
    assert.deepEqual(months, [
      { month: '2026-11', adsThb: 126 },
      { month: '2026-12', adsThb: 246 },
    ]);
  });

  it('keeps baht spend and converts only USD with the Accounting rate', () => {
    assert.equal(spendToSatangThb(12.5, 'THB', 34), 1250);
    assert.equal(spendToSatangThb(2, 'USD', 34), 6800);
    assert.equal(spendToSatangThb(2, 'usd', USD_THB_FALLBACK), 2 * USD_THB_FALLBACK * 100);
    assert.throws(() => spendToSatangThb(2, 'EUR', 34), /facebook_currency_unsupported/);
    assert.throws(() => spendToSatangThb(2, '', 34), /facebook_currency_unsupported/);
  });

  it('accepts a Bangkok baht or dollar ad account and rejects another timezone', () => {
    assert.deepEqual(parseAccount({ currency: 'thb', timezone_name: 'Asia/Bangkok' }), {
      currency: 'THB',
      timezone: 'Asia/Bangkok',
    });
    assert.equal(parseAccount({ currency: 'USD', timezone_name: 'Asia/Bangkok' }).currency, 'USD');
    assert.throws(
      () => parseAccount({ currency: 'THB', timezone_name: 'America/Los_Angeles' }),
      /facebook_timezone_unsupported/,
    );
  });

  it('treats stored spend as stale after one hour', () => {
    const now = Date.parse('2026-12-27T09:00:00.000Z');
    assert.equal(insightsFresh(new Date(now - 30 * 60 * 1000), now), true);
    assert.equal(insightsFresh(new Date(now - 2 * 60 * 60 * 1000), now), false);
  });

  it('reads daily Insights rows and ignores a missing credential pair', () => {
    const page = parseInsightPage({
      data: [
        { date_start: '2026-12-01', date_stop: '2026-12-01', spend: '10.25', account_currency: 'THB' },
        { date_start: '2026-12-02', spend: '1', account_currency: 'USD' },
      ],
      paging: { next: 'https://graph.facebook.com/v27.0/next' },
    });
    assert.deepEqual(page.rows, [
      { day: '2026-12-01', spend: 10.25, currency: 'THB' },
      { day: '2026-12-02', spend: 1, currency: 'USD' },
    ]);
    assert.equal(page.next, 'https://graph.facebook.com/v27.0/next');
    assert.equal(normalizeAdAccountId('act_1234567890'), '1234567890');
    assert.equal(facebookCredentials({ META_AD_ACCOUNT_ID: 'act_1234567890' }), null);
    assert.match(facebookInsightsUrl('1234567890', '2026-12-01', '2026-12-09'), /act_1234567890\/insights/);
  });

  it('covers the Accounting window in 90-day Insights chunks', () => {
    const range = facebookInsightsRange(new Date('2026-12-09T15:00:00.000Z'));
    assert.equal(range.until, '2026-12-09');
    assert.equal(range.since, '2025-07-01');
    const chunks = chunkDayRange(range.since, range.until);
    assert.equal(chunks[0]?.since, range.since);
    assert.equal(chunks[chunks.length - 1]?.until, range.until);
    assert.ok(chunks.every((chunk) => chunk.since <= chunk.until));
  });
});
