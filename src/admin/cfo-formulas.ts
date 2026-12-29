import {
  DEV_AI_USD_PER_MONTH,
  LIVE_TALK_THB_PER_SESSION,
  RAILWAY_USD_PER_MONTH,
  STORE_FEE_RATE,
} from './monthly-costs';

/**
 * Chosen Phase 1 revenue target: this Bangkok month compared with twice last
 * month's list-price revenue.
 */
export const MOM_REVENUE_TARGET_MULTIPLIER = 2;

/** Asia/Bangkok has no DST; wall time is UTC+7 year-round. */
const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;

export type CfoNaReason =
  | 'missing_store_list_price'
  | 'missing_revenue'
  | 'missing_store_fee'
  | 'missing_net_revenue'
  | 'missing_api_cost'
  | 'missing_facebook_ads'
  | 'missing_other_ads'
  | 'missing_ads_cost'
  | 'missing_contribution'
  | 'missing_fx_rate'
  | 'missing_fixed_cost'
  | 'missing_live_talk_sessions'
  | 'missing_live_talk_cost'
  | 'missing_operating_profit'
  | 'missing_previous_month_revenue'
  | 'zero_denominator'
  | 'invalid_input';

export type CfoFigure =
  | { status: 'ok'; value: number }
  | { status: 'na'; reason: CfoNaReason };

export function cfoOk(value: number): CfoFigure {
  return { status: 'ok', value };
}

export function cfoNa(reason: CfoNaReason): CfoFigure {
  return { status: 'na', reason };
}

function readNumber(
  value: number | null | undefined,
  missing: CfoNaReason,
): CfoFigure {
  if (value == null) return cfoNa(missing);
  if (!Number.isFinite(value)) return cfoNa('invalid_input');
  return cfoOk(value);
}

function readNonNegative(
  value: number | null | undefined,
  missing: CfoNaReason,
): CfoFigure {
  const parsed = readNumber(value, missing);
  if (parsed.status === 'na') return parsed;
  if (parsed.value < 0) return cfoNa('invalid_input');
  return parsed;
}

function roundBaht(value: number): number {
  return Math.round(value);
}

function mapFigure(
  figure: CfoFigure,
  map: (value: number) => CfoFigure,
): CfoFigure {
  if (figure.status === 'na') return figure;
  return map(figure.value);
}

/**
 * 15% of store list price. Presale stays out because it does not go through a
 * store. Zero store sales is a real empty fee, not N/A.
 */
export function storeFeeThb(
  storeListPriceThb: number | null | undefined,
): CfoFigure {
  return mapFigure(
    readNonNegative(storeListPriceThb, 'missing_store_list_price'),
    (price) => cfoOk(roundBaht(price * STORE_FEE_RATE)),
  );
}

/** List-price revenue minus the store fee. */
export function netRevenueThb(
  revenueThb: number | null | undefined,
  storeFee: CfoFigure,
): CfoFigure {
  const revenue = readNonNegative(revenueThb, 'missing_revenue');
  if (revenue.status === 'na') return revenue;
  if (storeFee.status === 'na') {
    return storeFee.reason === 'invalid_input'
      ? storeFee
      : cfoNa('missing_store_fee');
  }
  return cfoOk(roundBaht(revenue.value - storeFee.value));
}

export type AdsCostBreakdown = {
  facebookThb: CfoFigure;
  otherThb: CfoFigure;
  /** Sum of the ad sources that are known. N/A only when every source is missing. */
  knownThb: CfoFigure;
  unknown: Array<'facebook' | 'other'>;
};

/**
 * Facebook pull plus other channels entered in MarketingSpendDay.
 * A missing source stays unknown and is left out of the known total.
 * The known total is N/A only when no ad source is known. A stored zero is real.
 */
