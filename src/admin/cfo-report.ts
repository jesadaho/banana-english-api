import {
  adsCostBreakdown,
  adsCostThb,
  bangkokMonthProgress,
  cfoNa,
  cfoOk,
  contributionThb,
  fixedCostThb,
  liveTalkCostThb,
  momRevenueChange,
  momRevenueTargetThb,
  momTargetProgress,
  monthEndRevenueForecastThb,
  netRevenueThb,
  operatingProfitThb,
  profitMargin,
  storeFeeThb,
  type CfoFigure,
} from './cfo-formulas';
import {
  bangkokMonthEndDay,
  bangkokMonthOf,
  bangkokMonthStartDay,
  daysInBangkokMonth,
  eachBangkokDay,
  isSingleBangkokMonth,
  nextBangkokMonth,
  type CfoResolvedPeriod,
} from './cfo-period';
import { MARKETING_CHANNELS } from './marketing-funnel.rules';

export type CfoNa = { status: 'na'; reason: string };
export type CfoValue = CfoFigure | CfoNa;

export type CfoCompared = {
  current: CfoValue;
  previous: CfoValue;
  changePct: CfoValue;
  unit: 'count' | 'thb' | 'ratio' | 'percent';
  definition: string;
  label?: string;
};

export type CfoSpendDay = {
  day: string;
  channel: string;
  spendSatang: number;
  installs: number | null;
};

export type CfoCohortUser = {
  id: string;
  ageDays: number;
  openedApp: boolean;
  onboarded: boolean;
  firstLesson: boolean;
  paid: boolean;
  revenueThb: number;
  activeDays: number[];
  source: string;
  acquisitionDetail: string;
  gender: string;
  age: string;
  platform: string;
};

export type CfoMonthFacts = {
  month: string;
  newUsers: number;
  onboarded: number;
  revenueThb: number;
  storeListPriceThb: number;
  facebookAdsThb: number | null;
  otherAdsThb: number | null;
  apiCostThb: number | null;
  liveTalkSessions: number;
  /** AdMob estimated earnings in baht. Null when no stored pull covers the month. */
  adRevenueThb?: number | null;
};

export type CfoSliceFacts = {
  installs: number;
  activated: number;
  dau: number;
  wau: number;
  mau: number;
  revenueThb: number;
  storeListPriceThb: number;
  facebookAdsThb: number | null;
  otherAdsThb: number | null;
  apiCostThb: number | null;
  liveTalkSessions: number;
  /** AdMob estimated earnings in baht. Null when no stored pull covers the window. */
  adRevenueThb?: number | null;
};

export type CfoLlmUsageFacts = {
  calls: number;
  errors: number;
  byProvider: { provider: string; model: string; calls: number; errors: number }[];
  hedge: Record<string, { calls: number; errors: number }>;
  timeoutFallback: { provider: string; calls: number; errors: number }[];
};

export type CfoFreshness = {
  accounts: { asOf: string; source: 'database' };
  facebookAds: { asOf: string | null; note: string | null };
  admobRevenue: { asOf: string | null; note: string | null };
  geminiBill: { asOf: string | null; available: boolean; note: string | null };
  ga: { asOf: string | null; available: boolean; note: string | null };
};

export type CfoReportInput = {
  now: Date;
  period: CfoResolvedPeriod;
  usdThb: number;
  usdThbSource: 'market' | 'fallback';
  current: CfoSliceFacts;
  previous: CfoSliceFacts;
  thisMonthRevenueThb: number;
  previousMonthRevenueThb: number;
  months: CfoMonthFacts[];
  cohort: CfoCohortUser[];
  spendDays: CfoSpendDay[];
  gaFirstOpen: CfoValue;
  llmUsage: CfoLlmUsageFacts | null;
  freshness: CfoFreshness;
};

function adRevenueFigure(value: number | null | undefined): CfoValue {
  if (value == null) return { status: 'na', reason: 'admob_earnings_unavailable' };
  if (!Number.isFinite(value) || value < 0) return { status: 'na', reason: 'invalid_input' };
  return cfoOk(Math.round(value));
}

function asFigure(value: CfoValue): CfoFigure {
  if (value.status === 'ok') return value;
  if (value.reason === 'missing_fx_rate' || value.reason === 'invalid_input') {
    return cfoNa(value.reason);
  }
  return cfoNa('missing_fixed_cost');
}

