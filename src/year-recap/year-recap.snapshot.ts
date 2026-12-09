import { Prisma, PrismaClient } from '@prisma/client';
import { PLACEMENT_RANK_MIN_TESTERS, placementRankScoreFromResult } from '../users/placement-rank';
import {
  cohortStandings, selectYearAchievement, YEAR_RECAP_YEAR,
  type Competition, type PrimaryMetric, type Standing, type YearRecapInput,
} from './year-recap.rules';

const start = new Date('2026-01-01T00:00:00+07:00');
const end = new Date('2027-01-01T00:00:00+07:00');

export type CompetitionBoard = {
  id: string;
  name: string;
  kind: Competition['kind'];
  closedAt: string;
  scores: { userId: string; score: number }[];
};

type ActivityRow = {
  userId: string;
  days: number;
  liveTalkDays: number;
  liveTalkRooms: number;
  shadowingDays: number;
  shadowingLines: number;
  dictationDays: number;
  dictationLines: number;
};

function competitionStandings(boards: readonly CompetitionBoard[], cutoff: Date) {
  const result = new Map<string, Competition[]>();
  for (const board of boards) {
    const closed = new Date(board.closedAt);
    if (!Number.isFinite(closed.getTime())) throw new Error('Invalid competition close date');
    if (closed < start || closed >= cutoff) continue;
    const scores = new Map<string, number>();
    for (const { userId, score } of board.scores) {
      if (!userId || !Number.isFinite(score)) throw new Error('Invalid competition score');
      scores.set(userId, Math.max(scores.get(userId) ?? -Infinity, score));
    }
    for (const [userId, standing] of cohortStandings(scores)) {
      const items = result.get(userId) ?? [];
      items.push({ ...standing, id: board.id, name: board.name, kind: board.kind });
      result.set(userId, items);
    }
  }
  return result;
}

function testResult(value: Prisma.JsonValue | null) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (value.resultStatus !== 'completed') return null;
  const cefr = typeof value.baseLevel === 'string' && /^(A1|A2|B1|B2|C1|C2)$/.test(value.baseLevel)
    ? value.baseLevel
    : null;
  const version = ['questionVersion', 'rubricVersion', 'routingVersion', 'mappingVersion', 'modelVersion', 'promptVersion']
    .map(key => value[key]);
  return {
    cefr,
    cohort: version.every(part => typeof part === 'string' && part.length > 0)
      ? JSON.stringify(version)
      : null,
    score: placementRankScoreFromResult(value),
  };
}

async function finalizedBoards(tx: Prisma.TransactionClient, cutoff: Date): Promise<CompetitionBoard[]> {
  const [tables] = await tx.$queryRaw<{ events: boolean }[]>`
    SELECT to_regclass('"Event"') IS NOT NULL
      AND to_regclass('"EventResult"') IS NOT NULL AS events
  `;
  const boards: CompetitionBoard[] = [];
  if (tables?.events) {
    const rows = await tx.$queryRaw<{
      id: string; name: string; endedAt: Date; userId: string; score: number;
    }[]>`
      SELECT e.id, e.name, e."endsAt" AS "endedAt", r."userId", r.score
      FROM "Event" e
      JOIN "EventResult" r ON r."eventId" = e.id
      WHERE e."endsAt" >= ${start} AND e."endsAt" < ${cutoff}
        AND e."snapshotAt" < ${cutoff}
    `;
    const byId = new Map<string, CompetitionBoard>();
    for (const row of rows) {
      const board = byId.get(row.id) ?? {
        id: row.id, name: row.name, kind: 'event', closedAt: row.endedAt.toISOString(), scores: [],
      };
      board.scores.push({ userId: row.userId, score: row.score });
      byId.set(row.id, board);
    }
    boards.push(...byId.values());
  }

  // Both Endless boards store an all-time best. Only year-created users are
  // comparable as a 2026 cohort because older scores lack a dated attempt log.
  const rows = await tx.$queryRaw<{
    game: string; userId: string; score: number;
  }[]>`
    SELECT 'Word Cards Endless' AS game, s."userId", s."bestScore" AS score
    FROM "WordCardsEndlessScore" s JOIN "User" u ON u.id = s."userId"
    WHERE s."weekKey" = 'all' AND u."createdAt" >= ${start} AND s."updatedAt" < ${cutoff}
    UNION ALL
    SELECT 'Emoji Speak Endless' AS game, s."userId", s."bestScore" AS score
    FROM "EmojiSpeakEndlessWeeklyScore" s JOIN "User" u ON u.id = s."userId"
    WHERE s."weekKey" = 'all' AND u."createdAt" >= ${start} AND s."updatedAt" < ${cutoff}
  `;
  const byGame = new Map<string, CompetitionBoard>();
  for (const row of rows) {
    const board = byGame.get(row.game) ?? {
      id: row.game, name: row.game, kind: 'minigame',
      closedAt: new Date(cutoff.getTime() - 1).toISOString(), scores: [],
    };
    board.scores.push({ userId: row.userId, score: row.score });
    byGame.set(row.game, board);
  }
  return [...boards, ...byGame.values()];
}

