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

export type MonthlyCostRow = {
  month: string;
  label: string;
  sessions: number;
  railwayUsd: number;
  liveTalkThb: number;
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

function labelFor(key: string): string {
  const [year, monthRaw] = key.split('-');
  return `${THAI_MONTHS[Number(monthRaw) - 1]} ${year}`;
}

/**
 * One row per Bangkok month from the first Live Talk through this month.
 * A month with no sessions still carries the Railway bill.
 * `sessions` counts rooms that reached Live; the caller drops lobbies.
 */
export function buildMonthlyCosts(
  sessions: readonly MonthSessions[],
  now: Date,
): MonthlyCosts {
  const counts = new Map<string, number>();
  for (const row of sessions) {
    if (!/^\d{4}-\d{2}$/.test(row.month)) continue;
    const held = Number(row.sessions);
    if (!Number.isFinite(held) || held <= 0) continue;
    counts.set(row.month, (counts.get(row.month) ?? 0) + Math.floor(held));
  }
  const current = bangkokMonthKey(now);
  const keys = [...counts.keys(), current].sort();
  const months: MonthlyCostRow[] = [];
  for (let key = keys[0]!; key <= keys[keys.length - 1]!; key = nextMonth(key)) {
    const held = counts.get(key) ?? 0;
    months.push({
      month: key,
      label: labelFor(key),
      sessions: held,
      railwayUsd: RAILWAY_USD_PER_MONTH,
      liveTalkThb: held * LIVE_TALK_THB_PER_SESSION,
    });
  }
  months.reverse();
  return {
    railwayUsdPerMonth: RAILWAY_USD_PER_MONTH,
    liveTalkThbPerSession: LIVE_TALK_THB_PER_SESSION,
    months,
  };
}
