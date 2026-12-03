export type BuyerGrantRow = {
  userId: string;
  platform: string | null;
  appPlatform: string | null;
  ageRange: string | null;
  source: string | null;
};

export type BuyerMixBucket = { value: string; n: number; pct: number };

export type BuyerMix = {
  buyers: number;
  note: string;
  device: BuyerMixBucket[];
  age: BuyerMixBucket[];
  source: BuyerMixBucket[];
};

function deviceOf(store: string | null, app: string | null): string {
  const raw = `${store ?? ''} ${app ?? ''}`.toLowerCase();
  if (raw.includes('android')) return 'android';
  if (raw.includes('ios')) return 'ios';
  if (raw.includes('web')) return 'web';
  return 'unknown';
}

function tally(values: string[]): BuyerMixBucket[] {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  const total = values.length;
  return [...counts.entries()]
    .map(([value, n]) => ({
      value,
      n,
      pct: total ? Math.round((n / total) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.n - a.n || a.value.localeCompare(b.value));
}

/** One row per paying user. Store platform wins over a later unknown device. */
export function buyerMix(rows: BuyerGrantRow[]): BuyerMix {
  const people = new Map<string, { device: string; age: string; source: string }>();
  for (const row of rows) {
    const device = deviceOf(row.platform, row.appPlatform);
    const current = people.get(row.userId);
    if (!current) {
      people.set(row.userId, {
        device,
        age: row.ageRange || 'unknown',
        source: row.source || 'unknown',
      });
      continue;
    }
    if (current.device === 'unknown' && device !== 'unknown') current.device = device;
  }
  const list = [...people.values()];
  return {
    buyers: list.length,
    note: 'iPhone and iPad are both counted as iOS. The app does not record which one.',
    device: tally(list.map((row) => row.device)),
    age: tally(list.map((row) => row.age)),
    source: tally(list.map((row) => row.source)),
  };
}
