import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Prisma } from '@prisma/client';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../prisma/prisma.service';
import { mergePlayCounts, mergePlayUsers } from '../admin/admin-metrics.util';
import {
  EconomyService,
  refundedFreeBananas,
  spendSourceForRefund,
} from './economy.service';

type Row = {
  userId: string;
  currency: string;
  amount: number;
  source: string;
  referenceId?: string;
  freeAmount?: number;
  createdAt: Date;
};

function matches(row: Row, where: Record<string, unknown>): boolean {
  for (const [key, value] of Object.entries(where)) {
    if (key === 'OR') {
      if (!(value as Record<string, unknown>[]).some((clause) => matches(row, clause))) {
        return false;
      }
    } else if (value && typeof value === 'object' && 'startsWith' in value) {
      const prefix = (value as { startsWith: string }).startsWith;
      if (!String(row[key as keyof Row] ?? '').startsWith(prefix)) return false;
    } else if (value && typeof value === 'object' && 'in' in value) {
      const allowed = (value as { in: unknown[] }).in;
      if (!allowed.includes(row[key as keyof Row])) return false;
    } else if (value && typeof value === 'object' && 'not' in value) {
      if (row[key as keyof Row] === (value as { not: unknown }).not) return false;
    } else if (row[key as keyof Row] !== value) {
      return false;
    }
  }
  return true;
}

function applyUpdate<T extends Record<string, unknown>>(user: T, data: Record<string, unknown>): T {
  const next = { ...user };
  for (const [key, value] of Object.entries(data)) {
    if (value && typeof value === 'object' && 'increment' in value) {
      next[key] = (next[key] as number) + (value as { increment: number }).increment;
    } else if (value && typeof value === 'object' && 'decrement' in value) {
      next[key] = (next[key] as number) - (value as { decrement: number }).decrement;
    } else {
      next[key] = value;
    }
  }
  return next;
}

type SessionRow = {
  id: string;
  userId: string;
  lessonId: string;
  rewardsApplied: boolean;
  completedAt?: Date | null;
  xpEarned?: number;
  seedsEarned?: number;
  scoreLabel?: string;
};

function harness(user: Record<string, unknown>) {
  const rows: Row[] = [];
  let current = user;
  const playDays = new Map<string, number>();
  const sessions: SessionRow[] = [];
  let failUpsertOnce = false;
  let tail = Promise.resolve();
  const tx = {
    $queryRaw: async () => [{ id: current.id }],
    user: {
      findUniqueOrThrow: async () => current,
      update: async ({ data }: { data: Record<string, unknown> }) => {
        current = applyUpdate(current, data);
        return current;
      },
    },
    userSession: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        sessions.find((row) => matches(row as unknown as Row, where)) ?? null,
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Record<string, unknown>;
      }) => {
        const row = sessions.find((session) => session.id === where.id);
        if (!row) throw new Error(`missing session ${where.id}`);
        Object.assign(row, data);
        return row;
      },
    },
    economyTransaction: {
      create: async ({ data }: { data: Omit<Row, 'createdAt'> }) => {
        const row = { ...data, createdAt: new Date() };
        rows.push(row);
        return row;
      },
      findFirst: async ({
        where,
      }: {
        where: Record<string, unknown>;
        orderBy?: { createdAt: 'desc' };
      }) => {
        const found = rows.filter((row) => matches(row, where));
        found.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        return found[0] ?? null;
      },
    },
  };
  const prisma = {
    $transaction: <T>(fn: (client: typeof tx) => Promise<T>) => {
      const result = tail.then(() => fn(tx));
      tail = result.then(() => undefined, () => undefined);
      return result;
    },
    user: {
      findUniqueOrThrow: async () => current,
    },
    economyTransaction: tx.economyTransaction,
    playDay: {
      upsert: async ({
        where,
        create,
      }: {
        where: { userId_day_source: { userId: string; source: string } };
        create: { count: number };
        update: { count: { increment: number } };
      }) => {
        const key = `${where.userId_day_source.userId}:${where.userId_day_source.source}`;
        if (failUpsertOnce) {
          failUpsertOnce = false;
          throw new Prisma.PrismaClientKnownRequestError('unique', {
            code: 'P2002',
            clientVersion: 'test',
          });
        }
        playDays.set(key, (playDays.get(key) ?? 0) + create.count);
      },
      update: async ({
        where,
        data,
      }: {
        where: { userId_day_source: { userId: string; source: string } };
        data: { count: { increment: number } };
      }) => {
        const key = `${where.userId_day_source.userId}:${where.userId_day_source.source}`;
        playDays.set(key, (playDays.get(key) ?? 0) + data.count.increment);
      },
    },
  };
  const service = new EconomyService(
    prisma as unknown as PrismaService,
    { get: () => undefined } as unknown as ConfigService,
  );
  return {
    service,
    rows,
    playDays,
    user: () => current,
    armUpsertConflict: () => {
      failUpsertOnce = true;
    },
    seed(row: Omit<Row, 'createdAt'>) {
      rows.push({ ...row, createdAt: new Date() });
    },
    addSession(row: SessionRow) {
      sessions.push(row);
    },
  };
}

