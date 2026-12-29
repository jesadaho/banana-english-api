import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  adsCostThb,
  bangkokMonthProgress,
  contributionThb,
  liveTalkCostThb,
  momRevenueTargetThb,
  momTargetProgress,
  monthEndRevenueForecastThb,
  netRevenueThb,
  operatingProfitThb,
  profitMargin,
  storeFeeThb,
} from './cfo-formulas';
import { resolveCfoPeriod } from './cfo-period';
import {
  assembleCfoReport,
  geminiBillForWindow,
  proratedFixedCostThb,
  type CfoReportInput,
} from './cfo-report';
import { USD_THB_FALLBACK } from './monthly-costs';

const NOW = new Date('2026-12-28T18:00:00.000Z');

function slice(overrides: Partial<CfoReportInput['current']> = {}): CfoReportInput['current'] {
  return {
    installs: 10,
    activated: 6,
    dau: 4,
    wau: 8,
    mau: 9,
    revenueThb: 1000,
    storeListPriceThb: 800,
    facebookAdsThb: 200,
    otherAdsThb: 50,
    apiCostThb: 100,
    liveTalkSessions: 1,
    ...overrides,
  };
}

function fixture(overrides: Partial<CfoReportInput> = {}): CfoReportInput {
  const period = resolveCfoPeriod({
    period: 'monthly',
    compare: 'previous_month',
    now: NOW,
  });
  return {
    now: NOW,
    period,
    usdThb: USD_THB_FALLBACK,
    usdThbSource: 'fallback',
    current: slice(),
    previous: slice({ revenueThb: 800, storeListPriceThb: 800, installs: 8 }),
    thisMonthRevenueThb: 1000,
    previousMonthRevenueThb: 400,
    months: [
      {
        month: '2026-11',
        newUsers: 8,
        onboarded: 5,
        revenueThb: 400,
        storeListPriceThb: 400,
        facebookAdsThb: 100,
        otherAdsThb: 0,
        apiCostThb: 40,
        liveTalkSessions: 0,
      },
      {
        month: '2026-12',
        newUsers: 10,
        onboarded: 6,
        revenueThb: 1000,
        storeListPriceThb: 800,
        facebookAdsThb: 200,
        otherAdsThb: 50,
        apiCostThb: 100,
        liveTalkSessions: 1,
      },
    ],
    cohort: [
      {
        id: 'a',
        ageDays: 10,
        openedApp: true,
        onboarded: true,
        firstLesson: true,
        paid: true,
        revenueThb: 299,
        activeDays: [0, 1, 7],
        source: 'facebook',
        acquisitionDetail: 'ad',
        gender: 'female',
        age: '25_34',
        platform: 'ios',
      },
      {
        id: 'b',
        ageDays: 0,
        openedApp: true,
        onboarded: false,
        firstLesson: false,
        paid: false,
        revenueThb: 0,
        activeDays: [0],
        source: 'tiktok',
        acquisitionDetail: 'organic',
        gender: 'male',
        age: '18_24',
        platform: 'android',
      },
    ],
    spendDays: period.days.flatMap((day) => [
      { day, channel: 'facebook', spendSatang: 1000, installs: 2 },
      { day, channel: 'tiktok', spendSatang: 500, installs: 1 },
    ]),
    gaFirstOpen: { status: 'ok', value: 40 },
    llmUsage: {
      calls: 12,
      errors: 1,
      byProvider: [{ provider: 'gemini', model: 'flash', calls: 12, errors: 1 }],
      hedge: { hedge_gemini: { calls: 2, errors: 0 } },
      timeoutFallback: [{ provider: 'together', calls: 1, errors: 0 }],
    },
    freshness: {
      accounts: { asOf: NOW.toISOString(), source: 'database' },
      facebookAds: { asOf: NOW.toISOString(), note: null },
      admobRevenue: { asOf: null, note: 'AdMob is not connected' },
      geminiBill: { asOf: NOW.toISOString(), available: true, note: null },
      ga: { asOf: NOW.toISOString(), available: true, note: null },
    },
    ...overrides,
  };
}

