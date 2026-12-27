import { bangkokMonthKey, tokenQueryStart, USD_THB_FALLBACK } from './monthly-costs';

/** Channel written into MarketingSpendDay for pulled Facebook spend. */
export const FACEBOOK_SPEND_CHANNEL = 'facebook';

/** Accounting note when the ad account id or read token is missing. */
export const FACEBOOK_NOT_CONNECTED_NOTE = 'Facebook is not connected';

/** Accounting note when a refresh fails and the last stored pull is shown. */
export const FACEBOOK_STALE_NOTE = 'Facebook spend is from the last successful pull';

/** Accounting note when a refresh fails and no stored pull is available. */
export const FACEBOOK_PULL_FAILED_NOTE = 'Facebook spend pull failed';

/** Insights dates are usable for Bangkok months only on this account timezone. */
export const FACEBOOK_ACCOUNT_TIMEZONE = 'Asia/Bangkok';

/** Refresh stored spend when the last successful pull is older than this. */
export const FACEBOOK_SPEND_TTL_MS = 60 * 60 * 1000;

/** Marketing API version current as of December 2026. */
export const FACEBOOK_GRAPH_VERSION = 'v27.0';

const INSIGHTS_CHUNK_DAYS = 90;

export type FacebookCredentials = { accountId: string; accessToken: string };

export type FacebookSpendDay = { day: string; spendSatang: number };

export type FacebookMonthSpend = { month: string; adsThb: number };

export type InsightSpendRow = { day: string; spend: number; currency: string | null };

/** Digits of a Meta ad account, with or without the `act_` prefix. */
export function normalizeAdAccountId(raw: string | undefined | null): string | null {
  const value = raw?.trim() ?? '';
  const digits = value.replace(/^act_/i, '');
  if (!/^\d{5,20}$/.test(digits)) return null;
  return digits;
}

/** Read-only Marketing API credentials, or null when either value is missing. */
export function facebookCredentials(
  env: NodeJS.Dict<string | undefined> = process.env,
): FacebookCredentials | null {
  const accountId = normalizeAdAccountId(env.META_AD_ACCOUNT_ID);
  const accessToken = env.META_ADS_ACCESS_TOKEN?.trim() ?? '';
  if (!accountId || !accessToken) return null;
  return { accountId, accessToken };
}

/** `YYYY-MM-DD` in Asia/Bangkok. */
export function bangkokDayKey(date: Date): string {
  const wall = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const month = String(wall.getUTCMonth() + 1).padStart(2, '0');
  const day = String(wall.getUTCDate()).padStart(2, '0');
  return `${wall.getUTCFullYear()}-${month}-${day}`;
}

function addCalendarDays(day: string, count: number): string {
  const [yearRaw, monthRaw, dayRaw] = day.split('-');
  const next = new Date(Date.UTC(Number(yearRaw), Number(monthRaw) - 1, Number(dayRaw) + count));
  return next.toISOString().slice(0, 10);
}

/** Insights window covering the same 18 Bangkok months Accounting already bills. */
export function facebookInsightsRange(now: Date): { since: string; until: string } {
  return { since: bangkokDayKey(tokenQueryStart([], now)), until: bangkokDayKey(now) };
}

/** Split a day range so each Insights call stays within a 90-day slice. */
export function chunkDayRange(
  since: string,
  until: string,
  maxDays = INSIGHTS_CHUNK_DAYS,
): { since: string; until: string }[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || !/^\d{4}-\d{2}-\d{2}$/.test(until) || since > until) {
    return [];
  }
  const chunks: { since: string; until: string }[] = [];
  let start = since;
  while (start <= until) {
    const end = addCalendarDays(start, maxDays - 1);
    const chunkUntil = end < until ? end : until;
    chunks.push({ since: start, until: chunkUntil });
    start = addCalendarDays(chunkUntil, 1);
  }
  return chunks;
}

/** Graph URL for daily account spend. The access token is sent as a header, not in this URL. */
export function facebookInsightsUrl(accountId: string, since: string, until: string): string {
  const params = new URLSearchParams({
    fields: 'spend,account_currency,date_start,date_stop',
    time_increment: '1',
    level: 'account',
    limit: '500',
    time_range: JSON.stringify({ since, until }),
  });
  return `https://graph.facebook.com/${FACEBOOK_GRAPH_VERSION}/act_${accountId}/insights?${params}`;
}

export function facebookAccountUrl(accountId: string): string {
  return `https://graph.facebook.com/${FACEBOOK_GRAPH_VERSION}/act_${accountId}?fields=currency,timezone_name`;
}

/**
 * Convert a Facebook spend figure into satang.
 * THB is stored as-is. USD uses Accounting's USD/THB rate. Other currencies fail.
 */