export function adsCostBreakdown(
  facebookAdsThb: number | null | undefined,
  otherAdsThb: number | null | undefined,
): AdsCostBreakdown {
  const facebookThb = readNonNegative(facebookAdsThb, 'missing_facebook_ads');
  const otherThb = readNonNegative(otherAdsThb, 'missing_other_ads');
  const unknown: Array<'facebook' | 'other'> = [];
  if (facebookThb.status === 'na') unknown.push('facebook');
  if (otherThb.status === 'na') unknown.push('other');
  const known = [facebookThb, otherThb].filter(
    (figure): figure is { status: 'ok'; value: number } => figure.status === 'ok',
  );
  return {
    facebookThb,
    otherThb,
    knownThb: known.length
      ? cfoOk(roundBaht(known.reduce((sum, figure) => sum + figure.value, 0)))
      : cfoNa('missing_ads_cost'),
    unknown,
  };
}

/** Known ad spend. A missing channel does not hide the channels that are known. */
export function adsCostThb(
  facebookAdsThb: number | null | undefined,
  otherAdsThb: number | null | undefined,
): CfoFigure {
  return adsCostBreakdown(facebookAdsThb, otherAdsThb).knownThb;
}

/**
 * Railway $20 and development AI $70, converted with the same USD/THB rate as
 * Accounting. Live Talk stays out of this figure.
 */
export function fixedCostThb(usdThb: number | null | undefined): CfoFigure {
  const rate = readNumber(usdThb, 'missing_fx_rate');
  if (rate.status === 'na') return rate;
  if (rate.value <= 0) return cfoNa('invalid_input');
  const railwayThb = roundBaht(RAILWAY_USD_PER_MONTH * rate.value);
  const devAiThb = roundBaht(DEV_AI_USD_PER_MONTH * rate.value);
  return cfoOk(railwayThb + devAiThb);
}

/** 200 baht per Live Talk that actually went live. Zero sessions is a real 0. */
export function liveTalkCostThb(
  sessions: number | null | undefined,
): CfoFigure {
  return mapFigure(
    readNonNegative(sessions, 'missing_live_talk_sessions'),
    (count) => cfoOk(Math.floor(count) * LIVE_TALK_THB_PER_SESSION),
  );
}

/**
 * Contribution profit: net revenue minus the Gemini bill and known ad spend.
 * A missing API bill stays N/A. Unknown ad channels are left out of the known
 * ad total; contribution is N/A only when no ad spend is known.
 */
export function contributionThb(
  netRevenue: CfoFigure,
  apiCostThb: number | null | undefined,
  adsCost: CfoFigure,
): CfoFigure {
  if (netRevenue.status === 'na') {
    return netRevenue.reason === 'invalid_input'
      ? netRevenue
      : cfoNa('missing_net_revenue');
  }
  const api = readNonNegative(apiCostThb, 'missing_api_cost');
  if (api.status === 'na') return api;
  if (adsCost.status === 'na') {
    return adsCost.reason === 'invalid_input'
      ? adsCost
      : cfoNa('missing_ads_cost');
  }
  return cfoOk(roundBaht(netRevenue.value - api.value - adsCost.value));
}

/**
 * Operating profit: contribution minus Railway/dev AI and Live Talk.
 * Missing contribution or costs stay N/A.
 */
export function operatingProfitThb(
  contribution: CfoFigure,
  fixedCost: CfoFigure,
  liveTalkCost: CfoFigure,
): CfoFigure {
  if (contribution.status === 'na') {
    return contribution.reason === 'invalid_input'
      ? contribution
      : cfoNa('missing_contribution');
  }
  if (fixedCost.status === 'na') {
    return fixedCost.reason === 'invalid_input'
      ? fixedCost
      : cfoNa('missing_fixed_cost');
  }
  if (liveTalkCost.status === 'na') {
    return liveTalkCost.reason === 'invalid_input'
      ? liveTalkCost
      : cfoNa('missing_live_talk_cost');
  }
  return cfoOk(
    roundBaht(contribution.value - fixedCost.value - liveTalkCost.value),
  );
}

/**
 * Operating profit divided by list-price revenue. Zero revenue is N/A because
 * the denominator is missing.
 */
