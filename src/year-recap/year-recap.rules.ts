export const YEAR_RECAP_YEAR = 2026;
export type PrimaryMetric = 'speaking' | 'streak' | 'practiceDays' | 'levelTest';
export type PracticeKind = 'liveTalk' | 'shadowing' | 'dictation';
export type AchievementKind = PrimaryMetric | PracticeKind | 'event' | 'minigame' | 'cefr' | 'personal';
export type Award = 'gold' | 'star' | 'none';
export type Standing = { atOrAbove: number; population: number };
export type Competition = Standing & { kind: 'event' | 'minigame'; id: string; name: string };
export type Practice = { days: number; total: number };
export type YearRecapInput = {
  stats: { speaking: number; streak: number; practiceDays: number };
  rankings: Partial<Record<PrimaryMetric, Standing>>;
  competitions?: readonly Competition[];
  practice: Partial<Record<PracticeKind, Practice>>;
  cefr?: string | null;
};

export type YearAchievement = {
  kind: AchievementKind;
  title: string;
  headline: string;
  footer: string;
  topPercent: number | null;
  award: Award;
  cohortSize?: number;
};

const primary: readonly PrimaryMetric[] = ['speaking', 'streak', 'practiceDays', 'levelTest'];
const secondary: readonly PracticeKind[] = ['liveTalk', 'shadowing', 'dictation'];
const format = new Intl.NumberFormat('en-US');
const titles: Record<PrimaryMetric, readonly [string, string, string]> = {
  speaking: ['นักพูดตัวท็อป', 'ดาวเด่นสายพูด', 'สายฝึกพูด'],
  streak: ['ตำนานสตรีก', 'สายไฟติด', 'สายเรียนต่อเนื่อง'],
  practiceDays: ['ขาประจำตัวท็อป', 'สายฝึกพลังล้น', 'ขาประจำห้องฝึก'],
  levelTest: ['ตัวท็อปสายสนทนา', 'ดาวเด่นภาษาอังกฤษ', 'นักสนทนาดาวรุ่ง'],
};
const subjects: Record<Exclude<PrimaryMetric, 'speaking'>, string> = {
  streak: 'การฝึกต่อเนื่อง',
  practiceDays: 'ความขยัน',
  levelTest: 'การสนทนาภาษาอังกฤษ',
};

function eligible(standing: Standing | undefined): standing is Standing {
  return !!standing &&
    Number.isSafeInteger(standing.atOrAbove) &&
    Number.isSafeInteger(standing.population) &&
    standing.atOrAbove > 0 &&
    standing.atOrAbove <= Math.floor(standing.population / 4);
}

function beats(candidate: Standing, current: Standing) {
  return BigInt(candidate.atOrAbove) * BigInt(current.population) <
    BigInt(current.atOrAbove) * BigInt(candidate.population);
}

function ranked(
  kind: AchievementKind,
  standing: Standing,
  title: string,
  headline: string,
): YearAchievement {
  const topPercent = Math.ceil(standing.atOrAbove * 100 / standing.population);
  return {
    kind,
    title,
    headline,
    footer: 'ใน Banana English เลยนะ',
    topPercent,
    award: topPercent === 1 ? 'gold' : topPercent <= 5 ? 'star' : 'none',
    cohortSize: standing.population,
  };
}

function personal(kind: AchievementKind, title: string, headline: string): YearAchievement {
  return {
    kind,
    title,
    headline,
    footer: 'ใน Banana English เลยนะ',
    topPercent: null,
    award: 'none',
  };
}

export function selectYearAchievement(input: YearRecapInput): YearAchievement | null {
  let highest: { kind: PrimaryMetric; standing: Standing } | undefined;
  for (const kind of primary) {
    if (kind !== 'levelTest' && input.stats[kind] <= 0) continue;
    const standing = input.rankings[kind];
    // Level Test wins whenever it is in the top quarter, ahead of a better percentile elsewhere.
    if (eligible(standing) && (
      kind === 'levelTest' ||
      !highest ||
      (highest.kind !== 'levelTest' && beats(standing, highest.standing))
    )) {
      highest = { kind, standing };
    }
  }
  if (highest) {
    const { kind, standing } = highest;
    const percent = Math.ceil(standing.atOrAbove * 100 / standing.population);
    const title = titles[kind][percent === 1 ? 0 : percent <= 5 ? 1 : 2];
    const headline = kind === 'speaking'
      ? `ปีนี้เราติด Top ${percent}% ที่ฝึกพูดมากที่สุด`
      : `ปีนี้เราติด Top ${percent}% ด้าน${subjects[kind]}`;
    return ranked(kind, standing, title, headline);
  }

  let bestCompetition: Competition | undefined;
  for (const item of input.competitions ?? []) {
    if (!eligible(item)) continue;
    if (
      !bestCompetition || beats(item, bestCompetition) ||
      (!beats(bestCompetition, item) &&
        (item.kind !== bestCompetition.kind
          ? item.kind === 'event'
          : item.id < bestCompetition.id))
    ) {
      bestCompetition = item;
    }
  }
  if (bestCompetition) {
    const { kind, name, atOrAbove, population } = bestCompetition;
    return ranked(
      kind,
      bestCompetition,
      kind === 'event' ? 'ดาวเด่นอีเวนต์' : 'ดาวเด่นมินิเกม',
      `ปีนี้เราติด Top ${Math.ceil(atOrAbove * 100 / population)}% ใน ${name}`,
    );
  }

  let favorite: { kind: PracticeKind; value: Practice } | undefined;
  for (const kind of secondary) {
    const value = input.practice[kind];
    if (!value || value.total <= 0 || (kind === 'liveTalk' ? value.total < 3 : value.days < 3)) continue;
    if (!favorite || value.days > favorite.value.days) favorite = { kind, value };
  }
  if (favorite) {
    const count = format.format(favorite.value.total);
    switch (favorite.kind) {
      case 'liveTalk': return personal('liveTalk', 'ขาประจำ Live Talk', `ปีนี้เราจอย Live Talk ไป ${count} ห้อง`);
      case 'shadowing': return personal('shadowing', 'สายพูดตาม', `ปีนี้เราฝึกพูดตาม ${count} ประโยค`);
      case 'dictation': return personal('dictation', 'สายฟังจับคำ', `ปีนี้เราฝึกฟังแล้วเขียน ${count} ประโยค`);
    }
  }

  if (input.cefr) return personal('cefr', 'ก้าวใหม่ของเรา', `ปีนี้เราประเมินภาษาอังกฤษได้ระดับ ${input.cefr}`);
  if (input.stats.speaking > 0) {
    return personal('personal', 'คนกล้าที่เริ่มพูด', `ปีนี้เราฝึกพูด ${format.format(input.stats.speaking)} ประโยค`);
  }
  if (input.stats.practiceDays > 0) {
    return personal('personal', 'นักเรียนผู้เริ่มต้น', `ปีนี้เราฝึกอังกฤษไป ${format.format(input.stats.practiceDays)} วัน`);
  }
  return null;
}

/** Assign equal scores the same inclusive standing. Include eligible zeroes in the cohort. */
export function cohortStandings(scores: ReadonlyMap<string, number>): Map<string, Standing> {
  const sorted = [...scores].sort((a, b) => b[1] - a[1]);
  const standings = new Map<string, Standing>();
  let start = 0;
  while (start < sorted.length) {
    let end = start + 1;
    while (end < sorted.length && sorted[end]![1] === sorted[start]![1]) end++;
    for (let index = start; index < end; index++) {
      standings.set(sorted[index]![0], { atOrAbove: end, population: sorted.length });
    }
    start = end;
  }
  return standings;
}
