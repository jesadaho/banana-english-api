import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { STORE_FEE_RATE, USD_THB_FALLBACK } from './monthly-costs';
import {
  adsCostThb,
  bangkokMonthProgress,
  contributionThb,
  cfoNa,
  cfoOk,
  fixedCostThb,
  liveTalkCostThb,
  MOM_REVENUE_TARGET_MULTIPLIER,
  momRevenueChange,
  momRevenueTargetThb,
  momTargetProgress,
  monthEndRevenueForecastThb,
  netRevenueThb,
  operatingProfitThb,
  profitMargin,
  storeFeeThb,
} from './cfo-formulas';

describe('CFO store fee', () => {
  it('takes 15% of store list price and rounds to the nearest baht', () => {
    assert.equal(STORE_FEE_RATE, 0.15);
    assert.deepEqual(storeFeeThb(800), cfoOk(120));
    assert.deepEqual(storeFeeThb(1), cfoOk(0));
    assert.deepEqual(storeFeeThb(3), cfoOk(0));
    assert.deepEqual(storeFeeThb(4), cfoOk(1));
  });

  it('treats a month with no store sales as a real zero fee', () => {
    assert.deepEqual(storeFeeThb(0), cfoOk(0));
  });

  it('returns N/A when the store list price is missing or invalid', () => {
    assert.deepEqual(storeFeeThb(null), cfoNa('missing_store_list_price'));
    assert.deepEqual(storeFeeThb(undefined), cfoNa('missing_store_list_price'));
    assert.deepEqual(storeFeeThb(Number.NaN), cfoNa('invalid_input'));
    assert.deepEqual(storeFeeThb(-1), cfoNa('invalid_input'));
  });
});

describe('CFO net revenue', () => {
  it('subtracts the store fee from list-price revenue', () => {
    assert.deepEqual(netRevenueThb(1000, storeFeeThb(800)), cfoOk(880));
    assert.deepEqual(netRevenueThb(500, storeFeeThb(0)), cfoOk(500));
  });

  it('returns N/A when revenue or the store fee is missing', () => {
    assert.deepEqual(netRevenueThb(null, storeFeeThb(100)), cfoNa('missing_revenue'));
    assert.deepEqual(
      netRevenueThb(1000, storeFeeThb(null)),
      cfoNa('missing_store_fee'),
    );
  });
});

describe('CFO contribution', () => {
  it('subtracts the Gemini bill and combined ad spend from net revenue', () => {
    const ads = adsCostThb(200, 50);
    assert.deepEqual(ads, cfoOk(250));
    assert.deepEqual(
      contributionThb(netRevenueThb(1000, storeFeeThb(800)), 68, ads),
      cfoOk(562),
    );
  });

  it('keeps a stored zero API bill or zero ads as a real zero cost', () => {
    assert.deepEqual(
      contributionThb(cfoOk(1000), 0, adsCostThb(0, 0)),
      cfoOk(1000),
    );
  });

  it('returns N/A when the API bill cannot be read, and does not use zero', () => {
    assert.deepEqual(
      contributionThb(cfoOk(1000), null, adsCostThb(10, 0)),
      cfoNa('missing_api_cost'),
    );
    assert.deepEqual(
      contributionThb(cfoOk(1000), undefined, adsCostThb(10, 0)),
      cfoNa('missing_api_cost'),
    );
  });

  it('keeps known ad spend when the other channel is missing', () => {
    assert.deepEqual(adsCostThb(null, 20), cfoOk(20));
    assert.deepEqual(adsCostThb(20, null), cfoOk(20));
    assert.deepEqual(adsCostThb(null, null), cfoNa('missing_ads_cost'));
    assert.deepEqual(
      contributionThb(cfoOk(1000), 10, adsCostThb(880, null)),
      cfoOk(110),
    );
    assert.deepEqual(
      contributionThb(cfoOk(1000), 10, adsCostThb(null, null)),
      cfoNa('missing_ads_cost'),
    );
  });

  it('returns N/A when net revenue is missing', () => {
    assert.deepEqual(
      contributionThb(netRevenueThb(null, storeFeeThb(0)), 10, adsCostThb(0, 0)),
      cfoNa('missing_net_revenue'),
    );
  });
});

describe('CFO operating profit', () => {
  it('subtracts Railway, development AI, and Live Talk from contribution', () => {
    const fixed = fixedCostThb(USD_THB_FALLBACK);
    const liveTalk = liveTalkCostThb(2);
    assert.deepEqual(fixed, cfoOk(20 * 34 + 70 * 34));
    assert.deepEqual(liveTalk, cfoOk(400));
    assert.deepEqual(
      operatingProfitThb(cfoOk(2000), fixed, liveTalk),
      cfoOk(2000 - 3060 - 400),
    );
  });

  it('keeps a quiet Live Talk month at zero sessions', () => {
    assert.deepEqual(liveTalkCostThb(0), cfoOk(0));
  });

  it('returns N/A when contribution, FX, or Live Talk count is missing', () => {
    assert.deepEqual(
      operatingProfitThb(
        contributionThb(cfoOk(1000), null, adsCostThb(0, 0)),
        fixedCostThb(34),
        liveTalkCostThb(0),
      ),
      cfoNa('missing_contribution'),
    );
    assert.deepEqual(fixedCostThb(null), cfoNa('missing_fx_rate'));
    assert.deepEqual(
      operatingProfitThb(cfoOk(1000), fixedCostThb(null), liveTalkCostThb(0)),
      cfoNa('missing_fixed_cost'),
    );
    assert.deepEqual(liveTalkCostThb(null), cfoNa('missing_live_talk_sessions'));
    assert.deepEqual(
      operatingProfitThb(cfoOk(1000), fixedCostThb(34), liveTalkCostThb(null)),
      cfoNa('missing_live_talk_cost'),
    );
  });
});

