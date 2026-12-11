import { Controller, Get, UseGuards } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AdminAuthGuard } from './admin-auth.guard';
import { estimatedThbForProduct } from './admin-metrics.util';
import { BillingExportService } from './admin-llm-cost.controller';
import {
  buildMonthlyCosts,
  currentUsdThb,
  tokenQueryStart,
  type RevenueMonth,
} from './monthly-costs';

@Controller('admin/metrics')
@UseGuards(AdminAuthGuard)
export class AdminMonthlyCostController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingExportService,
  ) {}

  /** Railway, Live Talk, and Gemini token spend by Bangkok month. */
  @Get('monthly-costs')
  async monthlyCosts() {
    const rows = await this.prisma.$queryRaw<{ month: string; sessions: number }[]>`
      SELECT to_char((("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Bangkok'), 'YYYY-MM') AS month,
             COUNT(*)::int AS sessions
      FROM "LiveTalkRoom"
      WHERE "waitingUntil" IS NULL
      GROUP BY 1
      ORDER BY 1
    `;
    const sessions = rows.map((row) => ({ month: row.month, sessions: Number(row.sessions) }));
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
    return {
      ...buildMonthlyCosts(sessions, now, tokens, revenue, tokenCurrency, fx.rate),
      usdThbSource: fx.source,
      tokenCurrency,
      tokenNote,
    };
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