describe('CFO report formula wiring', () => {
  it('uses the shared store fee, net, ads, contribution, profit, forecast, and 2x target', () => {
    const input = fixture();
    const report = assembleCfoReport(input);
    const storeFee = storeFeeThb(input.current.storeListPriceThb);
    const net = netRevenueThb(input.current.revenueThb, storeFee);
    const ads = adsCostThb(input.current.facebookAdsThb, input.current.otherAdsThb);
    const contribution = contributionThb(net, input.current.apiCostThb, ads);
    const liveTalk = liveTalkCostThb(input.current.liveTalkSessions);
    const operating = operatingProfitThb(
      contribution,
      proratedFixedCostThb(input.period.from, input.period.to, input.usdThb) as ReturnType<
        typeof storeFeeThb
      >,
      liveTalk,
    );

    assert.deepEqual(report.kpis.storeFeeThb.current, storeFee);
    assert.deepEqual(report.kpis.netRevenueThb.current, net);
    assert.deepEqual(report.kpis.adsCostThb.current, ads);
    assert.deepEqual(report.kpis.contributionThb.current, contribution);
    assert.deepEqual(report.kpis.liveTalkCostThb.current, liveTalk);
    assert.deepEqual(report.kpis.operatingProfitThb.current, operating);
    assert.deepEqual(
      report.kpis.profitMargin.current,
      profitMargin(operating, input.current.revenueThb),
    );

    const progress = bangkokMonthProgress(NOW);
    assert.deepEqual(
      report.kpis.monthEndRevenueForecastThb.current,
      monthEndRevenueForecastThb(
        input.thisMonthRevenueThb,
        progress.daysElapsed,
        progress.daysInMonth,
      ),
    );
    assert.deepEqual(
      report.target.revenueTargetThb,
      momRevenueTargetThb(input.previousMonthRevenueThb),
    );
    assert.deepEqual(
      report.target.progress,
      momTargetProgress(input.thisMonthRevenueThb, input.previousMonthRevenueThb),
    );
    assert.equal(report.scorecard[1]?.storeFeeThb.status, 'ok');
    assert.deepEqual(report.scorecard[1]?.storeFeeThb, storeFeeThb(800));
  });
});

