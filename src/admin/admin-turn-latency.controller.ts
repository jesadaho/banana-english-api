import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common';
import { TurnLatencyService } from '../turn-latency/turn-latency.service';
import { AdminAuthGuard } from './admin-auth.guard';
import { parseDateRange } from './admin-metrics.util';

/** Admin → Latency: server-side split of the wait after the transcript. */
@Controller('admin/metrics')
@UseGuards(AdminAuthGuard)
export class AdminTurnLatencyController {
  constructor(private readonly turnLatency: TurnLatencyService) {}

  @Get('turn-latency')
  async turnLatencyReport(@Query('from') from?: string, @Query('to') to?: string) {
    let range: { from: Date; to: Date };
    try {
      range = parseDateRange(from, to);
    } catch {
      throw new BadRequestException('invalid_range');
    }
    return this.turnLatency.summary(
      range.from.toISOString().slice(0, 10),
      range.to.toISOString().slice(0, 10),
    );
  }
}
