export type HedgeUsageRow = {
  day: Date | string;
  provider: string;
  model: string;
  calls: number;
  totalMs: number;
};

type HedgeStat = { calls: number; totalMs: number };

export type HedgeRaceStat = { calls: number; avgMs: number };

export type HedgeRaceModeRow = {
  mode: string;
  started: number;
  thaillm: number;
  together: number;
  thaillmAvgMs: number;
  togetherAvgMs: number;
  raceThaillm: number;
  raceTogether: number;
  raceThaillmAvgMs: number;
  raceTogetherAvgMs: number;
  earlyThaillm: number;
  earlyTogether: number;
};

export type HedgeRaceDailyRow = {
  day: string;
  started: number;
  thaillm: number;
  together: number;
  raceThaillm: number;
  raceTogether: number;
};

export type HedgeRaceReport = {
  started: HedgeRaceStat;
  thaillm: HedgeRaceStat;
  together: HedgeRaceStat;
  raceThaillm: HedgeRaceStat;
  raceTogether: HedgeRaceStat;
  earlyThaillm: HedgeRaceStat;
  earlyTogether: HedgeRaceStat;
  byMode: HedgeRaceModeRow[];
  daily: HedgeRaceDailyRow[];
};

const FIELD_BY_PROVIDER = {
  hedge_delay: 'started',
  hedge_winner_thaillm: 'thaillm',
  hedge_winner_together: 'together',
  hedge_race_thaillm: 'raceThaillm',
  hedge_race_together: 'raceTogether',
  hedge_early_thaillm: 'earlyThaillm',
  hedge_early_together: 'earlyTogether',
} as const;

type Field = (typeof FIELD_BY_PROVIDER)[keyof typeof FIELD_BY_PROVIDER];

function emptyStat(): HedgeStat {
  return { calls: 0, totalMs: 0 };
}

function add(stat: HedgeStat, row: HedgeUsageRow): void {
  stat.calls += row.calls;
  stat.totalMs += row.totalMs;
}

function view(stat: HedgeStat): HedgeRaceStat {
  return {
    calls: stat.calls,
    avgMs: stat.calls ? Math.round(stat.totalMs / stat.calls) : 0,
  };
}

function dayKey(day: Date | string): string {
  return typeof day === 'string' ? day.slice(0, 10) : day.toISOString().slice(0, 10);
}

/** Split delayed THaLLE vs Together counters for the admin race panel. */
export function summarizeHedgeRace(rows: HedgeUsageRow[]): HedgeRaceReport {
  const totals: Record<Field, HedgeStat> = {
    started: emptyStat(),
    thaillm: emptyStat(),
    together: emptyStat(),
    raceThaillm: emptyStat(),
    raceTogether: emptyStat(),
    earlyThaillm: emptyStat(),
    earlyTogether: emptyStat(),
  };
  const byMode = new Map<string, Record<Field, HedgeStat>>();
  const daily = new Map<string, Record<Field, HedgeStat>>();

  const bucket = (map: Map<string, Record<Field, HedgeStat>>, key: string) => {
    const current = map.get(key) ?? {
      started: emptyStat(),
      thaillm: emptyStat(),
      together: emptyStat(),
      raceThaillm: emptyStat(),
      raceTogether: emptyStat(),
      earlyThaillm: emptyStat(),
      earlyTogether: emptyStat(),
    };
    map.set(key, current);
    return current;
  };

  for (const row of rows) {
    const field = FIELD_BY_PROVIDER[row.provider as keyof typeof FIELD_BY_PROVIDER];
    if (!field) continue;
    add(totals[field], row);
    add(bucket(byMode, row.model || 'live')[field], row);
    add(bucket(daily, dayKey(row.day))[field], row);
  }

  return {
    started: view(totals.started),
    thaillm: view(totals.thaillm),
    together: view(totals.together),
    raceThaillm: view(totals.raceThaillm),
    raceTogether: view(totals.raceTogether),
    earlyThaillm: view(totals.earlyThaillm),
    earlyTogether: view(totals.earlyTogether),
    byMode: [...byMode.entries()]
      .map(([mode, stat]) => ({
        mode,
        started: stat.started.calls,
        thaillm: stat.thaillm.calls,
        together: stat.together.calls,
        thaillmAvgMs: view(stat.thaillm).avgMs,
        togetherAvgMs: view(stat.together).avgMs,
        raceThaillm: stat.raceThaillm.calls,
        raceTogether: stat.raceTogether.calls,
        raceThaillmAvgMs: view(stat.raceThaillm).avgMs,
        raceTogetherAvgMs: view(stat.raceTogether).avgMs,
        earlyThaillm: stat.earlyThaillm.calls,
        earlyTogether: stat.earlyTogether.calls,
      }))
      .sort((a, b) => b.started - a.started || b.thaillm + b.together - (a.thaillm + a.together) || a.mode.localeCompare(b.mode)),
    daily: [...daily.entries()]
      .map(([day, stat]) => ({
        day,
        started: stat.started.calls,
        thaillm: stat.thaillm.calls,
        together: stat.together.calls,
        raceThaillm: stat.raceThaillm.calls,
        raceTogether: stat.raceTogether.calls,
      }))
      .sort((a, b) => b.day.localeCompare(a.day)),
  };
}