function changePct(current: CfoValue, previous: CfoValue): CfoValue {
  if (current.status === 'na') return current;
  if (previous.status === 'na') return previous;
  if (previous.value === 0) return { status: 'na', reason: 'zero_denominator' };
  return cfoOk(((current.value - previous.value) / previous.value) * 100);
}

function compared(
  current: CfoValue,
  previous: CfoValue,
  unit: CfoCompared['unit'],
  definition: string,
  label?: string,
): CfoCompared {
  return { current, previous, changePct: changePct(current, previous), unit, definition, label };
}

function ratio(numerator: number, denominator: number): CfoValue {
  if (denominator === 0) return { status: 'na', reason: 'zero_denominator' };
  return cfoOk(numerator / denominator);
}

/** Full monthly Railway + Dev AI, prorated by Bangkok days in the window. */
export function proratedFixedCostThb(
  from: string,
  to: string,
  usdThb: number | null | undefined,
): CfoValue {
  const monthly = fixedCostThb(usdThb);
  if (monthly.status === 'na') return monthly;
  let total = 0;
  for (
    let month = bangkokMonthOf(from);
    month <= bangkokMonthOf(to);
    month = nextBangkokMonth(month)
  ) {
    const monthStart = bangkokMonthStartDay(month);
    const monthEnd = bangkokMonthEndDay(month);
    const overlapFrom = from > monthStart ? from : monthStart;
    const overlapTo = to < monthEnd ? to : monthEnd;
    if (overlapFrom > overlapTo) continue;
    const overlapDays = eachBangkokDay(overlapFrom, overlapTo).length;
    total += (monthly.value * overlapDays) / daysInBangkokMonth(month);
  }
  return cfoOk(Math.round(total));
}

export function geminiBillForWindow(
  from: string,
  to: string,
  today: string,
  months: readonly { month: string; netUsd: number }[] | null,
  currency: string | null,
  usdThb: number,
): CfoValue {
  if (months == null) return { status: 'na', reason: 'gemini_bill_unread' };
  const singleMonth =
    isSingleBangkokMonth(from, to, today) ||
    (from === bangkokMonthStartDay(bangkokMonthOf(from)) &&
      to === bangkokMonthEndDay(bangkokMonthOf(from)));
  if (!singleMonth) {
    const monthsCovered = [...new Set(eachBangkokDay(from, to).map(bangkokMonthOf))];
    const fullMonths = monthsCovered.every((month) => {
      const start = bangkokMonthStartDay(month);
      const end = bangkokMonthEndDay(month);
      return from <= start && to >= end;
    });
    if (!fullMonths) return { status: 'na', reason: 'gemini_bill_monthly_only' };
  }
  const keys = [...new Set(eachBangkokDay(from, to).map(bangkokMonthOf))];
  let total = 0;
  const inThb = !currency || currency === 'THB';
  for (const month of keys) {
    const row = months.find((item) => item.month === month);
    const net = row?.netUsd ?? 0;
    total += inThb ? net : net * usdThb;
  }
  return cfoOk(Math.round(total));
}

function moneyKpis(slice: CfoSliceFacts, from: string, to: string, usdThb: number) {
  const storeFee = storeFeeThb(slice.storeListPriceThb);
  const revenue = cfoOk(Math.round(slice.revenueThb));
  const net = netRevenueThb(slice.revenueThb, storeFee);
  const adsParts = adsCostBreakdown(slice.facebookAdsThb, slice.otherAdsThb);
  const ads = adsParts.knownThb;
  const api =
    slice.apiCostThb == null ? cfoNa('missing_api_cost') : cfoOk(Math.round(slice.apiCostThb));
  const contribution = contributionThb(net, slice.apiCostThb, ads);
  const fixed = proratedFixedCostThb(from, to, usdThb);
  const liveTalk = liveTalkCostThb(slice.liveTalkSessions);
  const operating = operatingProfitThb(contribution, asFigure(fixed), liveTalk);
  const margin = profitMargin(operating, slice.revenueThb);
  return {
    storeFee,
    revenue,
    net,
    ads,
    adsParts,
    api,
    contribution,
    fixed,
    liveTalk,
    operating,
    margin,
    adsPartial: adsParts.unknown.length > 0 && ads.status === 'ok',
  };
}

