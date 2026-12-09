/** Fixed hosting bill. Not in the Cloud Billing export. */
export const RAILWAY_USD_PER_MONTH = 20;

/** Paid once per Live Talk that actually went live. */
export const LIVE_TALK_THB_PER_SESSION = 200;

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

export type MonthlyCostRow = {
  month: string;
  label: string;
  sessions: number;
  railwayUsd: number;
  liveTalkThb: number;
  /** Null when the Gemini bill was not available. Zero is a real empty month. */
  tokenUsd: number | null;
};

export type MonthlyCosts = {
  railwayUsdPerMonth: number;
  liveTalkThbPerSession: number;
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
export function buildMonthlyCosts(
  sessions: readonly MonthSessions[],
  now: Date,
  tokens?: readonly TokenMonth[] | null,
): MonthlyCosts {
  const counts = new Map<string, number>();
  for (const row of sessions) {
    if (!/^\d{4}-\d{2}$/.test(row.month)) continue;
    const held = Number(row.sessions);
    if (!Number.isFinite(held) || held <= 0) continue;
    counts.set(row.month, (counts.get(row.month) ?? 0) + Math.floor(held));
  }
  const tokenNets = new Map<string, number>();
  if (tokens) {
    for (const row of tokens) {
      if (!/^\d{4}-\d{2}$/.test(row.month)) continue;
      const net = Number(row.netUsd);
      if (!Number.isFinite(net)) continue;
      tokenNets.set(row.month, (tokenNets.get(row.month) ?? 0) + net);
    }
  }
  const current = bangkokMonthKey(now);
  const keys = [...counts.keys(), ...tokenNets.keys(), current].sort();
  const months: MonthlyCostRow[] = [];
  for (let key = keys[0]!; key <= keys[keys.length - 1]!; key = nextMonth(key)) {
    const held = counts.get(key) ?? 0;
    const token = tokenNets.get(key) ?? 0;
    months.push({
      month: key,
      label: labelFor(key),
      sessions: held,
      railwayUsd: RAILWAY_USD_PER_MONTH,
      liveTalkThb: held * LIVE_TALK_THB_PER_SESSION,
      tokenUsd: tokens ? Math.round(token * 1_000_000) / 1_000_000 : null,
    });
  }
  months.reverse();
  return {
    railwayUsdPerMonth: RAILWAY_USD_PER_MONTH,
    liveTalkThbPerSession: LIVE_TALK_THB_PER_SESSION,
    months,
  };
}