export function spendToSatangThb(
  spend: number,
  currency: string | null | undefined,
  usdThb: number,
): number {
  if (!Number.isFinite(spend) || spend < 0) return 0;
  const code = (currency ?? '').trim().toUpperCase();
  if (code === 'THB') return Math.round(spend * 100);
  if (code === 'USD') {
    const rate = Number.isFinite(usdThb) && usdThb > 0 ? usdThb : USD_THB_FALLBACK;
    return Math.round(spend * rate * 100);
  }
  throw new Error('facebook_currency_unsupported');
}

/** Roll stored daily satang into Bangkok months. Days are already Bangkok calendar dates. */
export function rollFacebookSpendByMonth(days: readonly FacebookSpendDay[]): FacebookMonthSpend[] {
  const satang = new Map<string, number>();
  for (const row of days) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.day) || !Number.isFinite(row.spendSatang) || row.spendSatang < 0) {
      continue;
    }
    const month = row.day.slice(0, 7);
    if (month !== bangkokMonthKey(new Date(`${row.day}T00:00:00+07:00`))) continue;
    satang.set(month, (satang.get(month) ?? 0) + Math.round(row.spendSatang));
  }
  return [...satang.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([month, total]) => ({ month, adsThb: Math.round(total / 100) }));
}

function graphErrorMessage(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const error = (body as { error?: { message?: unknown } }).error;
  if (!error || typeof error !== 'object') return null;
  return typeof error.message === 'string' && error.message.trim() ? error.message : 'facebook_insights_failed';
}

/** Parse one Insights page. Throws when Facebook returns an error object. */
export function parseInsightPage(body: unknown): { rows: InsightSpendRow[]; next: string | null } {
  const failed = graphErrorMessage(body);
  if (failed) throw new Error(failed);
  if (!body || typeof body !== 'object') throw new Error('facebook_insights_invalid');
  const data = (body as { data?: unknown }).data;
  if (!Array.isArray(data)) throw new Error('facebook_insights_invalid');
  const rows: InsightSpendRow[] = [];
  for (const item of data) {
    if (!item || typeof item !== 'object') continue;
    const row = item as { date_start?: unknown; spend?: unknown; account_currency?: unknown };
    if (typeof row.date_start !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date_start)) continue;
    const spend = Number(row.spend ?? 0);
    if (!Number.isFinite(spend) || spend < 0) continue;
    const currency = typeof row.account_currency === 'string' ? row.account_currency : null;
    rows.push({ day: row.date_start, spend, currency });
  }
  const nextRaw = (body as { paging?: { next?: unknown } }).paging?.next;
  const next =
    typeof nextRaw === 'string' && nextRaw.startsWith('https://graph.facebook.com/')
      ? withoutAccessToken(nextRaw)
      : null;
  return { rows, next };
}

function withoutAccessToken(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.searchParams.delete('access_token');
    return parsed.toString();
  } catch {
    return url;
  }
}

export type FacebookAccount = { currency: string; timezone: string };

/** Ad account currency and timezone. Daily Insights dates follow this timezone. */
export function parseAccount(body: unknown): FacebookAccount {
  const failed = graphErrorMessage(body);
  if (failed) throw new Error(failed);
  if (!body || typeof body !== 'object') throw new Error('facebook_account_invalid');
  const currencyRaw = (body as { currency?: unknown }).currency;
  const timezoneRaw = (body as { timezone_name?: unknown }).timezone_name;
  const currency = typeof currencyRaw === 'string' ? currencyRaw.trim().toUpperCase() : '';
  const timezone = typeof timezoneRaw === 'string' ? timezoneRaw.trim() : '';
  if (!currency) throw new Error('facebook_currency_missing');
  if (timezone !== FACEBOOK_ACCOUNT_TIMEZONE) throw new Error('facebook_timezone_unsupported');
  if (currency !== 'THB' && currency !== 'USD') throw new Error('facebook_currency_unsupported');
  return { currency, timezone };
}

/** Inclusive list of `YYYY-MM-DD` from since through until. */
export function eachDay(since: string, until: string): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || !/^\d{4}-\d{2}-\d{2}$/.test(until) || since > until) {
    return [];
  }
  const days: string[] = [];
  for (let day = since; day <= until; day = addCalendarDays(day, 1)) {
    days.push(day);
    if (days.length > 800) break;
  }
  return days;
}

export function insightsFresh(updatedAt: Date | null | undefined, nowMs = Date.now(), ttlMs = FACEBOOK_SPEND_TTL_MS): boolean {
  if (!updatedAt) return false;
  const age = nowMs - updatedAt.getTime();
  return Number.isFinite(age) && age >= 0 && age < ttlMs;
}