function funnelStep(
  key: string,
  label: string,
  count: CfoValue,
  baseCount: CfoValue,
  ads: CfoValue,
  conversionOf: string,
) {
  const conversion =
    count.status === 'na' || baseCount.status === 'na'
      ? count.status === 'na'
        ? count
        : baseCount
      : ratio(count.value, baseCount.value);
  const dropOff = conversion.status === 'na' ? conversion : cfoOk(1 - conversion.value);
  const costPerPersonThb =
    ads.status === 'na'
      ? ads
      : count.status === 'na'
        ? count
        : count.value === 0
          ? { status: 'na' as const, reason: 'zero_denominator' }
          : cfoOk(Math.round(ads.value / count.value));
  return {
    key,
    label,
    count,
    conversion,
    conversionOf,
    baseCount,
    dropOff,
    costPerPersonThb,
  };
}

function retained(
  cohort: readonly CfoCohortUser[],
  day: 1 | 7,
): { count: CfoValue; eligible: number; incomplete: boolean } {
  const eligible = cohort.filter((user) => user.ageDays >= day + 1);
  const incomplete = eligible.length < cohort.length;
  if (cohort.length === 0) {
    return { count: cfoOk(0), eligible: 0, incomplete: false };
  }
  if (eligible.length === 0) {
    return {
      count: { status: 'na', reason: 'cohort_window_incomplete' },
      eligible: 0,
      incomplete: true,
    };
  }
  const returned = eligible.filter((user) => user.activeDays.includes(day)).length;
  return { count: cfoOk(returned), eligible: eligible.length, incomplete };
}

function rateAmongEligible(
  cohort: readonly CfoCohortUser[],
  day: 1 | 7,
): { rate: CfoValue; eligible: number; incomplete: boolean } {
  const window = retained(cohort, day);
  if (window.count.status === 'na') {
    return { rate: window.count, eligible: window.eligible, incomplete: window.incomplete };
  }
  return {
    rate: ratio(window.count.value, window.eligible),
    eligible: window.eligible,
    incomplete: window.incomplete,
  };
}

function channelSpendComplete(
  days: readonly string[],
  spendDays: readonly CfoSpendDay[],
  channel: string,
): { spendThb: number; installs: number } | null {
  if (!(MARKETING_CHANNELS as readonly string[]).includes(channel)) return null;
  let spendSatang = 0;
  let installs = 0;
  for (const day of days) {
    const row = spendDays.find((item) => item.day === day && item.channel === channel);
    if (!row || row.installs == null) return null;
    spendSatang += row.spendSatang;
    installs += row.installs;
  }
  return { spendThb: Math.round(spendSatang / 100), installs };
}

function paidOrganic(detail: string): string {
  const key = detail.trim().toLowerCase();
  if (key === 'ad') return 'paid';
  if (key === 'organic') return 'organic';
  if (!key || key === '(none)') return '(none)';
  return key;
}

