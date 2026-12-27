/** Store platform on the grant wins; otherwise the last app open. */
export function grantOs(
  storePlatform?: string | null,
  appPlatform?: string | null,
): 'ios' | 'android' | 'web' | null {
  for (const value of [storePlatform, appPlatform]) {
    const raw = (value ?? '').trim().toLowerCase();
    if (!raw) continue;
    if (raw === 'android' || raw.includes('android')) return 'android';
    if (raw === 'ios' || raw.includes('ios') || raw.includes('iphone') || raw.includes('ipad')) {
      return 'ios';
    }
    if (raw === 'web' || raw.includes('web')) return 'web';
  }
  return null;
}

function utcDay(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/**
 * Distinct app-open days on or before the grant day (UTC).
 * Null when this user has no active-day rows at all.
 */
export function playDaysBeforePurchase(
  days: Date[],
  purchasedAt: Date,
): number | null {
  if (!days.length) return null;
  const cutoff = utcDay(purchasedAt);
  const seen = new Set<string>();
  for (const day of days) {
    const key = utcDay(day);
    if (key <= cutoff) seen.add(key);
  }
  return seen.size;
}
