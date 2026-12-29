import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AdminCfoService } from './admin-cfo.service';
import { AdminAuthGuard } from './admin-auth.guard';
import { resolveCfoPeriod } from './cfo-period';

@Controller('admin/metrics')
@UseGuards(AdminAuthGuard)
export class AdminCfoController {
  constructor(private readonly cfo: AdminCfoService) {}

  /** Admin → CFO. Bangkok calendar windows; money figures use the shared formulas. */
  @Get('cfo')
  async cfoMetrics(
    @Query('period') period?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('compare') compare?: string,
  ) {
    try {
      resolveCfoPeriod({ period, from, to, compare });
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'Invalid CFO period',
      );
    }
    return this.cfo.report({ period, from, to, compare });
  }
}
