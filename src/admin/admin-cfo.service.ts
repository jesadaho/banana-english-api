import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LlmUsageService } from '../llm-usage/llm-usage.service';
import { matchLiveTalkPay, type PayBooking, type PayRoom } from '../live-talk/live-talk-pay';
import { estimatedThbForGrant, estimatedThbForProduct } from './admin-metrics.util';
import { BillingExportService } from './admin-llm-cost.controller';
import { GaErrorsService } from './admin-ga-errors.controller';
import { bangkokDayKey, FACEBOOK_SPEND_CHANNEL } from './facebook-ad-spend';
import { FacebookAdSpendService } from './facebook-ad-spend.service';
import { AdMobAdRevenueService } from './admob-ad-revenue.service';
import {
  bangkokDayEnd,
  bangkokDayStart,
  bangkokMonthEndDay,
  bangkokMonthOf,
  bangkokMonthStartDay,
  resolveCfoPeriod,
  type CfoResolvedPeriod,
} from './cfo-period';
import {
  assembleCfoReport,
  geminiBillForWindow,
  type CfoCohortUser,
  type CfoLlmUsageFacts,
  type CfoMonthFacts,
  type CfoSliceFacts,
  type CfoSpendDay,
  type CfoValue,
} from './cfo-report';
import {
  bangkokMonthKey,
  currentUsdThb,
  tokenQueryStart,
} from './monthly-costs';

type CohortSqlRow = {
  id: string;
  age_days: number;
  opened_app: boolean;
  onboarded: boolean;
  first_lesson: boolean;
  paid: boolean;
  revenue: number | null;
  active_days: number[] | null;
  source: string | null;
  detail: string | null;
  gender: string | null;
  age: string | null;
  platform: string | null;
};

