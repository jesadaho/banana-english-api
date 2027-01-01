/** Fixed hosting bill. Not in the Cloud Billing export. */
export const RAILWAY_USD_PER_MONTH = 20;

/** Approximate monthly AI spend for development. Not in the Cloud Billing export. */
export const DEV_AI_USD_PER_MONTH = 70;

/** Used when the live USD/THB quote cannot be read. Near the December 2026 mid rate. */
export const USD_THB_FALLBACK = 34;

/** Paid once per Live Talk that actually went live. */
export const LIVE_TALK_THB_PER_SESSION = 200;

/**
 * App Store Small Business Program and Play's first $1M of earnings.
 * Applied to store list price only. Presale does not go through a store.
 */
export const STORE_FEE_RATE = 0.15;

const THAI_MONTHS = [
  'ม.ค.',
  'ก.พ.',
  'มี.ค.',
  'เม.ย.',
  'พ.ค.',
  'มิ.ย.',
  'ก.ค.',
  'ส.ค.',
  'ก.ย.',
  'ต.ค.',
  'พ.ย.',
  'ธ.ค.',
];

export type MonthSessions = { month: string; sessions: number };

/** Gemini net for one Bangkok month. Absent means the bill could not be read. */
export type TokenMonth = { month: string; netUsd: number };

export type RevenueMonth = {
  month: string;
  revenueThb: number;
  /** List price that went through App Store or Play. Presale stays out. */
  storeThb?: number;
};

/** Facebook ad spend for one Bangkok month, in baht. */
export type AdsMonth = { month: string; adsThb: number };

/** AdMob estimated earnings for one report month, in baht. */
export type AdRevenueMonth = { month: string; adRevenueThb: number };

/** Together project usage for one Bangkok month. Absent means the bill could not be read. */
export type TogetherMonthCost = { month: string; netUsd: number };

export type MonthlyCostRow = {
  month: string;
  label: string;
  sessions: number;
  /** List price of store subscriptions, banana packs, and paid presale. */
  revenueThb: number;
  /** 15% of the store list price. Zero when the month had no store sales. */
  storeFeeThb: number;
  railwayUsd: number;
  /** Railway bill converted at [usdThb]. */
  railwayThb: number;
  /** Fixed development AI estimate, in dollars. */
  devAiUsd: number;
  /** Development AI estimate converted at [usdThb]. */
  devAiThb: number;
  liveTalkThb: number;
  /** Null when the Gemini bill was not available. Zero is a real empty month. */
  tokenUsd: number | null;
  /**
   * Together project usage in dollars. Null when the Together bill was not
   * available. Zero is a real empty month.
   */
  togetherUsd: number | null;
  /**
   * Facebook ad spend in baht. Null when no stored pull is available. Zero is a
   * real empty month after spend has been stored.
   */
  adsThb: number | null;
  /**
   * AdMob estimated earnings in baht. Null when no stored pull is available.
   * Zero is a real empty month after earnings have been stored. Store fee does
   * not apply.
   */
  adRevenueThb: number | null;
  /**
   * Revenue minus the store fee, Railway, development AI, Live Talk, the
   * token bill, and Together when that bill was read. Dollar bills are converted
   * at [usdThb]. Null when the token bill is missing, or when a Together pull
   * was requested and failed. Facebook ads and AdMob earnings stay out of this
   * figure so an older admin page keeps the same profit. Accounting subtracts
   * [adsThb] and adds [adRevenueThb] when it shows those columns.
   */
  netThb: number | null;
};

export type MonthlyCosts = {
  railwayUsdPerMonth: number;
  devAiUsdPerMonth: number;
  /** Baht per one US dollar used for Railway, development AI, a USD token bill, and USD ads. */
  usdThb: number;
  liveTalkThbPerSession: number;
  storeFeeRate: number;
  months: MonthlyCostRow[];
};

/** Mid-market THB per USD from a `{ rates: { THB } }` quote. */
export function parseUsdThbRate(body: unknown): number | null {
  if (!body || typeof body !== 'object') return null;
  const rate = Number((body as { rates?: { THB?: unknown } }).rates?.THB);
  if (!Number.isFinite(rate) || rate < 20 || rate > 80) return null;
  return Math.round(rate * 100) / 100;
}

