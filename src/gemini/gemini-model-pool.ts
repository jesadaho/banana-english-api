/** Parses a comma/semicolon-separated Gemini model priority list. */
export function parseGeminiModels(
  primary: string | undefined,
  defaultModel: string,
  legacyFallback?: string,
): string[] {
  const raw = (primary ?? defaultModel)
    .split(/[,;]/)
    .map((model) => model.trim())
    .filter(Boolean);

  const seen = new Set<string>();
  const models: string[] = [];

  for (const model of raw) {
    if (seen.has(model)) continue;
    seen.add(model);
    models.push(model);
  }

  const fallback = legacyFallback?.trim();
  if (fallback && !seen.has(fallback)) {
    models.push(fallback);
  }

  return models.length > 0 ? models : [defaultModel];
}

/** @deprecated Prefer parseGeminiModels — kept for chat call sites. */
export function parseGeminiChatModels(
  primary: string | undefined,
  legacyFallback?: string,
): string[] {
  return parseGeminiModels(primary, 'gemini-3.5-flash', legacyFallback);
}

/**
 * Rotates through models. Marks a model unavailable for a cooldown window
 * after high-demand / transient API errors so traffic shifts to the next model.
 */
export class GeminiModelPool {
  private readonly cooldownUntil = new Map<string, number>();

  constructor(
    private readonly models: readonly string[],
    private readonly cooldownMs: number,
  ) {}

  /** Models to try now — skips models still in cooldown when possible. */
  activeModels(): string[] {
    const now = Date.now();
    const available = this.models.filter((model) => {
      const until = this.cooldownUntil.get(model);
      return until == null || until <= now;
    });
    return available.length > 0 ? [...available] : [...this.models];
  }

  /** Temporarily deprioritize a model after a retryable failure. */
  markUnavailable(model: string, now = Date.now()): number | null {
    if (this.cooldownMs <= 0) return null;
    const until = now + this.cooldownMs;
    this.cooldownUntil.set(model, until);
    return until;
  }

  cooldownHours(): number {
    return this.cooldownMs / (60 * 60 * 1000);
  }
}

/**
 * Gemini API TTS models Google shuts down on 2026-12-18, mapped to their
 * replacements. Applied to env values too, so a stale Railway variable cannot
 * point TTS at a dead endpoint.
 */
const RETIRED_GEMINI_TTS_MODELS: Record<string, string> = {
  'gemini-3.1-flash-tts-preview': 'gemini-3.8-flash-tts',
  'gemini-2.5-pro-preview-tts': 'gemini-3.8-flash-tts',
  'gemini-2.5-flash-preview-tts': 'gemini-3.8-flash-lite-tts',
  'gemini-2.5-flash-lite-preview-tts': 'gemini-3.8-flash-lite-tts',
};

export function migrateGeminiTtsModel(model: string): string {
  const id = model.trim();
  return RETIRED_GEMINI_TTS_MODELS[id] ?? id;
}

/** Maps each id in a comma/semicolon list and drops duplicates. */
export function migrateGeminiTtsModelList(raw: string): string {
  const seen = new Set<string>();
  return raw
    .split(/[,;]/)
    .map((m) => m.trim())
    .filter(Boolean)
    .map(migrateGeminiTtsModel)
    .filter((m) => (seen.has(m) ? false : (seen.add(m), true)))
    .join(',');
}