async function activityRows(tx: Prisma.TransactionClient, cutoff: Date) {
  return tx.$queryRaw<ActivityRow[]>`
    WITH completed_clips AS (
      SELECT "userId", "clipId", mode, ("completedAt" + interval '7 hours')::date AS day
      FROM "ClipSession"
      WHERE mode IN ('shadowing', 'dictation')
        AND "completedAt" >= ${start} AND "completedAt" < ${cutoff}
    ), attendance AS (
      SELECT p."userId", p."roomId", (p."joinedAt" + interval '7 hours')::date AS day
      FROM "LiveTalkParticipant" p
      JOIN "LiveTalkRoom" r ON r.id = p."roomId"
      WHERE p."joinedAt" >= ${start} AND p."joinedAt" < ${cutoff}
        AND r."endedAt" < ${cutoff} AND p."leftAt" > p."joinedAt"
        AND (r."waitingUntil" IS NULL OR p."leftAt" > r."waitingUntil")
    ), practice_days AS (
      SELECT "userId", ("completedAt" + interval '7 hours')::date AS day
      FROM "UserSession" WHERE "completedAt" >= ${start} AND "completedAt" < ${cutoff}
      UNION
      SELECT "userId", ("createdAt" + interval '7 hours')::date AS day
      FROM "MiniGameScoreAttempt" WHERE "createdAt" >= ${start} AND "createdAt" < ${cutoff}
      UNION SELECT "userId", day FROM completed_clips
      UNION SELECT "userId", day FROM attendance
    ), days AS (
      SELECT "userId", count(*)::int AS days FROM practice_days GROUP BY "userId"
    ), live_talk AS (
      SELECT "userId", count(DISTINCT day)::int AS days, count(DISTINCT "roomId")::int AS rooms
      FROM attendance GROUP BY "userId"
    ), clip_days AS (
      SELECT "userId", mode, count(DISTINCT day)::int AS days
      FROM completed_clips GROUP BY "userId", mode
    ), clip_lines AS (
      SELECT c."userId", c.mode, sum(p."doneCount")::int AS lines
      FROM (SELECT DISTINCT "userId", "clipId", mode FROM completed_clips) c
      JOIN "ClipProgress" p USING ("userId", "clipId", mode)
      GROUP BY c."userId", c.mode
    )
    SELECT d."userId", d.days,
      coalesce(l.days, 0) AS "liveTalkDays", coalesce(l.rooms, 0) AS "liveTalkRooms",
      coalesce(sd.days, 0) AS "shadowingDays", coalesce(sl.lines, 0) AS "shadowingLines",
      coalesce(dd.days, 0) AS "dictationDays", coalesce(dl.lines, 0) AS "dictationLines"
    FROM days d
    LEFT JOIN live_talk l USING ("userId")
    LEFT JOIN clip_days sd ON sd."userId" = d."userId" AND sd.mode = 'shadowing'
    LEFT JOIN clip_lines sl ON sl."userId" = d."userId" AND sl.mode = 'shadowing'
    LEFT JOIN clip_days dd ON dd."userId" = d."userId" AND dd.mode = 'dictation'
    LEFT JOIN clip_lines dl ON dl."userId" = d."userId" AND dl.mode = 'dictation'
  `;
}

