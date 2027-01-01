import { Controller, Get, UseGuards } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AdminAuthGuard } from './admin-auth.guard';
import { estimatedThbForProduct } from './admin-metrics.util';
import { BillingExportService } from './admin-llm-cost.controller';
import { matchLiveTalkPay, type PayBooking, type PayRoom } from '../live-talk/live-talk-pay';
import { FacebookAdSpendService } from './facebook-ad-spend.service';
import { FACEBOOK_PULL_FAILED_NOTE } from './facebook-ad-spend';
import { AdMobAdRevenueService } from './admob-ad-revenue.service';
import { ADMOB_PULL_FAILED_NOTE } from './admob-ad-revenue';
import { TogetherBillingService } from './admin-together-billing.service';
import type { TogetherMonth } from './together-billing';
import {
  buildMonthlyCosts,
  currentUsdThb,
  tokenQueryStart,
  type AdRevenueMonth,
  type AdsMonth,
  type RevenueMonth,
} from './monthly-costs';

@Controller('admin/metrics')
@UseGuards(AdminAuthGuard)
export class AdminMonthlyCostController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingExportService,
    private readonly facebookSpend: FacebookAdSpendService,
    private readonly admobRevenue: AdMobAdRevenueService,
    private readonly togetherBilling: TogetherBillingService,
  ) {}

  /** Railway, Live Talk, Gemini, Together, Facebook ads, and AdMob earnings by month. */
  @Get('monthly-costs')
  async monthlyCosts() {
    const pay = matchLiveTalkPay(...(await this.liveTalkPayInputs()));
    const sessions = pay.months;
    const hostLives = pay.hosts;
    const hostLiveSessions = pay.sessions;
    const revenue = await this.revenueByMonth();
    const now = new Date();
    let tokens: { month: string; netUsd: number }[] | null = null;
    let tokenCurrency: string | null = null;
    let tokenNote: string | null = null;
    try {
      const bill = await this.billing.geminiMonths(tokenQueryStart(sessions.map((row) => row.month), now), now);
      if (bill.configured) {
        tokens = bill.months;
        tokenCurrency = bill.currency;
      } else {
        tokenNote = bill.reason;
      }
    } catch (error) {
      tokenNote = error instanceof Error ? error.message : 'billing_query_failed';
    }
    const fx = await currentUsdThb();
    let ads: AdsMonth[] | null = null;
    let adsNote: string | null = FACEBOOK_PULL_FAILED_NOTE;
    try {
      const pulled = await this.facebookSpend.monthlyAds(now, fx.rate);
      ads = pulled.months;
      adsNote = pulled.note;
    } catch {
      ads = null;
      adsNote = FACEBOOK_PULL_FAILED_NOTE;
    }
    let adRevenue: AdRevenueMonth[] | null = null;
    let adRevenueNote: string | null = ADMOB_PULL_FAILED_NOTE;
    try {
      const pulled = await this.admobRevenue.monthlyRevenue(now, fx.rate);
      adRevenue = pulled.months;
      adRevenueNote = pulled.note;
    } catch {
      adRevenue = null;
      adRevenueNote = ADMOB_PULL_FAILED_NOTE;
    }
    let together: TogetherMonth[] | null = null;
    let togetherCovered: string[] | null = null;
    let togetherNote: string | null = null;
    try {
      const bill = await this.togetherBilling.months(
        tokenQueryStart(sessions.map((row) => row.month), now),
        now,
      );
      if (bill.configured) {
        together = bill.months;
        togetherCovered = bill.complete ? null : bill.coveredMonths;
        if (!bill.complete) togetherNote = 'together_billing_loading';
      } else {
        togetherNote = bill.reason;
      }
    } catch (error) {
      togetherNote = error instanceof Error ? error.message : 'together_billing_failed';
    }
    return {
      ...buildMonthlyCosts(
        sessions,
        now,
        tokens,
        revenue,
        tokenCurrency,
        fx.rate,
        ads,
        adRevenue,
        together,
        togetherCovered,
      ),
      usdThbSource: fx.source,
      tokenCurrency,
      tokenNote,
      togetherNote,
      adsNote,
      adRevenueNote,
      hostLives,
      hostLiveSessions,
    };
  }

  /** Bookings and rooms used to pay a host only when both happened. */
  private async liveTalkPayInputs(): Promise<[PayBooking[], PayRoom[]]> {
    const [bookings, rooms] = await Promise.all([
      this.prisma.liveTalkSession.findMany({
        include: {
          host: { select: { displayName: true, email: true, hostLevel: true } },
        },
      }),
      this.prisma.liveTalkRoom.findMany({
        include: {
          host: { select: { displayName: true, email: true, hostLevel: true } },
        },
      }),
    ]);
    return [
      bookings.map((row) => ({
        id: row.id,
        hostUserId: row.hostUserId,
        displayName: row.host.displayName?.trim() || 'เพื่อน',
        email: row.host.email,
        hostLevel: row.host.hostLevel || 'none',
        title: row.title,
        status: row.status,
        startsAt: row.startsAt,
        durationMin: row.durationMin,
      })),
      rooms.map((row) => ({
        id: row.id,
        hostUserId: row.hostUserId,
        displayName: row.host.displayName?.trim() || 'เพื่อน',
        email: row.host.email,
        hostLevel: row.host.hostLevel || 'none',
        title: row.title,
        createdAt: row.createdAt,
        endedAt: row.endedAt,
        waitingUntil: row.waitingUntil,
      })),
    ];
  }

  /** List price in baht. Presale is counted on the paid order, not the grant. */
  private async revenueByMonth(): Promise<RevenueMonth[]> {
    const totals = new Map<string, { revenue: number; store: number }>();
    const add = (month: string, amount: number, throughStore: boolean) => {
      if (!/^\d{4}-\d{2}$/.test(month) || !Number.isFinite(amount) || amount === 0) return;
      const current = totals.get(month) ?? { revenue: 0, store: 0 };
      current.revenue += amount;
      if (throughStore) current.store += amount;
      totals.set(month, current);
    };
    const grants = await this.prisma.$queryRaw<{ month: string; revenue: number }[]>`
      SELECT to_char((("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Bangkok'), 'YYYY-MM') AS month,
             SUM("priceThb")::int AS revenue
      FROM "SubscriptionGrant"
      WHERE source = 'revenuecat'
        AND "priceThb" IS NOT NULL
        AND "isSandbox" IS NOT TRUE
      GROUP BY 1
    `;
    for (const row of grants) add(row.month, Number(row.revenue), true);
    const presale = await this.prisma.$queryRaw<{ month: string; revenue: number }[]>`
      SELECT to_char(((COALESCE("paidAt", "createdAt") AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Bangkok'), 'YYYY-MM') AS month,
             SUM("priceThb")::int AS revenue
      FROM "PresaleOrder"
      WHERE status = 'paid'
      GROUP BY 1
    `;
    for (const row of presale) add(row.month, Number(row.revenue), false);
    const packs = await this.prisma.$queryRaw<{ month: string; productId: string; count: number }[]>`
      SELECT to_char((("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Bangkok'), 'YYYY-MM') AS month,
             "productId",
             COUNT(*)::int AS count
      FROM "PurchaseRecord"
      WHERE "isSandbox" IS NOT TRUE
      GROUP BY 1, 2
    `;
    for (const row of packs) {
      add(row.month, estimatedThbForProduct(row.productId) * Number(row.count), true);
    }
    return [...totals.entries()].map(([month, row]) => ({
      month,
      revenueThb: row.revenue,
      storeThb: row.store,
    }));
  }
}
