import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { YEAR_RECAP_YEAR } from './year-recap.rules';
import { buildYearRecap } from './year-recap.snapshot';

const LOCK_AT = new Date('2027-01-01T00:00:00+07:00');
const STALE_MS = 3 * 60 * 60 * 1000;
/** Snapshots built before Level Test became the first group need one rewrite. */
const LEVEL_TEST_PRIORITY_AT = new Date('2026-12-10T10:00:00.000Z');

@Injectable()
export class YearRecapRefreshService implements OnApplicationBootstrap {
  private readonly logger = new Logger(YearRecapRefreshService.name);
  private running = false;

  constructor(private readonly prisma: PrismaService) {}

  onApplicationBootstrap() {
    setTimeout(() => void this.refreshIfStale(), 20_000);
  }

  /** Keep titles current through 31 Dec 2026. The 1 Jan run finds the season closed. */
  @Cron('15 */3 * * *')
  async refresh() {
    await this.publish();
  }

  private async refreshIfStale() {
    if (new Date() >= LOCK_AT) return;
    const latest = await this.prisma.yearRecapSnapshot.findFirst({
      where: { year: YEAR_RECAP_YEAR },
      orderBy: { cutoffAt: 'desc' },
      select: { cutoffAt: true },
    });
    const fresh = !!latest && Date.now() - latest.cutoffAt.getTime() < STALE_MS;
    const beforeLevelTestPriority = !latest || latest.cutoffAt < LEVEL_TEST_PRIORITY_AT;
    if (fresh && !beforeLevelTestPriority && !(await this.hasOldSpeakingLine())) return;
    await this.publish();
  }

  /** Cards published before the speaking line changed still say ด้านการฝึกพูด. */
  private async hasOldSpeakingLine() {
    const row = await this.prisma.yearRecapSnapshot.findFirst({
      where: {
        year: YEAR_RECAP_YEAR,
        payload: {
          path: ['achievement', 'headline'],
          string_contains: 'ด้านการฝึกพูด',
        },
      },
      select: { userId: true },
    });
    return row != null;
  }

  private async publish() {
    if (this.running || new Date() >= LOCK_AT) return;
    this.running = true;
    try {
      const result = await buildYearRecap(this.prisma, [], true);
      const skipped = 'skipped' in result ? result.skipped : undefined;
      this.logger.log(
        `Year recap ${result.published ? 'refreshed' : 'skipped'} users=${result.users}${skipped ? ` ${skipped}` : ''}`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes('within 2026 Bangkok time')) return;
      this.logger.warn(`Year recap refresh failed: ${message}`);
    } finally {
      this.running = false;
    }
  }
}
