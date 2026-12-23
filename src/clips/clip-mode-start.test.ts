import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { EconomyService } from '../economy/economy.service';
import type { FirebaseAdminService } from '../firebase/firebase-admin.service';
import type { PrismaService } from '../prisma/prisma.service';
import { ClipAccessService } from './clip-access.service';

type Row = { id: string; userId: string; clipId: string; kind: string; createdAt: Date };

function setup(p: { balance: number; freeUsed?: number; tier?: string; lock?: boolean }) {
  const user = {
    id: 'u',
    bananaBalance: p.balance,
    subscriptionTier: p.tier ?? 'FREE',
    subscriptionExpiresAt: p.tier ? new Date(Date.now() + 86_400_000) : null,
  };
  const rows: Row[] = Array.from({ length: p.freeUsed ?? 3 }, (_, i) => ({
    id: `old${i}`,
    userId: 'u',
    clipId: `other${i}`,
    kind: 'free',
    createdAt: new Date(0),
  }));
  const progress: { mode: string; lastIdx: number; completedAt: Date | null }[] = [];
  const match = (r: Row, w: Partial<Row>) =>
    Object.entries(w).every(([k, v]) => r[k as keyof Row] === v);
  const prisma = {
    clip: { findUnique: async () => ({ status: 'published', _count: { sentences: 12 } }) },
    clipSentence: { findMany: async () => [{ idx: 4, startMs: 72_000 }] },
    clipProgress: {
      findMany: async () => progress,
      updateMany: async () =>
        progress.filter((r) => r.completedAt).forEach((r) => (r.lastIdx = -1)),
    },
    user: { findUniqueOrThrow: async () => ({ ...user }), findUnique: async () => ({ ...user }) },
    clipUnlock: {
      findMany: async ({ where }: { where: Partial<Row> }) => rows.filter((r) => match(r, where)),
      count: async ({ where }: { where: Partial<Row> }) => rows.filter((r) => match(r, where)).length,
      create: async ({ data }: { data: Omit<Row, 'id' | 'createdAt'> }) => {
        const row = { ...data, id: `n${rows.length}`, createdAt: new Date() };
        rows.push(row);
        return row;
      },
      updateMany: async ({ where, data }: { where: Partial<Row>; data: Partial<Row> }) =>
        rows.filter((r) => match(r, where)).forEach((r) => Object.assign(r, data)),
      delete: async ({ where }: { where: { id: string } }) =>
        rows.splice(rows.findIndex((r) => r.id === where.id), 1),
    },
  };
  const economy = {
    spendBananas: async (_: string, amount: number) => {
      user.bananaBalance -= amount;
      return { ...user };
    },
  };
  const firebase = {
    getRemoteConfigStrings: async () => ({ clips_lock_enabled: String(p.lock ?? true) }),
  };
  const access = new ClipAccessService(
    prisma as unknown as PrismaService,
    economy as unknown as EconomyService,
    firebase as unknown as FirebaseAdminService,
  );
  return { access, user, rows, progress };
}

const costs = async (a: ClipAccessService) => (await a.modes('u', 'c')).modes.map((m) => m.cost);

describe('clip mode prices', () => {
  it('watch 1, dictation 1, shadowing 2; each mode pays for itself', async () => {
    const { access, user } = setup({ balance: 5 });
    assert.deepEqual(await costs(access), [1, 1, 2]);
    const s = await access.startMode('u', 'c', 'shadowing', 2);
    assert.equal(s.status, 'unlocked');
    assert.equal(s.charged, 2);
    assert.equal(user.bananaBalance, 3);
    assert.deepEqual(await costs(access), [1, 1, 0]);
    // Left half way: back in for nothing.
    assert.equal((await access.startMode('u', 'c', 'shadowing', 0)).charged, 0);
    // Finished: the next round costs again.
    await access.finishRound('u', 'c', 'shadowing');
    assert.deepEqual(await costs(access), [1, 1, 2]);
    assert.equal(user.bananaBalance, 3);
  });

  it('looking at the prices does not use up a free clip', async () => {
    const { access, rows } = setup({ balance: 5, freeUsed: 1 });
    const v = await access.modes('u', 'c');
    assert.deepEqual([v.freeClip, v.freeLeft], [true, 1]);
    assert.equal(rows.length, 1);
    await access.startMode('u', 'c', 'watch', 0);
    assert.equal(rows.length, 2);
    // The free clip covers every mode and is counted once.
    await access.startMode('u', 'c', 'shadowing', 0);
    assert.equal(rows.length, 2);
    assert.deepEqual(await costs(access), [0, 0, 0]);
    assert.equal((await access.modes('u', 'c')).freeLeft, 1);
  });

  it('never takes more than the price shown', async () => {
    const { access, user, rows } = setup({ balance: 5 });
    const s = await access.startMode('u', 'c', 'shadowing', 0);
    assert.deepEqual([s.status, s.cost, s.charged], ['locked', 2, 0]);
    assert.equal(user.bananaBalance, 5);
    assert.equal(rows.length, 3);
  });

  it('not enough bananas: nothing is taken', async () => {
    const { access, user, rows } = setup({ balance: 1 });
    assert.equal((await access.startMode('u', 'c', 'shadowing', 2)).status, 'insufficient');
    assert.equal(user.bananaBalance, 1);
    assert.equal(rows.length, 3);
  });

  it('Pro Max and lock off show no prices; Pro pays', async () => {
    assert.equal((await setup({ balance: 0, tier: 'PRO_MAX' }).access.modes('u', 'c')).open, true);
    assert.equal((await setup({ balance: 0, lock: false }).access.modes('u', 'c')).open, true);
    assert.deepEqual(await costs(setup({ balance: 9, tier: 'PRO' }).access), [1, 1, 2]);
  });

  it('goes on from the furthest line, also in a round after finishing once', async () => {
    const { access, progress } = setup({ balance: 9 });
    const p = { mode: 'watch', lastIdx: 11, completedAt: new Date() as Date | null };
    progress.push(p);
    assert.equal((await access.startMode('u', 'c', 'watch', 1)).startIdx, 0);
    p.lastIdx = 3; // four lines into the new round
    const offer = (await access.modes('u', 'c')).modes[0]!;
    assert.deepEqual(
      [offer.cost, offer.resume, offer.startIdx, offer.startMs, offer.total],
      [0, true, 4, 72_000, 12],
    );
    assert.equal((await access.startMode('u', 'c', 'watch', 0)).startIdx, 4);
  });

  it('refuses an unknown mode', async () => {
    await assert.rejects(setup({ balance: 5 }).access.startMode('u', 'c', 'free', 9));
  });
});
