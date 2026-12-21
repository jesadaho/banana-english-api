import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { LiveTalkService } from './live-talk.service';

function adminUser() {
  return {
    id: 'host-1',
    displayName: 'May',
    avatarId: null,
    communityAdmin: false,
    hostLevel: 'official',
    placementResult: { publicResult: 'A1', questionVersion: 'placement-q-v3' },
  };
}

function roomRow(overrides: Record<string, unknown> = {}) {
  const host = {
    id: 'host-1',
    displayName: 'May',
    avatarId: null,
  };
  return {
    id: 'room-1',
    title: 'Coffee chat',
    description: '',
    minSpeakLevel: 'a1',
    hostUserId: 'host-1',
    livekitRoomName: 'lt_abc',
    status: 'live',
    createdAt: new Date('2026-11-01T00:00:00.000Z'),
    host,
    participants: [
      {
        id: 'p-host',
        userId: 'host-1',
        role: 'host',
        user: host,
      },
    ],
    ...overrides,
  };
}

describe('LiveTalkService.createRoom', () => {
  it('rejects users who are not Host or Official', async () => {
    const prev = process.env.LIVE_TALK_OPEN_CREATE;
    process.env.LIVE_TALK_OPEN_CREATE = 'false';
    const service = new LiveTalkService({} as PrismaService);
    try {
      await assert.rejects(
        () =>
          service.createRoom(
            {
              id: 'u1',
              displayName: 'May',
              avatarId: null,
              communityAdmin: false,
              hostLevel: 'none',
            },
            { title: 'Coffee chat' },
          ),
        (err: unknown) =>
          err instanceof ForbiddenException &&
          String((err as ForbiddenException).message).includes('host_only'),
      );
    } finally {
      if (prev === undefined) delete process.env.LIVE_TALK_OPEN_CREATE;
      else process.env.LIVE_TALK_OPEN_CREATE = prev;
    }
  });

  it('lets anyone create when LIVE_TALK_OPEN_CREATE is on', async () => {
    const prev = process.env.LIVE_TALK_OPEN_CREATE;
    process.env.LIVE_TALK_OPEN_CREATE = 'true';
    const created = roomRow();
    const prisma = {
      liveTalkRoom: {
        create: async () => created,
      },
    };
    const service = new LiveTalkService(prisma as unknown as PrismaService);
    try {
      const result = await service.createRoom(
        {
          id: 'u1',
          displayName: 'May',
          avatarId: null,
          communityAdmin: false,
        },
        { title: 'Coffee chat' },
      );
      assert.equal(result.role, 'host');
    } finally {
      if (prev === undefined) delete process.env.LIVE_TALK_OPEN_CREATE;
      else process.env.LIVE_TALK_OPEN_CREATE = prev;
    }
  });

  it('creates a live room when the user is an Official Host', async () => {
    const created = roomRow();
    const prisma = {
      liveTalkRoom: {
        create: async () => created,
      },
    };
    const service = new LiveTalkService(prisma as unknown as PrismaService);
    const result = await service.createRoom(adminUser(), {
      title: 'Coffee chat',
      minSpeakLevel: 'a1',
    });
    assert.equal(result.role, 'host');
    assert.equal(result.room.title, 'Coffee chat');
    assert.equal(result.room.speakerCount, 1);
    assert.equal(result.livekitUrl, '');
    assert.equal(result.token, '');
  });
});

function withRoomTransaction<T extends object>(db: T): PrismaService {
  const tx = { ...db, $queryRaw: async () => [] };
  return {
    ...db,
    $transaction: async (action: (client: typeof tx) => unknown) => action(tx),
  } as unknown as PrismaService;
}

