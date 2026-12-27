import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { currentUsdThb } from './monthly-costs';
import {
  FACEBOOK_NOT_CONNECTED_NOTE,
  FACEBOOK_SPEND_CHANNEL,
  bangkokDayKey,
  chunkDayRange,
  eachDay,
  facebookAccountUrl,
  facebookCredentials,
  facebookInsightsRange,
  facebookInsightsUrl,
  insightsFresh,
  parseAccountCurrency,
  parseInsightPage,
  rollFacebookSpendByMonth,
  spendToSatangThb,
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
   * Monthly Facebook spend in baht. Null months mean the pull did not succeed,
   * so Accounting must leave the ads amount empty.
   */
  async monthlyAds(now: Date, usdThb: number): Promise<FacebookAdsResult> {
    if (!this.credentials()) {
      return { months: null, note: FACEBOOK_NOT_CONNECTED_NOTE };
    }
    try {
      const ok = await this.refreshSpend(false, usdThb, now);
      if (!ok) return { months: null, note: FACEBOOK_NOT_CONNECTED_NOTE };
      const range = facebookInsightsRange(now);
      const rows = await this.prisma.marketingSpendDay.findMany({
        where: { channel: FACEBOOK_SPEND_CHANNEL, day: { gte: range.since, lte: range.until } },
        select: { day: true, spendSatang: true },
      });
      return { months: rollFacebookSpendByMonth(rows), note: null };
    } catch (error) {
      this.logger.warn(`Facebook ad spend read failed: ${error instanceof Error ? error.message : error}`);
      return { months: null, note: FACEBOOK_NOT_CONNECTED_NOTE };
    }
  }

  private credentials(): FacebookCredentials | null {
    return facebookCredentials({
      META_AD_ACCOUNT_ID: this.config.get<string>('META_AD_ACCOUNT_ID'),
      META_ADS_ACCESS_TOKEN: this.config.get<string>('META_ADS_ACCESS_TOKEN'),
    });
  }

  private async refreshSpend(force: boolean, usdThb?: number, now = new Date()): Promise<boolean> {
    const creds = this.credentials();
    if (!creds) return false;
    if (!force && (await this.storedFresh())) return true;
    if (!this.pull) {
      this.pull = this.pullAndStore(creds, usdThb, now).finally(() => {
        this.pull = null;
      });
    }
    return this.pull;
  }

  private async storedFresh(): Promise<boolean> {
    const latest = await this.prisma.marketingSpendDay.findFirst({
      where: { channel: FACEBOOK_SPEND_CHANNEL },
      orderBy: { updatedAt: 'desc' },
      select: { updatedAt: true },
    });
    return insightsFresh(latest?.updatedAt);
  }

  private async pullAndStore(
    creds: FacebookCredentials,
    usdThb: number | undefined,
    now: Date,
  ): Promise<boolean> {
    try {
      const rate = usdThb ?? (await currentUsdThb()).rate;
      let accountCurrency: string | null = null;
      try {
        accountCurrency = await this.readAccountCurrency(creds);
      } catch {
        accountCurrency = null;
      }
      const range = facebookInsightsRange(now);
      const insights: InsightSpendRow[] = [];
      for (const chunk of chunkDayRange(range.since, range.until)) {
        insights.push(...(await this.readInsights(creds, chunk.since, chunk.until)));
      }
      const spendByDay = new Map<string, number>();
      for (const row of insights) {
        const currency = row.currency || accountCurrency;
        if (!currency) throw new Error('facebook_currency_missing');
        spendByDay.set(row.day, (spendByDay.get(row.day) ?? 0) + spendToSatangThb(row.spend, currency, rate));
      }
      const days = eachDay(range.since, range.until);
      for (const day of days) {
        const spendSatang = spendByDay.get(day) ?? 0;
        await this.prisma.marketingSpendDay.upsert({
          where: { day_channel: { day, channel: FACEBOOK_SPEND_CHANNEL } },
          create: { day, channel: FACEBOOK_SPEND_CHANNEL, spendSatang, installs: null },
          update: { spendSatang },
        });
      }
      if (days.length === 0) {
        const day = bangkokDayKey(now);
        await this.prisma.marketingSpendDay.upsert({
          where: { day_channel: { day, channel: FACEBOOK_SPEND_CHANNEL } },
          create: { day, channel: FACEBOOK_SPEND_CHANNEL, spendSatang: 0, installs: null },
          update: {},
        });
      }
      return true;
    } catch (error) {
      this.logger.warn(`Facebook ad spend pull failed: ${error instanceof Error ? error.message : error}`);
      return false;
    }
  }

  private async readAccountCurrency(creds: FacebookCredentials): Promise<string | null> {
    const body = await this.graphGet(facebookAccountUrl(creds.accountId), creds.accessToken);
    return parseAccountCurrency(body);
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
