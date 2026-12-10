import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import {
  parseRetentionMode,
  retentionCutoffs,
  type NotificationRetentionMode,
} from './notification-retention.rules';

const BATCH = 2000;
const MAX_BATCHES = 200;

export type NotificationRetentionResult = {
  mode: NotificationRetentionMode;
  notificationLog: number;
  userNotification: number;
};

/**
 * Deletes push dedupe rows and inbox items nobody reads any more, so the
 * Postgres volume stops growing with every push we send.
 * NOTIFICATION_RETENTION_MODE=off|dry-run|execute (default execute).
 */
@Injectable()
export class NotificationRetentionService {
  private readonly logger = new Logger(NotificationRetentionService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /** Daily 04:30 UTC (11:30 TH), after the stale guest cleanup. */
  @Cron('30 4 * * *')
  async runScheduled(): Promise<void> {
    try {
      const result = await this.run();
      if (result.mode === 'off') return;
      this.logger.log(
        `Notification retention (${result.mode}): NotificationLog=${result.notificationLog} UserNotification=${result.userNotification}`,
      );
    } catch (error) {
      this.logger.error(`Notification retention failed: ${String(error)}`);
    }
  }

  async run(now = new Date()): Promise<NotificationRetentionResult> {
    const mode = parseRetentionMode(
      this.config.get<string>('NOTIFICATION_RETENTION_MODE'),
    );
    if (mode === 'off' || this.running) {
      return { mode, notificationLog: 0, userNotification: 0 };
    }
    this.running = true;
    try {
      const cut = retentionCutoffs(now);
      const logWhere = { sentOn: { lt: cut.notificationLogBefore } };
      const inboxWhere = {
        OR: [
          { sentAt: { lt: cut.anyNotificationBefore } },
          { readAt: { not: null }, sentAt: { lt: cut.readNotificationBefore } },
        ],
      };

      if (mode === 'dry-run') {
        const [notificationLog, userNotification] = await Promise.all([
          this.prisma.notificationLog.count({ where: logWhere }),
          this.prisma.userNotification.count({ where: inboxWhere }),
        ]);
        return { mode, notificationLog, userNotification };
      }

      // Small batches keep each delete short so pushes and inbox reads never wait on a lock.
      const notificationLog = await this.drain(async () => {
        const rows = await this.prisma.notificationLog.findMany({
          where: logWhere,
          select: { id: true },
          take: BATCH,
        });
        if (rows.length === 0) return 0;
        const { count } = await this.prisma.notificationLog.deleteMany({
          where: { id: { in: rows.map((r) => r.id) } },
        });
        return count;
      });
      const userNotification = await this.drain(async () => {
        const rows = await this.prisma.userNotification.findMany({
          where: inboxWhere,
          select: { id: true },
          take: BATCH,
        });
        if (rows.length === 0) return 0;
        const { count } = await this.prisma.userNotification.deleteMany({
          where: { id: { in: rows.map((r) => r.id) } },
        });
        return count;
      });
      return { mode, notificationLog, userNotification };
    } finally {
      this.running = false;
    }
  }

  private async drain(deleteBatch: () => Promise<number>): Promise<number> {
    let total = 0;
    for (let i = 0; i < MAX_BATCHES; i += 1) {
      const count = await deleteBatch();
      total += count;
      if (count < BATCH) break;
    }
    return total;
  }
}
