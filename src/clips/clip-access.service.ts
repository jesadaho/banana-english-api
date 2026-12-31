import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { clipPlaysForThisApp } from '../common/request-app';
import { EconomyService } from '../economy/economy.service';
import { FirebaseAdminService } from '../firebase/firebase-admin.service';
import { PrismaService } from '../prisma/prisma.service';
import { effectiveSubscriptionTier } from '../subscriptions/subscription.constants';
import {
  CLIP_FREE_PLAYS,
  CLIP_FREE_UNLOCKS,
  CLIP_MODE_COST,
  CLIP_MODES,
  CLIP_ROUND_KINDS,
  CLIP_UNLOCK_COST,
  type ClipMode,
  type ClipModeDecision,
  type ClipAccessKind,
  clipStartIdx,
  decideClipAccess,
  decideClipMode,
  finishedKind,
  lockEnabledFrom,
  parseClipMode,
  wordAccessAllowed,
} from './clip-access.rules';

export type ClipAccessView = {
  /** unlocked → practise; locked → show the unlock card; insufficient → "not enough bananas" sheet. */
  status: 'unlocked' | 'locked' | 'insufficient';
  kind: ClipAccessKind | null;
  /** Send back as `unlock` with word-meaning requests (null when not needed). */
  token: string | null;
  cost: number;
  bananaBalance: number;
  freeLeft: number;
};

export type ClipModeOffer = {
  mode: ClipMode;
  /** 0 = opens without bananas. */
  cost: number;
  /** Paid today and still open. */
  resume: boolean;
  /** Line it opens at (0 = the start), and where that is in the clip. */
  startIdx: number;
  startMs: number;
  total: number;
};

export type ClipModesView = {
  /** Lock off or Pro Max: no prices at all. */
  open: boolean;
  /** One of the free clips, already used or about to be. */
  freeClip: boolean;
  /** Free clips left after this one. */
  freeLeft: number;
  /** Plays left on the free plan; null when there is no limit (or an older app). */
  playsLeft: number | null;
  /** No plays left: every mode not already paid for needs Pro. */
  proRequired: boolean;
  modes: ClipModeOffer[];
};

export type ClipModeStart = {
  /** pro_required only goes to apps with clip plays. */
  status: 'unlocked' | 'locked' | 'insufficient' | 'pro_required';
  kind: string | null;
  token: string | null;
  cost: number;
  charged: number;
  bananaBalance: number;
  startIdx: number;
};

