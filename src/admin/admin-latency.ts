/** GA event the app logs from mic release to the first teacher audio. */
export const GA_SPEAK_LATENCY_EVENT = 'ai_speak_latency';

/** Event-scoped custom metrics on `ai_speak_latency`. */
export const LATENCY_METRICS = ['latency_ms', 'stt_ms', 'response_ms'] as const;
export type LatencyMetric = (typeof LATENCY_METRICS)[number];

/** Breakdowns that need an event-scoped custom dimension. */
export const LATENCY_DIMENSIONS = ['session_type', 'audio_route'] as const;

export function roundLatencyMs(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return Math.round(value);
}

export function latencySlice(
  metrics: number[],
  registered: readonly LatencyMetric[],
): {
  events: number;
  users: number;
  latencyMs: number | null;
  sttMs: number | null;
  responseMs: number | null;
} {
  const avg = (name: LatencyMetric): number | null => {
    const index = registered.indexOf(name);
    if (index < 0) return null;
    return roundLatencyMs(metrics[2 + index]);
  };
  return {
    events: metrics[0] ?? 0,
    users: metrics[1] ?? 0,
    latencyMs: avg('latency_ms'),
    sttMs: avg('stt_ms'),
    responseMs: avg('response_ms'),
  };
}