describe('LiveTalk lobby', () => {
  it('stores the schedule and blocks publishing until the Host starts', async () => {
    const startsAt = new Date(Date.now() + 300_000);
    let waitingUntil: Date | null = startsAt;
    let starts = 0;
    const current = () => roomRow({ speakerCap: 3, waitingUntil });
    const prisma = withRoomTransaction({
      liveTalkRoom: {
        create: async ({ data }: { data: { speakerCap: number; waitingUntil: Date } }) => {
          assert.equal(data.speakerCap, 3);
          assert.deepEqual(data.waitingUntil, startsAt);
          return current();
        },
        findUnique: async () => current(),
        updateMany: async () => {
          waitingUntil = null;
          starts++;
          return { count: 1 };
        },
      },
    });
    const vars = {
      LIVEKIT_URL: 'wss://livekit.invalid',
      LIVEKIT_API_KEY: 'test-key',
      LIVEKIT_API_SECRET: 'test-secret',
      LIVE_TALK_CAPTIONS_AGENT: 'off',
    };
    const previous = Object.fromEntries(Object.keys(vars).map((key) => [key, process.env[key]]));
    Object.assign(process.env, vars);
    const allowsMic = (token: string) =>
      JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()).video.canPublish;
    try {
      const service = new LiveTalkService(prisma);
      const result = await service.createRoom(adminUser(), {
        title: 'Coffee chat', speakerCap: 3, startsAt: startsAt.toISOString(),
      });
      assert.equal(result.room.waitingUntil, startsAt.toISOString());
      assert.equal(result.room.listenerCap, 50);
      assert.equal(allowsMic(result.token), false);
      assert.equal(allowsMic((await service.changeRole(adminUser(), 'room-1', 'speaker')).token), false);
      await assert.rejects(() => service.startRoom(guestUser(), 'room-1'), /host_only/);
      assert.equal((await service.startRoom(adminUser(), 'room-1')).room.waitingUntil, null);
      await service.startRoom(adminUser(), 'room-1');
      assert.equal(starts, 1);
      assert.equal(allowsMic((await service.changeRole(adminUser(), 'room-1', 'speaker')).token), true);
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it('opens a due lobby on the room poll', async () => {
    let waitingUntil: Date | null = new Date(Date.now() - 1000);
    const service = new LiveTalkService({
      liveTalkRoom: {
        findUnique: async () => roomRow({ waitingUntil }),
        updateMany: async () => {
          waitingUntil = null;
          return { count: 1 };
        },
      },
    } as unknown as PrismaService);
    assert.equal((await service.getRoom('room-1')).room.waitingUntil, null);
    assert.equal(waitingUntil, null);
  });

  it('rejects invalid caps and past starts', async () => {
    const service = new LiveTalkService({} as PrismaService);
    for (const speakerCap of [2, 11, 4.5]) {
      await assert.rejects(() => service.createRoom(adminUser(), { title: 'Talk', speakerCap }), /speaker_cap_invalid/);
    }
    await assert.rejects(() => service.createRoom(adminUser(), {
      title: 'Talk', startsAt: '2026-01-01T00:00:00Z',
    }), /starts_at_invalid/);
  });

  it('enforces the custom speaker limit when joining, switching, and called up', async () => {
    const guest = guestUser();
    const participants = [
      ...roomRow().participants,
      ...['a', 'b'].map((id) => ({ id, userId: id, role: 'speaker', user: { ...guest, id } })),
      { id: 'p-guest', userId: guest.id, role: 'listener', user: guest },
    ];
    const service = new LiveTalkService(withRoomTransaction({
      liveTalkRoom: { findUnique: async () => roomRow({ minSpeakLevel: 'listen_all', speakerCap: 3, participants }) },
      liveTalkParticipant: {
        findFirst: async () => null,
        count: async () => 3,
      },
    }));
    await assert.rejects(() => service.joinRoom(guest, 'room-1', 'speaker'), /speaker_full/);
    await assert.rejects(() => service.changeRole(guest, 'room-1', 'speaker'), /speaker_full/);
    await assert.rejects(() => service.setSpeaker(adminUser(), 'room-1', guest.id, true), /speaker_full/);
  });

  it('lets a free user speak once in an Official room, then requires Pro', async () => {
    const guest = guestUser();
    const official = roomRow({
      host: { id: 'host-1', displayName: 'May', avatarId: null, hostLevel: 'official' },
    });
    let trialUsed = false;
    const service = new LiveTalkService(withRoomTransaction({
      liveTalkRoom: { findUnique: async () => official },
      liveTalkParticipant: {
        findFirst: async () => null,
        create: async () => ({}),
      },
      user: {
        updateMany: async () => {
          if (trialUsed) return { count: 0 };
          trialUsed = true;
          return { count: 1 };
        },
      },
    }));
    const first = await service.joinRoom(guest, 'room-1', 'speaker');
    assert.equal(first.role, 'speaker');
    assert.equal(first.officialSpeakTrialUsed, true);
    assert.equal(trialUsed, true);

    const spent = { ...guestUser(), liveTalkOfficialSpeakTrialUsed: true };
    await assert.rejects(
      () => service.joinRoom(spent, 'room-1', 'speaker'),
      /speak_pro_required/,
    );
    const listener = new LiveTalkService(withRoomTransaction({
      liveTalkRoom: { findUnique: async () => official },
      liveTalkParticipant: {
        findFirst: async () => null,
        create: async () => ({}),
      },
    }));
    const joined = await listener.joinRoom(guest, 'room-1', 'listener');
    assert.equal(joined.role, 'listener');
  });
});

describe('LiveTalkService.sweepStaleRooms', () => {
  it('ends live rooms with no active participants', async () => {
    const ended: string[][] = [];
    const prisma = {
      liveTalkRoom: {
        findMany: async () => [
          {
            id: 'ghost',
            livekitRoomName: 'lt_ghost',
            createdAt: new Date(),
            participants: [],
          },
        ],
        updateMany: async (args: { where: { id: { in: string[] } } }) => {
          ended.push(args.where.id.in);
          return { count: args.where.id.in.length };
        },
      },
      liveTalkParticipant: {
        updateMany: async () => ({ count: 0 }),
      },
    };
    const service = new LiveTalkService(prisma as unknown as PrismaService);
    const count = await service.sweepStaleRooms(new Date(), null);
    assert.equal(count, 1);
    assert.deepEqual(ended, [['ghost']]);
  });

  it('leaves a live room alone when LiveKit still has people', async () => {
    const prisma = {
      liveTalkRoom: {
        findMany: async () => [
          {
            id: 'live',
            livekitRoomName: 'lt_live',
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            participants: [{ id: 'p1' }],
          },
        ],
        updateMany: async () => {
          throw new Error('should not end');
        },
      },
    };
    const service = new LiveTalkService(prisma as unknown as PrismaService);
    const count = await service.sweepStaleRooms(
      new Date(),
      new Map([['lt_live', 1]]),
    );
    assert.equal(count, 0);
  });
});

describe('LiveTalkService.joinRoom', () => {
  it('blocks Seed speakers in A1 rooms', async () => {
    const prisma = {
      liveTalkRoom: {
        findUnique: async () => roomRow(),
      },
      liveTalkParticipant: {
        findFirst: async () => null,
      },
    };
    const service = new LiveTalkService(prisma as unknown as PrismaService);
    await assert.rejects(
      () =>
        service.joinRoom(
          {
            id: 'u2',
            displayName: 'Bee',
            avatarId: null,
            communityAdmin: false,
            placementResult: {
              publicResult: 'Seed',
              questionVersion: 'placement-q-v3',
            },
          },
          'room-1',
          'speaker',
        ),
      (err: unknown) =>
        err instanceof ForbiddenException &&
        (err as ForbiddenException).message === 'level_too_low',
    );
  });

  it('blocks a speaker when the room is at cap', async () => {
    const speakers = Array.from({ length: 10 }, (_, i) => ({
      id: `p-${i}`,
      userId: `u-${i}`,
      role: i === 0 ? 'host' : 'speaker',
      user: { id: `u-${i}`, displayName: `P${i}`, avatarId: null },
    }));
    const prisma = {
      liveTalkRoom: {
        findUnique: async () =>
          roomRow({
            participants: speakers,
          }),
      },
      liveTalkParticipant: {
        findFirst: async () => null,
      },
    };
    const service = new LiveTalkService(prisma as unknown as PrismaService);
    await assert.rejects(
      () =>
        service.joinRoom(
          {
            id: 'u-new',
            displayName: 'New',
            avatarId: null,
            communityAdmin: false,
            placementResult: {
              publicResult: 'A1',
              questionVersion: 'placement-q-v3',
            },
          },
          'room-1',
          'speaker',
        ),
      (err: unknown) =>
        err instanceof ForbiddenException &&
        (err as ForbiddenException).message === 'speaker_full',
    );
  });

  it('blocks a 51st listener', async () => {
    const listeners = Array.from({ length: 50 }, (_, i) => ({
      id: `l-${i}`,
      userId: `l-${i}`,
      role: 'listener',
      user: { id: `l-${i}`, displayName: `L${i}`, avatarId: null },
    }));
    const prisma = {
      liveTalkRoom: {
        findUnique: async () =>
          roomRow({
            participants: [...roomRow().participants, ...listeners],
          }),
      },
      liveTalkParticipant: {
        findFirst: async () => null,
      },
    };
    const service = new LiveTalkService(prisma as unknown as PrismaService);
    await assert.rejects(
      () =>
        service.joinRoom(
          {
            id: 'u-new',
            displayName: 'New',
            avatarId: null,
            communityAdmin: false,
          },
          'room-1',
          'listener',
        ),
      (err: unknown) =>
        err instanceof ForbiddenException &&
        (err as ForbiddenException).message === 'listener_full',
    );
  });
});

describe('LiveTalkService.submitRating', () => {
  function ratingPrisma(overrides: Record<string, unknown> = {}) {
    const created: Record<string, unknown>[] = [];
    return {
      created,
      prisma: {
        liveTalkRoom: {
          findUnique: async () => ({ id: 'room-1' }),
        },
        liveTalkRating: {
          findUnique: async () => null,
          findFirst: async () => null,
          create: async (args: { data: Record<string, unknown> }) => {
            created.push(args.data);
            return { id: 'rate-1', ...args.data };
          },
        },
        liveTalkParticipant: {
          findMany: async () => [
            { joinedAt: new Date(Date.now() - 4 * 60 * 1000) },
          ],
        },
        user: {
          findUnique: async () => ({ timezone: 'Asia/Bangkok' }),
        },
        ...overrides,
      },
    };
  }

  it('stores a downvote with feedback', async () => {
    const { created, prisma } = ratingPrisma();
    const service = new LiveTalkService(prisma as unknown as PrismaService);
    const result = await service.submitRating(
      {
        id: 'u2',
        displayName: 'Bee',
        avatarId: null,
        communityAdmin: false,
      },
      'room-1',
      { rating: 'down', feedback: 'too quiet' },
    );
    assert.equal(result.ok, true);
    assert.equal(created[0]?.rating, 'down');
    assert.equal(created[0]?.feedback, 'too quiet');
  });

  it('rejects a second rating the same day', async () => {
    const { prisma } = ratingPrisma({
      liveTalkRating: {
        findUnique: async () => null,
        findFirst: async () => ({
          createdAt: new Date(),
        }),
        create: async () => {
          throw new Error('should not create');
        },
      },
    });
    const service = new LiveTalkService(prisma as unknown as PrismaService);
    await assert.rejects(
      () =>
        service.submitRating(
          {
            id: 'u2',
            displayName: 'Bee',
            avatarId: null,
            communityAdmin: false,
          },
          'room-1',
          { rating: 'up' },
        ),
      (err: unknown) =>
        err instanceof BadRequestException &&
        String((err as BadRequestException).message).includes(
          'already_rated_today',
        ),
    );
  });
});

const bee = {
  id: 'p-bee',
  userId: 'u2',
  role: 'speaker',
  mutedByHost: false,
  user: { id: 'u2', displayName: 'Bee', avatarId: null },
};

function guestUser() {
  return {
    id: 'u2',
    displayName: 'Bee',
    avatarId: null,
    communityAdmin: false,
    placementResult: { publicResult: 'A1', questionVersion: 'placement-q-v3' },
  };
}

function roomWithBee() {
  const base = roomRow();
  return roomRow({
    participants: [...base.participants, bee],
  });
}

describe('LiveTalkService.kickParticipant', () => {
  it('rejects non-hosts', async () => {
    const service = new LiveTalkService({
      liveTalkRoom: { findUnique: async () => roomWithBee() },
    } as unknown as PrismaService);
    await assert.rejects(
      () => service.kickParticipant(guestUser(), 'room-1', 'host-1'),
      (err: unknown) =>
        err instanceof ForbiddenException &&
        (err as ForbiddenException).message === 'host_only',
    );
  });

  it('rejects kicking yourself', async () => {
    const service = new LiveTalkService({
      liveTalkRoom: { findUnique: async () => roomWithBee() },
    } as unknown as PrismaService);
    await assert.rejects(
      () => service.kickParticipant(adminUser(), 'room-1', 'host-1'),
      (err: unknown) =>
        err instanceof ForbiddenException &&
        (err as ForbiddenException).message === 'cannot_moderate_self',
    );
  });

  it('marks the speaker kicked and drops them from the room', async () => {
    const participants = [...roomRow().participants, { ...bee }];
    const updates: unknown[] = [];
    const prisma = {
      liveTalkRoom: {
        findUnique: async () => roomRow({ participants }),
      },
      liveTalkParticipant: {
        updateMany: async (args: { data: Record<string, unknown> }) => {
          updates.push(args.data);
          const idx = participants.findIndex((p) => p.userId === 'u2');
          if (idx >= 0) participants.splice(idx, 1);
          return { count: 1 };
        },
      },
    };
    const service = new LiveTalkService(prisma as unknown as PrismaService);
    const result = await service.kickParticipant(adminUser(), 'room-1', 'u2');
    assert.equal(result.ok, true);
    assert.equal(updates.length, 1);
    assert.ok((updates[0] as { kickedAt?: Date }).kickedAt instanceof Date);
    assert.equal(result.room.speakerCount, 1);
  });

  it('blocks a kicked user from rejoining', async () => {
    const service = new LiveTalkService({
      liveTalkRoom: { findUnique: async () => roomRow() },
      liveTalkParticipant: {
        findFirst: async () => ({ kickedAt: new Date(), mutedByHost: false }),
      },
    } as unknown as PrismaService);
    await assert.rejects(
      () => service.joinRoom(guestUser(), 'room-1', 'listener'),
      (err: unknown) =>
        err instanceof ForbiddenException &&
        (err as ForbiddenException).message === 'kicked',
    );
  });
});

describe('LiveTalkService.muteParticipant', () => {
  it('rejects non-hosts', async () => {
    const service = new LiveTalkService({
      liveTalkRoom: { findUnique: async () => roomWithBee() },
    } as unknown as PrismaService);
    await assert.rejects(
      () => service.muteParticipant(guestUser(), 'room-1', 'host-1', true),
      (err: unknown) =>
        err instanceof ForbiddenException &&
        (err as ForbiddenException).message === 'host_only',
    );
  });

  it('sets mutedByHost on the speaker', async () => {
    const participants = [...roomRow().participants, { ...bee }];
    const prisma = {
      liveTalkRoom: {
        findUnique: async () => roomRow({ participants }),
      },
      liveTalkParticipant: {
        updateMany: async (args: { data: { mutedByHost?: boolean } }) => {
          const target = participants.find((p) => p.userId === 'u2');
          if (target && args.data.mutedByHost !== undefined) {
            target.mutedByHost = args.data.mutedByHost;
          }
          return { count: 1 };
        },
      },
    };
    const service = new LiveTalkService(prisma as unknown as PrismaService);
    const result = await service.muteParticipant(
      adminUser(),
      'room-1',
      'u2',
      true,
    );
    assert.equal(result.ok, true);
    assert.equal(
      result.room.speakers.find((p) => p.userId === 'u2')?.mutedByHost,
      true,
    );
  });
});

describe('LiveTalkService.demoteQuietSpeakers', () => {
  it('moves a speaker whose mic has been off for 7 minutes 30 seconds', async () => {
    const idleSince = new Date(Date.now() - 8 * 60 * 1000);
    let role = 'speaker';
    const prisma = {
      liveTalkRoom: {
        findMany: async () => [
          {
            id: 'room-1',
            livekitRoomName: 'lt_abc',
            waitingUntil: null,
            participants: [
              {
                id: 'p2',
                userId: 'u2',
                role: 'speaker',
                mutedByHost: false,
                micIdleSince: idleSince,
              },
            ],
          },
        ],
      },
      liveTalkParticipant: {
        updateMany: async (args: { data: { role?: string } }) => {
          if (args.data.role === 'listener') role = 'listener';
          return { count: 1 };
        },
      },
    };
    const service = new LiveTalkService(prisma as unknown as PrismaService);
    const moved = await service.demoteQuietSpeakers(new Date(), async () => ({
      present: new Set(['u2']),
      micOn: new Set<string>(),
    }));
    assert.equal(moved, 1);
    assert.equal(role, 'listener');
  });

  it('leaves a speaker alone when LiveKit shows the mic on', async () => {
    let writes = 0;
    const prisma = {
      liveTalkRoom: {
        findMany: async () => [
          {
            id: 'room-1',
            livekitRoomName: 'lt_abc',
            waitingUntil: null,
            participants: [
              {
                id: 'p2',
                userId: 'u2',
                role: 'speaker',
                mutedByHost: false,
                micIdleSince: new Date(Date.now() - 8 * 60 * 1000),
              },
            ],
          },
        ],
      },
      liveTalkParticipant: {
        updateMany: async (args: { data: { role?: string; micIdleSince?: Date | null } }) => {
          writes += 1;
          assert.equal(args.data.role, undefined);
          assert.equal(args.data.micIdleSince, null);
          return { count: 1 };
        },
      },
    };
    const service = new LiveTalkService(prisma as unknown as PrismaService);
    const moved = await service.demoteQuietSpeakers(new Date(), async () => ({
      present: new Set(['u2']),
      micOn: new Set(['u2']),
    }));
    assert.equal(moved, 0);
    assert.equal(writes, 1);
  });
});