const learner = {
  id: 'u1',
  timezone: 'Asia/Bangkok',
  bananaBalance: 4,
  freeBananaBalance: 2,
  xpBalance: 0,
  bananaSeedBalance: 0,
  streakDays: 0,
  longestStreakDays: 0,
  lastSessionDate: null,
  streakMilestonesClaimed: [],
  subscriptionTier: 'FREE',
  subscriptionExpiresAt: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  bananaBonusArm: 'A',
};

describe('economy ledger writes', () => {
  it('maps a refund source back to the spend', () => {
    assert.equal(spendSourceForRefund('lesson_start_refund'), 'lesson_start');
    assert.equal(
      refundedFreeBananas({ refundAmount: 1, freeAmount: 1, legacyFreeLeg: null }),
      1,
    );
    assert.equal(
      refundedFreeBananas({ refundAmount: 1, freeAmount: null, legacyFreeLeg: 1 }),
      1,
    );
    assert.equal(
      refundedFreeBananas({ refundAmount: 1, freeAmount: 0, legacyFreeLeg: 1 }),
      0,
    );
  });

  it('spends with one row and refunds the free pool once', async () => {
    const h = harness({ ...learner });
    await h.service.spendBananas('u1', 1, 'ref-1', 'lesson_start');
    assert.equal(h.rows.length, 1);
    assert.equal(h.rows[0]?.amount, -1);
    assert.equal(h.rows[0]?.freeAmount, 1);
    assert.equal(h.rows[0]?.source, 'lesson_start');
    assert.equal(h.user().bananaBalance, 3);
    assert.equal(h.user().freeBananaBalance, 1);

    await h.service.refundBananas('u1', 1, 'ref-1', 'lesson_start_refund');
    assert.equal(h.user().bananaBalance, 4);
    assert.equal(h.user().freeBananaBalance, 2);
    await h.service.refundBananas('u1', 1, 'ref-1', 'lesson_start_refund');
    assert.equal(h.user().bananaBalance, 4);
    assert.equal(h.rows.filter((row) => row.source === 'lesson_start_refund').length, 1);
  });

  it('refunds a pre-column spend from the old free leg', async () => {
    const h = harness({ ...learner, bananaBalance: 3, freeBananaBalance: 1 });
    h.seed({
      userId: 'u1',
      currency: 'BANANA',
      amount: -1,
      source: 'lesson_start',
      referenceId: 'old',
    });
    h.seed({
      userId: 'u1',
      currency: 'BANANA',
      amount: 1,
      source: 'banana_free_leg',
      referenceId: 'old',
    });
    await h.service.refundBananas('u1', 1, 'old', 'lesson_start_refund');
    assert.equal(h.user().bananaBalance, 4);
    assert.equal(h.user().freeBananaBalance, 2);
  });

  it('does not refund a Pro Max start or an old unlimited marker', async () => {
    const pro = harness({
      ...learner,
      subscriptionTier: 'PRO_MAX',
      subscriptionExpiresAt: new Date('2027-01-01T00:00:00.000Z'),
    });
    await pro.service.spendBananas('u1', 1, 'pro', 'lesson_start');
    assert.deepEqual(
      pro.rows.map((row) => row.source),
      ['lesson_start'],
    );
    assert.equal(pro.rows[0]?.amount, 0);
    await pro.service.refundBananas('u1', 1, 'pro', 'lesson_start_refund');
    assert.equal(pro.user().bananaBalance, 4);

    const legacy = harness({ ...learner, bananaBalance: 4, freeBananaBalance: 2 });
    legacy.seed({
      userId: 'u1',
      currency: 'BANANA',
      amount: 0,
      source: 'subscription_unlimited',
      referenceId: 'old-pro',
    });
    await legacy.service.refundBananas('u1', 1, 'old-pro', 'lesson_start_refund');
    assert.equal(legacy.user().bananaBalance, 4);
    assert.equal(legacy.rows.filter((row) => row.source.endsWith('_refund')).length, 0);
  });

  it('claims a mini-game reward once, as XP only', async () => {
    const h = harness({ ...learner });
    const first = await h.service.applyMiniGameRewards({
      userId: 'u1',
      gameId: 'fnd_v7_say_hello',
    });
    assert.equal(first.alreadyClaimed, false);
    assert.equal(first.xpEarned, 20);
    assert.equal(h.user().xpBalance, 20);
    assert.equal(h.user().bananaSeedBalance, 10);
    assert.deepEqual(
      h.rows.map((row) => row.currency),
      ['XP'],
    );

    const again = await h.service.applyMiniGameRewards({
      userId: 'u1',
      gameId: 'fnd_v7_say_hello',
    });
    assert.equal(again.alreadyClaimed, true);
    assert.equal(again.xpEarned, 0);
    assert.equal(h.rows.length, 1);
    assert.equal(await h.service.hasClaimedMiniGameReward('u1', 'fnd_v7_say_hello'), true);
  });

  it('pays gems on a first lesson completion and none on review', async () => {
    const h = harness({ ...learner });
    h.addSession({
      id: 's1',
      userId: 'u1',
      lessonId: 'greetings',
      rewardsApplied: false,
    });
    const first = await h.service.applyLessonRewards({
      userId: 'u1',
      sessionId: 's1',
      lessonId: 'greetings',
    });
    assert.equal(first?.xpEarned, 20);
    assert.equal(first?.seedsEarned, 10);
    assert.equal(h.user().xpBalance, 20);
    assert.equal(h.user().bananaSeedBalance, 10);
    assert.equal(h.user().bananaBalance, 4);

    h.addSession({
      id: 's2',
      userId: 'u1',
      lessonId: 'greetings',
      rewardsApplied: false,
    });
    const review = await h.service.applyLessonRewards({
      userId: 'u1',
      sessionId: 's2',
      lessonId: 'greetings',
    });
    assert.equal(review?.xpEarned, 5);
    assert.equal(review?.seedsEarned, 0);
    assert.equal(h.user().xpBalance, 25);
    assert.equal(h.user().bananaSeedBalance, 10);
    assert.equal(h.user().bananaBalance, 4);
    assert.deepEqual(
      h.rows.map((row) => row.source),
      ['lesson_reward', 'lesson_review'],
    );
  });

  it('counts a play on PlayDay and retries a unique conflict', async () => {
    const h = harness({ ...learner });
    await h.service.logPlayActivity('u1', 'emoji_speak_play', 'pack');
    h.armUpsertConflict();
    await h.service.logPlayActivity('u1', 'emoji_speak_play', 'pack');
    assert.equal(h.rows.length, 0);
    assert.equal(h.playDays.get('u1:emoji_speak_play'), 2);
  });
});

