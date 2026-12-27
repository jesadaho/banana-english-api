/** Platform bucket for one Acquisition signup. */
export type AcquisitionPlatform = 'ios' | 'android' | 'unknown';

function normalizePlatform(raw?: string | null): AcquisitionPlatform | null {
  const value = (raw ?? '').trim().toLowerCase();
  if (value === 'ios' || value === 'iphone' || value === 'ipad') return 'ios';
  if (value === 'android') return 'android';
  return null;
}

/**
 * Prefer the platform saved from the app, then the latest FCM token.
 * Anything else stays unknown.
 */
export function acquisitionPlatform(
  appPlatform?: string | null,
  latestFcmPlatform?: string | null,
): AcquisitionPlatform {
  return normalizePlatform(appPlatform) ?? normalizePlatform(latestFcmPlatform) ?? 'unknown';
}

/** Latest token wins. Rows must already be newest first. */
export function latestFcmPlatformByUser(
  rows: Array<{ userId: string; platform?: string | null }>,
): Map<string, string | null> {
  const latest = new Map<string, string | null>();
  for (const row of rows) {
    if (latest.has(row.userId)) continue;
    latest.set(row.userId, row.platform ?? null);
  }
  return latest;
}

export type SourceDetailPlatformRow = {
  source: string;
  /** Survey follow-up ("ad", "organic", …), or "none" when it was not answered. */
  detail: string;
  total: number;
  platforms: Record<AcquisitionPlatform, number>;
};

/**
 * Source × detail × platform. Only sources that have at least one follow-up
 * answer are listed, so "none" rows never appear for sources without one.
 */
export function sourceDetailPlatformRows(
  users: Array<{
    source?: string | null;
    detail?: string | null;
    platform: AcquisitionPlatform;
  }>,
): SourceDetailPlatformRow[] {
  const rows = new Map<string, SourceDetailPlatformRow>();
  const sourceTotals = new Map<string, number>();
  const answered = new Set<string>();
  for (const user of users) {
    const source = user.source?.trim();
    if (!source) continue;
    const answer = user.detail?.trim();
    if (answer) answered.add(source);
    const detail = answer || 'none';
    const key = JSON.stringify([source, detail]);
    const row = rows.get(key) ?? {
      source,
      detail,
      total: 0,
      platforms: { ios: 0, android: 0, unknown: 0 },
    };
    row.total += 1;
    row.platforms[user.platform] += 1;
    rows.set(key, row);
    sourceTotals.set(source, (sourceTotals.get(source) ?? 0) + 1);
  }
  return [...rows.values()]
    .filter((row) => answered.has(row.source))
    .sort(
      (a, b) =>
        (sourceTotals.get(b.source) ?? 0) - (sourceTotals.get(a.source) ?? 0) ||
        a.source.localeCompare(b.source) ||
        b.total - a.total ||
        a.detail.localeCompare(b.detail),
    );
}