function segmentRows(
  cohort: readonly CfoCohortUser[],
  dim: (user: CfoCohortUser) => string,
  days: readonly string[],
  spendDays: readonly CfoSpendDay[],
  selfReportedSpend: boolean,
) {
  const groups = new Map<string, CfoCohortUser[]>();
  for (const user of cohort) {
    const key = dim(user) || '(none)';
    const list = groups.get(key) ?? [];
    list.push(user);
    groups.set(key, list);
  }
  return [...groups.entries()]
    .map(([value, users]) => {
      const revenue = users.reduce((sum, user) => sum + user.revenueThb, 0);
      const payers = users.filter((user) => user.paid).length;
      const d1 = rateAmongEligible(users, 1);
      const d7 = rateAmongEligible(users, 7);
      const channel = selfReportedSpend
        ? channelSpendComplete(days, spendDays, value)
        : null;
      const spend: CfoValue = selfReportedSpend
        ? channel
          ? cfoOk(channel.spendThb)
          : { status: 'na', reason: 'self_reported_spend_unattributed' }
        : { status: 'na', reason: 'spend_not_joined_to_segment' };
      const cpi: CfoValue =
        channel && channel.installs > 0
          ? cfoOk(channel.spendThb / channel.installs)
          : { status: 'na', reason: 'channel_spend_or_installs_incomplete' };
      const cac: CfoValue =
        channel && payers > 0
          ? cfoOk(channel.spendThb / payers)
          : {
              status: 'na',
              reason: channel ? 'zero_denominator' : 'channel_spend_or_installs_incomplete',
            };
      return {
        value,
        users: users.length,
        onboarded: users.filter((user) => user.onboarded).length,
        payers,
        revenueThb: Math.round(revenue),
        revenuePerUserThb: users.length ? Math.round((revenue / users.length) * 10) / 10 : 0,
        d1: d1.rate,
        d1Eligible: d1.eligible,
        d1WindowIncomplete: d1.incomplete,
        d7: d7.rate,
        d7Eligible: d7.eligible,
        d7WindowIncomplete: d7.incomplete,
        spendThb: spend,
        spendLabel: selfReportedSpend ? 'self-reported' : undefined,
        cpiThb: selfReportedSpend
          ? cpi
          : { status: 'na' as const, reason: 'channel_spend_or_installs_incomplete' },
        cacThb: selfReportedSpend
          ? cac
          : { status: 'na' as const, reason: 'channel_spend_or_installs_incomplete' },
        roas: { status: 'na' as const, reason: 'unattributed' },
      };
    })
    .sort((a, b) => b.users - a.users || a.value.localeCompare(b.value));
}

function scorecardRow(facts: CfoMonthFacts, previousRevenue: number | null, usdThb: number) {
  const storeFee = storeFeeThb(facts.storeListPriceThb);
  const adsParts = adsCostBreakdown(facts.facebookAdsThb, facts.otherAdsThb);
  const ads = adsParts.knownThb;
  const net = netRevenueThb(facts.revenueThb, storeFee);
  const contribution = contributionThb(net, facts.apiCostThb, ads);
  const fixed = fixedCostThb(usdThb);
  const liveTalk = liveTalkCostThb(facts.liveTalkSessions);
  const operating = operatingProfitThb(contribution, fixed, liveTalk);
  return {
    month: facts.month,
    newUsers: facts.newUsers,
    onboarded: facts.onboarded,
    revenueThb: cfoOk(Math.round(facts.revenueThb)),
    storeFeeThb: storeFee,
    adsThb: ads,
    facebookAdsThb: adsParts.facebookThb,
    otherAdsThb: adsParts.otherThb,
    adsUnknown: adsParts.unknown,
    profitPartial: adsParts.unknown.length > 0 && operating.status === 'ok',
    apiCostThb:
      facts.apiCostThb == null ? cfoNa('missing_api_cost') : cfoOk(Math.round(facts.apiCostThb)),
    fixedCostThb: fixed,
    liveTalkThb: liveTalk,
    operatingProfitThb: operating,
    adRevenueThb:
      facts.adRevenueThb == null
        ? { status: 'na' as const, reason: 'admob_earnings_unavailable' }
        : cfoOk(Math.round(facts.adRevenueThb)),
    revenueChange: momRevenueChange(facts.revenueThb, previousRevenue),
    revenueTargetThb: momRevenueTargetThb(previousRevenue),
  };
}

/**
 * Assemble the CFO payload from already-loaded facts. Money figures call the
 * shared formulas so the admin page uses the same N/A rules.
 */
