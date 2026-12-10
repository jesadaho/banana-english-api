/** Fixed hosting bill. Not in the Cloud Billing export. */
export const RAILWAY_USD_PER_MONTH = 20;

/** Approximate monthly AI spend for development. Not in the Cloud Billing export. */
export const DEV_AI_USD_PER_MONTH = 70;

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

export type MonthlyCostRow = {
  month: string;
  label: string;
  sessions: number;
  /** List price of store subscriptions, banana packs, and paid presale. */
  revenueThb: number;
  /** 15% of the store list price. Zero when the month had no store sales. */
  storeFeeThb: number;
  railwayUsd: number;
  /** Fixed development AI estimate. Stays in dollars. */
  devAiUsd: number;
  liveTalkThb: number;
  /** Null when the Gemini bill was not available. Zero is a real empty month. */
  tokenUsd: number | null;
  /**
   * Revenue minus the store fee, Live Talk, and a baht-denominated token bill.
   * Null when the token bill is missing or is not in THB.
   * Railway and the development AI estimate stay in dollars and are not part of this figure.
   */
  netThb: number | null;
};

export type MonthlyCosts = {
  railwayUsdPerMonth: number;
  devAiUsdPerMonth: number;
  liveTalkThbPerSession: number;
  storeFeeRate: number;
  months: MonthlyCostRow[];
};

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
 * `sessions` counts rooms that reached Live; the caller drops lobbies.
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
  const current = bangkokMonthKey(now);
  const keys = [...counts.keys(), ...tokenNets.keys(), ...revenue.keys(), current].sort();
  const tokenInBaht = !tokenCurrency || tokenCurrency === 'THB';
  const months: MonthlyCostRow[] = [];
  for (let key = keys[0]!; key <= keys[keys.length - 1]!; key = nextMonth(key)) {
    const held = counts.get(key) ?? 0;
    const token = tokenNets.get(key) ?? 0;
    const revenueThb = Math.round(revenue.get(key) ?? 0);
    const storeFeeThb = Math.round((store.get(key) ?? 0) * STORE_FEE_RATE);
    const liveTalkThb = held * LIVE_TALK_THB_PER_SESSION;
    const tokenUsd = tokens ? Math.round(token * 1_000_000) / 1_000_000 : null;
    const tokenThb = tokenUsd != null && tokenInBaht ? tokenUsd : 0;
    months.push({
      month: key,
      label: labelFor(key),
      sessions: held,
      revenueThb,
      storeFeeThb,
      railwayUsd: RAILWAY_USD_PER_MONTH,
      devAiUsd: DEV_AI_USD_PER_MONTH,
      liveTalkThb,
      tokenUsd,
      netThb:
        tokenUsd == null || !tokenInBaht
          ? null
          : Math.round(revenueThb - storeFeeThb - liveTalkThb - tokenThb),
    });
  }
  months.reverse();
  return {
    railwayUsdPerMonth: RAILWAY_USD_PER_MONTH,
    devAiUsdPerMonth: DEV_AI_USD_PER_MONTH,
    liveTalkThbPerSession: LIVE_TALK_THB_PER_SESSION,
    storeFeeRate: STORE_FEE_RATE,
    months,
  };
}