export async function buildYearRecap(
  prisma: PrismaClient,
  boards: readonly CompetitionBoard[],
  publish: boolean,
) {
  return prisma.$transaction(async tx => {
    const [clock] = await tx.$queryRaw<{ now: Date }[]>`SELECT transaction_timestamp() AS now`;
    const cutoff = clock!.now;
    if (cutoff < start || cutoff >= end) throw new Error('Live counters require a snapshot within 2026 Bangkok time');
    if (publish) {
      const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(2026) AS locked
      `;
      if (!lock?.locked) {
        return { cutoffAt: cutoff.toISOString(), published: false, users: 0, counts: {}, skipped: 'busy' as const };
      }
      await tx.yearRecapSnapshot.deleteMany({ where: { year: YEAR_RECAP_YEAR } });
    }
    const activity = new Map((await activityRows(tx, cutoff)).map(row => [row.userId, row]));
    const users = await tx.user.findMany({
      select: {
        id: true, avatarId: true, displayName: true, createdAt: true,
        longestStreakDays: true, streakDays: true, spokenCount: true, placementResult: true,
      },
    });
    const boardMap = new Map((await finalizedBoards(tx, cutoff)).map(board => [board.id, board]));
    for (const board of boards) boardMap.set(board.id, board);
    const boardsByUser = competitionStandings([...boardMap.values()], cutoff);
    const inputs = new Map<string, YearRecapInput>();
    const testScores = new Map<string, Map<string, number>>();
    const metrics = ['speaking', 'streak', 'practiceDays'] as const;
    const rankingScores = {
      speaking: new Map<string, number>(),
      streak: new Map<string, number>(),
      practiceDays: new Map<string, number>(),
    };
    for (const user of users) {
      const row = activity.get(user.id);
      // Lifetime counters are year-scoped for accounts created in the recap year.
      const inYear = user.createdAt >= start && user.createdAt < cutoff;
      const speaking = inYear ? user.spokenCount : 0;
      const streak = inYear ? Math.max(user.longestStreakDays, user.streakDays) : 0;
      const result = inYear ? testResult(user.placementResult) : null;
      const competitions = boardsByUser.get(user.id);
      if (!row && !speaking && !streak && !result && !competitions?.length) continue;
      const stats = { speaking, streak, practiceDays: row?.days ?? 0 };
      const practice: YearRecapInput['practice'] = row ? {
        liveTalk: { days: row.liveTalkDays, total: row.liveTalkRooms },
        shadowing: { days: row.shadowingDays, total: row.shadowingLines },
        dictation: { days: row.dictationDays, total: row.dictationLines },
      } : {};
      inputs.set(user.id, { stats, rankings: {}, practice, competitions, cefr: result?.cefr });
      if (row || speaking || streak || result) {
        for (const metric of metrics) rankingScores[metric].set(user.id, stats[metric]);
      }
      if (result?.cohort && result.score !== null) {
        const scores = testScores.get(result.cohort) ?? new Map<string, number>();
        scores.set(user.id, result.score);
        testScores.set(result.cohort, scores);
      }
    }

    function assign(metric: PrimaryMetric, standings: ReadonlyMap<string, Standing>) {
      for (const [id, standing] of standings) inputs.get(id)!.rankings[metric] = standing;
    }
    for (const metric of metrics) assign(metric, cohortStandings(rankingScores[metric]));
    for (const scores of testScores.values()) {
      if (scores.size >= PLACEMENT_RANK_MIN_TESTERS) assign('levelTest', cohortStandings(scores));
    }

    const rows: Prisma.YearRecapSnapshotCreateManyInput[] = [];
    const counts: Record<string, number> = {};
    for (const user of users) {
      const input = inputs.get(user.id);
      if (!input) continue;
      const achievement = selectYearAchievement(input);
      if (!achievement) continue;
      counts[achievement.kind] = (counts[achievement.kind] ?? 0) + 1;
      rows.push({
        userId: user.id, year: YEAR_RECAP_YEAR, cutoffAt: cutoff,
        payload: { achievement, stats: input.stats, displayName: user.displayName, avatarId: user.avatarId },
      });
    }
    if (publish) {
      if (rows.length === 0) throw new Error('No eligible 2026 recap rows');
      for (let i = 0; i < rows.length; i += 500) {
        await tx.yearRecapSnapshot.createMany({ data: rows.slice(i, i + 500) });
      }
    }
    return { cutoffAt: cutoff.toISOString(), published: publish, users: rows.length, counts };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 300_000 });
}