const USD_THB_TTL_MS = 6 * 60 * 60 * 1000;
let usdThbCache: { rate: number; at: number } | null = null;

/** Latest USD/THB quote, or [USD_THB_FALLBACK] when the quote cannot be read. */
export async function currentUsdThb(
  fetchImpl: typeof fetch = fetch,
  now = Date.now(),
): Promise<{ rate: number; source: 'market' | 'fallback' }> {
  if (usdThbCache && now - usdThbCache.at < USD_THB_TTL_MS) {
    return { rate: usdThbCache.rate, source: 'market' };
  }
  try {
    const response = await fetchImpl('https://open.er-api.com/v6/latest/USD', {
      signal: AbortSignal.timeout(4000),
    });
    const rate = parseUsdThbRate(await response.json());
    if (!response.ok || rate == null) throw new Error('usd_thb_unavailable');
    usdThbCache = { rate, at: now };
    return { rate, source: 'market' };
  } catch {
    return { rate: USD_THB_FALLBACK, source: 'fallback' };
  }
}

function usdToThb(usd: number, usdThb: number): number {
  return Math.round(usd * usdThb);
}

/** `YYYY-MM` in Asia/Bangkok. */
export function bangkokMonthKey(date: Date): string {
  const wall = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const month = String(wall.getUTCMonth() + 1).padStart(2, '0');
  return `${wall.getUTCFullYear()}-${month}`;
}

function nextMonth(key: string): string {
  const [yearRaw, monthRaw] = key.split('-');
  const year = Number(yearRaw);
  const month = Number(monthRaw);
  if (month === 12) return `${year + 1}-01`;
  return `${year}-${String(month + 1).padStart(2, '0')}`;
}

function previousMonth(key: string): string {
  const [yearRaw, monthRaw] = key.split('-');
  const year = Number(yearRaw);
  const month = Number(monthRaw);
  if (month === 1) return `${year - 1}-12`;
  return `${year}-${String(month - 1).padStart(2, '0')}`;
}

function labelFor(key: string): string {
  const [year, monthRaw] = key.split('-');
  return `${THAI_MONTHS[Number(monthRaw) - 1]} ${year}`;
}

/** 00:00 Asia/Bangkok on the first of `YYYY-MM`. */
export function bangkokMonthStart(key: string): Date {
  const [yearRaw, monthRaw] = key.split('-');
  return new Date(Date.UTC(Number(yearRaw), Number(monthRaw) - 1, 1, -7, 0, 0, 0));
}

/** Billing window: 18 Bangkok months, or further back if a Live Talk is older. */
export function tokenQueryStart(sessionMonths: readonly string[], now: Date): Date {
  let start = bangkokMonthKey(now);
  for (let i = 0; i < 17; i += 1) start = previousMonth(start);
  for (const month of sessionMonths) {
    if (/^\d{4}-\d{2}$/.test(month) && month < start) start = month;
  }
  return bangkokMonthStart(start);
}

/**
 * One row per Bangkok month from the first Live Talk through this month.
 * A month with no sessions still carries the Railway bill.
 * `sessions` counts booked Live Talks whose host also opened the room.
 */
function addAmount(target: Map<string, number>, month: string, amount: number) {
  if (!/^\d{4}-\d{2}$/.test(month) || !Number.isFinite(amount)) return;
  target.set(month, (target.get(month) ?? 0) + amount);
}

