/** Project key already on the API. Billing stays on the server. */
export function togetherBillingKey(raw: string | undefined): string | null {
  const value = raw?.trim() ?? '';
  return value ? value : null;
}

export type TogetherUsageWindow = {
  start_time?: unknown;
  line_items?: unknown;
};

export type TogetherMonth = { month: string; netUsd: number };

const MONTH_KEY = /^\d{4}-\d{2}$/;

/**
 * Project billing answered 400 for months before January 2026.
 * Later months with no usage return an empty list.
 */
export const TOGETHER_BILLING_FIRST_MONTH = '2026-01';

export function togetherBillingMonthReadable(month: string): boolean {
  return MONTH_KEY.test(month) && month >= TOGETHER_BILLING_FIRST_MONTH;
}

/** `YYYY-MM` in Asia/Bangkok for a UTC instant. */
export function bangkokMonthOf(iso: string): string | null {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return null;
  const wall = new Date(at + 7 * 60 * 60 * 1000);
  const month = String(wall.getUTCMonth() + 1).padStart(2, '0');
  return `${wall.getUTCFullYear()}-${month}`;
}

function lineCost(item: unknown): number {
  if (!item || typeof item !== 'object') return 0;
  const cost = Number((item as { cost?: unknown }).cost);
  return Number.isFinite(cost) ? cost : 0;
}

/**
 * Sum Together usage windows into Bangkok months.
 * `cost` is the usage price. Prepaid credit still leaves that cost on the line.
 */
export function togetherMonthsFromWindows(
  windows: readonly TogetherUsageWindow[],
  from: Date,
  to: Date,
): TogetherMonth[] {
  const totals = new Map<string, number>();
  const fromMs = from.getTime();
  const toMs = to.getTime();
  for (const window of windows) {
    const start = typeof window.start_time === 'string' ? window.start_time : '';
    const at = Date.parse(start);
    if (!Number.isFinite(at) || at < fromMs || at > toMs) continue;
    const month = bangkokMonthOf(start);
    if (!month || !MONTH_KEY.test(month)) continue;
    const items = Array.isArray(window.line_items) ? window.line_items : [];
    let cost = 0;
    for (const item of items) cost += lineCost(item);
    if (cost === 0) continue;
    totals.set(month, (totals.get(month) ?? 0) + cost);
  }
  return [...totals.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([month, netUsd]) => ({
      month,
      netUsd: Math.round(netUsd * 1_000_000) / 1_000_000,
    }));
}

function utcMonthKey(date: Date): string {
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${date.getUTCFullYear()}-${month}`;
}

function nextUtcMonth(key: string): string {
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

/**
 * Bangkok months whose UTC hours are all inside the cached UTC months.
 * A Bangkok month starts at 17:00 UTC on the last day of the previous month.
 */
export function bangkokMonthsCoveredByUtc(utcMonths: readonly string[]): string[] {
  const have = new Set(utcMonths.filter((month) => MONTH_KEY.test(month)));
  const covered: string[] = [];
  for (const month of have) {
    if (have.has(previousMonth(month))) covered.push(month);
  }
  return covered.sort();
}

/** UTC billing months that can contain a Bangkok window from [from] through [to]. */
export function utcMonthKeys(from: Date, to: Date): string[] {
  if (!(from instanceof Date) || !(to instanceof Date)) return [];
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from > to) return [];
  const keys: string[] = [];
  for (let key = utcMonthKey(from); key <= utcMonthKey(to); key = nextUtcMonth(key)) {
    keys.push(key);
    if (keys.length > 36) break;
  }
  return keys;
}
