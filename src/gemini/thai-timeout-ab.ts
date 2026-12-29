import { randomInt } from 'node:crypto';

export const THAI_TIMEOUT_AB_MS = 1200;

/** Live-turn hedge wait. Lesson and conversation get a longer trial. */
export function hedgeTimeoutForMode(mode: string | undefined, configuredMs = 1200): number {
  if (mode === 'lesson') return 2000;
  if (mode === 'conversation') return 1500;
  const base = Number.isFinite(configuredMs) ? Math.floor(configuredMs) : 1200;
  return Math.max(1, Math.min(1200, base));
}
export type TimeoutFallback = 'gemini' | 'together';

export function isThaiLlmTimeout(error: unknown): boolean {
  return error instanceof Error && (
    error.name === 'TimeoutError' ||
    error.name === 'AbortError' ||
    /aborted due to timeout|timed out/i.test(error.message)
  );
}

/** Randomize only requests that reached the timeout fallback. */
export function pickTimeoutFallback(preferred?: string): TimeoutFallback {
  if (preferred === 'gemini' || preferred === 'together') return preferred;
  return randomInt(2) === 0 ? 'gemini' : 'together';
}
