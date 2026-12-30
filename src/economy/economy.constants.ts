export interface MissionRewardTier {
  minScore: number;
  ratingLabel: string;
  xp: number;
  seeds: number;
}

export const MISSION_REWARD_TIERS: MissionRewardTier[] = [
  { minScore: 90, ratingLabel: 'Excellent', xp: 50, seeds: 25 },
  { minScore: 70, ratingLabel: 'Great Job', xp: 40, seeds: 15 },
  { minScore: 50, ratingLabel: 'Keep Going', xp: 30, seeds: 10 },
  { minScore: 0, ratingLabel: "Don't Give Up", xp: 20, seeds: 5 },
];

export const STREAK_MILESTONES: Array<{ days: number; seeds: number }> = [
  { days: 3, seeds: 20 },
  { days: 7, seeds: 50 },
  { days: 14, seeds: 100 },
  { days: 30, seeds: 300 },
];

export const LESSON_BANANA_COST = 1;
export const LESSON_REWARD_XP = 20;
export const LESSON_REWARD_SEEDS = 10;

/** Review of an already-completed lesson — XP once per local day, no Gems. */
export const LESSON_REVIEW_REWARD_XP = 5;
export const LESSON_REVIEW_REWARD_SEEDS = 0;

/** Daily Speak (Speak Today) — once per local day. */
export const DAILY_SPEAK_REWARD_XP = 10;
export const DAILY_SPEAK_REWARD_SEEDS = 1;

/** Free Talk pricing: 1 banana per 5 minutes (5→1, 10→2, 15→3, 20→4). */
export const FREE_TALK_BANANA_PER_FIVE_MINUTES = 1;
export const FREE_TALK_MINUTES_PER_BANANA = 5;
export const FREE_TALK_DURATIONS = [5, 10, 15, 20] as const;
export type FreeTalkDurationMinutes = (typeof FREE_TALK_DURATIONS)[number];

export function normalizeFreeTalkDuration(raw: unknown): FreeTalkDurationMinutes {
  const n = Number(raw);
  return (FREE_TALK_DURATIONS as readonly number[]).includes(n)
    ? (n as FreeTalkDurationMinutes)
    : 5;
}

export function freeTalkBananaCost(durationMinutes: number): number {
  const minutes = normalizeFreeTalkDuration(durationMinutes);
  return Math.max(
    1,
    Math.ceil(minutes / FREE_TALK_MINUTES_PER_BANANA) *
      FREE_TALK_BANANA_PER_FIVE_MINUTES,
  );
}

export const ONBOARDING_BANANA_BONUS = 2;
/** Legacy daily-drop size; still reported to old app builds as `dailyDrop` when no user context. */
export const DAILY_BANANA_DROP = 5;
/** Timed free refill: +1 free banana per interval until the free pool reaches the cap. */
export const BANANA_REFILL_HOURS = 4;
export const DEBUG_BANANA_REFILL = 2;
/**
 * Free pool soft cap (timed refill). Signup-day bonuses are separate uncapped
 * credits — see `banana-day-caps.ts` / env `BANANA_DAY_BONUS`.
 */
export const MAX_BANANA_BALANCE = 5;
/** Typical Mission start cost shown in the Banana Ticket sheet. */
export const MISSION_BANANA_COST = 1;

/** Lesson rating comment bonus — fixed 1 banana (not random). */
export const RATING_COMMENT_BONUS_BANANAS = 1;

/** Env keys — defaults above apply when unset / invalid. */
export const ENV_ONBOARDING_BANANA_BONUS = 'ONBOARDING_BANANA_BONUS';
export const ENV_DAILY_BANANA_DROP = 'DAILY_BANANA_DROP';
export const ENV_BANANA_REFILL_HOURS = 'BANANA_REFILL_HOURS';
export const ENV_DEBUG_BANANA_REFILL = 'DEBUG_BANANA_REFILL';
export const ENV_MAX_BANANA_BALANCE = 'MAX_BANANA_BALANCE';

/** How many bananas can still be credited without exceeding the cap. */
export function cappedBananaCredit(
  currentBalance: number,
  amount: number,
  maxBalance = MAX_BANANA_BALANCE,
): number {
  if (amount <= 0) return 0;
  const room = Math.max(0, maxBalance - currentBalance);
  return Math.min(amount, room);
}

/**
 * Timed refill: one free banana per full interval since `lastRefillAt`, up to `maxBalance`.
 * The clock does not run while the pool is full; a null anchor starts it now with no credit.
 */
export function timedBananaRefill(
  freeBalance: number,
  lastRefillAt: Date | null,
  now: Date,
  intervalMs: number,
  maxBalance = MAX_BANANA_BALANCE,
): { credit: number; nextAnchor: Date | null } {
  if (freeBalance >= maxBalance) return { credit: 0, nextAnchor: null };
  if (!lastRefillAt) return { credit: 0, nextAnchor: now };
  const intervals = Math.floor((now.getTime() - lastRefillAt.getTime()) / intervalMs);
  if (intervals <= 0) return { credit: 0, nextAnchor: null };
  const credit = Math.min(intervals, maxBalance - freeBalance);
  const full = freeBalance + credit >= maxBalance;
  return {
    credit,
    nextAnchor: full ? now : new Date(lastRefillAt.getTime() + intervals * intervalMs),
  };
}

export function getMissionReward(score: number): MissionRewardTier {
  const clamped = Math.max(0, Math.min(100, score));
  for (const tier of MISSION_REWARD_TIERS) {
    if (clamped >= tier.minScore) {
      return tier;
    }
  }
  return MISSION_REWARD_TIERS[MISSION_REWARD_TIERS.length - 1];
}

/** Stars for Journey activity / mission details (1–5). */
export function getStarRating(score: number): number {
  const clamped = Math.max(0, Math.min(100, score));
  if (clamped >= 90) return 5;
  if (clamped >= 70) return 4;
  if (clamped >= 50) return 3;
  return 2;
}