describe('play day admin counts', () => {
  it('adds PlayDay onto old ledger rows and counts a user once', () => {
    const counts = mergePlayCounts(
      [{ source: 'emoji_speak_play', _count: { _all: 3 } }],
      [{ source: 'emoji_speak_play', count: 2 }, { source: 'word_cards_play', count: 4 }],
    );
    const bySource = Object.fromEntries(counts.map((row) => [row.source, row._count._all]));
    assert.equal(bySource.emoji_speak_play, 5);
    assert.equal(bySource.word_cards_play, 4);

    const users = mergePlayUsers(
      [{ source: 'emoji_speak_play', userId: 'u1' }],
      [
        { source: 'emoji_speak_play', userId: 'u1' },
        { source: 'emoji_speak_play', userId: 'u2' },
      ],
    );
    assert.equal(users.length, 2);
  });
});

describe('Story Talk starts', () => {
  const story = 'flying_photo';

  it('charges one banana for every start, replays included', async () => {
    const h = harness({ ...learner });
    const before = h.user().bananaBalance;
    assert.equal(await h.service.hasStartedStoryTalk('u1', story), false);
    assert.deepEqual(await h.service.startStoryTalk('u1', story, 1), { bananaCost: 1 });
    assert.deepEqual(await h.service.startStoryTalk('u1', story, 1), { bananaCost: 1 });
    assert.equal(h.user().bananaBalance, before - 2);
    assert.equal(h.rows.length, 2);
    assert.notEqual(h.rows[0]?.referenceId, h.rows[1]?.referenceId);
    assert.equal(await h.service.hasStartedStoryTalk('u1', story), true);
    assert.equal(await h.service.hasStartedStoryTalk('u1', 'wake_up'), false);
  });

  it('charges again after an early unlock or completion, which still counts as started', async () => {
    for (const row of [
      { currency: 'BANANA', source: 'story_talk_unlock', amount: -1, referenceId: 'story_bites:flying_photo' },
      { currency: 'XP', source: 'mini_game_reward', amount: 20, referenceId: 'mini_game:story_bites:flying_photo' },
    ]) {
      const h = harness({ ...learner });
      const before = h.user().bananaBalance;
      h.seed({ userId: 'u1', ...row });
      assert.equal(await h.service.hasStartedStoryTalk('u1', story), true);
      assert.deepEqual(await h.service.startStoryTalk('u1', story, 1), { bananaCost: 1 });
      assert.equal(h.user().bananaBalance, before - 1);
    }
  });

  it('stays free for Pro Max', async () => {
    const pro = harness({
      ...learner,
      subscriptionTier: 'PRO_MAX',
      subscriptionExpiresAt: new Date(Date.now() + 86400000),
    });
    assert.deepEqual(await pro.service.startStoryTalk('u1', story, 0), { bananaCost: 0 });
    assert.equal(pro.rows[0]?.amount, 0);
    assert.equal(await pro.service.hasStartedStoryTalk('u1', story), true);
  });

  it('does not start when the quote is stale or the balance is too low', async () => {
    const h = harness({ ...learner, bananaBalance: 0, freeBananaBalance: 0 });
    await assert.rejects(h.service.startStoryTalk('u1', story, 0), /price changed/);
    await assert.rejects(h.service.startStoryTalk('u1', story, 1), /Insufficient banana balance/);
    assert.equal(h.rows.length, 0);
    assert.equal(await h.service.hasStartedStoryTalk('u1', story), false);
  });
});
