/** App builds before per-mode prices: one unlock covers Dictation, Shadowing and word meanings. */
export const CLIP_UNLOCK_COST = 2;
/** Clips a user can practise without bananas (lifetime, distinct clips). */
export const CLIP_FREE_UNLOCKS = 3;
/** Rounds a free learner can pay for in all, on apps with clip plays. After that: Pro. */
export const CLIP_FREE_PLAYS = 3;
/** Thailand time (UTC+7, no DST): a banana unlock lasts until midnight there. */
const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;

export function bangkokDay(d: Date): string {
  return new Date(d.getTime() + BANGKOK_OFFSET_MS).toISOString().slice(0, 10);
}
/** Firebase Remote Config key (parameter default "true" turns the lock on). */
export const CLIPS_LOCK_RC_KEY = 'clips_lock_enabled';

export type ClipAccessKind = 'off' | 'pro_max' | 'free' | 'banana';

export type ClipAccessDecision =
  | { status: 'unlocked'; kind: ClipAccessKind; reuseUnlockId?: string }
  | { status: 'create_free' }
  | { status: 'locked' }
  | { status: 'insufficient' }
  | { status: 'spend' };

export type ExistingUnlock = { id: string; kind: string; createdAt: Date };

export function lockEnabledFrom(rc: Record<string, string> | null | undefined): boolean {
  return (rc?.[CLIPS_LOCK_RC_KEY] ?? '').trim().toLowerCase() === 'true';
}

/** Still usable: a free unlock never expires; a banana unlock lasts the rest of that (Bangkok) day. */
export function unlockValid(u: ExistingUnlock, now = new Date()): boolean {
  if (u.kind === 'free') return true;
  return bangkokDay(u.createdAt) === bangkokDay(now);
}

/**
 * What POST /clips/:id/unlock does. [existing] = this user's unlocks for this
 * clip; [token] = the unlock the app still holds for this clip page (if any).
 */
export function decideClipAccess(p: {
  lockEnabled: boolean;
  proMax: boolean;
  existing: ExistingUnlock[];
  token?: string | null;
  freeUsed: number;
  balance: number;
  spend: boolean;
  now?: Date;
}): ClipAccessDecision {
  if (!p.lockEnabled) return { status: 'unlocked', kind: 'off' };
  if (p.proMax) return { status: 'unlocked', kind: 'pro_max' };
  const now = p.now ?? new Date();
  const free = p.existing.find((u) => u.kind === 'free');
  if (free) return { status: 'unlocked', kind: 'free', reuseUnlockId: free.id };
  // Paid today for this clip → practise all day (any device, no token needed).
  const today = p.existing.find((u) => u.kind === 'banana' && unlockValid(u, now));
  if (today) return { status: 'unlocked', kind: 'banana', reuseUnlockId: today.id };
  if (p.freeUsed < CLIP_FREE_UNLOCKS) return { status: 'create_free' };
  if (p.balance < CLIP_UNLOCK_COST) return { status: 'insufficient' };
  return p.spend ? { status: 'spend' } : { status: 'locked' };
}

export const CLIP_MODES = ['watch', 'dictation', 'shadowing'] as const;
export type ClipMode = (typeof CLIP_MODES)[number];

/** Bananas for one round of a mode, paid on the mode sheet. */
export const CLIP_MODE_COST: Record<ClipMode, number> = { watch: 1, dictation: 1, shadowing: 2 };

export function parseClipMode(raw: unknown): ClipMode | null {
  return (CLIP_MODES as readonly unknown[]).includes(raw) ? (raw as ClipMode) : null;
}

/**
 * A paid round is a ClipUnlock whose kind is the mode. It stays open for the
 * rest of that (Bangkok) day or until the mode is played to the end.
 */
export const finishedKind = (mode: ClipMode) => `${mode}_done`;

export type ClipModeDecision =
  | { status: 'open'; kind: ClipAccessKind | 'round'; unlockId?: string }
  | { status: 'create_free' }
  | { status: 'price' }
  /** A free learner who has used every play. */
  | { status: 'pro_required' };

/** What opening [mode] costs right now. */
export function decideClipMode(p: {
  lockEnabled: boolean;
  proMax: boolean;
  existing: ExistingUnlock[];
  freeUsed: number;
  mode: ClipMode;
  /** Apps with clip plays: bananas from the first clip, and a limit on the free plan. */
  plays?: { freePlan: boolean; used: number };
  now?: Date;
}): ClipModeDecision {
  if (!p.lockEnabled) return { status: 'open', kind: 'off' };
  if (p.proMax) return { status: 'open', kind: 'pro_max' };
  const now = p.now ?? new Date();
  const free = p.existing.find((u) => u.kind === 'free');
  if (free) return { status: 'open', kind: 'free', unlockId: free.id };
  // Paid for the whole clip today on an older app build.
  const clip = p.existing.find((u) => u.kind === 'banana' && unlockValid(u, now));
  if (clip) return { status: 'open', kind: 'banana', unlockId: clip.id };
  const round = p.existing.find((u) => u.kind === p.mode && unlockValid(u, now));
  if (round) return { status: 'open', kind: 'round', unlockId: round.id };
  if (p.plays) {
    return p.plays.freePlan && p.plays.used >= CLIP_FREE_PLAYS
      ? { status: 'pro_required' }
      : { status: 'price' };
  }
  return p.freeUsed < CLIP_FREE_UNLOCKS ? { status: 'create_free' } : { status: 'price' };
}

/** Kinds of a paid round, open or finished: what counts as one play. */
export const CLIP_ROUND_KINDS: string[] = CLIP_MODES.flatMap((m) => [m, finishedKind(m)]);

/**
 * Line to open a mode at. A round goes on after its furthest line; so does a
 * clip that was never finished. Everything else starts at the first line.
 */
export function clipStartIdx(p: {
  progress: { lastIdx: number; completedAt: Date | null } | undefined;
  inRound: boolean;
  total: number;
}): number {
  if (!p.progress || (p.progress.completedAt && !p.inRound)) return 0;
  const next = p.progress.lastIdx + 1;
  return next > 0 && next < p.total ? next : 0;
}

/** Word meaning allowed? (server-side check for GET …/words/:wordIdx) */
export function wordAccessAllowed(p: {
  lockEnabled: boolean;
  proMax: boolean;
  existing: ExistingUnlock[];
  token?: string | null;
  now?: Date;
}): boolean {
  if (!p.lockEnabled || p.proMax) return true;
  const now = p.now ?? new Date();
  return p.existing.some(
    (u) =>
      unlockValid(u, now) ||
      // A round begun before midnight keeps its meanings while the page is open.
      (u.id === p.token && u.kind !== 'banana'),
  );
}