describe('CFO report N/A cases', () => {
  it('keeps a missing Gemini bill as N/A, and shows known ads when one channel is missing', () => {
    const report = assembleCfoReport(
      fixture({
        current: slice({ apiCostThb: null, facebookAdsThb: 880, otherAdsThb: null }),
      }),
    );
    assert.deepEqual(report.kpis.apiCostThb.current, { status: 'na', reason: 'missing_api_cost' });
    assert.deepEqual(report.kpis.adsCostThb.current, { status: 'ok', value: 880 });
    assert.deepEqual(report.kpis.adsCostThb.unknown, ['other']);
    assert.equal(report.kpis.adsCostThb.partial, true);
    assert.equal(report.kpis.contributionThb.current.status, 'na');
    assert.equal(report.kpis.operatingProfitThb.current.status, 'na');

    const knownProfit = assembleCfoReport(
      fixture({
        current: slice({ facebookAdsThb: 880, otherAdsThb: null }),
      }),
    );
    assert.deepEqual(knownProfit.kpis.adsCostThb.current, { status: 'ok', value: 880 });
    assert.equal(knownProfit.kpis.operatingProfitThb.current.status, 'ok');
    assert.equal(knownProfit.kpis.operatingProfitThb.partial, true);

    const noAds = assembleCfoReport(
      fixture({
        current: slice({ facebookAdsThb: null, otherAdsThb: null }),
      }),
    );
    assert.equal(noAds.kpis.adsCostThb.current.status, 'na');
    assert.equal(noAds.kpis.operatingProfitThb.current.status, 'na');
  });

  it('divides paid by new accounts, and D1/D7 by each mature cohort', () => {
    const report = assembleCfoReport(fixture());
    const paid = report.funnel.steps.find((step) => step.key === 'paid');
    const d1 = report.funnel.steps.find((step) => step.key === 'd1');
    const d7 = report.funnel.steps.find((step) => step.key === 'd7');
    assert.equal(paid?.conversionOf, 'new_accounts');
    assert.deepEqual(paid?.conversion, { status: 'ok', value: 0.5 });
    assert.equal(d1?.conversionOf, 'd1_mature_cohort');
    assert.deepEqual(d1?.baseCount, { status: 'ok', value: 1 });
    assert.deepEqual(d1?.conversion, { status: 'ok', value: 1 });
    assert.equal(d7?.conversionOf, 'd7_mature_cohort');
    assert.deepEqual(d7?.baseCount, { status: 'ok', value: 1 });
    assert.deepEqual(d7?.conversion, { status: 'ok', value: 1 });
  });

  it('marks in-app ad revenue, ROAS, and missing product dimensions as N/A', () => {
    const report = assembleCfoReport(fixture());
    assert.deepEqual(report.kpis.inAppAdRevenueThb.current, {
      status: 'na',
      reason: 'admob_earnings_unavailable',
    });
    assert.equal(report.segments.source[0]?.roas.reason, 'unattributed');
    assert.equal(report.segments.unavailable.campaign.reason, 'not_in_system');
    assert.equal(report.apiCost.unavailable.tts.reason, 'tts_cost_unavailable');
    assert.equal(report.funnel.gaFirstOpen.users.status, 'ok');
    assert.match(report.funnel.gaFirstOpen.note, /Do not add/);
  });

  it('shows stored AdMob earnings without adding them to store revenue or operating profit', () => {
    const base = fixture();
    const report = assembleCfoReport(
      fixture({
        current: slice({ adRevenueThb: 75 }),
        previous: slice({ revenueThb: 800, storeListPriceThb: 800, installs: 8, adRevenueThb: 20 }),
        months: base.months.map((row) =>
          row.month === '2026-12' ? { ...row, adRevenueThb: 75 } : { ...row, adRevenueThb: 20 },
        ),
      }),
    );
    assert.deepEqual(report.kpis.inAppAdRevenueThb.current, { status: 'ok', value: 75 });
    assert.deepEqual(report.kpis.inAppAdRevenueThb.previous, { status: 'ok', value: 20 });
    assert.deepEqual(report.kpis.revenueThb.current, { status: 'ok', value: 1000 });
    assert.deepEqual(report.scorecard.find((row) => row.month === '2026-12')?.adRevenueThb, {
      status: 'ok',
      value: 75,
    });
    assert.deepEqual(report.kpis.operatingProfitThb.current, assembleCfoReport(base).kpis.operatingProfitThb.current);
  });

  it('returns N/A for D1 when no signup is old enough, and for a zero installs conversion base', () => {
    const report = assembleCfoReport(
      fixture({
        cohort: [
          {
            id: 'new',
            ageDays: 0,
            openedApp: false,
            onboarded: false,
            firstLesson: false,
            paid: false,
            revenueThb: 0,
            activeDays: [],
            source: 'google',
            acquisitionDetail: 'organic',
            gender: '(none)',
            age: '(none)',
            platform: '(none)',
          },
        ],
      }),
    );
    const d1 = report.funnel.steps.find((step) => step.key === 'd1');
    assert.deepEqual(d1?.count, { status: 'na', reason: 'cohort_window_incomplete' });
    assert.equal(report.funnel.d1WindowIncomplete, true);

    const empty = assembleCfoReport(fixture({ cohort: [] }));
    const opened = empty.funnel.steps.find((step) => step.key === 'opened_app');
    assert.deepEqual(opened?.conversion, { status: 'na', reason: 'zero_denominator' });
  });

  it('does not invent a daily Gemini bill from a monthly export', () => {
    assert.deepEqual(
      geminiBillForWindow(
        '2026-12-29',
        '2026-12-29',
        '2026-12-29',
        [{ month: '2026-12', netUsd: 10 }],
        'USD',
        34,
      ),
      { status: 'na', reason: 'gemini_bill_monthly_only' },
    );
    assert.deepEqual(
      geminiBillForWindow('2026-12-01', '2026-12-29', '2026-12-29', null, 'THB', 34),
      { status: 'na', reason: 'gemini_bill_unread' },
    );
    assert.deepEqual(
      geminiBillForWindow(
        '2026-12-01',
        '2026-12-29',
        '2026-12-29',
        [{ month: '2026-12', netUsd: 10 }],
        'USD',
        34,
      ),
      { status: 'ok', value: 340 },
    );
    assert.deepEqual(
      geminiBillForWindow(
        '2026-11-01',
        '2026-11-29',
        '2026-12-29',
        [{ month: '2026-11', netUsd: 8 }],
        'THB',
        34,
      ),
      { status: 'ok', value: 8 },
    );
  });

  it('leaves source CPI N/A unless that channel has spend and installs every day', () => {
    const report = assembleCfoReport(fixture({ spendDays: [] }));
    const facebook = report.segments.source.find((row) => row.value === 'facebook');
    assert.equal(facebook?.spendLabel, 'self-reported');
    assert.deepEqual(facebook?.cpiThb, {
      status: 'na',
      reason: 'channel_spend_or_installs_incomplete',
    });
    assert.equal(facebook?.roas.status, 'na');
  });
});
