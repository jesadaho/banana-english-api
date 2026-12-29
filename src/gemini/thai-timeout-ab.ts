import { randomInt } from 'node:crypto';

export const THAI_TIMEOUT_AB_MS = 1200;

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
