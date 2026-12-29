import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { currentUsdThb } from './monthly-costs';
import { eachDay } from './facebook-ad-spend';
import {
  ADMOB_NOT_CONNECTED_NOTE,
  ADMOB_PULL_FAILED_NOTE,
  ADMOB_STALE_NOTE,
  admobAccountUrl,
  admobCredentials,
  admobFresh,
  admobNetworkReportBody,
  admobNetworkReportUrl,
  admobReportRange,
  admobTimezoneNote,
  adRevenueThbForDays,
  earningsToSatangThb,
  parseAdMobAccount,
  parseNetworkReport,
  rollAdRevenueByMonth,
  type AdMobAccount,
  type AdMobCredentials,
  type AdMobEarnRow,
  type AdRevenueDayRow,
  type AdRevenueMonth,
} from './admob-ad-revenue';

export type AdMobRevenueResult = {
  months: AdRevenueMonth[] | null;
  note: string | null;
};

/**
 * Pulls daily AdMob estimated earnings into AdRevenueDay so Accounting can
 * read stored baht totals without calling AdMob on every page open.
 */
@Injectable()
export class AdMobAdRevenueService {
  private readonly logger = new Logger(AdMobAdRevenueService.name);
  private pull: Promise<boolean> | null = null;
  private access: { token: string; expiresAt: number } | null = null;
  private reportTimezone: string | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /** 08:30 Asia/Bangkok, after the previous AdMob day has closed. */
  @Cron('30 1 * * *')
  async pullDaily(): Promise<void> {
    if (!this.credentials()) return;
    try {
      const ok = await this.refreshRevenue(true);
      if (!ok) this.logger.warn('AdMob earnings pull failed');
    } catch (error) {
      this.logger.warn(`AdMob earnings pull failed: ${error instanceof Error ? error.message : error}`);
    }
  }

  /**
   * Monthly AdMob earnings in baht. A failed refresh still returns the last
   * stored pull. Null months mean there is no stored earnings to show.
   */
  async monthlyRevenue(now: Date, usdThb: number): Promise<AdMobRevenueResult> {
    if (!this.credentials()) {
      return { months: null, note: ADMOB_NOT_CONNECTED_NOTE };
    }
    try {
      const ok = await this.refreshRevenue(false, usdThb, now);
      const stored = await this.storedMonths(now);
      const note = this.combinedNote(ok, stored != null);
      if (ok) return { months: stored ?? [], note };
      if (stored) return { months: stored, note: note ?? ADMOB_STALE_NOTE };
      return { months: null, note: ADMOB_PULL_FAILED_NOTE };
    } catch (error) {
      this.logger.warn(`AdMob earnings read failed: ${error instanceof Error ? error.message : error}`);
      const stored = await this.storedMonths(now).catch(() => null);
      if (stored) return { months: stored, note: ADMOB_STALE_NOTE };
      return { months: null, note: ADMOB_PULL_FAILED_NOTE };
    }
  }

  /** Daily baht total for a CFO window. Null when AdMob earnings are not stored. */
  async revenueForDays(from: string, to: string, now: Date, usdThb: number): Promise<number | null> {
    if (!this.credentials()) return null;
    await this.refreshRevenue(false, usdThb, now).catch(() => false);
    const rows = await this.prisma.adRevenueDay.findMany({
      where: { day: { gte: from, lte: to } },
      select: { day: true, earningsSatang: true },
    });
    return adRevenueThbForDays(rows, from, to);
  }

  connected(): boolean {
    return this.credentials() != null;
  }

  async freshness(): Promise<{ asOf: string | null; note: string | null }> {
    const latest = await this.prisma.adRevenueDay.findFirst({
      orderBy: { updatedAt: 'desc' },
      select: { updatedAt: true },
    });
    return {
      asOf: latest?.updatedAt.toISOString() ?? null,
      note: this.credentials() ? admobTimezoneNote(this.reportTimezone) : ADMOB_NOT_CONNECTED_NOTE,
    };
  }

  private credentials(): AdMobCredentials | null {
    return admobCredentials({
      ADMOB_PUBLISHER_ID: this.config.get<string>('ADMOB_PUBLISHER_ID'),
      ADMOB_CLIENT_ID: this.config.get<string>('ADMOB_CLIENT_ID'),
      ADMOB_CLIENT_SECRET: this.config.get<string>('ADMOB_CLIENT_SECRET'),
      ADMOB_REFRESH_TOKEN: this.config.get<string>('ADMOB_REFRESH_TOKEN'),
    });
  }

