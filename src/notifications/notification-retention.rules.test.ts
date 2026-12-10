import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  parseRetentionMode,
  retentionCutoffs,
} from './notification-retention.rules';

test('retention mode defaults to execute and honours off / dry-run', () => {
  assert.equal(parseRetentionMode(undefined), 'execute');
  assert.equal(parseRetentionMode(' OFF '), 'off');
  assert.equal(parseRetentionMode('false'), 'off');
  assert.equal(parseRetentionMode('dry-run'), 'dry-run');
  assert.equal(parseRetentionMode('execute'), 'execute');
});

test('cutoffs keep every window the weekly report reads', () => {
  const now = new Date('2026-12-10T04:30:00Z');
  const cut = retentionCutoffs(now);
  const daysBack = (d: Date) => (now.getTime() - d.getTime()) / 86_400_000;
  // weekly report reads NotificationLog 21 days back and weekly inbox items 30 days back
  assert.ok(daysBack(cut.notificationLogBefore) > 21);
  assert.ok(daysBack(cut.readNotificationBefore) > 30);
  assert.ok(daysBack(cut.anyNotificationBefore) > daysBack(cut.readNotificationBefore));
});