@Injectable()
export class AdminCfoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingExportService,
    private readonly facebookSpend: FacebookAdSpendService,
    private readonly admobRevenue: AdMobAdRevenueService,
    private readonly ga: GaErrorsService,
    private readonly llmUsage: LlmUsageService,
  ) {}

  async report(query: {
    period?: string;
    from?: string;
    to?: string;
    compare?: string;
    now?: Date;
  }) {
    const now = query.now ?? new Date();
    const period = resolveCfoPeriod({ ...query, now });
    const today = bangkokDayKey(now);
    const fx = await currentUsdThb();

    const facebook = await this.readFacebook(now, fx.rate);
    const admob = await this.readAdMob(now, fx.rate);
    const gemini = await this.readGemini(now);
    const spendDays = await this.loadSpendDays(period);
    const liveTalkSessions = await this.paidLiveTalkSessions();

    const [current, previous, thisMonthRevenueThb, previousMonthRevenueThb, months, cohort] =
      await Promise.all([
        this.sliceFacts(period.from, period.to, period.fromAt, period.toAt, today, spendDays, facebook.available, gemini, fx.rate, liveTalkSessions, now),
        this.sliceFacts(
          period.compareFrom,
          period.compareTo,
          period.compareFromAt,
          period.compareToAt,
          today,
          spendDays,
          facebook.available,
          gemini,
          fx.rate,
          liveTalkSessions,
          now,
        ),
        this.revenueBetween(
          bangkokDayStart(bangkokMonthStartDay(bangkokMonthKey(now))),
          bangkokDayEnd(today),
        ).then((row) => row.revenueThb),
        this.monthRevenue(previousBangkokMonthKey(bangkokMonthKey(now))),
        this.monthlyScorecard(now, facebook.available, gemini, fx.rate, liveTalkSessions),
        this.loadCohort(period.from, period.to),
      ]);

    const gaFirstOpen = await this.readGaFirstOpen(period);
    const llmUsage = await this.readLlmUsage(period);

    return assembleCfoReport({
      now,
      period,
      usdThb: fx.rate,
      usdThbSource: fx.source,
      current,
      previous,
      thisMonthRevenueThb,
      previousMonthRevenueThb,
      months,
      cohort,
      spendDays,
      gaFirstOpen,
      llmUsage,
      freshness: {
        accounts: { asOf: now.toISOString(), source: 'database' },
        facebookAds: { asOf: facebook.asOf, note: facebook.note },
        admobRevenue: { asOf: admob.asOf, note: admob.note },
        geminiBill: {
          asOf: gemini.months ? now.toISOString() : null,
          available: gemini.months != null,
          note: gemini.note,
        },
        ga: {
          asOf: gaFirstOpen.status === 'ok' ? now.toISOString() : null,
          available: gaFirstOpen.status === 'ok',
          note: gaFirstOpen.status === 'na' ? gaFirstOpen.reason : null,
        },
      },
    });
  }

  private async sliceFacts(
    from: string,
    to: string,
    fromAt: Date,
    toAt: Date,
    today: string,
    spendDays: CfoSpendDay[],
    facebookAvailable: boolean,
    gemini: { months: { month: string; netUsd: number }[] | null; currency: string | null },
    usdThb: number,
    liveTalk: { at: string; paid: boolean }[],
    now: Date,
  ): Promise<CfoSliceFacts> {
    const [installs, activated, revenue, dau, wau, mau] = await Promise.all([
      this.prisma.user.count({ where: { createdAt: { gte: fromAt, lte: toAt } } }),
      this.prisma.user.count({
        where: { createdAt: { gte: fromAt, lte: toAt }, onboardingCompleted: true },
      }),
      this.revenueBetween(fromAt, toAt),
      this.activeUsers(to, to),
      this.activeUsers(shiftUtcDay(to, -6), to),
      this.activeUsers(shiftUtcDay(to, -29), to),
    ]);
    const ads = adsForDays(from, to, spendDays, facebookAvailable);
    const api = geminiBillForWindow(from, to, today, gemini.months, gemini.currency, usdThb);
    return {
      installs,
      activated,
      dau,
      wau,
      mau,
      revenueThb: revenue.revenueThb,
      storeListPriceThb: revenue.storeListPriceThb,
      facebookAdsThb: ads.facebookAdsThb,
      otherAdsThb: ads.otherAdsThb,
      apiCostThb: api.status === 'ok' ? api.value : null,
      liveTalkSessions: liveTalk.filter((row) => row.paid && row.at >= from && row.at <= to).length,
      adRevenueThb: await this.admobRevenue.revenueForDays(from, to, now, usdThb),
    };
  }

  private async revenueBetween(fromAt: Date, toAt: Date) {
    const [grants, packs, presale] = await Promise.all([
      this.prisma.subscriptionGrant.findMany({
        where: {
          source: 'revenuecat',
          OR: [{ isSandbox: null }, { isSandbox: false }],
          createdAt: { gte: fromAt, lte: toAt },
        },
        select: { productId: true, priceThb: true },
      }),
      this.prisma.purchaseRecord.findMany({
        where: {
          OR: [{ isSandbox: null }, { isSandbox: false }],
          createdAt: { gte: fromAt, lte: toAt },
        },
        select: { productId: true },
      }),
      this.prisma.presaleOrder.findMany({
        where: { status: 'paid' },
        select: { priceThb: true, paidAt: true, createdAt: true },
      }),
    ]);
    let revenueThb = 0;
    let storeListPriceThb = 0;
    for (const grant of grants) {
      const amount = estimatedThbForGrant(grant);
      revenueThb += amount;
      storeListPriceThb += amount;
    }
    for (const pack of packs) {
      const amount = estimatedThbForProduct(pack.productId);
      revenueThb += amount;
      storeListPriceThb += amount;
    }
    for (const order of presale) {
      const paidAt = order.paidAt ?? order.createdAt;
      if (paidAt < fromAt || paidAt > toAt) continue;
      revenueThb += order.priceThb;
    }
    return { revenueThb, storeListPriceThb };
  }

  private async monthRevenue(month: string): Promise<number> {
    const fromAt = bangkokDayStart(bangkokMonthStartDay(month));
    const toAt = bangkokDayEnd(bangkokMonthEndDay(month));
    return (await this.revenueBetween(fromAt, toAt)).revenueThb;
  }

  private async monthlyScorecard(
    now: Date,
    facebookAvailable: boolean,
    gemini: { months: { month: string; netUsd: number }[] | null; currency: string | null },
    usdThb: number,
    liveTalk: { at: string; paid: boolean; month: string }[],
  ): Promise<CfoMonthFacts[]> {
    const firstUser = await this.prisma.user.findFirst({
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    });
    const currentMonth = bangkokMonthKey(now);
    const startMonth = firstUser ? bangkokMonthKey(firstUser.createdAt) : currentMonth;
    const spendDays = await this.prisma.marketingSpendDay.findMany({
      select: { day: true, channel: true, spendSatang: true, installs: true },
    });
    const months: CfoMonthFacts[] = [];
    for (let month = startMonth; month <= currentMonth; month = nextMonthKey(month)) {
      const from = bangkokMonthStartDay(month);
      const to = month === currentMonth ? bangkokDayKey(now) : bangkokMonthEndDay(month);
      const fromAt = bangkokDayStart(from);
      const toAt = bangkokDayEnd(to);
      const [newUsers, onboarded, revenue] = await Promise.all([
        this.prisma.user.count({ where: { createdAt: { gte: fromAt, lte: toAt } } }),
        this.prisma.user.count({
          where: { createdAt: { gte: fromAt, lte: toAt }, onboardingCompleted: true },
        }),
        this.revenueBetween(fromAt, toAt),
      ]);
      const ads = adsForDays(from, to, spendDays, facebookAvailable);
      const api = geminiBillForWindow(
        from,
        month === currentMonth ? to : bangkokMonthEndDay(month),
        bangkokDayKey(now),
        gemini.months,
        gemini.currency,
        usdThb,
      );
      months.push({
        month,
        newUsers,
        onboarded,
        revenueThb: revenue.revenueThb,
        storeListPriceThb: revenue.storeListPriceThb,
        facebookAdsThb: ads.facebookAdsThb,
        otherAdsThb: ads.otherAdsThb,
        apiCostThb: api.status === 'ok' ? api.value : null,
        liveTalkSessions: liveTalk.filter((row) => row.paid && row.month === month).length,
        adRevenueThb: await this.admobRevenue.revenueForDays(from, to, now, usdThb),
      });
    }
    return months;
  }

  private async activeUsers(fromDay: string, toDay: string): Promise<number> {
    const from = new Date(`${fromDay}T00:00:00.000Z`);
    const to = new Date(`${toDay}T00:00:00.000Z`);
    const rows = await this.prisma.userActiveDay.findMany({
      where: { day: { gte: from, lte: to } },
      distinct: ['userId'],
      select: { userId: true },
    });
    return rows.length;
  }

  private async loadSpendDays(period: CfoResolvedPeriod): Promise<CfoSpendDay[]> {
    const from = period.compareFrom < period.from ? period.compareFrom : period.from;
    const monthStart = bangkokMonthStartDay(bangkokMonthOf(period.to));
    const start = from < monthStart ? from : monthStart;
    return this.prisma.marketingSpendDay.findMany({
      where: { day: { gte: start, lte: period.to } },
      select: { day: true, channel: true, spendSatang: true, installs: true },
    });
  }

  private async loadCohort(from: string, to: string): Promise<CfoCohortUser[]> {
    const rows = await this.prisma.$queryRaw<CohortSqlRow[]>`
      WITH c AS (
        SELECT u.id, u."createdAt",
               ((u."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Bangkok')::date AS d0,
               (u."lastAppOpenDate" IS NOT NULL) AS opened_app,
               u."onboardingCompleted" AS onboarded,
               u."acquisitionSource" AS source,
               u."acquisitionDetail" AS detail,
               u."surveyGender" AS gender,
               u."surveyAgeRange" AS age,
               u."appPlatform" AS platform
        FROM "User" u
        WHERE ((u."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Bangkok')::date
              BETWEEN ${from}::date AND ${to}::date
      ),
      ev AS (
        SELECT s."userId", s."createdAt" FROM "UserSession" s
        WHERE s."userId" IN (SELECT id FROM c)
        UNION ALL
        SELECT g."userId", g."createdAt" FROM "MiniGameScoreAttempt" g
        WHERE g."userId" IN (SELECT id FROM c)
        UNION ALL
        SELECT k."userId", k."createdAt" FROM "ClipSession" k
        WHERE k."userId" IN (SELECT id FROM c)
        UNION ALL
        SELECT v."userId", v."createdAt" FROM "EventScoreAttempt" v
        WHERE v."userId" IN (SELECT id FROM c)
        UNION ALL
        SELECT l."userId", l."joinedAt" FROM "LiveTalkParticipant" l
        WHERE l."userId" IN (SELECT id FROM c)
      ),
      act AS (
        SELECT e."userId",
               ((e."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Bangkok')::date - c.d0 AS dn
        FROM ev e JOIN c ON c.id = e."userId"
        WHERE e."createdAt" >= c."createdAt" - interval '1 day'
          AND e."createdAt" < c."createdAt" + interval '9 days'
        GROUP BY 1, 2
      )
      SELECT c.id,
        ((now() AT TIME ZONE 'Asia/Bangkok')::date - c.d0)::int AS age_days,
        c.opened_app, c.onboarded, c.source, c.detail, c.gender, c.age, c.platform,
        EXISTS (
          SELECT 1 FROM "UserSession" s
          WHERE s."userId" = c.id AND s."sessionType" = 'training'
        ) AS first_lesson,
        (
          EXISTS (
            SELECT 1 FROM "SubscriptionGrant" g
            WHERE g."userId" = c.id AND g.source = 'revenuecat'
              AND coalesce(g."isSandbox", false) = false
          )
          OR EXISTS (
            SELECT 1 FROM "PurchaseRecord" p
            WHERE p."userId" = c.id AND coalesce(p."isSandbox", false) = false
          )
          OR EXISTS (
            SELECT 1 FROM "PresaleOrder" o
            WHERE o."userId" = c.id AND o.status = 'paid'
          )
        ) AS paid,
        (
          coalesce((
            SELECT SUM(CASE WHEN g."priceThb" IS NOT NULL AND g."priceThb" > 0 THEN g."priceThb" ELSE 0 END)
            FROM "SubscriptionGrant" g
            WHERE g."userId" = c.id AND g.source = 'revenuecat'
              AND coalesce(g."isSandbox", false) = false
          ), 0)
          + coalesce((
            SELECT SUM(o."priceThb") FROM "PresaleOrder" o
            WHERE o."userId" = c.id AND o.status = 'paid'
          ), 0)
        )::int AS revenue,
        (SELECT array_agg(a.dn ORDER BY a.dn) FROM act a WHERE a."userId" = c.id AND a.dn BETWEEN 0 AND 7) AS active_days
      FROM c
    `;
    if (!rows.length) return [];
    const packRows = await this.prisma.purchaseRecord.findMany({
      where: {
        userId: { in: rows.map((row) => row.id) },
        OR: [{ isSandbox: null }, { isSandbox: false }],
      },
      select: { userId: true, productId: true },
    });
    const packsByUser = new Map<string, number>();
    for (const pack of packRows) {
      packsByUser.set(
        pack.userId,
        (packsByUser.get(pack.userId) ?? 0) + estimatedThbForProduct(pack.productId),
      );
    }
    const grantsMissingPrice = await this.prisma.subscriptionGrant.findMany({
      where: {
        userId: { in: rows.map((row) => row.id) },
        source: 'revenuecat',
        AND: [
          { OR: [{ isSandbox: null }, { isSandbox: false }] },
          { OR: [{ priceThb: null }, { priceThb: { lte: 0 } }] },
        ],
      },
      select: { userId: true, productId: true, priceThb: true },
    });
    for (const grant of grantsMissingPrice) {
      packsByUser.set(
        grant.userId,
        (packsByUser.get(grant.userId) ?? 0) + estimatedThbForGrant(grant),
      );
    }
    return rows.map((row) => ({
      id: row.id,
      ageDays: Number(row.age_days),
      openedApp: !!row.opened_app,
      onboarded: !!row.onboarded,
      firstLesson: !!row.first_lesson,
      paid: !!row.paid,
      revenueThb: Number(row.revenue ?? 0) + (packsByUser.get(row.id) ?? 0),
      activeDays: (row.active_days ?? []).map(Number),
      source: row.source?.trim() || '(none)',
      acquisitionDetail: row.detail?.trim() || '(none)',
      gender: row.gender?.trim() || '(none)',
      age: row.age?.trim() || '(none)',
      platform: row.platform?.trim() || '(none)',
    }));
  }

  private async paidLiveTalkSessions(): Promise<{ at: string; paid: boolean; month: string }[]> {
    const [bookings, rooms] = await Promise.all([
      this.prisma.liveTalkSession.findMany({
        include: { host: { select: { displayName: true, email: true, hostLevel: true } } },
      }),
      this.prisma.liveTalkRoom.findMany({
        include: { host: { select: { displayName: true, email: true, hostLevel: true } } },
      }),
    ]);
    const pay = matchLiveTalkPay(
      bookings.map(
        (row): PayBooking => ({
          id: row.id,
          hostUserId: row.hostUserId,
          displayName: row.host.displayName?.trim() || 'เพื่อน',
          email: row.host.email,
          hostLevel: row.host.hostLevel || 'none',
          title: row.title,
          status: row.status,
          startsAt: row.startsAt,
          durationMin: row.durationMin,
        }),
      ),
      rooms.map(
        (row): PayRoom => ({
          id: row.id,
          hostUserId: row.hostUserId,
          displayName: row.host.displayName?.trim() || 'เพื่อน',
          email: row.host.email,
          hostLevel: row.host.hostLevel || 'none',
          title: row.title,
          createdAt: row.createdAt,
          endedAt: row.endedAt,
          waitingUntil: row.waitingUntil,
        }),
      ),
    );
    return pay.sessions.map((row) => ({
      at: bangkokDayKey(new Date(row.at)),
      paid: row.paid,
      month: row.month,
    }));
  }

  private async readAdMob(now: Date, usdThb: number) {
    try {
      await this.admobRevenue.monthlyRevenue(now, usdThb);
      return await this.admobRevenue.freshness();
    } catch (error) {
      return {
        asOf: null,
        note: error instanceof Error ? error.message : 'admob_earnings_unread',
      };
    }
  }

  private async readFacebook(now: Date, usdThb: number) {
    try {
      const pulled = await this.facebookSpend.monthlyAds(now, usdThb);
      const latest = await this.prisma.marketingSpendDay.findFirst({
        where: { channel: FACEBOOK_SPEND_CHANNEL },
        orderBy: { updatedAt: 'desc' },
        select: { updatedAt: true },
      });
      return {
        available: pulled.months != null || latest != null,
        asOf: latest?.updatedAt.toISOString() ?? null,
        note: pulled.note,
      };
    } catch (error) {
      return {
        available: false,
        asOf: null,
        note: error instanceof Error ? error.message : 'facebook_spend_unread',
      };
    }
  }

  private async readGemini(now: Date) {
    try {
      const bill = await this.billing.geminiMonths(tokenQueryStart([], now), now);
      if (!bill.configured) {
        return { months: null, currency: null, note: bill.reason };
      }
      return { months: bill.months, currency: bill.currency, note: null };
    } catch (error) {
      return {
        months: null,
        currency: null,
        note: error instanceof Error ? error.message : 'billing_query_failed',
      };
    }
  }

  private async readGaFirstOpen(period: CfoResolvedPeriod): Promise<CfoValue> {
    try {
      const from = new Date(`${period.from}T00:00:00.000Z`);
      const to = new Date(`${period.to}T00:00:00.000Z`);
      const funnel = (await this.ga.onboardingFunnel(from, to)) as {
        firstOpen?: { users?: number };
      };
      const users = funnel.firstOpen?.users;
      if (users == null || !Number.isFinite(users)) {
        return { status: 'na', reason: 'ga_unavailable' };
      }
      return { status: 'ok', value: users };
    } catch {
      return { status: 'na', reason: 'ga_unavailable' };
    }
  }

  private async readLlmUsage(period: CfoResolvedPeriod): Promise<CfoLlmUsageFacts | null> {
    try {
      const from = new Date(`${period.from}T00:00:00.000Z`);
      const to = new Date(`${period.to}T23:59:59.999Z`);
      const report = await this.llmUsage.report(from, to);
      return {
        calls: report.totals.calls,
        errors: report.totals.errors,
        byProvider: report.byProvider.map((row) => ({
          provider: row.provider,
          model: row.model,
          calls: row.calls,
          errors: row.errors,
        })),
        hedge: Object.fromEntries(
          Object.entries(report.hedge).map(([key, value]) => [
            key,
            { calls: value.calls, errors: value.errors },
          ]),
        ),
        timeoutFallback: report.timeoutFallback.map((row) => ({
          provider: row.provider,
          calls: row.calls,
          errors: row.errors,
        })),
      };
    } catch {
      return null;
    }
  }
}