  private combinedNote(ok: boolean, stored: boolean): string | null {
    const timezone = admobTimezoneNote(this.reportTimezone);
    if (ok) return timezone;
    if (stored) return timezone ? `${ADMOB_STALE_NOTE}. ${timezone}` : ADMOB_STALE_NOTE;
    return ADMOB_PULL_FAILED_NOTE;
  }

  private async storedMonths(now: Date): Promise<AdRevenueMonth[] | null> {
    const range = admobReportRange(now);
    const rows = await this.prisma.adRevenueDay.findMany({
      where: { day: { gte: range.since, lte: range.until } },
      select: { day: true, earningsSatang: true },
    });
    if (!rows.length) return null;
    return rollAdRevenueByMonth(rows);
  }

  private async refreshRevenue(force: boolean, usdThb?: number, now = new Date()): Promise<boolean> {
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
    const range = admobReportRange(now);
    const oldest = await this.prisma.adRevenueDay.findFirst({
      where: { day: { gte: range.since, lte: range.until } },
      orderBy: { updatedAt: 'asc' },
      select: { updatedAt: true },
    });
    return admobFresh(oldest?.updatedAt);
  }

  private async pullAndStore(
    creds: AdMobCredentials,
    usdThb: number | undefined,
    now: Date,
  ): Promise<boolean> {
    try {
      const rate = usdThb ?? (await currentUsdThb()).rate;
      const account = await this.readAccount(creds);
      this.reportTimezone = account.timezone;
      const range = admobReportRange(now);
      const report = await this.readReport(creds, range.since, range.until, account.currency);
      const byDay = new Map<string, { satang: number; impressions: number | null }>();
      for (const row of report) {
        const current = byDay.get(row.day) ?? { satang: 0, impressions: 0 };
        current.satang += earningsToSatangThb(row.micros, account.currency, rate);
        if (row.impressions == null) current.impressions = null;
        else if (current.impressions != null) current.impressions += row.impressions;
        byDay.set(row.day, current);
      }
      const days = eachDay(range.since, range.until);
      const writes = days.map((day) => {
        const stored = byDay.get(day);
        return this.prisma.adRevenueDay.upsert({
          where: { day },
          create: {
            day,
            earningsSatang: stored?.satang ?? 0,
            impressions: stored?.impressions ?? 0,
          },
          update: {
            earningsSatang: stored?.satang ?? 0,
            impressions: stored?.impressions ?? 0,
          },
        });
      });
      await this.prisma.$transaction(writes);
      return true;
    } catch (error) {
      this.logger.warn(`AdMob earnings pull failed: ${error instanceof Error ? error.message : error}`);
      return false;
    }
  }

  private async readAccount(creds: AdMobCredentials): Promise<AdMobAccount> {
    const body = await this.admobGet(admobAccountUrl(creds.publisherId), creds);
    return parseAdMobAccount(body);
  }

  private async readReport(
    creds: AdMobCredentials,
    since: string,
    until: string,
    currency: string,
  ): Promise<AdMobEarnRow[]> {
    const token = await this.accessToken(creds);
    const response = await fetch(admobNetworkReportUrl(creds.publisherId), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(admobNetworkReportBody(since, until, currency)),
      signal: AbortSignal.timeout(15000),
    });
    const text = await response.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
    if (!response.ok) {
      const message =
        body && typeof body === 'object' && typeof (body as { error?: { message?: unknown } }).error?.message === 'string'
          ? String((body as { error: { message: string } }).error.message)
          : `admob_http_${response.status}`;
      throw new Error(message);
    }
    return parseNetworkReport(body);
  }

  private async admobGet(url: string, creds: AdMobCredentials): Promise<unknown> {
    const token = await this.accessToken(creds);
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000),
    });
    const body = await response.json();
    if (!response.ok) {
      const message =
        body && typeof body === 'object' && typeof (body as { error?: { message?: unknown } }).error?.message === 'string'
          ? String((body as { error: { message: string } }).error.message)
          : `admob_http_${response.status}`;
      throw new Error(message);
    }
    return body;
  }

  private async accessToken(creds: AdMobCredentials): Promise<string> {
    if (this.access && this.access.expiresAt > Date.now() + 60_000) return this.access.token;
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        refresh_token: creds.refreshToken,
        grant_type: 'refresh_token',
      }),
      signal: AbortSignal.timeout(8000),
    });
    const body = (await response.json()) as { access_token?: unknown; expires_in?: unknown };
    if (!response.ok || typeof body.access_token !== 'string' || !body.access_token) {
      throw new Error('admob_oauth_failed');
    }
    const expiresIn = Number(body.expires_in);
    this.access = {
      token: body.access_token,
      expiresAt: Date.now() + (Number.isFinite(expiresIn) ? expiresIn * 1000 : 3_000_000),
    };
    return this.access.token;
  }
}