export function buildMonthlyCosts(
  sessions: readonly MonthSessions[],
  now: Date,
  tokens?: readonly TokenMonth[] | null,
  revenues?: readonly RevenueMonth[],
  tokenCurrency?: string | null,
  usdThb = USD_THB_FALLBACK,
  ads?: readonly AdsMonth[] | null,
  adRevenue?: readonly AdRevenueMonth[] | null,
  together?: readonly TogetherMonthCost[] | null,
  togetherCovered?: readonly string[] | null,
): MonthlyCosts {
  const counts = new Map<string, number>();
  for (const row of sessions) {
    const held = Number(row.sessions);
    if (!Number.isFinite(held) || held <= 0) continue;
    addAmount(counts, row.month, Math.floor(held));
  }
  const tokenNets = new Map<string, number>();
  if (tokens) {
    for (const row of tokens) addAmount(tokenNets, row.month, Number(row.netUsd));
  }
  const revenue = new Map<string, number>();
  const store = new Map<string, number>();
  for (const row of revenues ?? []) {
    addAmount(revenue, row.month, Number(row.revenueThb));
    addAmount(store, row.month, Number(row.storeThb ?? 0));
  }
  const adSpend = new Map<string, number>();
  if (ads) {
    for (const row of ads) addAmount(adSpend, row.month, Number(row.adsThb));
  }
  const adEarn = new Map<string, number>();
  if (adRevenue) {
    for (const row of adRevenue) addAmount(adEarn, row.month, Number(row.adRevenueThb));
  }
  const togetherNets = new Map<string, number>();
  if (together) {
    for (const row of together) addAmount(togetherNets, row.month, Number(row.netUsd));
  }
  const current = bangkokMonthKey(now);
  const keys = [...counts.keys(), ...tokenNets.keys(), ...revenue.keys(), ...togetherNets.keys(), current].sort();
  const rate = Number.isFinite(usdThb) && usdThb > 0 ? usdThb : USD_THB_FALLBACK;
  const tokenInBaht = !tokenCurrency || tokenCurrency === 'THB';
  const railwayThb = usdToThb(RAILWAY_USD_PER_MONTH, rate);
  const devAiThb = usdToThb(DEV_AI_USD_PER_MONTH, rate);
  const months: MonthlyCostRow[] = [];
  for (let key = keys[0]!; key <= keys[keys.length - 1]!; key = nextMonth(key)) {
    const held = counts.get(key) ?? 0;
    const token = tokenNets.get(key) ?? 0;
    const revenueThb = Math.round(revenue.get(key) ?? 0);
    const storeFeeThb = Math.round((store.get(key) ?? 0) * STORE_FEE_RATE);
    const liveTalkThb = held * LIVE_TALK_THB_PER_SESSION;
    const tokenUsd = tokens ? Math.round(token * 1_000_000) / 1_000_000 : null;
    const tokenThb = tokenUsd == null ? 0 : tokenInBaht ? tokenUsd : tokenUsd * rate;
    const togetherKnown =
      Boolean(together) && (togetherCovered == null || togetherCovered.includes(key));
    const togetherUsd = togetherKnown
      ? Math.round((togetherNets.get(key) ?? 0) * 1_000_000) / 1_000_000
      : null;
    const togetherThb = togetherUsd == null ? 0 : togetherUsd * rate;
    const adsThb = ads ? Math.round(adSpend.get(key) ?? 0) : null;
    const adRevenueThb = adRevenue ? Math.round(adEarn.get(key) ?? 0) : null;
    const billsReady = tokenUsd != null && (together === undefined || togetherUsd != null);
    months.push({
      month: key,
      label: labelFor(key),
      sessions: held,
      revenueThb,
      storeFeeThb,
      railwayUsd: RAILWAY_USD_PER_MONTH,
      railwayThb,
      devAiUsd: DEV_AI_USD_PER_MONTH,
      devAiThb,
      liveTalkThb,
      tokenUsd,
      togetherUsd,
      adsThb,
      adRevenueThb,
      netThb: billsReady
        ? Math.round(revenueThb - storeFeeThb - railwayThb - devAiThb - liveTalkThb - tokenThb - togetherThb)
        : null,
    });
  }
  months.reverse();
  return {
    railwayUsdPerMonth: RAILWAY_USD_PER_MONTH,
    devAiUsdPerMonth: DEV_AI_USD_PER_MONTH,
    usdThb: rate,
    liveTalkThbPerSession: LIVE_TALK_THB_PER_SESSION,
    storeFeeRate: STORE_FEE_RATE,
    months,
  };
}
