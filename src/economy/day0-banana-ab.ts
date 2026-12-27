import { createHash } from 'node:crypto';
import type { BananaDayBonusConfig } from './banana-day-caps';

/**
 * A/B test: first-day banana total.
 *   A = current first day (free cap 5 + day 0 bonus 2 = 7)
 *   B = first day total 6 (day 0 bonus 1)
 * New free users from the start time are split 50/50 by a stable hash of their id.
 * The arm is stored before the day-0 bonus is credited and does not change later.
 * Rewarded-ad arm B is left out: that first day is already the lower ads cap.
 * Pro is not assigned.
 *
 * Env: DAY0_BANANA_AB defaults to off (set on/1/true to assign new users).
 * Stored arms still apply so nobody flips mid-test.
 * DAY0_BANANA_AB_START=<ISO time>. Set this when the test is turned on.
 */
export const DAY0_BANANA_EXPERIMENT = 'day0_banana_2026_12';
export const ENV_DAY0_BANANA_AB = 'DAY0_BANANA_AB';
export const ENV_DAY0_BANANA_AB_START = 'DAY0_BANANA_AB_START';
export const DEFAULT_DAY0_BANANA_AB_START = '2026-12-28T00:00:00+07:00';
/** First-day bananas for arm B, free pool plus the day-0 bonus. */
export const DAY0_BANANA_ARM_B_TOTAL = 6;

export type Day0BananaArm = 'A' | 'B';

export type Day0BananaAbSettings = { enabled: boolean; start: Date };

export function parseDay0BananaAbSettings(
  enabledRaw?: string | null,
  startRaw?: string | null,
): Day0BananaAbSettings {
  const flag = (enabledRaw ?? '').trim().toLowerCase();
  const enabled = ['on', '1', 'true', 'yes'].includes(flag);
  const parsed = new Date((startRaw ?? '').trim() || DEFAULT_DAY0_BANANA_AB_START);
  const start = Number.isNaN(parsed.getTime())
    ? new Date(DEFAULT_DAY0_BANANA_AB_START)
    : parsed;
  return { enabled, start };
}

/** Stable 50/50 split by user id. */
export function hashDay0BananaArm(userId: string): Day0BananaArm {
  const byte = createHash('sha256')
    .update(`${DAY0_BANANA_EXPERIMENT}:${userId}`)
    .digest()[0];
  return byte % 2 === 0 ? 'A' : 'B';
}

/** Stored arm first; else a new one if eligible; null = not in the test. */
export function day0BananaArmFor(
  user: {
    id: string;
    createdAt: Date;
    day0BananaArm?: string | null;
    adsBananaArm?: string | null;
  },
  settings: Day0BananaAbSettings,
  paid: boolean,
): Day0BananaArm | null {
  if (user.day0BananaArm === 'A' || user.day0BananaArm === 'B') {
    return user.day0BananaArm;
  }
  if (paid || user.adsBananaArm === 'B') return null;
  if (!settings.enabled || user.createdAt < settings.start) return null;
  return hashDay0BananaArm(user.id);
}

/**
 * Arm B lowers the day-0 bonus so the first day totals 6.
 * Arm A, an unassigned user, and ads arm B keep the current day-0 bonus.
 */
export function applyDay0BananaArm(
  cfg: BananaDayBonusConfig,
  arm: Day0BananaArm | null,
  adsBananaArm?: string | null,
): BananaDayBonusConfig {
  if (arm !== 'B' || adsBananaArm === 'B') return cfg;
  const day0 = Math.max(0, DAY0_BANANA_ARM_B_TOTAL - cfg.baseCap);
  if (cfg.day0 <= day0) return cfg;
  return { ...cfg, day0 };
}
