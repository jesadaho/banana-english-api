import { createHash } from 'node:crypto';
import type { ClientInfo } from '../common/client-info';

/**
 * A/B test: rewarded ads for bananas.
 *   A = free cap 5, no ads (control)
 *   B = free cap 3, watch a rewarded ad for 1 banana, at most 3 per local day
 * New free users on mobile build 370+ from the start time are split A 20% / B 80% by a stable hash of their id.
 * Users who already have a stored arm keep it.
 * The arm is stored the first time it matters and does not change later.
 * Pro and Pro Max are not assigned.
 *
 * Env: ADS_BANANA_AB defaults to on in Railway production. Use off to stop new assignments.
 * ADS_BANANA_AB=force_b puts every free learner on B, including older accounts.
 * Staging does that automatically so a test build can watch an ad.
 * ADS_BANANA_AB_START=<ISO time>.
 * Ad bananas credit the saved balance, so they can sit above the free cap.
 */
export const ADS_BANANA_EXPERIMENT = 'ads_banana_2026_12';
export const ENV_ADS_BANANA_AB = 'ADS_BANANA_AB';
export const ENV_ADS_BANANA_AB_START = 'ADS_BANANA_AB_START';
export const DEFAULT_ADS_BANANA_AB_START = '2026-12-23T04:55:36Z';
export const ADS_BANANA_ARM_B_CAP = 3;
export const REWARDED_AD_BANANAS = 1;
export const REWARDED_AD_DAILY_LIMIT = 3;
/** Staging test builds can keep watching. High enough that the card stays up. */
export const REWARDED_AD_STAGING_DAILY_LIMIT = 10_000;
export const REWARDED_AD_SOURCE = 'rewarded_ad';

export type AdsBananaArm = 'A' | 'B';

export type AdsBananaAbSettings = { enabled: boolean; forceB: boolean; start: Date };

export function adsBananaStaging(
  env: NodeJS.Dict<string | undefined> = process.env,
): boolean {
  const hay = [
    env.RAILWAY_ENVIRONMENT,
    env.RAILWAY_ENVIRONMENT_NAME,
    env.RAILWAY_PUBLIC_DOMAIN,
    env.RAILWAY_STATIC_URL,
  ]
    .join(' ')
    .toLowerCase();
  return hay.includes('staging');
}

export function parseAdsBananaAbSettings(
  enabledRaw?: string | null,
  startRaw?: string | null,
  env: NodeJS.Dict<string | undefined> = process.env,
): AdsBananaAbSettings {
  const flag = (enabledRaw ?? '').trim().toLowerCase();
  const forceB =
    ['force_b', 'force-b', 'b'].includes(flag) ||
    (adsBananaStaging(env) && !['off', '0', 'false', 'no'].includes(flag));
  const production = [env.RAILWAY_ENVIRONMENT, env.RAILWAY_ENVIRONMENT_NAME]
    .some((value) => value?.trim().toLowerCase() === 'production') ||
    env.RAILWAY_PUBLIC_DOMAIN === 'banana-english-api-production.up.railway.app';
  const enabled = forceB || ['on', '1', 'true', 'yes'].includes(flag) ||
    (!flag && production && !adsBananaStaging(env));
  const parsed = new Date((startRaw ?? '').trim() || DEFAULT_ADS_BANANA_AB_START);
  const start = Number.isNaN(parsed.getTime())
    ? new Date(DEFAULT_ADS_BANANA_AB_START)
    : parsed;
  return { enabled, forceB, start };
}

export function supportsRewardedBananaAds(client?: ClientInfo): boolean {
  if (client?.platform !== 'ios' && client?.platform !== 'android') return false;
  const build = client.version?.match(/^\d+\.\d+\.\d+\+(\d+)$/)?.[1];
  return build !== undefined && Number(build) >= 370;
}

/** Stable A 20% / B 80% split by user id. */
export function hashAdsBananaArm(userId: string): AdsBananaArm {
  const bucket =
    createHash('sha256')
      .update(`${ADS_BANANA_EXPERIMENT}:${userId}`)
      .digest()
      .readUInt16BE(0) % 100;
  return bucket < 20 ? 'A' : 'B';
}

/** Stored arm first; else a new one if eligible; null = not in the test. */
export function adsBananaArmFor(
  user: {
    id: string;
    createdAt: Date;
    adsBananaArm?: string | null;
  },
  settings: AdsBananaAbSettings,
  paid: boolean,
  client?: ClientInfo,
): AdsBananaArm | null {
  if (paid) return null;
  if (settings.forceB) return 'B';
  if (user.adsBananaArm === 'A' || user.adsBananaArm === 'B') {
    return user.adsBananaArm;
  }
  if (!settings.enabled || user.createdAt < settings.start || !supportsRewardedBananaAds(client)) return null;
  return hashAdsBananaArm(user.id);
}

/** Production stays at 3 watches a day. Staging lifts the cap for testing. */
export function rewardedAdDailyLimit(
  env: NodeJS.Dict<string | undefined> = process.env,
): number {
  return adsBananaStaging(env)
    ? REWARDED_AD_STAGING_DAILY_LIMIT
    : REWARDED_AD_DAILY_LIMIT;
}

/** Watches left today. A new local day resets the count. */
export function rewardedAdsRemaining(
  arm: AdsBananaArm | null,
  paid: boolean,
  dayKey: string | null,
  count: number,
  todayKey: string,
  limit = REWARDED_AD_DAILY_LIMIT,
): number {
  if (paid || arm !== 'B') return 0;
  const used = dayKey === todayKey ? Math.max(0, count) : 0;
  return Math.max(0, limit - used);
}
