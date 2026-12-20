/**
 * Server-side timing for `/sessions/:id/turn`, kept as daily aggregates so the
 * admin Latency page can split the app's "After transcript" wait into
 * server work (LLM vs the rest) and what is left (network + TTS on the phone).
 */

/** Upper bounds (ms) of the handler-time histogram; the last bucket is open. */
export const TURN_LATENCY_BUCKETS_MS = [250, 500, 1000, 1500, 2000, 3000, 5000] as const;
export const TURN_LATENCY_BUCKET_COUNT = TURN_LATENCY_BUCKETS_MS.length + 1;

/** Audio the app gets with the reply: a ready clip, or text it must speak with live TTS. */
export type TurnAudio = 'clip' | 'live' | 'none';

export type TurnLatencySample = {
  sessionType: string;
  audio: TurnAudio;
  handlerMs: number;
  /** LLM time inside the handler; null when the turn was scripted. */
  llmMs: number | null;
};

/** Same labels the app sends as GA `session_type`. */
export function turnLatencySessionLabel(input: {
  sessionType?: string | null;
  topicId?: string | null;
  freeTalk?: boolean;
}): string {
  switch (input.sessionType) {
    case 'simulation':
      return 'mission';
    case 'training':
      return 'lesson';
    case 'interactive_scenario':
      return 'interactive_scenario';
    case 'intro':
      return 'intro';
  }
  if (input.topicId === 'intro') return 'intro';
  if (input.freeTalk) return 'free_talk';
  return 'conversation';
}

/** Which audio the reply carries. A scene with clips counts as a clip. */
export function turnAudioKind(response: unknown): TurnAudio {
  if (!response || typeof response !== 'object') return 'none';
  const r = response as {
    audioUrl?: unknown;
    aiResponse?: unknown;
    textEn?: unknown;
    scene?: { lines?: Array<{ audioUrl?: unknown; textEn?: unknown }> } | null;
  };
  const lines = r.scene?.lines ?? [];
  if (lines.length > 0) {
    return lines.every((line) => typeof line.audioUrl === 'string' && line.audioUrl)
      ? 'clip'
      : 'live';
  }
  if (typeof r.audioUrl === 'string' && r.audioUrl) return 'clip';
  const text = typeof r.aiResponse === 'string' ? r.aiResponse : r.textEn;
  return typeof text === 'string' && text.trim() ? 'live' : 'none';
}

export function turnLatencyBucket(ms: number): number {
  const i = TURN_LATENCY_BUCKETS_MS.findIndex((limit) => ms < limit);
  return i === -1 ? TURN_LATENCY_BUCKETS_MS.length : i;
}

/** Approximate percentile from histogram counts (bucket upper bound). */
export function bucketPercentile(buckets: number[], p: number): number | null {
  const total = buckets.reduce((sum, n) => sum + n, 0);
  if (total === 0) return null;
  const target = Math.ceil(total * p);
  let seen = 0;
  for (let i = 0; i < buckets.length; i++) {
    seen += buckets[i] ?? 0;
    if (seen >= target) {
      return TURN_LATENCY_BUCKETS_MS[i] ?? TURN_LATENCY_BUCKETS_MS[TURN_LATENCY_BUCKETS_MS.length - 1];
    }
  }
  return TURN_LATENCY_BUCKETS_MS[TURN_LATENCY_BUCKETS_MS.length - 1];
}

export type TurnLatencyRow = {
  day: string;
  sessionType: string;
  audio: string;
  turns: number;
  handlerMsSum: number;
  llmTurns: number;
  llmMsSum: number;
  handlerBuckets: number[];
};

export type TurnLatencySlice = {
  turns: number;
  handlerMs: number | null;
  llmMs: number | null;
  /** Handler time outside the LLM (DB, session state, bank lookups, scoring). */
  otherServerMs: number | null;
  handlerP50Ms: number | null;
  handlerP90Ms: number | null;
  /** Share of turns the app had to speak with live TTS. */
  liveTtsShare: number | null;
  liveTurns: number;
  clipTurns: number;
};

export function summarizeTurnLatency(rows: TurnLatencyRow[]): TurnLatencySlice {
  let turns = 0;
  let handlerMsSum = 0;
  let llmTurns = 0;
  let llmMsSum = 0;
  let liveTurns = 0;
  let clipTurns = 0;
  const buckets = new Array<number>(TURN_LATENCY_BUCKET_COUNT).fill(0);
  for (const row of rows) {
    turns += row.turns;
    handlerMsSum += row.handlerMsSum;
    llmTurns += row.llmTurns;
    llmMsSum += row.llmMsSum;
    if (row.audio === 'live') liveTurns += row.turns;
    if (row.audio === 'clip') clipTurns += row.turns;
    row.handlerBuckets.forEach((n, i) => {
      if (i < buckets.length) buckets[i] += n;
    });
  }
  const handlerMs = turns > 0 ? handlerMsSum / turns : null;
  // LLM spread over all turns, so handler = llm + other adds up.
  const llmMs = turns > 0 ? llmMsSum / turns : null;
  const spoken = liveTurns + clipTurns;
  return {
    turns,
    handlerMs: round(handlerMs),
    llmMs: round(llmMs),
    otherServerMs: handlerMs != null && llmMs != null ? round(Math.max(0, handlerMs - llmMs)) : null,
    handlerP50Ms: bucketPercentile(buckets, 0.5),
    handlerP90Ms: bucketPercentile(buckets, 0.9),
    liveTtsShare: spoken > 0 ? Math.round((liveTurns / spoken) * 1000) / 1000 : null,
    liveTurns,
    clipTurns,
  };
}

function round(n: number | null): number | null {
  return n == null ? null : Math.round(n);
}
