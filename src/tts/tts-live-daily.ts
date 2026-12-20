/** UTC calendar day key used by admin date ranges. */
export function utcDayKey(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** Inclusive UTC days from `from` through `to`. */
export function utcDaysInclusive(from: Date, to: Date): string[] {
  const days: string[] = [];
  const cursor = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  const end = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate());
  while (cursor.getTime() <= end) {
    days.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

export function countByUtcDay(dates: Date[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const at of dates) {
    const day = utcDayKey(at);
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  return counts;
}

export type DailyTtsPoint = {
  day: string;
  newLines: number;
  clips: number;
  hits: number | null;
};

export function fillDailyTtsSeries(
  days: string[],
  newLines: Map<string, number>,
  clips: Map<string, number>,
  hits: Map<string, number>,
  hitsFrom: string | null,
): DailyTtsPoint[] {
  return days.map((day) => ({
    day,
    newLines: newLines.get(day) ?? 0,
    clips: clips.get(day) ?? 0,
    hits: hitsFrom && day >= hitsFrom ? (hits.get(day) ?? 0) : null,
  }));
}