export function assembleCfoReport(input: CfoReportInput) {
  const currentMoney = moneyKpis(input.current, input.period.from, input.period.to, input.usdThb);
  const previousMoney = moneyKpis(
    input.previous,
    input.period.compareFrom,
    input.period.compareTo,
    input.usdThb,
  );
  const progress = bangkokMonthProgress(input.now);
  const forecast = monthEndRevenueForecastThb(
    input.thisMonthRevenueThb,
    progress.daysElapsed,
    progress.daysInMonth,
  );
  const ads = currentMoney.ads;
  const opened = input.cohort.filter((user) => user.openedApp).length;
  const onboarded = input.cohort.filter((user) => user.onboarded).length;
  const firstLesson = input.cohort.filter((user) => user.firstLesson).length;
  const d1 = retained(input.cohort, 1);
  const d7 = retained(input.cohort, 7);
  const paid = input.cohort.filter((user) => user.paid).length;
  const start = cfoOk(input.cohort.length);
  const d1Base = d1.eligible > 0 ? cfoOk(d1.eligible) : d1.count;
  const d7Base = d7.eligible > 0 ? cfoOk(d7.eligible) : d7.count;
  const funnel = [
    funnelStep('accounts', 'New database accounts', start, start, ads, 'new_accounts'),
    funnelStep('opened_app', 'Opened the app', cfoOk(opened), start, ads, 'new_accounts'),
    funnelStep('onboarded', 'Finished onboarding', cfoOk(onboarded), cfoOk(opened), ads, 'opened_app'),
    funnelStep('first_lesson', 'First lesson', cfoOk(firstLesson), cfoOk(onboarded), ads, 'onboarded'),
    funnelStep('d1', 'Returned on D1', d1.count, d1Base, ads, 'd1_mature_cohort'),
    funnelStep('d7', 'Returned on D7', d7.count, d7Base, ads, 'd7_mature_cohort'),
    funnelStep('paid', 'Paid', cfoOk(paid), start, ads, 'new_accounts'),
  ];

  let biggestDrop: { from: string; to: string; dropOff: number } | null = null;
  for (let i = 1; i < funnel.length; i += 1) {
    const step = funnel[i]!;
    if (step.dropOff.status !== 'ok') continue;
    if (!biggestDrop || step.dropOff.value > biggestDrop.dropOff) {
      biggestDrop = {
        from: funnel[i - 1]!.key,
        to: step.key,
        dropOff: step.dropOff.value,
      };
    }
  }

  const currentMonthFacts = input.months.find((row) => row.month === progress.month);
  const monthAds = adsCostThb(
    currentMonthFacts?.facebookAdsThb,
    currentMonthFacts?.otherAdsThb,
  );
  const pacing =
    monthAds.status === 'na' || progress.daysElapsed === 0
      ? monthAds.status === 'na'
        ? monthAds
        : { status: 'na' as const, reason: 'zero_denominator' }
      : cfoOk(Math.round(monthAds.value * (progress.daysInMonth / progress.daysElapsed)));

  const sourceSegments = segmentRows(
    input.cohort,
    (user) => user.source,
    input.period.days,
    input.spendDays,
    true,
  );

  const months = [...input.months].sort((a, b) => a.month.localeCompare(b.month));
  const scorecard = months.map((row, index) =>
    scorecardRow(row, index === 0 ? null : months[index - 1]!.revenueThb, input.usdThb),
  );

  const paidUsers = input.cohort.filter((user) => paidOrganic(user.acquisitionDetail) === 'paid');
  const organicUsers = input.cohort.filter(
    (user) => paidOrganic(user.acquisitionDetail) === 'organic',
  );

  return {
    timezone: 'Asia/Bangkok' as const,
    generatedAt: input.now.toISOString(),
    period: {
      kind: input.period.period,
      compare: input.period.compare,
      from: input.period.from,
      to: input.period.to,
      fromAt: input.period.fromAt.toISOString(),
      toAt: input.period.toAt.toISOString(),
    },
    comparePeriod: {
      from: input.period.compareFrom,
      to: input.period.compareTo,
      fromAt: input.period.compareFromAt.toISOString(),
      toAt: input.period.compareToAt.toISOString(),
    },
    fx: { usdThb: input.usdThb, source: input.usdThbSource },
    freshness: input.freshness,
    notes: {
      installs: 'Database accounts created in the Bangkok window, not store installs.',
      activated:
        'Accounts in the window whose onboardingCompleted flag is true. There is no completion timestamp.',
      activeUsers:
        'DAU, WAU, and MAU come from UserActiveDay, which stores UTC calendar days. Bangkok remapping is not possible from the stored date alone.',
      revenue:
        'List price of store memberships, banana packs, and paid presale. Sandbox purchases and admin grants are excluded.',
      inAppAds:
        'AdMob estimated earnings when a stored pull is available. Rewarded ads also grant bananas. Missing AdMob data stays N/A.',
    },
    kpis: {
      installs: compared(
        cfoOk(input.current.installs),
        cfoOk(input.previous.installs),
        'count',
        'User.createdAt in the Bangkok window. Database accounts, not store installs.',
        'database_accounts',
      ),
      activated: compared(
        cfoOk(input.current.activated),
        cfoOk(input.previous.activated),
        'count',
        'Accounts created in the window with onboardingCompleted = true.',
      ),
      dau: compared(
        cfoOk(input.current.dau),
        cfoOk(input.previous.dau),
        'count',
        'Distinct UserActiveDay users on the last UTC day of the window.',
        'utc_active_day',
      ),
      wau: compared(
        cfoOk(input.current.wau),
        cfoOk(input.previous.wau),
        'count',
        'Distinct UserActiveDay users in the 7 UTC days ending on the window end.',
        'utc_active_day',
      ),
      mau: compared(
        cfoOk(input.current.mau),
        cfoOk(input.previous.mau),
        'count',
        'Distinct UserActiveDay users in the 30 UTC days ending on the window end.',
        'utc_active_day',
      ),
      revenueThb: compared(
        currentMoney.revenue,
        previousMoney.revenue,
        'thb',
        'Accounting list price: memberships, banana packs, and paid presale.',
      ),
      storeFeeThb: compared(
        currentMoney.storeFee,
        previousMoney.storeFee,
        'thb',
        '15% of store list price. Presale is excluded.',
      ),
      netRevenueThb: compared(
        currentMoney.net,
        previousMoney.net,
        'thb',
        'List-price revenue minus the store fee.',
      ),
      adsCostThb: {
        ...compared(
          currentMoney.ads,
          previousMoney.ads,
          'thb',
          'Known Facebook spend plus known other-channel spend. An unknown channel is listed separately and is not treated as zero.',
        ),
        facebookThb: currentMoney.adsParts.facebookThb,
        otherThb: currentMoney.adsParts.otherThb,
        unknown: currentMoney.adsParts.unknown,
        partial: currentMoney.adsPartial,
      },
      apiCostThb: compared(
        currentMoney.api,
        previousMoney.api,
        'thb',
        'Gemini bill when it can be read. A missing bill stays empty, not zero.',
      ),
      fixedCostThb: compared(
        currentMoney.fixed,
        previousMoney.fixed,
        'thb',
        'Railway $20 and Dev AI $70 per month, converted with the Accounting USD/THB rate and prorated by Bangkok days.',
      ),
      liveTalkCostThb: compared(
        currentMoney.liveTalk,
        previousMoney.liveTalk,
        'thb',
        '200 baht per Live Talk that went live.',
      ),
      contributionThb: {
        ...compared(
          currentMoney.contribution,
          previousMoney.contribution,
          'thb',
          currentMoney.adsPartial
            ? 'Net revenue minus Gemini bill minus known ad cost. Unknown ad channels are not subtracted.'
            : 'Net revenue minus Gemini bill minus ad cost.',
        ),
        partial: currentMoney.adsPartial,
        unknown: currentMoney.adsParts.unknown,
      },
      operatingProfitThb: {
        ...compared(
          currentMoney.operating,
          previousMoney.operating,
          'thb',
          currentMoney.adsPartial
            ? 'Contribution from known costs, minus fixed cost and Live Talk. Unknown ad channels are not subtracted.'
            : 'Contribution minus fixed cost minus Live Talk.',
        ),
        partial: currentMoney.adsPartial,
        unknown: currentMoney.adsParts.unknown,
      },
      profitMargin: {
        ...compared(
          currentMoney.margin,
          previousMoney.margin,
          'ratio',
          currentMoney.adsPartial
            ? 'Operating profit from known costs, divided by list-price revenue.'
            : 'Operating profit divided by list-price revenue.',
        ),
        partial: currentMoney.adsPartial,
        unknown: currentMoney.adsParts.unknown,
      },
      inAppAdRevenueThb: compared(
        adRevenueFigure(input.current.adRevenueThb),
        adRevenueFigure(input.previous.adRevenueThb),
        'thb',
        'AdMob estimated earnings in baht. Store fee does not apply. Operating profit still uses store revenue only.',
      ),
      monthEndRevenueForecastThb: compared(
        forecast,
        { status: 'na', reason: 'forecast_is_current_month_only' },
        'thb',
        'This Bangkok month revenue so far, scaled by days in the month over days elapsed, counting today.',
      ),
    },
    target: {
      month: progress.month,
      daysElapsed: progress.daysElapsed,
      daysInMonth: progress.daysInMonth,
      thisMonthRevenueThb: cfoOk(Math.round(input.thisMonthRevenueThb)),
      previousMonthRevenueThb: cfoOk(Math.round(input.previousMonthRevenueThb)),
      revenueTargetThb: momRevenueTargetThb(input.previousMonthRevenueThb),
      progress: momTargetProgress(input.thisMonthRevenueThb, input.previousMonthRevenueThb),
      monthOverMonthChange: momRevenueChange(
        input.thisMonthRevenueThb,
        input.previousMonthRevenueThb,
      ),
    },
    scorecard,
    funnel: {
      cohort: 'Accounts created in the selected Bangkok window',
      window: {
        d1: 'learning activity on Bangkok signup day + 1, divided by accounts old enough for D1',
        d7: 'learning activity on Bangkok signup day + 7, divided by accounts old enough for D7',
        paid: 'paid accounts divided by new database accounts in the same window',
      },
      d1Eligible: d1.eligible,
      d1WindowIncomplete: d1.incomplete,
      d7Eligible: d7.eligible,
      d7WindowIncomplete: d7.incomplete,
      steps: funnel,
      paidConversionBase: 'new_accounts',
      gaFirstOpen: {
        users: input.gaFirstOpen,
        note: 'GA first_open is a separate source. Do not add it to database accounts.',
      },
    },
    segments: {
      source: sourceSegments,
      paidOrganic: segmentRows(
        input.cohort,
        (user) => paidOrganic(user.acquisitionDetail),
        input.period.days,
        input.spendDays,
        false,
      ),
      gender: segmentRows(
        input.cohort,
        (user) => user.gender,
        input.period.days,
        input.spendDays,
        false,
      ),
      age: segmentRows(input.cohort, (user) => user.age, input.period.days, input.spendDays, false),
      platform: segmentRows(
        input.cohort,
        (user) => user.platform,
        input.period.days,
        input.spendDays,
        false,
      ),
      unavailable: {
        campaign: { status: 'na', reason: 'not_in_system' },
        adSet: { status: 'na', reason: 'not_in_system' },
        creative: { status: 'na', reason: 'not_in_system' },
        country: { status: 'na', reason: 'not_in_system' },
        placement: { status: 'na', reason: 'not_in_system' },
      },
    },
    apiCost: {
      geminiBillThb: currentMoney.api,
      llmUsage: input.llmUsage ?? { status: 'na', reason: 'llm_usage_unavailable' },
      unavailable: {
        tts: { status: 'na', reason: 'tts_cost_unavailable' },
        stt: { status: 'na', reason: 'stt_cost_unavailable' },
        liveTalkBilled: { status: 'na', reason: 'live_talk_billed_cost_unavailable' },
        perItemEstimate: { status: 'na', reason: 'per_item_api_estimate_unavailable' },
      },
    },
    growth: {
      rankedByRevenuePerUser: [...sourceSegments].sort(
        (a, b) => b.revenuePerUserThb - a.revenuePerUserThb || b.users - a.users,
      ),
      paidVsOrganic: {
        paid: {
          users: paidUsers.length,
          revenueThb: Math.round(paidUsers.reduce((sum, user) => sum + user.revenueThb, 0)),
          d1: rateAmongEligible(paidUsers, 1).rate,
          d7: rateAmongEligible(paidUsers, 7).rate,
        },
        organic: {
          users: organicUsers.length,
          revenueThb: Math.round(organicUsers.reduce((sum, user) => sum + user.revenueThb, 0)),
          d1: rateAmongEligible(organicUsers, 1).rate,
          d7: rateAmongEligible(organicUsers, 7).rate,
        },
      },
      biggestFunnelDrop: biggestDrop,
      adSpendPacing: {
        month: progress.month,
        daysElapsed: progress.daysElapsed,
        daysInMonth: progress.daysInMonth,
        spendToDateThb: monthAds,
        projectedMonthSpendThb: pacing,
        note: 'Do not raise spend from ROAS. Meta spend is not joined to users.',
      },
    },
  };
}

export type CfoReport = ReturnType<typeof assembleCfoReport>;