function adsForDays(
  from: string,
  to: string,
  spendDays: readonly CfoSpendDay[],
  facebookAvailable: boolean,
): { facebookAdsThb: number | null; otherAdsThb: number | null } {
  const inRange = spendDays.filter((row) => row.day >= from && row.day <= to);
  const facebookRows = inRange.filter((row) => row.channel === FACEBOOK_SPEND_CHANNEL);
  const otherRows = inRange.filter((row) => row.channel !== FACEBOOK_SPEND_CHANNEL);
  const facebookAdsThb = facebookAvailable
    ? Math.round(facebookRows.reduce((sum, row) => sum + row.spendSatang, 0) / 100)
    : facebookRows.length
      ? Math.round(facebookRows.reduce((sum, row) => sum + row.spendSatang, 0) / 100)
      : null;
  const otherAdsThb = otherRows.length
    ? Math.round(otherRows.reduce((sum, row) => sum + row.spendSatang, 0) / 100)
    : null;
  return { facebookAdsThb, otherAdsThb };
}

function shiftUtcDay(day: string, count: number): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

function nextMonthKey(month: string): string {
  const [year, monthRaw] = month.split('-').map(Number);
  if (monthRaw === 12) return `${year + 1}-01`;
  return `${year}-${String(monthRaw + 1).padStart(2, '0')}`;
}

function previousBangkokMonthKey(month: string): string {
  const [year, monthRaw] = month.split('-').map(Number);
  if (monthRaw === 1) return `${year - 1}-12`;
  return `${year}-${String(monthRaw - 1).padStart(2, '0')}`;
}