export function profitMargin(
  operatingProfit: CfoFigure,
  revenueThb: number | null | undefined,
): CfoFigure {
  if (operatingProfit.status === 'na') {
    return operatingProfit.reason === 'invalid_input'
      ? operatingProfit
      : cfoNa('missing_operating_profit');
  }
  const revenue = readNonNegative(revenueThb, 'missing_revenue');
  if (revenue.status === 'na') return revenue;
  if (revenue.value === 0) return cfoNa('zero_denominator');
  return cfoOk(operatingProfit.value / revenue.value);
}

export type BangkokMonthProgress = {
  month: string;
  daysElapsed: number;
  daysInMonth: number;
};

/** Calendar day-of-month and month length in Asia/Bangkok. Today counts. */
export function bangkokMonthProgress(now: Date): BangkokMonthProgress {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new Error('invalid_cfo_date');
  }
  const wall = new Date(now.getTime() + BANGKOK_OFFSET_MS);
  const year = wall.getUTCFullYear();
  const monthIndex = wall.getUTCMonth();
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const month = String(monthIndex + 1).padStart(2, '0');
  return {
    month: `${year}-${month}`,
    daysElapsed: wall.getUTCDate(),
    daysInMonth,
  };
}

/**
 * Straight-line month-end revenue: revenue so far × days in the Bangkok month
 * ÷ days elapsed, counting today. A finished month (elapsed = length) returns
 * the revenue so far. Zero elapsed days is N/A.
 */
export function monthEndRevenueForecastThb(
  revenueToDateThb: number | null | undefined,
  daysElapsed: number | null | undefined,
  daysInMonth: number | null | undefined,
): CfoFigure {
  const revenue = readNonNegative(revenueToDateThb, 'missing_revenue');
  if (revenue.status === 'na') return revenue;
  const elapsed = readNumber(daysElapsed, 'invalid_input');
  const length = readNumber(daysInMonth, 'invalid_input');
  if (elapsed.status === 'na' || length.status === 'na') {
    return cfoNa('invalid_input');
  }
  if (
    !Number.isInteger(elapsed.value) ||
    !Number.isInteger(length.value) ||
    length.value < 28 ||
    length.value > 31 ||
    elapsed.value < 0 ||
    elapsed.value > length.value
  ) {
    return cfoNa('invalid_input');
  }
  if (elapsed.value === 0) return cfoNa('zero_denominator');
  return cfoOk(
    roundBaht((revenue.value * length.value) / elapsed.value),
  );
}

/** Twice last month's list-price revenue. A real zero last month yields 0. */
export function momRevenueTargetThb(
  previousMonthRevenueThb: number | null | undefined,
): CfoFigure {
  return mapFigure(
    readNonNegative(previousMonthRevenueThb, 'missing_previous_month_revenue'),
    (previous) => cfoOk(roundBaht(previous * MOM_REVENUE_TARGET_MULTIPLIER)),
  );
}

/**
 * This month's revenue divided by the 2x target. A zero previous month makes
 * the denominator zero, so progress is N/A.
 */
export function momTargetProgress(
  currentMonthRevenueThb: number | null | undefined,
  previousMonthRevenueThb: number | null | undefined,
): CfoFigure {
  const current = readNonNegative(currentMonthRevenueThb, 'missing_revenue');
  if (current.status === 'na') return current;
  const target = momRevenueTargetThb(previousMonthRevenueThb);
  if (target.status === 'na') return target;
  if (target.value === 0) return cfoNa('zero_denominator');
  return cfoOk(current.value / target.value);
}

/**
 * Month-over-month revenue change: (this − last) / last. Zero last month is N/A.
 */
export function momRevenueChange(
  currentMonthRevenueThb: number | null | undefined,
  previousMonthRevenueThb: number | null | undefined,
): CfoFigure {
  const current = readNonNegative(currentMonthRevenueThb, 'missing_revenue');
  if (current.status === 'na') return current;
  const previous = readNonNegative(
    previousMonthRevenueThb,
    'missing_previous_month_revenue',
  );
  if (previous.status === 'na') return previous;
  if (previous.value === 0) return cfoNa('zero_denominator');
  return cfoOk((current.value - previous.value) / previous.value);
}
