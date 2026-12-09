import { Controller, Get, Module, NotFoundException, Req, UseGuards } from '@nestjs/common';
import type { User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AnonymousUserGuard } from '../users/anonymous-user.guard';
import { YEAR_RECAP_YEAR } from './year-recap.rules';
import { YearRecapRefreshService } from './year-recap.refresh';

@Controller('year-recap')
@UseGuards(AnonymousUserGuard)
class YearRecapController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('2026')
  async getRecap(@Req() request: { user: User }) {
    const row = await this.prisma.yearRecapSnapshot.findUnique({
      where: { userId_year: { userId: request.user.id, year: YEAR_RECAP_YEAR } },
      select: { cutoffAt: true, payload: true },
    });
    if (!row) throw new NotFoundException('Year recap is unavailable');
    return {
      year: YEAR_RECAP_YEAR,
      cutoffAt: row.cutoffAt,
      recap: row.payload,
    };
  }
}

@Module({ controllers: [YearRecapController], providers: [YearRecapRefreshService] })
export class YearRecapModule {}