describe('CFO profit margin', () => {
  it('divides operating profit by list-price revenue', () => {
    assert.deepEqual(profitMargin(cfoOk(250), 1000), cfoOk(0.25));
    assert.deepEqual(profitMargin(cfoOk(-100), 400), cfoOk(-0.25));
  });

  it('returns N/A when revenue is zero or profit is missing', () => {
    assert.deepEqual(profitMargin(cfoOk(10), 0), cfoNa('zero_denominator'));
    assert.deepEqual(profitMargin(cfoOk(10), null), cfoNa('missing_revenue'));
    assert.deepEqual(
      profitMargin(operatingProfitThb(cfoNa('missing_contribution'), cfoOk(1), cfoOk(0)), 1000),
      cfoNa('missing_operating_profit'),
    );
  });
});

describe('CFO month-end revenue forecast', () => {
  it('scales revenue so far by Bangkok days in the month over days elapsed', () => {
    assert.deepEqual(monthEndRevenueForecastThb(1000, 10, 31), cfoOk(3100));
    assert.deepEqual(monthEndRevenueForecastThb(1000, 31, 31), cfoOk(1000));
    assert.deepEqual(monthEndRevenueForecastThb(0, 5, 30), cfoOk(0));
  });

  it('counts the current Bangkok calendar day, including a UTC evening that is already tomorrow in Thailand', () => {
    const stillNovemberUtc = new Date('2026-11-30T16:00:00.000Z');
    assert.deepEqual(bangkokMonthProgress(stillNovemberUtc), {
      month: '2026-11',
      daysElapsed: 30,
      daysInMonth: 30,
    });
    const firstDecemberBangkok = new Date('2026-11-30T17:30:00.000Z');
    assert.deepEqual(bangkokMonthProgress(firstDecemberBangkok), {
      month: '2026-12',
      daysElapsed: 1,
      daysInMonth: 31,
    });
    assert.deepEqual(
      monthEndRevenueForecastThb(
        200,
        bangkokMonthProgress(firstDecemberBangkok).daysElapsed,
        bangkokMonthProgress(firstDecemberBangkok).daysInMonth,
      ),
      cfoOk(6200),
    );
  });

  it('returns N/A when revenue is missing or no day has elapsed', () => {
    assert.deepEqual(
      monthEndRevenueForecastThb(null, 10, 31),
      cfoNa('missing_revenue'),
    );
    assert.deepEqual(
      monthEndRevenueForecastThb(1000, 0, 31),
      cfoNa('zero_denominator'),
    );
    assert.deepEqual(
      monthEndRevenueForecastThb(1000, 32, 31),
      cfoNa('invalid_input'),
    );
  });
});

describe('CFO 2x month-over-month revenue target', () => {
  it('sets the target at twice last month and measures progress against it', () => {
    assert.equal(MOM_REVENUE_TARGET_MULTIPLIER, 2);
    assert.deepEqual(momRevenueTargetThb(1500), cfoOk(3000));
    assert.deepEqual(momTargetProgress(1500, 1500), cfoOk(0.5));
    assert.deepEqual(momTargetProgress(3000, 1500), cfoOk(1));
    assert.deepEqual(momTargetProgress(0, 1500), cfoOk(0));
    assert.deepEqual(momRevenueChange(1500, 1000), cfoOk(0.5));
  });

  it('keeps a zero target when last month had no revenue, but progress is N/A', () => {
    assert.deepEqual(momRevenueTargetThb(0), cfoOk(0));
    assert.deepEqual(momTargetProgress(100, 0), cfoNa('zero_denominator'));
    assert.deepEqual(momRevenueChange(100, 0), cfoNa('zero_denominator'));
  });

  it('returns N/A when this month or last month revenue is missing', () => {
    assert.deepEqual(
      momRevenueTargetThb(null),
      cfoNa('missing_previous_month_revenue'),
    );
    assert.deepEqual(
      momTargetProgress(null, 1000),
      cfoNa('missing_revenue'),
    );
    assert.deepEqual(
      momTargetProgress(1000, null),
      cfoNa('missing_previous_month_revenue'),
    );
    assert.deepEqual(
      momRevenueChange(1000, undefined),
      cfoNa('missing_previous_month_revenue'),
    );
  });
});
