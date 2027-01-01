import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildMonthlyCosts, parseUsdThbRate, USD_THB_FALLBACK } from './monthly-costs';

const dec = new Date('2026-12-09T15:00:00.000Z');

describe('monthly operating costs', () => {
  it('shows the current month with Railway even when nobody has gone live', () => {
    const report = buildMonthlyCosts([], dec);
    assert.deepEqual(report.months, [
      {
        month: '2026-12',
        label: 'ธ.ค. 2026',
        sessions: 0,
        railwayUsd: 20,
        railwayThb: 20 * USD_THB_FALLBACK,
        devAiUsd: 70,
        devAiThb: 70 * USD_THB_FALLBACK,
        revenueThb: 0,
        storeFeeThb: 0,
        liveTalkThb: 0,
        tokenUsd: null,
        togetherUsd: null,
        adsThb: null,
        adRevenueThb: null,
        netThb: null,
      },
    ]);
  });

  it('bills 200 baht a Live Talk and keeps Railway in a quiet month', () => {
    const report = buildMonthlyCosts(
      [
        { month: '2026-11', sessions: 2 },
        { month: '2026-12', sessions: 1 },
      ],
      dec,
    );
    assert.deepEqual(
      report.months.map((row) => [row.month, row.sessions, row.railwayUsd, row.liveTalkThb]),
      [
        ['2026-12', 1, 20, 200],
        ['2026-11', 2, 20, 400],
      ],
    );
  });

  it('fills the gap month and ignores a lobby-only count of zero', () => {
    const report = buildMonthlyCosts(
      [
        { month: '2026-10', sessions: 1 },
        { month: '2026-12', sessions: 0 },
      ],
      dec,
    );
    assert.deepEqual(
      report.months.map((row) => [row.month, row.sessions, row.liveTalkThb]),
      [
        ['2026-12', 0, 0],
        ['2026-11', 0, 0],
        ['2026-10', 1, 200],
      ],
    );
  });

  it('adds Gemini token spend and a Railway row for that month', () => {
    const report = buildMonthlyCosts([{ month: '2026-12', sessions: 1 }], dec, [
      { month: '2026-11', netUsd: 1.5 },
      { month: '2026-12', netUsd: 0.25 },
    ]);
    assert.deepEqual(
      report.months.map((row) => [row.month, row.tokenUsd, row.railwayUsd, row.liveTalkThb]),
      [
        ['2026-12', 0.25, 20, 200],
        ['2026-11', 1.5, 20, 0],
      ],
    );
  });

  it('nets list-price revenue against the store fee, Live Talk, and a baht token bill', () => {
    const report = buildMonthlyCosts(
      [{ month: '2026-12', sessions: 1 }],
      dec,
      [
        { month: '2026-11', netUsd: 1500 },
        { month: '2026-12', netUsd: 200.4 },
      ],
      [
        { month: '2026-11', revenueThb: 500, storeThb: 0 },
        { month: '2026-12', revenueThb: 1000, storeThb: 800 },
      ],
      'THB',
    );
    assert.equal(report.storeFeeRate, 0.15);
    const overhead = 20 * USD_THB_FALLBACK + 70 * USD_THB_FALLBACK;
    assert.deepEqual(
      report.months.map((row) => [row.month, row.revenueThb, row.storeFeeThb, row.netThb]),
      [
        ['2026-12', 1000, 120, Math.round(1000 - 120 - overhead - 200 - 200.4)],
        ['2026-11', 500, 0, Math.round(500 - overhead - 1500)],
      ],
    );
  });

  it('converts a dollar token bill with the same rate before netting', () => {
    const report = buildMonthlyCosts(
      [],
      dec,
      [{ month: '2026-12', netUsd: 2 }],
      [],
      'USD',
      34,
    );
    assert.equal(report.usdThb, 34);
    assert.equal(report.months[0]?.railwayThb, 680);
    assert.equal(report.months[0]?.devAiThb, 2380);
    assert.equal(report.months[0]?.netThb, Math.round(0 - 680 - 2380 - 2 * 34));
  });

  it('leaves ads empty and does not subtract them when the Facebook pull is missing', () => {
    const report = buildMonthlyCosts(
      [{ month: '2026-12', sessions: 1 }],
      dec,
      [{ month: '2026-12', netUsd: 200 }],
      [{ month: '2026-12', revenueThb: 1000, storeThb: 0 }],
      'THB',
    );
    const overhead = 20 * USD_THB_FALLBACK + 70 * USD_THB_FALLBACK;
    assert.equal(report.months[0]?.adsThb, null);
    assert.equal(report.months[0]?.adRevenueThb, null);
    assert.equal(report.months[0]?.netThb, Math.round(1000 - overhead - 200 - 200));
  });

  it('attaches AdMob earnings without adding months or changing net profit', () => {
    const report = buildMonthlyCosts(
      [{ month: '2026-12', sessions: 1 }],
      dec,
      [{ month: '2026-12', netUsd: 200 }],
      [{ month: '2026-12', revenueThb: 1000, storeThb: 800 }],
      'THB',
      USD_THB_FALLBACK,
      null,
      [
        { month: '2026-11', adRevenueThb: 40 },
        { month: '2026-12', adRevenueThb: 90 },
      ],
    );
    const overhead = 20 * USD_THB_FALLBACK + 70 * USD_THB_FALLBACK;
    assert.deepEqual(
      report.months.map((row) => [row.month, row.adRevenueThb, row.revenueThb, row.netThb]),
      [['2026-12', 90, 1000, Math.round(1000 - 120 - overhead - 200 - 200)]],
    );
  });

  it('attaches Facebook ad spend without adding months or changing net profit', () => {
    const report = buildMonthlyCosts(
      [{ month: '2026-12', sessions: 1 }],
      dec,
      [
        { month: '2026-11', netUsd: 1500 },
        { month: '2026-12', netUsd: 200.4 },
      ],
      [
        { month: '2026-11', revenueThb: 500, storeThb: 0 },
        { month: '2026-12', revenueThb: 1000, storeThb: 800 },
      ],
      'THB',
      USD_THB_FALLBACK,
      [
        { month: '2025-07', adsThb: 0 },
        { month: '2026-11', adsThb: 80 },
        { month: '2026-12', adsThb: 250 },
      ],
    );
    const overhead = 20 * USD_THB_FALLBACK + 70 * USD_THB_FALLBACK;
    assert.deepEqual(
      report.months.map((row) => [row.month, row.adsThb, row.netThb]),
      [
        ['2026-12', 250, Math.round(1000 - 120 - overhead - 200 - 200.4)],
        ['2026-11', 80, Math.round(500 - overhead - 1500)],
      ],
    );
  });

  it('subtracts Together usage and leaves profit blank when that bill is missing', () => {
    const ready = buildMonthlyCosts(
      [{ month: '2026-12', sessions: 1 }],
      dec,
      [{ month: '2026-12', netUsd: 2 }],
      [{ month: '2026-12', revenueThb: 1000, storeThb: 0 }],
      'USD',
      34,
      null,
      null,
      [{ month: '2026-12', netUsd: 10.3932 }],
    );
    const overhead = 20 * 34 + 70 * 34;
    assert.equal(ready.months[0]?.togetherUsd, 10.3932);
    assert.equal(ready.months[0]?.netThb, Math.round(1000 - overhead - 200 - 2 * 34 - 10.3932 * 34));

    const missing = buildMonthlyCosts(
      [{ month: '2026-12', sessions: 1 }],
      dec,
      [{ month: '2026-12', netUsd: 2 }],
      [{ month: '2026-12', revenueThb: 1000, storeThb: 0 }],
      'USD',
      34,
      null,
      null,
      null,
    );
    assert.equal(missing.months[0]?.togetherUsd, null);
    assert.equal(missing.months[0]?.netThb, null);

    const partial = buildMonthlyCosts(
      [
        { month: '2026-11', sessions: 1 },
        { month: '2026-12', sessions: 1 },
      ],
      dec,
      [
        { month: '2026-11', netUsd: 1 },
        { month: '2026-12', netUsd: 2 },
      ],
      [],
      'USD',
      34,
      null,
      null,
      [{ month: '2026-12', netUsd: 10.3932 }],
      ['2026-12'],
    );
    assert.equal(partial.months.find((row) => row.month === '2026-12')?.togetherUsd, 10.3932);
    assert.equal(partial.months.find((row) => row.month === '2026-11')?.togetherUsd, null);
    assert.equal(partial.months.find((row) => row.month === '2026-11')?.netThb, null);
  });

  it('reads a mid-market baht quote and rejects a rate that cannot be a baht price', () => {
    assert.equal(parseUsdThbRate({ rates: { THB: 33.947 } }), 33.95);
    assert.equal(parseUsdThbRate({ rates: { THB: 10 } }), null);
    assert.equal(parseUsdThbRate(null), null);
  });
});
