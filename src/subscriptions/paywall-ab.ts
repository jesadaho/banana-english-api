import { createHash } from 'node:crypto';

/**
 * A/B test: which plan the membership paywall preselects. Every plan stays
 * visible; only the default (selected) option changes.
 *   A = Pro yearly ฿299
 *   B = Pro Max yearly ฿780
 *   D = Pro Max quarterly ฿380
 * C (Pro Max monthly ฿280) is retired and is not assigned.
 * Android new exposures split 50% A / 50% D.
 * iOS, and any open whose platform is unknown, keep 30% A / 70% B.
 * A stored arm stays only while it is still allowed for that platform.
 * Arms assigned before this experiment start are ignored and re-rolled.
 *
 * Env: PAYWALL_AB=off stops the test (the app falls back to Pro yearly);
 * PAYWALL_AB_START=<ISO time>.
 */
export const PAYWALL_EXPERIMENT = 'paywall_android_ad_2026_12';
export const ENV_PAYWALL_AB = 'PAYWALL_AB';
export const ENV_PAYWALL_AB_START = 'PAYWALL_AB_START';
export const DEFAULT_PAYWALL_AB_START = '2026-12-21T13:30:00+07:00';

export type PaywallArm = 'A' | 'B' | 'C' | 'D';
export type PaywallPlatform = 'ios' | 'android' | 'other';
export type PaywallOffer = {
  plan: 'pro' | 'promax';
  period: 'year1' | 'month3' | 'month1';
  productId: string;
};

export const PAYWALL_ARMS: Record<PaywallArm, PaywallOffer & { label: string }> = {
  A: { plan: 'pro', period: 'year1', productId: 'pro_yearly', label: 'Pro yearly ฿299' },
  B: { plan: 'promax', period: 'year1', productId: 'promax_yearly', label: 'Pro Max yearly ฿780' },
  C: { plan: 'promax', period: 'month1', productId: 'promax_monthly', label: 'Pro Max monthly ฿280' },
  D: { plan: 'promax', period: 'month3', productId: 'promax_quarterly', label: 'Pro Max quarterly ฿380' },
};

/** Default when the test is off: push Pro yearly. */
export const PAYWALL_DEFAULT: PaywallOffer = { plan: 'pro', period: 'year1', productId: 'pro_yearly' };

export type PaywallAbSettings = { enabled: boolean; start: Date };

export function parsePaywallAbSettings(
  enabledRaw?: string | null,
  startRaw?: string | null,
): PaywallAbSettings {
  const flag = (enabledRaw ?? '').trim().toLowerCase();
  const enabled = !['off', '0', 'false', 'no'].includes(flag);
  const parsed = new Date((startRaw ?? '').trim() || DEFAULT_PAYWALL_AB_START);
  const fallback = new Date(DEFAULT_PAYWALL_AB_START);
  let start = Number.isNaN(parsed.getTime()) ? fallback : parsed;
  // Ignore a stale Railway start from the previous experiment.
  if (start.getTime() < fallback.getTime()) start = fallback;
  return { enabled, start };
}

export function isPaywallArm(v: unknown): v is PaywallArm {
  return v === 'A' || v === 'B' || v === 'C' || v === 'D';
}

export function normalizePaywallPlatform(raw?: string | null): PaywallPlatform {
  const value = (raw ?? '').trim().toLowerCase();
  if (value === 'ios' || value === 'android') return value;
  return 'other';
}

/** Share of iOS and unknown-platform exposures that land on A. The rest land on B. */
export const PAYWALL_A_WEIGHT_PCT = 30;

function hashSlot(userId: string): number {
  return createHash('sha256').update(`${PAYWALL_EXPERIMENT}:${userId}`).digest().readUInt32BE(0);
}

/** Stable split by user id. Android gets A or D. Everyone else gets A or B. */
export function hashPaywallArm(userId: string, platform: PaywallPlatform = 'other'): PaywallArm {
  const n = hashSlot(userId);
  if (platform === 'android') return n % 2 === 0 ? 'A' : 'D';
  return n % 100 < PAYWALL_A_WEIGHT_PCT ? 'A' : 'B';
}

function armAtInCurrentExperiment(
  armAt: Date | string | null | undefined,
  start: Date,
): boolean {
  if (armAt == null) return false;
  const t = armAt instanceof Date ? armAt.getTime() : new Date(armAt).getTime();
  return Number.isFinite(t) && t >= start.getTime();
}

function armAllowed(arm: PaywallArm, platform: PaywallPlatform): boolean {
  if (platform === 'android') return arm === 'A' || arm === 'D';
  return arm === 'A' || arm === 'B';
}

/**
 * Arm to serve now: null when the test is off or not started (app default).
 * A stored arm from this experiment wins when it is still allowed for the
 * platform. Retired C, Android B, and iOS D are re-rolled.
 * Older arms are re-rolled.
 */
export function paywallArmFor(
  user: {
    id: string;
    paywallArm?: string | null;
    paywallArmAt?: Date | string | null;
  },
  settings: PaywallAbSettings,
  now = new Date(),
  platform: PaywallPlatform = 'other',
): PaywallArm | null {
  if (!settings.enabled || now < settings.start) return null;
  if (
    isPaywallArm(user.paywallArm) &&
    armAtInCurrentExperiment(user.paywallArmAt, settings.start) &&
    armAllowed(user.paywallArm, platform)
  ) {
    return user.paywallArm;
  }
  return hashPaywallArm(user.id, platform);
}
