/** Activities that score one expected word or short phrase per take. */
export const STT_WORD_ACTIVITIES = [
  'emoji_speak',
  'emoji_speak_endless',
  'new_words',
  'lesson_emoji_speak',
] as const;

export type SttWordActivity = (typeof STT_WORD_ACTIVITIES)[number];

export const STT_WORD_REASONS = ['scored', 'no_speech'] as const;
export type SttWordReason = (typeof STT_WORD_REASONS)[number];

const PROVIDERS = ['groq', 'gcp', 'deepinfra', 'openrouter', 'together'] as const;

export type SttWordAttemptInput = {
  activity: SttWordActivity;
  contentId: string | null;
  expected: string;
  heard: string;
  matched: boolean;
  provider: string | null;
  reason: SttWordReason;
};

export type SttWordAttemptRow = {
  userId: string;
  expected: string;
  heard: string;
  matched: boolean;
};

export type SttHeardForm = { heard: string; count: number };

export type SttWordRank = {
  expected: string;
  attempts: number;
  misses: number;
  users: number;
  missRate: number;
  heard: SttHeardForm[];
};

function clip(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** Normalize one app report. Returns null when the take cannot be ranked. */
export function parseSttWordAttempt(body: {
  activity?: unknown;
  contentId?: unknown;
  expected?: unknown;
  heard?: unknown;
  matched?: unknown;
  provider?: unknown;
  reason?: unknown;
}): SttWordAttemptInput | null {
  const activity = clip(body.activity, 40);
  if (!(STT_WORD_ACTIVITIES as readonly string[]).includes(activity)) return null;

  const expected = clip(body.expected, 80).toLowerCase();
  if (!expected) return null;

  const reasonRaw = clip(body.reason, 20) || 'scored';
  if (!(STT_WORD_REASONS as readonly string[]).includes(reasonRaw)) return null;
  const reason = reasonRaw as SttWordReason;

  const heard = reason === 'no_speech' ? '' : clip(body.heard, 200);
  const matched = reason === 'scored' && body.matched === true;
  const providerRaw = clip(body.provider, 20).toLowerCase();
  const provider = (PROVIDERS as readonly string[]).includes(providerRaw)
    ? providerRaw
    : null;
  const contentId = clip(body.contentId, 80) || null;

  return {
    activity: activity as SttWordActivity,
    contentId,
    expected,
    heard,
    matched,
    provider,
    reason,
  };
}

function heardKey(heard: string): string {
  const normalized = heard.trim().toLowerCase().replace(/\s+/g, ' ');
  return normalized || '(empty)';
}

/**
 * Rank expected words by how often the take was not accepted.
 * Each row includes the heard forms from the missed takes.
 */
export function rankSttWords(
  rows: SttWordAttemptRow[],
  limit = 40,
): SttWordRank[] {
  type Acc = {
    attempts: number;
    misses: number;
    users: Set<string>;
    heard: Map<string, number>;
  };
  const byExpected = new Map<string, Acc>();

  for (const row of rows) {
    const expected = row.expected.trim().toLowerCase();
    if (!expected) continue;
    let acc = byExpected.get(expected);
    if (!acc) {
      acc = { attempts: 0, misses: 0, users: new Set(), heard: new Map() };
      byExpected.set(expected, acc);
    }
    acc.attempts += 1;
    acc.users.add(row.userId);
    if (!row.matched) {
      acc.misses += 1;
      const key = heardKey(row.heard);
      acc.heard.set(key, (acc.heard.get(key) ?? 0) + 1);
    }
  }

  return [...byExpected.entries()]
    .filter(([, acc]) => acc.misses > 0)
    .map(([expected, acc]) => ({
      expected,
      attempts: acc.attempts,
      misses: acc.misses,
      users: acc.users.size,
      missRate: acc.attempts === 0 ? 0 : acc.misses / acc.attempts,
      heard: [...acc.heard.entries()]
        .map(([heard, count]) => ({ heard, count }))
        .sort((a, b) => b.count - a.count || a.heard.localeCompare(b.heard))
        .slice(0, 5),
    }))
    .sort(
      (a, b) =>
        b.misses - a.misses ||
        b.missRate - a.missRate ||
        a.expected.localeCompare(b.expected),
    )
    .slice(0, limit);
}
