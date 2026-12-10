export type NotificationRetentionMode = 'off' | 'dry-run' | 'execute';

const DAY_MS = 86_400_000;

/**
 * Retention windows. Readers that look back furthest:
 * - weekly report reads NotificationLog 21 days and weekly UserNotification 30 days
 * - daily push dedupe only needs today's NotificationLog row
 */
export const NOTIFICATION_LOG_KEEP_DAYS = 35;
export const READ_NOTIFICATION_KEEP_DAYS = 45;
export const ANY_NOTIFICATION_KEEP_DAYS = 90;

export function parseRetentionMode(raw: string | undefined): NotificationRetentionMode {
  const value = (raw ?? 'execute').trim().toLowerCase();
  if (value === 'off' || value === '0' || value === 'false') return 'off';
  if (value === 'dry-run' || value === 'dry') return 'dry-run';
  return 'execute';
}

export function retentionCutoffs(now: Date): {
  notificationLogBefore: Date;
  readNotificationBefore: Date;
  anyNotificationBefore: Date;
} {
  const ago = (days: number) => new Date(now.getTime() - days * DAY_MS);
  return {
    notificationLogBefore: ago(NOTIFICATION_LOG_KEEP_DAYS),
    readNotificationBefore: ago(READ_NOTIFICATION_KEEP_DAYS),
    anyNotificationBefore: ago(ANY_NOTIFICATION_KEEP_DAYS),
  };
}
