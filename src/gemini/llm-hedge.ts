export type HedgeProvider = 'thaillm' | 'gemini' | 'together';
export type HedgeEvent = {
  type: 'winner' | 'success' | 'error' | 'cancelled' | 'both_failed';
  provider?: HedgeProvider;
  elapsedMs: number;
};

/** Together first. Gemini runs only when Together fails. */
export async function fallbackTogetherThenGemini<T>(
  together: () => Promise<T>,
  gemini: () => Promise<T>,
): Promise<T> {
  try {
    return await together();
  } catch {
    return await gemini();
  }
}

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
}

/**
 * Start the primary call first. If it is still pending at delayMs, start the
 * secondary call without cancelling the primary. The first valid result wins.
 * An early primary failure starts the secondary immediately.
 */
export async function hedgeAfterDelay<T>(input: {
  delayMs: number;
  primary: (signal: AbortSignal) => Promise<T>;
  secondary: (signal: AbortSignal) => Promise<T>;
  signal?: AbortSignal;
  onDelay?: () => void;
  onWinner?: (
    winner: 'primary' | 'secondary',
    elapsedMs: number,
    result: { delayed: boolean },
  ) => void;
}): Promise<T> {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  const primaryCtl = new AbortController();
  const secondaryCtl = new AbortController();
  const abortBoth = () => {
    primaryCtl.abort();
    secondaryCtl.abort();
  };
  if (input.signal) {
    if (input.signal.aborted) abortBoth();
    else input.signal.addEventListener('abort', abortBoth, { once: true });
  }

  const primary = settle(input.primary(primaryCtl.signal));
  let delayTimer: ReturnType<typeof setTimeout> | undefined;
  const delayed = new Promise<'delay'>((resolve) => {
    delayTimer = setTimeout(() => resolve('delay'), input.delayMs);
  });

  try {
    const first = await Promise.race([
      primary.then((result) => ({ kind: 'primary' as const, result })),
      delayed.then(() => ({ kind: 'delay' as const })),
    ]);

    if (first.kind === 'primary' && first.result.ok) {
      input.onWinner?.('primary', elapsed(), { delayed: false });
      return first.result.value;
    }

    if (first.kind === 'primary') {
      const secondary = await input.secondary(secondaryCtl.signal);
      input.onWinner?.('secondary', elapsed(), { delayed: false });
      return secondary;
    }

    input.onDelay?.();
    const secondary = settle(input.secondary(secondaryCtl.signal));
    const winner = await firstValid([
      primary.then((result) => ({ side: 'primary' as const, result })),
      secondary.then((result) => ({ side: 'secondary' as const, result })),
    ]);
    if (winner.side === 'primary') secondaryCtl.abort();
    else primaryCtl.abort();
    input.onWinner?.(winner.side, elapsed(), { delayed: true });
    return winner.value;
  } finally {
    if (delayTimer) clearTimeout(delayTimer);
    input.signal?.removeEventListener('abort', abortBoth);
  }
}

async function firstValid<T>(
  racers: Array<Promise<{ side: 'primary' | 'secondary'; result: Settled<T> }>>,
): Promise<{ side: 'primary' | 'secondary'; value: T }> {
  const pending = new Set(racers);
  const errors: unknown[] = [];
  while (pending.size) {
    const next = await Promise.race(
      [...pending].map((promise) => promise.then((value) => ({ promise, value }))),
    );
    pending.delete(next.promise);
    if (next.value.result.ok) return { side: next.value.side, value: next.value.result.value };
    errors.push(next.value.result.error);
  }
  throw new AggregateError(errors, 'Hedge racers failed');
}

/** Race valid results. A failed provider never wins the race. */
export async function runLlmHedge<T>(
  calls: Partial<Record<HedgeProvider, (signal: AbortSignal) => Promise<T>>>,
  record: (event: HedgeEvent) => void,
): Promise<T> {
  const started = performance.now();
  const providers = Object.keys(calls) as HedgeProvider[];
  if (providers.length < 2) throw new Error('Hedge requires two providers');
  const controllers = { thaillm: new AbortController(), gemini: new AbortController(), together: new AbortController() };
  let winner: HedgeProvider | undefined;
  const elapsed = () => Math.round(performance.now() - started);
  const run = async (provider: HedgeProvider) => {
    try {
      const value = await calls[provider]!(controllers[provider].signal);
      if (controllers[provider].signal.aborted) throw new Error('Hedge cancelled');
      record({ type: 'success', provider, elapsedMs: elapsed() });
      return { provider, value };
    } catch (error) {
      record({ type: controllers[provider].signal.aborted ? 'cancelled' : 'error', provider, elapsedMs: elapsed() });
      throw error;
    }
  };
  try {
    const result = await Promise.any(providers.map(run));
    winner = result.provider;
    record({ type: 'winner', provider: winner, elapsedMs: elapsed() });
    return result.value;
  } catch (error) {
    record({ type: 'both_failed', elapsedMs: elapsed() });
    throw error;
  } finally {
    for (const provider of providers) {
      if (provider !== winner) controllers[provider].abort();
    }
  }
}

export function withAbortSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([timeout, signal]) : timeout;
}

export type HedgeSchemaIssue = 'null' | 'type' | 'enum' | 'missing_required' | 'empty_text';

