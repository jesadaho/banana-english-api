import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { currentUsdThb } from './monthly-costs';
import {
  FACEBOOK_NOT_CONNECTED_NOTE,
  FACEBOOK_PULL_FAILED_NOTE,
  FACEBOOK_SPEND_CHANNEL,
  FACEBOOK_STALE_NOTE,
  bangkokDayKey,
  chunkDayRange,
  eachDay,
  facebookAccountUrl,
  facebookCredentials,
  facebookInsightsRange,
  facebookInsightsUrl,
  insightsFresh,
  parseAccount,
  parseInsightPage,
  rollFacebookSpendByMonth,
  spendToSatangThb,
  type FacebookAccount,
  type FacebookCredentials,
  type FacebookMonthSpend,
  type InsightSpendRow,
} from './facebook-ad-spend';

export type FacebookAdsResult = {
  months: FacebookMonthSpend[] | null;
  note: string | null;
};

/**
 * Pulls daily Facebook ad spend into MarketingSpendDay so Accounting can
 * read stored baht totals without calling Facebook on every page open.
 */
@Injectable()
export class FacebookAdSpendService {
  private readonly logger = new Logger(FacebookAdSpendService.name);
  private pull: Promise<boolean> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /** 08:20 Asia/Bangkok, after the previous ad day has closed. */
  @Cron('20 1 * * *')
  async pullDaily(): Promise<void> {
    if (!this.credentials()) return;
    try {
      const ok = await this.refreshSpend(true);
      if (!ok) this.logger.warn('Facebook ad spend pull failed');
    } catch (error) {
      this.logger.warn(`Facebook ad spend pull failed: ${error instanceof Error ? error.message : error}`);
    }
  }

  /**
   * Monthly Facebook spend in baht. A failed refresh still returns the last
   * stored pull. Null months mean there is no stored spend to show.
   */
  async monthlyAds(now: Date, usdThb: number): Promise<FacebookAdsResult> {
    if (!this.credentials()) {
      return { months: null, note: FACEBOOK_NOT_CONNECTED_NOTE };
    }
    try {
      const ok = await this.refreshSpend(false, usdThb, now);
      const stored = await this.storedMonths(now);
      if (ok) return { months: stored ?? [], note: null };
      if (stored) return { months: stored, note: FACEBOOK_STALE_NOTE };
      return { months: null, note: FACEBOOK_PULL_FAILED_NOTE };
    } catch (error) {
      this.logger.warn(`Facebook ad spend read failed: ${error instanceof Error ? error.message : error}`);
      const stored = await this.storedMonths(now).catch(() => null);
      if (stored) return { months: stored, note: FACEBOOK_STALE_NOTE };
      return { months: null, note: FACEBOOK_PULL_FAILED_NOTE };
    }
  }

  /** True when Accounting can pull Facebook spend instead of a manual entry. */
  connected(): boolean {
    return this.credentials() != null;
  }

  private credentials(): FacebookCredentials | null {
    return facebookCredentials({
      META_AD_ACCOUNT_ID: this.config.get<string>('META_AD_ACCOUNT_ID'),
      META_ADS_ACCESS_TOKEN: this.config.get<string>('META_ADS_ACCESS_TOKEN'),
    });
  }

  private async storedMonths(now: Date): Promise<FacebookMonthSpend[] | null> {
    const range = facebookInsightsRange(now);
    const rows = await this.prisma.marketingSpendDay.findMany({
      where: { channel: FACEBOOK_SPEND_CHANNEL, day: { gte: range.since, lte: range.until } },
      select: { day: true, spendSatang: true },
    });
    if (!rows.length) return null;
    return rollFacebookSpendByMonth(rows);
  }

  private async refreshSpend(force: boolean, usdThb?: number, now = new Date()): Promise<boolean> {
    const creds = this.credentials();
    if (!creds) return false;
    if (!force && (await this.storedFresh(now))) return true;
    if (!this.pull) {
      this.pull = this.pullAndStore(creds, usdThb, now).finally(() => {
        this.pull = null;
      });
    }
    return this.pull;
  }

  private async storedFresh(now: Date): Promise<boolean> {
    const range = facebookInsightsRange(now);
    const oldest = await this.prisma.marketingSpendDay.findFirst({
      where: { channel: FACEBOOK_SPEND_CHANNEL, day: { gte: range.since, lte: range.until } },
      orderBy: { updatedAt: 'asc' },
      select: { updatedAt: true },
    });
    return insightsFresh(oldest?.updatedAt);
  }

  private async pullAndStore(
    creds: FacebookCredentials,
    usdThb: number | undefined,
    now: Date,
  ): Promise<boolean> {
    try {
      const rate = usdThb ?? (await currentUsdThb()).rate;
      const account = await this.readAccount(creds);
      const range = facebookInsightsRange(now);
      const insights: InsightSpendRow[] = [];
      for (const chunk of chunkDayRange(range.since, range.until)) {
        insights.push(...(await this.readInsights(creds, chunk.since, chunk.until)));
      }
      const spendByDay = new Map<string, number>();
      for (const row of insights) {
        const currency = row.currency || account.currency;
        spendByDay.set(row.day, (spendByDay.get(row.day) ?? 0) + spendToSatangThb(row.spend, currency, rate));
      }
      const days = eachDay(range.since, range.until);
      const writes = (days.length ? days : [bangkokDayKey(now)]).map((day) => {
        const spendSatang = spendByDay.get(day) ?? 0;
        return this.prisma.marketingSpendDay.upsert({
          where: { day_channel: { day, channel: FACEBOOK_SPEND_CHANNEL } },
          create: { day, channel: FACEBOOK_SPEND_CHANNEL, spendSatang, installs: null },
          update: { spendSatang },
        });
      });
      await this.prisma.$transaction(writes);
      return true;
    } catch (error) {
      this.logger.warn(`Facebook ad spend pull failed: ${error instanceof Error ? error.message : error}`);
      return false;
    }
  }

  private async readAccount(creds: FacebookCredentials): Promise<FacebookAccount> {
    const body = await this.graphGet(facebookAccountUrl(creds.accountId), creds.accessToken);
    return parseAccount(body);
  }

  private async readInsights(
    creds: FacebookCredentials,
    since: string,
    until: string,
  ): Promise<InsightSpendRow[]> {
    const rows: InsightSpendRow[] = [];
    let url: string | null = facebookInsightsUrl(creds.accountId, since, until);
    for (let page = 0; url && page < 20; page += 1) {
      const parsed = parseInsightPage(await this.graphGet(url, creds.accessToken));
      rows.push(...parsed.rows);
      url = parsed.next;
    }
    if (url) throw new Error('facebook_insights_truncated');
    return rows;
  }

  private async graphGet(url: string, accessToken: string): Promise<unknown> {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(8000),
    });
    const body = await response.json();
    if (!response.ok) {
      const message =
        body && typeof body === 'object' && typeof (body as { error?: { message?: unknown } }).error?.message === 'string'
          ? String((body as { error: { message: string } }).error.message)
          : `facebook_http_${response.status}`;
      throw new Error(message);
    }
    return body;
  }
}
