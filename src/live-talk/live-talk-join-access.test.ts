import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ForbiddenException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { liveTalkJoinRequiresPro } from './live-talk-join-access';
import { LiveTalkService } from './live-talk.service';

const now = new Date('2026-12-29T05:00:00.000Z');

describe('Live Talk Pro access', () => {
  it('requires an active Pro or Pro Max subscription', () => {
    assert.equal(liveTalkJoinRequiresPro({ subscriptionTier: 'FREE' }, now), true);
    assert.equal(liveTalkJoinRequiresPro({ subscriptionTier: 'PRO', subscriptionExpiresAt: new Date('2026-12-30') }, now), false);
    assert.equal(liveTalkJoinRequiresPro({ subscriptionTier: 'PRO_MAX', subscriptionExpiresAt: new Date('2026-12-30') }, now), false);
    assert.equal(liveTalkJoinRequiresPro({ subscriptionTier: 'PRO', subscriptionExpiresAt: new Date('2026-12-28') }, now), true);
  });

  it('denies room entry and token refresh before allocating a participant', async () => {
    const service = new LiveTalkService({} as PrismaService);
    const freeUser = {
      id: 'free-user', displayName: 'Free', avatarId: null,
      communityAdmin: false, subscriptionTier: 'FREE',
    };
    for (const role of ['listener', 'speaker'] as const) {
      await assert.rejects(
        () => service.joinRoom(freeUser, 'room-1', role),
        (error: unknown) => error instanceof ForbiddenException &&
          error.message === 'live_talk_pro_required',
      );
    }
    await assert.rejects(
      () => service.changeRole(freeUser, 'room-1', 'listener'),
      (error: unknown) => error instanceof ForbiddenException &&
        error.message === 'live_talk_pro_required',
    );
    await assert.rejects(
      () => service.createRoom(freeUser, { title: 'A free room' }),
      (error: unknown) => error instanceof ForbiddenException &&
        error.message === 'live_talk_pro_required',
    );
  });
});
