import { Injectable, Logger } from '@nestjs/common';
import {
  bangkokMonthsCoveredByUtc,
  togetherBillingKey,
  togetherBillingMonthReadable,
  togetherMonthsFromWindows,
  utcMonthKeys,
  type TogetherMonth,
  type TogetherUsageWindow,
} from './together-billing';

const USAGE_URL = 'https://api.together.ai/v1/billing/usage';
const PAGE_LIMIT = 1000;
const MAX_PAGES = 10;
/** Together billing rate-limits a burst of month reads. */
const MONTH_GAP_MS = 3000;
/** Newest UTC months needed before the accounting page can show the current bill. */
const SYNC_MONTHS = 3;

export type TogetherBillingResult =
  | { configured: false; reason: 'together_key_unset' }
  | {
      configured: true;
      currency: 'USD';
      months: TogetherMonth[];
      coveredMonths: string[];
      complete: boolean;
    };

@Injectable()
export class TogetherBillingService {
  private readonly logger = new Logger(TogetherBillingService.name);
  private readonly monthCache = new Map<string, { at: number; windows: TogetherUsageWindow[] }>();
  private fill: Promise<void> | null = null;
  private static readonly CACHE_MS = 30 * 60_000;

  async months(from: Date, to: Date): Promise<TogetherBillingResult> {
    const key = togetherBillingKey(process.env.TOGETHER_API_KEY);
    if (!key) return { configured: false, reason: 'together_key_unset' };
    const keys = utcMonthKeys(from, to).filter(togetherBillingMonthReadable);
    const recent = keys.slice(-SYNC_MONTHS);
    for (const month of recent) await this.ensureMonth(key, month, true);
    this.startBackfill(key, keys);
    return this.snapshot(keys, from, to);
  }

  private snapshot(keys: string[], from: Date, to: Date): TogetherBillingResult {
    const cached = keys.filter((month) => this.monthCache.has(month));
    const windows = cached.flatMap((month) => this.monthCache.get(month)?.windows ?? []);
    return {
      configured: true,
      currency: 'USD',
      months: togetherMonthsFromWindows(windows, from, to),
      coveredMonths: bangkokMonthsCoveredByUtc(cached),
      complete: cached.length === keys.length,
    };
  }

  private startBackfill(key: string, keys: string[]) {
    if (this.fill) return;
    const missing = keys.filter((month) => !this.monthCache.has(month));
    if (missing.length === 0) return;
    this.fill = this.backfill(key, missing).finally(() => {
      this.fill = null;
    });
  }

  private async backfill(key: string, months: string[]) {
    for (const month of months) {
      try {
        await new Promise((resolve) => setTimeout(resolve, MONTH_GAP_MS));
        await this.ensureMonth(key, month, false);
      } catch (error) {
        this.logger.warn(
          `Together billing backfill ${month} failed: ${error instanceof Error ? error.message : 'error'}`,
        );
        return;
      }
    }
  }

  private async ensureMonth(key: string, month: string, refreshRecent: boolean) {
    const hit = this.monthCache.get(month);
    const fresh = hit && Date.now() - hit.at < TogetherBillingService.CACHE_MS;
    if (hit && (!refreshRecent || fresh)) return;
    const windows = await this.monthWindows(key, month);
    this.monthCache.set(month, { at: Date.now(), windows });
  }

  private async monthWindows(key: string, month: string): Promise<TogetherUsageWindow[]> {
    const windows: TogetherUsageWindow[] = [];
    let after: string | null = null;
    const seen = new Set<string>();
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const url = new URL(USAGE_URL);
      url.searchParams.set('month', month);
      url.searchParams.set('granularity', 'hour');
      url.searchParams.set('limit', String(PAGE_LIMIT));
      if (after) url.searchParams.set('after', after);
      const response = await this.fetchPage(url, key, month);
      if (!response.ok) {
        this.logger.warn(`Together billing ${month} returned ${response.status}`);
        throw new Error('together_billing_failed');
      }
      const body = (await response.json()) as {
        currency?: unknown;
        data?: unknown;
        next_cursor?: unknown;
      };
      if (body.currency && body.currency !== 'USD') throw new Error('together_billing_currency');
      if (Array.isArray(body.data)) {
        for (const row of body.data) {
          if (row && typeof row === 'object') windows.push(row as TogetherUsageWindow);
        }
      }
      const next = typeof body.next_cursor === 'string' && body.next_cursor ? body.next_cursor : null;
      if (!next) return windows;
      if (seen.has(next)) throw new Error('together_billing_cursor');
      seen.add(next);
      after = next;
    }
    throw new Error('together_billing_pages');
  }

  private async fetchPage(url: URL, key: string, month: string): Promise<Response> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${key}`,
          Accept: 'application/json',
          'User-Agent': 'banana-english-accounting/1.0',
        },
        signal: AbortSignal.timeout(20_000),
      });
      if (response.status !== 429) return response;
      const retryAfter = Number(response.headers.get('retry-after'));
      const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 2000 * 2 ** attempt;
      this.logger.warn(`Together billing ${month} rate limited, retrying`);
      await new Promise((resolve) => setTimeout(resolve, Math.min(waitMs, 30_000)));
    }
    throw new Error('together_billing_failed');
  }
}
