import { Controller, Get, UseGuards } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AdminAuthGuard } from './admin-auth.guard';
import { BillingExportService } from './admin-llm-cost.controller';
import { buildMonthlyCosts, tokenQueryStart } from './monthly-costs';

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
    return {
      ...buildMonthlyCosts(sessions, now, tokens),
      tokenCurrency,
      tokenNote,
    };
  }
}
