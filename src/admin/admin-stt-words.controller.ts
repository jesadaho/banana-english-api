import {
  BadRequestException,
  Controller,
  Get,
  Query,
  UseGuards,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { rankSttWords } from '../stt/stt-word-attempt';
import { AdminAuthGuard } from './admin-auth.guard';
import { parseDateRange } from './admin-metrics.util';

/** Admin → STT words: expected words the app rejected most often. */
@Controller('admin/metrics')
@UseGuards(AdminAuthGuard)
export class AdminSttWordsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('stt-words')
  async sttWords(@Query('from') from?: string, @Query('to') to?: string) {
    let range: { from: Date; to: Date };
    try {
      range = parseDateRange(from, to);
    } catch {
      throw new BadRequestException('invalid_range');
    }

    const rows = await this.prisma.sttWordAttempt.findMany({
      where: { createdAt: { gte: range.from, lte: range.to } },
      select: {
        userId: true,
        expected: true,
        heard: true,
        matched: true,
        activity: true,
        provider: true,
      },
    });

    const misses = rows.filter((row) => !row.matched).length;
    const byActivity = new Map<string, { attempts: number; misses: number }>();
    const byProvider = new Map<string, { attempts: number; misses: number }>();
    const bump = (
      map: Map<string, { attempts: number; misses: number }>,
      key: string,
      matched: boolean,
    ) => {
      const cur = map.get(key) ?? { attempts: 0, misses: 0 };
      cur.attempts += 1;
      if (!matched) cur.misses += 1;
      map.set(key, cur);
    };
    for (const row of rows) {
      bump(byActivity, row.activity, row.matched);
      bump(byProvider, row.provider || 'unknown', row.matched);
    }

    return {
      from: range.from.toISOString(),
      to: range.to.toISOString(),
      attempts: rows.length,
      misses,
      words: rankSttWords(rows),
      byActivity: [...byActivity.entries()]
        .map(([activity, counts]) => ({ activity, ...counts }))
        .sort((a, b) => b.misses - a.misses || a.activity.localeCompare(b.activity)),
      byProvider: [...byProvider.entries()]
        .map(([provider, counts]) => ({ provider, ...counts }))
        .sort((a, b) => b.misses - a.misses || a.provider.localeCompare(b.provider)),
    };
  }
}
