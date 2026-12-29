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
  roundThb2,
  type CfoCohortUser,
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
  it('keeps a missing Gemini bill and missing ads as N/A, not zero', () => {
    const report = assembleCfoReport(
      fixture({
        current: slice({ apiCostThb: null, facebookAdsThb: null, otherAdsThb: 20 }),
      }),
    );
    assert.deepEqual(report.kpis.apiCostThb.current, { status: 'na', reason: 'missing_api_cost' });
    assert.equal(report.kpis.adsCostThb.current.status, 'na');
    assert.equal(report.kpis.contributionThb.current.status, 'na');
    assert.equal(report.kpis.operatingProfitThb.current.status, 'na');
    assert.equal(report.kpis.profitMargin.current.status, 'na');
  });

  it('marks in-app ad revenue, ROAS, and missing product dimensions as N/A', () => {
    const report = assembleCfoReport(fixture());
    assert.deepEqual(report.kpis.inAppAdRevenueThb.current, {
      status: 'na',
      reason: 'in_app_ads_are_bananas',
    });
    assert.equal(report.segments.source[0]?.roas.reason, 'unattributed');
    assert.equal(report.segments.unavailable.campaign.reason, 'not_in_system');
    assert.equal(report.apiCost.unavailable.tts.reason, 'tts_cost_unavailable');
    assert.equal(report.funnel.gaFirstOpen.users.status, 'ok');
    assert.match(report.funnel.gaFirstOpen.note, /Do not add/);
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

function cohortUser(overrides: Partial<CfoCohortUser> & Pick<CfoCohortUser, 'id'>): CfoCohortUser {
  return {
    ageDays: 10,
    openedApp: true,
    onboarded: true,
    firstLesson: true,
    paid: false,
    revenueThb: 0,
    activeDays: [0],
    source: 'facebook',
    acquisitionDetail: 'ad',
    gender: 'female',
    age: '25_34',
    platform: 'ios',
    ...overrides,
  };
}

describe('CFO funnel retention windows', () => {
  it('divides D1 and D7 by people whose cohort day reached that window, not by the previous step', () => {
    const report = assembleCfoReport(
      fixture({
        cohort: [
          cohortUser({ id: 'd1-d7', activeDays: [0, 1, 7], firstLesson: true, paid: true }),
          cohortUser({ id: 'no-return', activeDays: [0], firstLesson: true }),
          cohortUser({
            id: 'skipped-lesson',
            openedApp: true,
            onboarded: false,
            firstLesson: false,
            activeDays: [0],
          }),
        ],
      }),
    );
    const firstLesson = report.funnel.steps.find((step) => step.key === 'first_lesson');
    const d1 = report.funnel.steps.find((step) => step.key === 'd1');
    const d7 = report.funnel.steps.find((step) => step.key === 'd7');
    assert.equal(firstLesson?.count.status, 'ok');
    assert.equal(firstLesson?.count.status === 'ok' ? firstLesson.count.value : null, 2);
    assert.deepEqual(d1?.count, { status: 'ok', value: 1 });
    assert.equal(report.funnel.d1Eligible, 3);
    assert.deepEqual(d1?.conversion, { status: 'ok', value: 1 / 3 });
    assert.notEqual(d1?.conversion.status === 'ok' ? d1.conversion.value : null, 1 / 2);
    assert.deepEqual(d7?.count, { status: 'ok', value: 1 });
    assert.equal(report.funnel.d7Eligible, 3);
    assert.deepEqual(d7?.conversion, { status: 'ok', value: 1 / 3 });
    assert.equal(d1?.rateBasis, 'eligible_cohort_window');
    assert.equal(d7?.rateBasis, 'eligible_cohort_window');
  });

  it('counts a payer who did not pass D7, and does not divide paid by D7', () => {
    const report = assembleCfoReport(
      fixture({
        cohort: [
          cohortUser({ id: 'paid-no-d7', paid: true, activeDays: [0], revenueThb: 299 }),
          cohortUser({ id: 'd7-unpaid', paid: false, activeDays: [0, 7] }),
          cohortUser({ id: 'fresh', ageDays: 0, paid: false, activeDays: [0], firstLesson: false }),
        ],
      }),
    );
    const d7 = report.funnel.steps.find((step) => step.key === 'd7');
    const paid = report.funnel.steps.find((step) => step.key === 'paid');
    assert.deepEqual(d7?.count, { status: 'ok', value: 1 });
    assert.equal(report.funnel.d7Eligible, 2);
    assert.deepEqual(paid?.count, { status: 'ok', value: 1 });
    assert.deepEqual(paid?.conversion, { status: 'ok', value: 1 / 3 });
    assert.notEqual(paid?.conversion.status === 'ok' ? paid.conversion.value : null, 1 / 1);
    assert.equal(paid?.rateBasis, 'cohort');
  });

  it('keeps an incomplete D1 window honest: rate among eligible people, and the window stays labeled', () => {
    const report = assembleCfoReport(
      fixture({
        cohort: [
          cohortUser({ id: 'old-return', ageDays: 10, activeDays: [0, 1] }),
          cohortUser({ id: 'old-miss', ageDays: 10, activeDays: [0] }),
          cohortUser({ id: 'too-new', ageDays: 0, activeDays: [0], firstLesson: false }),
        ],
      }),
    );
    const d1 = report.funnel.steps.find((step) => step.key === 'd1');
    assert.equal(report.funnel.d1WindowIncomplete, true);
    assert.equal(report.funnel.d1Eligible, 2);
    assert.deepEqual(d1?.count, { status: 'ok', value: 1 });
    assert.deepEqual(d1?.conversion, { status: 'ok', value: 1 / 2 });
    assert.equal(d1?.windowIncomplete, true);
    const d7 = report.funnel.steps.find((step) => step.key === 'd7');
    assert.equal(report.funnel.d7WindowIncomplete, true);
    assert.deepEqual(d7?.conversion, { status: 'ok', value: 0 / 2 });
  });
});

describe('CFO CPI and CAC', () => {
  it('rounds CPI and CAC to two decimal places', () => {
    const input = fixture();
    const spendDays = input.period.days.map((day) => ({
      day,
      channel: 'facebook',
      spendSatang: 350,
      installs: 1,
    }));
    const report = assembleCfoReport(fixture({ spendDays }));
    const facebook = report.segments.source.find((row) => row.value === 'facebook');
    const spend = Math.round((350 * input.period.days.length) / 100);
    const installs = input.period.days.length;
    assert.equal(facebook?.cpiThb.status, 'ok');
    assert.equal(
      facebook?.cpiThb.status === 'ok' ? facebook.cpiThb.value : null,
      roundThb2(spend / installs),
    );
    assert.equal(facebook?.cacThb.status, 'ok');
    assert.equal(
      facebook?.cacThb.status === 'ok' ? facebook.cacThb.value : null,
      roundThb2(spend / 1),
    );
    assert.equal(String(facebook?.cpiThb.status === 'ok' ? facebook.cpiThb.value : '').includes('.'), true);
  });

  it('divides CAC by paid-attributed payers only, not organic payers in the same survey group', () => {
    const input = fixture({
      cohort: [
        cohortUser({
          id: 'paid-ad',
          paid: true,
          acquisitionDetail: 'ad',
          revenueThb: 299,
        }),
        cohortUser({
          id: 'paid-organic',
          paid: true,
          acquisitionDetail: 'organic',
          revenueThb: 199,
        }),
      ],
    });
    const report = assembleCfoReport(input);
    const facebook = report.segments.source.find((row) => row.value === 'facebook');
    const spend = Math.round((1000 * input.period.days.length) / 100);
    assert.equal(facebook?.payers, 2);
    assert.equal(facebook?.paidAttributedPayers, 1);
    assert.deepEqual(facebook?.cacThb, { status: 'ok', value: roundThb2(spend / 1) });
    assert.notEqual(
      facebook?.cacThb.status === 'ok' ? facebook.cacThb.value : null,
      roundThb2(spend / 2),
    );
    assert.deepEqual(facebook?.roas, { status: 'na', reason: 'unattributed' });
  });

  it('returns CAC N/A when the paid versus organic split is not available', () => {
    const report = assembleCfoReport(
      fixture({
        cohort: [
          cohortUser({
            id: 'unknown-payer',
            paid: true,
            acquisitionDetail: '(none)',
            revenueThb: 299,
          }),
        ],
      }),
    );
    const facebook = report.segments.source.find((row) => row.value === 'facebook');
    assert.deepEqual(facebook?.cacThb, {
      status: 'na',
      reason: 'paid_organic_split_unavailable',
    });
    assert.equal(facebook?.roas.status, 'na');
    assert.equal(facebook?.roas.reason, 'unattributed');
  });
});

describe('CFO incomplete profit lines', () => {
  it('shows Gemini, Together, Groq, and rewarded-ad revenue as separate lines', () => {
    const report = assembleCfoReport(fixture());
    assert.deepEqual(report.kpis.geminiCostThb.current, { status: 'ok', value: 100 });
    assert.deepEqual(report.kpis.togetherCostThb.current, {
      status: 'na',
      reason: 'together_bill_unavailable',
    });
    assert.deepEqual(report.kpis.groqCostThb.current, {
      status: 'na',
      reason: 'groq_bill_unavailable',
    });
    assert.deepEqual(report.kpis.inAppAdRevenueThb.current, {
      status: 'na',
      reason: 'in_app_ads_are_bananas',
    });
    assert.deepEqual(report.apiCost.togetherBillThb, {
      status: 'na',
      reason: 'together_bill_unavailable',
    });
    assert.deepEqual(report.apiCost.groqBillThb, {
      status: 'na',
      reason: 'groq_bill_unavailable',
    });
    assert.equal(report.scorecard[1]?.togetherCostThb.status, 'na');
    assert.equal(report.scorecard[1]?.groqCostThb.status, 'na');
    assert.equal(report.scorecard[1]?.rewardedAdRevenueThb.reason, 'in_app_ads_are_bananas');
  });

  it('labels the existing profit incomplete and does not invent Together, Groq, or rewarded-ad cash', () => {
    const report = assembleCfoReport(fixture());
    assert.equal(report.kpis.operatingProfitThb.label, 'profit_incomplete');
    assert.match(report.kpis.operatingProfitThb.definition, /Incomplete operating profit/);
    assert.equal(report.profit.incomplete, true);
    assert.equal(report.profit.reason, 'not_every_cost_is_included');
    assert.equal(report.kpis.togetherCostThb.current.status, 'na');
    assert.equal(report.kpis.groqCostThb.current.status, 'na');
    assert.notEqual(report.kpis.inAppAdRevenueThb.current.status, 'ok');
    assert.equal(report.kpis.operatingProfitThb.current.status, 'ok');
  });
});
