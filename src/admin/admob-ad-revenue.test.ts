import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  admobCredentials,
  admobFresh,
  admobNetworkReportBody,
  admobReportRange,
  admobTimezoneNote,
  adRevenueThbForDays,
  earningsToSatangThb,
  normalizePublisherId,
  parseAdMobAccount,
  parseNetworkReport,
  rollAdRevenueByMonth,
} from './admob-ad-revenue';
import { USD_THB_FALLBACK } from './monthly-costs';

describe('AdMob ad revenue', () => {
  it('rolls daily satang into report months across a month boundary', () => {
    const months = rollAdRevenueByMonth([
      { day: '2026-11-30', earningsSatang: 12550 },
      { day: '2026-12-01', earningsSatang: 20000 },
      { day: '2026-12-09', earningsSatang: 4550 },
    ]);
    assert.deepEqual(months, [
      { month: '2026-11', adRevenueThb: 126 },
      { month: '2026-12', adRevenueThb: 246 },
    ]);
  });

  it('keeps baht earnings and converts only USD with the Accounting rate', () => {
    assert.equal(earningsToSatangThb(12_500_000, 'THB', 34), 1250);
    assert.equal(earningsToSatangThb(2_000_000, 'USD', 34), 6800);
    assert.equal(earningsToSatangThb(2_000_000, 'usd', USD_THB_FALLBACK), 2 * USD_THB_FALLBACK * 100);
    assert.throws(() => earningsToSatangThb(2_000_000, 'EUR', 34), /admob_currency_unsupported/);
  });

  it('reads publisher currency and timezone, and rejects an unsupported currency', () => {
    assert.deepEqual(parseAdMobAccount({ currencyCode: 'thb', reportingTimeZone: 'Asia/Bangkok' }), {
      currency: 'THB',
      timezone: 'Asia/Bangkok',
    });
    assert.equal(
      parseAdMobAccount({ currencyCode: 'USD', reportingTimeZone: 'America/Los_Angeles' }).timezone,
      'America/Los_Angeles',
    );
    assert.throws(
      () => parseAdMobAccount({ currencyCode: 'EUR', reportingTimeZone: 'Asia/Bangkok' }),
      /admob_currency_unsupported/,
    );
  });

  it('parses estimated earnings micros from a network report stream', () => {
    const rows = parseNetworkReport([
      { header: { dateRange: {} } },
      {
        row: {
          dimensionValues: { DATE: { value: '20261201' } },
          metricValues: {
            ESTIMATED_EARNINGS: { microsValue: '6500000' },
            IMPRESSIONS: { integerValue: '12' },
          },
        },
      },
      { footer: { matchingRowCount: 1 } },
    ]);
    assert.deepEqual(rows, [{ day: '2026-12-01', micros: 6_500_000, impressions: 12 }]);
  });

  it('ignores a missing credential set and names a non-Bangkok report timezone', () => {
    assert.equal(normalizePublisherId('pub-1234567890123456'), 'pub-1234567890123456');
    assert.equal(normalizePublisherId('1234567890123456'), 'pub-1234567890123456');
    assert.equal(admobCredentials({ ADMOB_PUBLISHER_ID: 'pub-1234567890123456' }), null);
    assert.equal(admobTimezoneNote('Asia/Bangkok'), null);
    assert.equal(admobTimezoneNote('America/Los_Angeles'), 'AdMob dates use America/Los_Angeles');
    const body = admobNetworkReportBody('2026-12-01', '2026-12-09', 'THB');
    assert.deepEqual((body.reportSpec as { metrics: string[] }).metrics, [
      'ESTIMATED_EARNINGS',
      'IMPRESSIONS',
    ]);
  });

  it('sums stored days in a CFO window and treats a missing pull as empty', () => {
    assert.equal(
      adRevenueThbForDays(
        [
          { day: '2026-12-01', earningsSatang: 1500 },
          { day: '2026-12-02', earningsSatang: 2500 },
        ],
        '2026-12-01',
        '2026-12-02',
      ),
      40,
    );
    assert.equal(adRevenueThbForDays([], '2026-12-01', '2026-12-02'), null);
  });

  it('covers the Accounting window and treats stored earnings as stale after one hour', () => {
    const range = admobReportRange(new Date('2026-12-09T15:00:00.000Z'));
    assert.equal(range.until, '2026-12-09');
    assert.equal(range.since, '2025-07-01');
    const now = Date.parse('2026-12-27T09:00:00.000Z');
    assert.equal(admobFresh(new Date(now - 30 * 60 * 1000), now), true);
    assert.equal(admobFresh(new Date(now - 2 * 60 * 60 * 1000), now), false);
  });
});
