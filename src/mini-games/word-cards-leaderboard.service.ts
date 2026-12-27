import { BadRequestException, Injectable } from '@nestjs/common';
import { User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  leaderboardTier,
  type EndlessLeaderboardEntry,
} from './emoji-speak-endless-leaderboard.service';

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** ISO week in Bangkok time, e.g. `2026-W44`. Weeks start Monday 00:00. */
export function wordCardsWeekKey(now: Date = new Date()): string {
  const local = new Date(now.getTime() + BANGKOK_OFFSET_MS);
  const day = local.getUTCDay() || 7; // Mon=1 … Sun=7
  const thursday = new Date(
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 4 - day),
  );
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((thursday.getTime() - yearStart) / DAY_MS + 1) / 7);
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/** Thai countdown to next Monday 00:00 Bangkok, e.g. `3 วัน 5 ชม.` */
export function wordCardsResetsIn(now: Date = new Date()): string {
  const local = new Date(now.getTime() + BANGKOK_OFFSET_MS);
  const day = local.getUTCDay() || 7;
  const nextMonday = Date.UTC(
    local.getUTCFullYear(),
    local.getUTCMonth(),
    local.getUTCDate() + (8 - day),
  );
  const ms = nextMonday - local.getTime();
  const days = Math.floor(ms / DAY_MS);
  const hours = Math.floor((ms % DAY_MS) / (60 * 60 * 1000));
  if (days > 0) return `${days} วัน ${hours} ชม.`;
  const minutes = Math.max(1, Math.floor((ms % (60 * 60 * 1000)) / 60000));
  return hours > 0 ? `${hours} ชม. ${minutes} นาที` : `${minutes} นาที`;
}

/**
 * All-time Word Cards Endless board (same switch as Emoji Speak).
 * Uses fixed weekKey "all" so we can go back to weekly without a schema change.
 */
@Injectable()
export class WordCardsLeaderboardService {
  static readonly ALL_TIME_KEY = 'all';
  static readonly TOP_SIZE = 10;

  constructor(private readonly prisma: PrismaService) {}

  async submitScore(
    user: User,
    score: number,
    avatarId?: string | null,
  ): Promise<{ weekKey: string; bestScore: number; improved: boolean; rank: number }> {
    if (!Number.isFinite(score) || score < 0 || score > 100000) {
      throw new BadRequestException('Invalid score');
    }
    const rounded = Math.floor(score);
    const weekKey = WordCardsLeaderboardService.ALL_TIME_KEY;
    const displayName = user.displayName?.trim() || null;
    const avatar = avatarId?.trim() || null;

    const [existing, priorBest] = await Promise.all([
      this.prisma.wordCardsEndlessScore.findUnique({
        where: { userId_weekKey: { userId: user.id, weekKey } },
      }),
      this.prisma.wordCardsEndlessScore.aggregate({
        where: { userId: user.id, weekKey: { not: weekKey } },
        _max: { bestScore: true },
      }),
    ]);
    const floor = Math.max(rounded, priorBest._max.bestScore ?? 0);
    const improved = !existing || floor > existing.bestScore;
    const saved = existing
      ? await this.prisma.wordCardsEndlessScore.update({
          where: { id: existing.id },
          data: {
            ...(improved ? { bestScore: floor } : {}),
            displayName: displayName ?? existing.displayName,
            avatarId: avatar ?? existing.avatarId,
          },
        })
      : await this.prisma.wordCardsEndlessScore.create({
          data: {
            userId: user.id,
            weekKey,
            bestScore: floor,
            displayName,
            avatarId: avatar,
          },
        });
    return {
      weekKey,
      bestScore: saved.bestScore,
      improved,
      rank: await this.rankOf(user.id),
    };
  }

  async weeklyBoard(user: User): Promise<{
    weekKey: string;
    resetsIn: string;
    top: EndlessLeaderboardEntry[];
    me: EndlessLeaderboardEntry | null;
  }> {
    const weekKey = WordCardsLeaderboardService.ALL_TIME_KEY;
    const rows = await this.prisma.wordCardsEndlessScore.findMany({
      orderBy: [{ bestScore: 'desc' }, { updatedAt: 'asc' }],
      include: {
        user: {
          select: {
            displayName: true,
            subscriptionTier: true,
            subscriptionExpiresAt: true,
          },
        },
      },
    });
    const seen = new Set<string>();
    const top: EndlessLeaderboardEntry[] = [];
    let mine: (typeof rows)[number] | undefined;
    for (const row of rows) {
      if (row.userId === user.id && !mine) mine = row;
      if (seen.has(row.userId)) continue;
      seen.add(row.userId);
      if (top.length < WordCardsLeaderboardService.TOP_SIZE) {
        top.push({
          rank: top.length + 1,
          name: row.user.displayName?.trim() || row.displayName?.trim() || 'Player',
          score: row.bestScore,
          avatarId: row.avatarId,
          subscriptionTier: leaderboardTier(row.user),
          isYou: row.userId === user.id,
        });
      }
    }

    const me: EndlessLeaderboardEntry | null = mine
      ? {
          rank: await this.rankOf(user.id),
          name: user.displayName?.trim() || mine.displayName?.trim() || 'You',
          score: mine.bestScore,
          avatarId: mine.avatarId,
          subscriptionTier: leaderboardTier(user),
          isYou: true,
        }
      : null;

    return { weekKey, resetsIn: '', top, me };
  }

  /** Best score per user; ties go to whoever reached it earlier. */
  private async rankOf(userId: string): Promise<number> {
    const rows = await this.prisma.wordCardsEndlessScore.findMany({
      select: { userId: true },
      orderBy: [{ bestScore: 'desc' }, { updatedAt: 'asc' }],
    });
    const seen = new Set<string>();
    let rank = 0;
    for (const row of rows) {
      if (seen.has(row.userId)) continue;
      seen.add(row.userId);
      rank += 1;
      if (row.userId === userId) return rank;
    }
    return rank + 1;
  }
}
