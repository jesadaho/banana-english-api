import type { AiDebug } from './api.types';

export function scriptedAiDebug(partial?: Partial<AiDebug>): AiDebug {
  return {
    source: 'scripted',
    geminiMs: 0,
    geminiAttempts: 0,
    ...partial,
  };
}

/**
 * Key for the turn's AI timing on the response object. A symbol so it never
 * reaches the JSON body; the turn route reads it for admin latency metrics.
 */
export const TURN_AI_DEBUG = Symbol('turnAiDebug');

/** AI timing attached by {@link attachAiDebug}, debug mode or not. */
export function readTurnAiDebug(response: unknown): AiDebug | undefined {
  if (!response || typeof response !== 'object') return undefined;
  return (response as { [TURN_AI_DEBUG]?: AiDebug })[TURN_AI_DEBUG];
}

export function attachAiDebug<T>(
  response: T,
  chatDebug: boolean,
  aiDebug: AiDebug | undefined,
  handlerStartedAt: number,
): T & { aiDebug?: AiDebug } {
  const out = (
    chatDebug
      ? {
          ...response,
          aiDebug: {
            ...(aiDebug ?? scriptedAiDebug()),
            handlerMs: Math.round(performance.now() - handlerStartedAt),
          },
        }
      : response
  ) as T & { aiDebug?: AiDebug };
  if (out && typeof out === 'object') {
    Object.defineProperty(out, TURN_AI_DEBUG, {
      value: aiDebug ?? scriptedAiDebug(),
      enumerable: false,
      configurable: true,
    });
  }
  return out;
}
