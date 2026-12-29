import { bangkokDayKey } from './facebook-ad-spend';
import { tokenQueryStart, USD_THB_FALLBACK } from './monthly-costs';

/** Accounting note when AdMob OAuth credentials are missing. */
export const ADMOB_NOT_CONNECTED_NOTE = 'AdMob is not connected';

/** Accounting note when a refresh fails and the last stored pull is shown. */
export const ADMOB_STALE_NOTE = 'AdMob earnings are from the last successful pull';

/** Accounting note when a refresh fails and no stored pull is available. */
export const ADMOB_PULL_FAILED_NOTE = 'AdMob earnings pull failed';

/** Refresh stored earnings when the last successful pull is older than this. */
export const ADMOB_REVENUE_TTL_MS = 60 * 60 * 1000;

/** Report timezone Accounting uses for Bangkok months. */
export const ADMOB_BANGKOK_TIMEZONE = 'Asia/Bangkok';

export type AdMobCredentials = {
  publisherId: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};

export type AdMobAccount = { currency: string; timezone: string };

export type AdMobEarnRow = { day: string; micros: number; impressions: number | null };

export type AdRevenueDayRow = { day: string; earningsSatang: number };

export type AdRevenueMonth = { month: string; adRevenueThb: number };

/** Publisher id with the `pub-` prefix. */
export function normalizePublisherId(raw: string | undefined | null): string | null {
  const value = (raw ?? '').trim();
  const digits = value.replace(/^pub-/i, '');
  if (!/^\d{10,20}$/.test(digits)) return null;
  return `pub-${digits}`;
}

/** OAuth refresh credentials, or null when any value is missing. */
export function admobCredentials(
  env: NodeJS.Dict<string | undefined> = process.env,
): AdMobCredentials | null {
  const publisherId = normalizePublisherId(env.ADMOB_PUBLISHER_ID);
  const clientId = env.ADMOB_CLIENT_ID?.trim() ?? '';
  const clientSecret = env.ADMOB_CLIENT_SECRET?.trim() ?? '';
  const refreshToken = env.ADMOB_REFRESH_TOKEN?.trim() ?? '';
  if (!publisherId || !clientId || !clientSecret || !refreshToken) return null;
  return { publisherId, clientId, clientSecret, refreshToken };
}

/** Report window covering the same 18 Bangkok months Accounting already bills. */
export function admobReportRange(now: Date): { since: string; until: string } {
  return { since: bangkokDayKey(tokenQueryStart([], now)), until: bangkokDayKey(now) };
}

export function admobAccountUrl(publisherId: string): string {
  return `https://admob.googleapis.com/v1/accounts/${publisherId}`;
}

export function admobNetworkReportUrl(publisherId: string): string {
  return `https://admob.googleapis.com/v1/accounts/${publisherId}/networkReport:generate`;
}

function ymd(day: string): { year: number; month: number; day: number } {
  const [year, month, date] = day.split('-').map(Number);
  return { year: year!, month: month!, day: date! };
}

/** Daily estimated-earnings report. Time zone is omitted so the account default applies. */
export function admobNetworkReportBody(
  since: string,
  until: string,
  currencyCode: string,
): Record<string, unknown> {
  return {
    reportSpec: {
      dateRange: { startDate: ymd(since), endDate: ymd(until) },
      dimensions: ['DATE'],
      metrics: ['ESTIMATED_EARNINGS', 'IMPRESSIONS'],
      localizationSettings: { currencyCode, languageCode: 'en-US' },
    },
  };
}

function apiErrorMessage(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const error = (body as { error?: { message?: unknown } }).error;
  if (!error || typeof error !== 'object') return null;
  return typeof error.message === 'string' && error.message.trim()
    ? error.message
    : 'admob_request_failed';
}

/** Publisher currency and reporting timezone. */
export function parseAdMobAccount(body: unknown): AdMobAccount {
  const failed = apiErrorMessage(body);
  if (failed) throw new Error(failed);
  if (!body || typeof body !== 'object') throw new Error('admob_account_invalid');
  const currencyRaw = (body as { currencyCode?: unknown }).currencyCode;
  const timezoneRaw = (body as { reportingTimeZone?: unknown }).reportingTimeZone;
  const currency = typeof currencyRaw === 'string' ? currencyRaw.trim().toUpperCase() : '';
  const timezone = typeof timezoneRaw === 'string' ? timezoneRaw.trim() : '';
  if (!currency) throw new Error('admob_currency_missing');
  if (currency !== 'THB' && currency !== 'USD') throw new Error('admob_currency_unsupported');
  if (!timezone) throw new Error('admob_timezone_missing');
  return { currency, timezone };
}

