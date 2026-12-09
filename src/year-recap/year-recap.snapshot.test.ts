import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Prisma, PrismaClient } from '@prisma/client';
import { buildYearRecap } from './year-recap.snapshot';

function fixture(now = new Date('2026-12-18T00:00:00Z')) {
  const written: Prisma.YearRecapSnapshotCreateManyInput[] = [];
  let replaced = false;
  const users = Array.from({ length: 12 }, (_, i) => ({
    id: `u${i}`,
    avatarId: null,
    displayName: null,
    createdAt: new Date('2026-10-01T00:00:00Z'),
    longestStreakDays: 3,
    streakDays: 1,
    spokenCount: 10,
    placementResult: null,
  }));
  const activity = {
    userId: 'u0', days: 3, liveTalkDays: 3, liveTalkRooms: 3,
    shadowingDays: 0, shadowingLines: 0, dictationDays: 0, dictationLines: 0,
  };
  const tx = {
    $queryRaw(strings: TemplateStringsArray) {
      if (strings[0].includes('transaction_timestamp')) return [{ now }];
      if (strings[0].includes('pg_try_advisory')) return [{ locked: true }];
      if (strings[0].includes('to_regclass')) return [{ events: false }];
      if (strings[0].includes('completed_clips')) {
        return users.map(user => ({
          ...activity,
          userId: user.id,
          liveTalkDays: user.id === 'u0' ? 3 : 0,
          liveTalkRooms: user.id === 'u0' ? 3 : 0,
        }));
      }
      return [];
    },
    user: { findMany: async () => users },
    yearRecapSnapshot: {
      deleteMany: async () => {
        replaced = true;
        written.length = 0;
      },
      createMany: async ({ data }: { data: Prisma.YearRecapSnapshotCreateManyInput[] }) => {
        written.push(...data);
      },
    },
  };
  const prisma = { $transaction: async (run: (value: typeof tx) => unknown) => run(tx) } as unknown as PrismaClient;
  return { prisma, written, replaced: () => replaced };
}

test('preview does not publish and finalized Event results precede Live Talk', async () => {
  const { prisma, written } = fixture();
  const board = {
    id: 'christmas', kind: 'event' as const, name: 'Christmas Challenge',
    closedAt: '2026-12-16T00:00:00Z',
    scores: [
      { userId: 'u0', score: 100 },
      { userId: 'u1', score: 80 },
      { userId: 'u2', score: 60 },
      { userId: 'u3', score: 40 },
    ],
  };
  const preview = await buildYearRecap(prisma, [], false);
  assert.equal(preview.counts.liveTalk, 1);
  assert.equal(written.length, 0);
  const published = await buildYearRecap(prisma, [board], true);
  assert.equal(published.counts.event, 1);
  assert.equal(published.counts.liveTalk, undefined);
  assert.equal(written.length, 12);
  assert.equal(written[0]?.cutoffAt instanceof Date && written[0].cutoffAt.toISOString(), preview.cutoffAt);
  assert.deepEqual((written[0]?.payload as { achievement: { kind: string } }).achievement.kind, 'event');
});

test('a later publish replaces the previous snapshot', async () => {
  const { prisma, written, replaced } = fixture();
  await buildYearRecap(prisma, [], true);
  assert.equal(replaced(), true);
  assert.equal(written.length, 12);
});

test('publishing after 1 Jan 2027 Bangkok does not replace the snapshot', async () => {
  const { prisma, written, replaced } = fixture(new Date('2026-12-31T17:00:00.000Z'));
  await assert.rejects(buildYearRecap(prisma, [], true), /within 2026 Bangkok time/);
  assert.equal(replaced(), false);
  assert.equal(written.length, 0);
});
