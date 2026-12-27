export const MARKETING_CHANNELS = ['facebook', 'instagram', 'tiktok', 'google'] as const;
export type MarketingChannel = typeof MARKETING_CHANNELS[number];

export function marketingChannel(source?: string | null): string {
  const key = source?.trim().toLowerCase();
  if (!key || key === 'skipped') return 'unknown';
  if (key === 'friend_line' || key === 'app_store' || key === 'other') return key;
  return key;
}

export function validMarketingDay(day: unknown): day is string {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const d = new Date(day + 'T00:00:00.000Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day;
}

export function marketingRatios(spendSatang: number | null, installs: number | null, signups: number, revenue: number) {
  const spend = spendSatang == null ? null : spendSatang / 100;
  return {
    spend,
    cpi: spend != null && installs != null && installs > 0 ? spend / installs : null,
    costPerSignup: spend != null && signups > 0 ? spend / signups : null,
    revenueToSpend: spend != null && spend > 0 ? revenue / spend : null,
  };
}
