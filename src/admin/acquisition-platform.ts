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