const REPAIRABLE_FIELDS = new Set(['textTh', 'isLessonComplete', 'expectedSpeech', 'expectsUserSpeech']);

function schemaShape(raw: unknown): {
  type?: string;
  required?: string[];
  properties?: Record<string, unknown>;
  items?: unknown;
  enum?: unknown[];
  nullable?: boolean;
} | null {
  if (!raw || typeof raw !== 'object') return null;
  return raw as {
    type?: string;
    required?: string[];
    properties?: Record<string, unknown>;
    items?: unknown;
    enum?: unknown[];
    nullable?: boolean;
  };
}

/** Required keys that are absent. Field names only; never the model text. */
export function hedgeMissingRequiredFields(
  value: unknown,
  schema?: Record<string, unknown>,
): string[] {
  if (!schema) return [];
  const missing: string[] = [];
  const walk = (current: unknown, raw: unknown, path: string) => {
    const shape = schemaShape(raw);
    if (!shape) return;
    if (shape.type === 'array' && Array.isArray(current)) {
      current.forEach((item, index) => walk(item, shape.items, `${path}[${index}]`));
      return;
    }
    if (shape.type !== 'object' && !shape.properties) return;
    if (!current || typeof current !== 'object' || Array.isArray(current)) return;
    const obj = current as Record<string, unknown>;
    for (const key of shape.required ?? []) {
      if (!(key in obj)) missing.push(path ? `${path}.${key}` : key);
    }
    for (const [key, child] of Object.entries(shape.properties ?? {})) {
      if (key in obj) walk(obj[key], child, path ? `${path}.${key}` : key);
    }
  };
  walk(value, schema, '');
  return missing;
}

function inferExpectsUserSpeech(
  obj: Record<string, unknown>,
  hint?: boolean,
): boolean | undefined {
  if (typeof hint === 'boolean') return hint;
  if (obj.isLessonComplete === true) return false;
  if (obj.assessmentTier === 'incorrect') return true;
  if (obj.assessmentTier === 'correct' || obj.assessmentTier === 'close') return false;
  if (typeof obj.expectedSpeech === 'string' && obj.expectedSpeech.trim()) return true;
  return undefined;
}

/**
 * Fill required lesson/chat keys that have a safe default.
 * Leaves the reply unchanged when textEn is missing, and does not guess
 * expectsUserSpeech unless the lesson step is already known.
 */
export function repairHedgeReply(
  value: unknown,
  schema?: Record<string, unknown>,
  hint?: { expectsUserSpeech?: boolean },
): unknown {
  const shape = schemaShape(schema);
  if (!shape || !value || typeof value !== 'object' || Array.isArray(value)) return value;
  const source = value as Record<string, unknown>;
  if (typeof source.textEn !== 'string' || !source.textEn.trim()) return value;
  const required = new Set(shape.required ?? []);
  const next = { ...source };
  let changed = false;
  const fill = (key: string, filled: unknown) => {
    if (!required.has(key) || !REPAIRABLE_FIELDS.has(key) || key in next) return;
    next[key] = filled;
    changed = true;
  };
  fill('textTh', '');
  fill('isLessonComplete', false);
  fill('expectedSpeech', '');
  if (required.has('expectsUserSpeech') && !('expectsUserSpeech' in next)) {
    const speech = inferExpectsUserSpeech(next, hint?.expectsUserSpeech);
    if (typeof speech === 'boolean') {
      next.expectsUserSpeech = speech;
      changed = true;
    }
  }
  return changed ? next : value;
}

/** Return only a category, never the model output or learner text. */
export function hedgeSchemaIssue(value: unknown, schema?: Record<string, unknown>): HedgeSchemaIssue | null {
  if (!schema) return value == null ? 'null' : null;
  const check = (v: unknown, raw: unknown): HedgeSchemaIssue | null => {
    if (!raw || typeof raw !== 'object') return null;
    const s = raw as { type?: string; required?: string[]; properties?: Record<string, unknown>;
      items?: unknown; enum?: unknown[]; nullable?: boolean };
    if (v == null) return s.nullable ? null : 'null';
    if (s.enum && !s.enum.includes(v)) return 'enum';
    if (s.type === 'string') return typeof v === 'string' ? null : 'type';
    if (s.type === 'integer') return Number.isInteger(v) ? null : 'type';
    if (s.type === 'number') return typeof v === 'number' && Number.isFinite(v) ? null : 'type';
    if (s.type === 'boolean') return typeof v === 'boolean' ? null : 'type';
    if (s.type === 'array') {
      if (!Array.isArray(v)) return 'type';
      for (const item of v) { const issue = check(item, s.items); if (issue) return issue; }
      return null;
    }
    if (s.type === 'object' || s.properties) {
      if (typeof v !== 'object' || Array.isArray(v)) return 'type';
      const obj = v as Record<string, unknown>;
      if (s.required?.some(key => !(key in obj))) return 'missing_required';
      if (typeof obj.textEn === 'string' && !obj.textEn.trim()) return 'empty_text';
      for (const [key, child] of Object.entries(s.properties ?? {})) {
        if (key in obj) { const issue = check(obj[key], child); if (issue) return issue; }
      }
    }
    return null;
  };
  return check(value, schema);
}

export function matchesHedgeSchema(value: unknown, schema?: Record<string, unknown>): boolean {
  return hedgeSchemaIssue(value, schema) === null;
}
