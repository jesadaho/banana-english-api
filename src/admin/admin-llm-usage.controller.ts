import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AdminAuthGuard } from './admin-auth.guard';
import { parseDateRange } from './admin-metrics.util';
import { LlmUsageService } from '../llm-usage/llm-usage.service';

@Controller('admin/metrics')
@UseGuards(AdminAuthGuard)
export class AdminLlmUsageController {
  constructor(private readonly usage: LlmUsageService) {}

  @Get('llm-usage')
  report(@Query('from') from?: string, @Query('to') to?: string) {
    try {
      const range = parseDateRange(from, to);
      return this.usage.report(range.from, range.to);
    } catch {
      throw new BadRequestException('invalid_from_to_date');
    }
  }
}
