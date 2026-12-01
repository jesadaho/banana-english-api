import { createHash } from 'node:crypto';

/**
 * A/B test: which plan the membership paywall preselects. Every plan stays
 * visible; only the default (selected) option changes.
 *   A = Pro yearly ฿299 · B = Pro Max yearly ฿780 · C = Pro Max monthly ฿280
 * (v2 — Pro monthly was dropped after 0 buyers in paywall_default_2026_11.)
 * Anyone who opens the paywall after the start joins (a stable 1/3 split by
 * user id); the arm and first exposure are stored on the user.
 * Arms assigned before this experiment start are ignored and re-rolled.
 *
 * Env: PAYWALL_AB=off stops the test (the app falls back to Pro yearly);
 * PAYWALL_AB_START=<ISO time>.
 */
export const PAYWALL_EXPERIMENT = 'paywall_default_2026_12';
export const ENV_PAYWALL_AB = 'PAYWALL_AB';
export const ENV_PAYWALL_AB_START = 'PAYWALL_AB_START';
export const DEFAULT_PAYWALL_AB_START = '2026-12-01T17:30:00+07:00';

export type PaywallArm = 'A' | 'B' | 'C';
export type PaywallOffer = { plan: 'pro' | 'promax'; period: 'year1' | 'month1'; productId: string };

export const PAYWALL_ARMS: Record<PaywallArm, PaywallOffer & { label: string }> = {
  A: { plan: 'pro', period: 'year1', productId: 'pro_yearly', label: 'Pro yearly ฿299' },
  B: { plan: 'promax', period: 'year1', productId: 'promax_yearly', label: 'Pro Max yearly ฿780' },
  C: { plan: 'promax', period: 'month1', productId: 'promax_monthly', label: 'Pro Max monthly ฿280' },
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
  return v === 'A' || v === 'B' || v === 'C';
}

/** Stable 1/3 split by user id (scoped to the current experiment id). */
export function hashPaywallArm(userId: string): PaywallArm {
  const n = createHash('sha256').update(`${PAYWALL_EXPERIMENT}:${userId}`).digest().readUInt32BE(0);
  return (['A', 'B', 'C'] as const)[n % 3]!;
}

function armAtInCurrentExperiment(
  armAt: Date | string | null | undefined,
  start: Date,
): boolean {
  if (armAt == null) return false;
  const t = armAt instanceof Date ? armAt.getTime() : new Date(armAt).getTime();
  return Number.isFinite(t) && t >= start.getTime();
}

/**
 * Arm to serve now: null when the test is off or not started (app default).
 * A stored arm from this experiment wins; older arms are re-rolled.
 */
export function paywallArmFor(
  user: {
    id: string;
    paywallArm?: string | null;
    paywallArmAt?: Date | string | null;
  },
  settings: PaywallAbSettings,
  now = new Date(),
): PaywallArm | null {
  if (!settings.enabled || now < settings.start) return null;
  if (
    isPaywallArm(user.paywallArm) &&
    armAtInCurrentExperiment(user.paywallArmAt, settings.start)
  ) {
    return user.paywallArm;
  }
  return hashPaywallArm(user.id);
}
