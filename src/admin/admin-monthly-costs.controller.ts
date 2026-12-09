import { Controller, Get, UseGuards } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AdminAuthGuard } from './admin-auth.guard';
import { buildMonthlyCosts } from './monthly-costs';

@Controller('admin/metrics')
@UseGuards(AdminAuthGuard)
export class AdminMonthlyCostController {
  constructor(private readonly prisma: PrismaService) {}

  /** Railway plus Live Talk sessions that left the lobby and went live. */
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
    return buildMonthlyCosts(
      rows.map((row) => ({ month: row.month, sessions: Number(row.sessions) })),
      new Date(),
    );
  }
}