/** Clips practice lock (RC `clips_lock_enabled`): 3 free clips, then 2 🍌 per clip session; Pro Max never locked. */
@Injectable()
export class ClipAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly economy: EconomyService,
    @Optional() private readonly firebase?: FirebaseAdminService,
  ) {}

  private async lockEnabled(): Promise<boolean> {
    return lockEnabledFrom(await this.firebase?.getRemoteConfigStrings());
  }

  /** [spend] false = check only (entering a practice tab / tapping a word); true = pay 2 🍌. */
  async unlock(
    userId: string,
    clipId: string,
    opts: { spend?: boolean; token?: string | null },
  ): Promise<ClipAccessView> {
    const clip = await this.prisma.clip.findUnique({
      where: { id: clipId },
      select: { status: true },
    });
    if (!clip || clip.status !== 'published') throw new NotFoundException('clip_not_found');

    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const [existing, freeUsed] = await Promise.all([
      this.prisma.clipUnlock.findMany({
        where: { userId, clipId },
        select: { id: true, kind: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.clipUnlock.count({ where: { userId, kind: 'free' } }),
    ]);
    const decision = decideClipAccess({
      lockEnabled: await this.lockEnabled(),
      proMax: effectiveSubscriptionTier(user) === 'PRO_MAX',
      existing,
      token: opts.token,
      freeUsed,
      balance: user.bananaBalance,
      spend: !!opts.spend,
    });
    const freeLeft = Math.max(0, CLIP_FREE_UNLOCKS - freeUsed);
    const view = (
      status: ClipAccessView['status'],
      kind: ClipAccessKind | null,
      token: string | null,
      balance = user.bananaBalance,
      left = freeLeft,
    ): ClipAccessView => ({
      status,
      kind,
      token,
      cost: CLIP_UNLOCK_COST,
      bananaBalance: balance,
      freeLeft: left,
    });

    switch (decision.status) {
      case 'unlocked':
        return view('unlocked', decision.kind, decision.reuseUnlockId ?? null);
      case 'locked':
        return view('locked', null, null);
      case 'insufficient':
        return view('insufficient', null, null);
      case 'create_free': {
        const row = await this.prisma.clipUnlock.create({
          data: { userId, clipId, kind: 'free' },
        });
        return view('unlocked', 'free', row.id, user.bananaBalance, freeLeft - 1);
      }
      case 'spend': {
        const row = await this.prisma.clipUnlock.create({
          data: { userId, clipId, kind: 'banana' },
        });
        try {
          const after = await this.economy.spendBananas(
            userId,
            CLIP_UNLOCK_COST,
            `clip_unlock:${row.id}`,
            'clip_unlock',
          );
          return view('unlocked', 'banana', row.id, after.bananaBalance);
        } catch (err) {
          await this.prisma.clipUnlock.delete({ where: { id: row.id } }).catch(() => undefined);
          const fresh = await this.prisma.user.findUnique({
            where: { id: userId },
            select: { bananaBalance: true },
          });
          if ((fresh?.bananaBalance ?? 0) < CLIP_UNLOCK_COST) {
            return view('insufficient', null, null, fresh?.bananaBalance ?? 0);
          }
          throw err;
        }
      }
    }
  }

  private async modeState(userId: string, clipId: string) {
    const clip = await this.prisma.clip.findUnique({
      where: { id: clipId },
      select: { status: true, _count: { select: { sentences: true } } },
    });
    if (!clip || clip.status !== 'published') throw new NotFoundException('clip_not_found');
    const newPlays = clipPlaysForThisApp();
    const [user, existing, freeUsed, lockEnabled, progress, playsUsed] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({ where: { id: userId } }),
      this.prisma.clipUnlock.findMany({
        where: { userId, clipId },
        select: { id: true, kind: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.clipUnlock.count({ where: { userId, kind: 'free' } }),
      this.lockEnabled(),
      this.prisma.clipProgress.findMany({
        where: { userId, clipId },
        select: { mode: true, lastIdx: true, completedAt: true },
      }),
      newPlays
        ? this.prisma.clipUnlock.count({ where: { userId, kind: { in: CLIP_ROUND_KINDS } } })
        : Promise.resolve(0),
    ]);
    const tier = effectiveSubscriptionTier(user);
    const plays = newPlays ? { freePlan: tier === 'FREE', used: playsUsed } : undefined;
    const total = clip._count.sentences;
    return {
      user,
      freeUsed,
      plays,
      lockEnabled,
      total,
      startIdx: (mode: ClipMode, d: ClipModeDecision) =>
        clipStartIdx({
          progress: progress.find((p) => p.mode === mode),
          inRound: d.status === 'open' && d.kind === 'round',
          total,
        }),
      decide: (mode: ClipMode) =>
        decideClipMode({
          lockEnabled,
          proMax: tier === 'PRO_MAX',
          existing,
          freeUsed,
          mode,
          plays,
        }),
    };
  }

  /** Prices for the mode sheet. Reading them uses nothing up. */
  async modes(userId: string, clipId: string): Promise<ClipModesView> {
    const { freeUsed, plays, lockEnabled, decide, startIdx, total } = await this.modeState(userId, clipId);
    const all = CLIP_MODES.map((mode) => {
      const d = decide(mode);
      return { mode, d, startIdx: startIdx(mode, d) };
    });
    const lines = await this.prisma.clipSentence.findMany({
      where: { clipId, idx: { in: all.map((m) => m.startIdx).filter((i) => i > 0) } },
      select: { idx: true, startMs: true },
    });
    const first = all[0]!.d;
    const newFree = first.status === 'create_free';
    const playsLeft =
      lockEnabled && plays?.freePlan ? Math.max(0, CLIP_FREE_PLAYS - plays.used) : null;
    return {
      open: first.status === 'open' && (first.kind === 'off' || first.kind === 'pro_max'),
      freeClip: newFree || (first.status === 'open' && first.kind === 'free'),
      freeLeft: plays ? 0 : Math.max(0, CLIP_FREE_UNLOCKS - freeUsed - (newFree ? 1 : 0)),
      playsLeft,
      proRequired: playsLeft === 0,
      modes: all.map(({ mode, d, startIdx: at }) => ({
        mode,
        cost: d.status === 'price' || d.status === 'pro_required' ? CLIP_MODE_COST[mode] : 0,
        resume: d.status === 'open' && (d.kind === 'round' || d.kind === 'banana'),
        startIdx: at,
        startMs: at > 0 ? (lines.find((l) => l.idx === at)?.startMs ?? 0) : 0,
        total,
      })),
    };
  }

  /**
   * Opens a mode, paying for a new round if it needs one. Never takes more
   * than [maxCost], the price the learner saw: then the answer is `locked`
   * with today's price.
   */
  async startMode(
    userId: string,
    clipId: string,
    rawMode: unknown,
    maxCost: number,
  ): Promise<ClipModeStart> {
    const mode = parseClipMode(rawMode);
    if (!mode) throw new BadRequestException('mode_invalid');
    const { user, decide, startIdx } = await this.modeState(userId, clipId);
    const decision = decide(mode);
    const cost = decision.status === 'price' ? CLIP_MODE_COST[mode] : 0;
    const view = (
      status: ClipModeStart['status'],
      kind: string | null = null,
      token: string | null = null,
      bananaBalance = user.bananaBalance,
      charged = 0,
    ): ClipModeStart => ({
      status,
      kind,
      token,
      cost,
      charged,
      bananaBalance,
      startIdx: startIdx(mode, decision),
    });

    if (decision.status === 'open') return view('unlocked', decision.kind, decision.unlockId ?? null);
    if (decision.status === 'create_free') {
      const row = await this.prisma.clipUnlock.create({ data: { userId, clipId, kind: 'free' } });
      return view('unlocked', 'free', row.id);
    }
    if (decision.status === 'pro_required') return view('pro_required');
    if (cost > maxCost) return view('locked');
    if (user.bananaBalance < cost) return view('insufficient');

    const row = await this.prisma.clipUnlock.create({ data: { userId, clipId, kind: mode } });
    try {
      const after = await this.economy.spendBananas(
        userId,
        cost,
        `clip_unlock:${row.id}`,
        'clip_unlock',
      );
      // Finished before: this round keeps its own place in the clip.
      await this.prisma.clipProgress
        .updateMany({
          where: { userId, clipId, mode, completedAt: { not: null } },
          data: { lastIdx: -1 },
        })
        .catch(() => undefined);
      return view('unlocked', 'round', row.id, after.bananaBalance, cost);
    } catch (err) {
      await this.prisma.clipUnlock.delete({ where: { id: row.id } }).catch(() => undefined);
      const fresh = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { bananaBalance: true },
      });
      if ((fresh?.bananaBalance ?? 0) < cost) {
        return view('insufficient', null, null, fresh?.bananaBalance ?? 0);
      }
      throw err;
    }
  }

  /** The mode was played to the end: the next time is a new round. */
  async finishRound(userId: string, clipId: string, rawMode: unknown): Promise<void> {
    const mode = parseClipMode(rawMode);
    if (!mode) return;
    await this.prisma.clipUnlock.updateMany({
      where: { userId, clipId, kind: mode },
      data: { kind: finishedKind(mode) },
    });
  }

  /** Throws 403 `clip_locked` when the lock is on and [token] doesn't unlock [clipId]. */
  async assertWordAccess(userId: string, clipId: string, token?: string | null): Promise<void> {
    const lockEnabled = await this.lockEnabled();
    if (!lockEnabled) return;
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { subscriptionTier: true, subscriptionExpiresAt: true },
    });
    const existing = await this.prisma.clipUnlock.findMany({
      where: { userId, clipId },
      select: { id: true, kind: true, createdAt: true },
    });
    const ok = wordAccessAllowed({
      lockEnabled,
      proMax: effectiveSubscriptionTier(user) === 'PRO_MAX',
      existing,
      token,
    });
    if (!ok) throw new ForbiddenException('clip_locked');
  }
}