function reportChunks(body: unknown): unknown[] {
  if (Array.isArray(body)) return body;
  if (typeof body === 'string') {
    const trimmed = body.trim();
    if (!trimmed) throw new Error('admob_report_invalid');
    if (trimmed.startsWith('[')) return reportChunks(JSON.parse(trimmed));
    return trimmed
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  }
  if (body && typeof body === 'object') return [body];
  throw new Error('admob_report_invalid');
}

function dayFromAdMob(raw: unknown): string | null {
  if (typeof raw !== 'string' || !/^\d{8}$/.test(raw)) return null;
  return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
}

function metricNumber(raw: unknown): number | null {
  if (!raw || typeof raw !== 'object') return null;
  const metric = raw as { microsValue?: unknown; integerValue?: unknown };
  const value = metric.microsValue ?? metric.integerValue;
  const number = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN;
  return Number.isFinite(number) ? number : null;
}

/** Parse a network report stream. Throws when AdMob returns an error object. */
export function parseNetworkReport(body: unknown): AdMobEarnRow[] {
  const rows: AdMobEarnRow[] = [];
  for (const chunk of reportChunks(body)) {
    const failed = apiErrorMessage(chunk);
    if (failed) throw new Error(failed);
    if (!chunk || typeof chunk !== 'object') continue;
    const row = (chunk as { row?: unknown }).row;
    if (!row || typeof row !== 'object') continue;
    const dimensions = (row as { dimensionValues?: { DATE?: { value?: unknown } } }).dimensionValues;
    const metrics = (row as { metricValues?: { ESTIMATED_EARNINGS?: unknown; IMPRESSIONS?: unknown } })
      .metricValues;
    const day = dayFromAdMob(dimensions?.DATE?.value);
    const micros = metricNumber(metrics?.ESTIMATED_EARNINGS);
    if (!day || micros == null || micros < 0) continue;
    const impressionsRaw = metricNumber(metrics?.IMPRESSIONS);
    rows.push({
      day,
      micros,
      impressions: impressionsRaw == null || impressionsRaw < 0 ? null : Math.round(impressionsRaw),
    });
  }
  return rows;
}

/**
 * Convert AdMob micros into satang.
 * THB is stored as-is. USD uses Accounting's USD/THB rate. Other currencies fail.
 */
export function earningsToSatangThb(
  micros: number,
  currency: string | null | undefined,
  usdThb: number,
): number {
  if (!Number.isFinite(micros) || micros < 0) return 0;
  const amount = micros / 1_000_000;
  const code = (currency ?? '').trim().toUpperCase();
  if (code === 'THB') return Math.round(amount * 100);
  if (code === 'USD') {
    const rate = Number.isFinite(usdThb) && usdThb > 0 ? usdThb : USD_THB_FALLBACK;
    return Math.round(amount * rate * 100);
  }
  throw new Error('admob_currency_unsupported');
}

/** Roll stored daily satang into calendar months of the AdMob report timezone. */
export function rollAdRevenueByMonth(days: readonly AdRevenueDayRow[]): AdRevenueMonth[] {
  const satang = new Map<string, number>();
  for (const row of days) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.day) || !Number.isFinite(row.earningsSatang) || row.earningsSatang < 0) {
      continue;
    }
    const month = row.day.slice(0, 7);
    satang.set(month, (satang.get(month) ?? 0) + Math.round(row.earningsSatang));
  }
  return [...satang.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([month, total]) => ({ month, adRevenueThb: Math.round(total / 100) }));
}

/** Sum stored satang for an inclusive day range, in baht. Null when no day is stored. */
export function adRevenueThbForDays(
  days: readonly AdRevenueDayRow[],
  from: string,
  to: string,
): number | null {
  let satang = 0;
  let found = false;
  for (const row of days) {
    if (row.day < from || row.day > to) continue;
    if (!Number.isFinite(row.earningsSatang) || row.earningsSatang < 0) continue;
    found = true;
    satang += Math.round(row.earningsSatang);
  }
  return found ? Math.round(satang / 100) : null;
}

export function admobFresh(
  updatedAt: Date | null | undefined,
  nowMs = Date.now(),
  ttlMs = ADMOB_REVENUE_TTL_MS,
): boolean {
  if (!updatedAt) return false;
  const age = nowMs - updatedAt.getTime();
  return Number.isFinite(age) && age >= 0 && age < ttlMs;
}

/** Note when stored dates are not Bangkok calendar days. */
export function admobTimezoneNote(timezone: string | null | undefined): string | null {
  if (!timezone || timezone === ADMOB_BANGKOK_TIMEZONE) return null;
  return `AdMob dates use ${timezone}`;
}
