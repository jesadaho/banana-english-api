import poolsJson from './in-on-at-pools.json';

export type InOnAtAnswer = 'in' | 'on' | 'at';
export type InOnAtTopicId = 'time' | 'place' | 'mix';

export type InOnAtItem = {
  id: string;
  /** `time` | `place` — the source pool. */
  topic: 'time' | 'place';
  /** Card prompt, e.g. `___ July.` (time) or `The book is ___ the table.` (place). */
  prompt: string;
  /** Thai gloss of the prompt, e.g. `___ ตอนเช้า`. */
  promptTh: string;
  /** The word that follows the preposition, e.g. `July`, `the table`. */
  word: string;
  answer: InOnAtAnswer;
  /** 1 easy · 2 medium · 3 hard. */
  level: number;
  /** Tricky item (Friday night, on the bus, at night…). */
  trap: boolean;
  category: string;
  /** One-line Thai reason shown after answering. */
  reasonTh: string;
  /** Full example sentence (same as prompt for place items). */
  sentence: string;
};

export type InOnAtTopic = {
  id: InOnAtTopicId;
  titleEn: string;
  titleTh: string;
  examplesEn: string;
  /** Topics that must be played first (client shows the card locked). */
  requires: InOnAtTopicId[];
  isNew: boolean;
  poolSize: number;
};

export const IN_ON_AT_BANANA_COST = 1;
export const IN_ON_AT_DEAL_COUNT = 7;
const MIN_TRAPS = 2;
const ANSWERS: InOnAtAnswer[] = ['in', 'on', 'at'];

export const IN_ON_AT_ITEMS: InOnAtItem[] = (
  poolsJson as { items: InOnAtItem[] }
).items;

export function inOnAtPoolFor(topicId: string): InOnAtItem[] {
  if (topicId === 'mix') return IN_ON_AT_ITEMS;
  return IN_ON_AT_ITEMS.filter((item) => item.topic === topicId);
}

export const IN_ON_AT_TOPICS: InOnAtTopic[] = [
  {
    id: 'time',
    titleEn: 'Time',
    titleTh: 'เวลา',
    examplesEn: 'in July · on Monday · at 7 a.m.',
    requires: [],
    isNew: false,
    poolSize: inOnAtPoolFor('time').length,
  },
  {
    id: 'place',
    titleEn: 'Place',
    titleTh: 'สถานที่',
    examplesEn: 'in Bangkok · on the table · at home',
    requires: [],
    isNew: true,
    poolSize: inOnAtPoolFor('place').length,
  },
  {
    id: 'mix',
    titleEn: 'Mix',
    titleTh: 'รวม',
    examplesEn: 'เวลา + สถานที่ ปนกัน',
    requires: ['time', 'place'],
    isNew: false,
    poolSize: IN_ON_AT_ITEMS.length,
  },
];

export function inOnAtTopicById(id: string): InOnAtTopic | undefined {
  return IN_ON_AT_TOPICS.find((t) => t.id === id);
}

function shuffle<T>(list: T[], random: () => number): T[] {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const MONTHS: Array<[string, string]> = [
  ['January', 'มกราคม'], ['February', 'กุมภาพันธ์'], ['March', 'มีนาคม'],
  ['April', 'เมษายน'], ['May', 'พฤษภาคม'], ['June', 'มิถุนายน'],
  ['July', 'กรกฎาคม'], ['August', 'สิงหาคม'], ['September', 'กันยายน'],
  ['October', 'ตุลาคม'], ['November', 'พฤศจิกายน'], ['December', 'ธันวาคม'],
];
const DAYS: Array<[string, string]> = [
  ['Monday', 'วันจันทร์'], ['Tuesday', 'วันอังคาร'], ['Wednesday', 'วันพุธ'],
  ['Thursday', 'วันพฤหัสบดี'], ['Friday', 'วันศุกร์'], ['Saturday', 'วันเสาร์'],
  ['Sunday', 'วันอาทิตย์'],
];

function pick<T>(list: readonly T[], random: () => number): T {
  return list[Math.floor(random() * list.length)];
}

/** Thai clock reading: 9 a.m. → 9 โมงเช้า, 2 p.m. → บ่าย 2, 9 p.m. → 3 ทุ่ม. */
function clockTh(hour: number, pm: boolean): string {
  if (!pm) return `${hour} โมงเช้า`;
  if (hour <= 3) return `บ่าย ${hour}`;
  if (hour <= 6) return `${hour} โมงเย็น`;
  return `${hour - 6} ทุ่ม`;
}

function ordinal(n: number): string {
  if (n % 100 >= 11 && n % 100 <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}

type WarmUpCard = { category: string; word: string; wordTh: string; sentence: string };

/** Easy, direct Time cards per answer; numbers, months and days are random. */
const TIME_WARM_UP: Record<InOnAtAnswer, Array<(r: () => number) => WarmUpCard | null>> = {
  in: [
    (r) => {
      const [m, th] = pick(MONTHS, r);
      return { category: 'month', word: m, wordTh: th, sentence: `My birthday is ___ ${m}.` };
    },
    (r) => {
      const [w, th] = pick(
        [['summer', 'ฤดูร้อน'], ['winter', 'ฤดูหนาว'], ['the rainy season', 'ฤดูฝน']] as const,
        r,
      );
      return { category: 'season', word: w, wordTh: th, sentence: `We go to the beach ___ ${w}.` };
    },
    (r) => {
      const [w, th] = pick(
        [['the morning', 'ตอนเช้า'], ['the afternoon', 'ตอนบ่าย'], ['the evening', 'ตอนเย็น']] as const,
        r,
      );
      return { category: 'part', word: w, wordTh: th, sentence: `I study English ___ ${w}.` };
    },
    (r) => {
      const y = String(2000 + Math.floor(r() * 31));
      return { category: 'year', word: y, wordTh: `ปี ${y}`, sentence: `I went to Japan ___ ${y}.` };
    },
  ],
  on: [
    (r) => {
      const [d, th] = pick(DAYS, r);
      return { category: 'day', word: d, wordTh: th, sentence: `The class is ___ ${d}.` };
    },
    (r) => {
      const [m, th] = pick(MONTHS, r);
      const n = 1 + Math.floor(r() * 28);
      const w = `${m} ${ordinal(n)}`;
      return { category: 'date', word: w, wordTh: `วันที่ ${n} ${th}`, sentence: `The party is ___ ${w}.` };
    },
    () => null, // a level-1 pool item (on my birthday)
  ],
  at: [
    (r) => {
      const pm = r() < 0.5;
      const hour = pm ? 1 + Math.floor(r() * 11) : 6 + Math.floor(r() * 6);
      const w = `${hour} ${pm ? 'p.m.' : 'a.m.'}`;
      return { category: 'clock', word: w, wordTh: clockTh(hour, pm), sentence: `Let's meet ___ ${w}` };
    },
    () => null, // a level-1 pool item (at noon / at midnight)
  ],
};

const POOL_FALLBACK_CATEGORY: Partial<Record<InOnAtAnswer, string>> = {
  on: 'special',
  at: 'point',
};

/**
 * The first three cards of a Time / Mix round: one easy in, on and at. The
 * kind (month, season, day, date, clock…) and its number / month / day are
 * random. Each reuses a level-1 pool item's id so "discovered" counts stay
 * within the pool.
 */
function timeWarmUp(random: () => number): InOnAtItem[] {
  const easy = (answer: InOnAtAnswer, category?: string) =>
    IN_ON_AT_ITEMS.filter(
      (i) =>
        i.topic === 'time' &&
        i.answer === answer &&
        !i.trap &&
        i.level === 1 &&
        (!category || i.category === category),
    );
  return ANSWERS.map((answer) => {
    const card = pick(TIME_WARM_UP[answer], random)(random);
    if (!card) {
      const fallback = easy(answer, POOL_FALLBACK_CATEGORY[answer]);
      return pick(fallback.length ? fallback : easy(answer), random);
    }
    const sameKind = easy(answer, card.category);
    const base = pick(sameKind.length ? sameKind : easy(answer), random);
    const end = /[.!?]$/.test(card.word) ? '' : '.';
    return {
      ...base,
      category: card.category,
      prompt: `___ ${card.word}${end}`,
      promptTh: `___ ${card.wordTh}`,
      word: card.word,
      sentence: card.sentence,
    };
  });
}

/** Place round warm-up: one plain in / on / at from the level-1 pool. */
function placeWarmUp(random: () => number): InOnAtItem[] {
  return ANSWERS.map((answer) =>
    pick(
      IN_ON_AT_ITEMS.filter(
        (i) => i.topic === 'place' && i.answer === answer && !i.trap && i.level === 1,
      ),
      random,
    ),
  );
}

/**
 * One round: three easy, direct warm-up cards (in / on / at, shuffled), then
 * the rest dealt by [dealBalanced].
 */
export function dealInOnAt(
  topicId: string,
  count = IN_ON_AT_DEAL_COUNT,
  random: () => number = Math.random,
): InOnAtItem[] {
  if (inOnAtPoolFor(topicId).length === 0) return [];
  if (count <= ANSWERS.length) return dealBalanced(topicId, count, random);
  const warmUp = shuffle(
    topicId === 'place' ? placeWarmUp(random) : timeWarmUp(random),
    random,
  );
  const rest = dealBalanced(
    topicId,
    count - warmUp.length,
    random,
    new Set(warmUp.map((w) => w.id)),
    // Mix warm-up is all Time, so lead the rest with Place.
    ['place', 'time'],
  );
  return [...warmUp, ...rest];
}

/**
 * One round: in / on / at as even as possible (3 / 2 / 2 for 7), at least
 * [MIN_TRAPS] trap items, then shuffled. Mix splits each answer between the
 * time and place pools.
 */
function dealBalanced(
  topicId: string,
  count: number,
  random: () => number,
  exclude: ReadonlySet<string> = new Set(),
  mixOrder: ReadonlyArray<'time' | 'place'> = ['time', 'place'],
): InOnAtItem[] {
  const pool = inOnAtPoolFor(topicId).filter((i) => !exclude.has(i.id));
  if (pool.length === 0) return [];
  const base = Math.max(1, Math.floor(count / ANSWERS.length));
  // A count that isn't a multiple of 3 gives the extra items to random answers.
  const extra = new Set(
    shuffle([...ANSWERS], random).slice(0, Math.max(0, count - base * ANSWERS.length)),
  );

  const picked: InOnAtItem[] = [];
  for (const answer of ANSWERS) {
    const perAnswer = base + (extra.has(answer) ? 1 : 0);
    const sources =
      topicId === 'mix'
        ? mixOrder.map((t) =>
            shuffle(
              pool.filter((i) => i.answer === answer && i.topic === t),
              random,
            ),
          )
        : [shuffle(pool.filter((i) => i.answer === answer), random)];
    let k = 0;
    while (picked.filter((p) => p.answer === answer).length < perAnswer) {
      const source = sources[k % sources.length];
      const next = source.shift();
      if (next) picked.push(next);
      if (sources.every((s) => s.length === 0)) break;
      k++;
    }
  }

  // Guarantee a few tricky items: swap non-trap picks for unused traps of
  // the same answer so the in/on/at balance stays intact.
  let traps = picked.filter((p) => p.trap).length;
  if (traps < MIN_TRAPS) {
    const used = new Set(picked.map((p) => p.id));
    const spare = shuffle(
      pool.filter((i) => i.trap && !used.has(i.id)),
      random,
    );
    for (const trap of spare) {
      if (traps >= MIN_TRAPS) break;
      const idx = picked.findIndex((p) => !p.trap && p.answer === trap.answer);
      if (idx < 0) continue;
      picked[idx] = trap;
      traps++;
    }
  }

  return shuffle(picked, random);
}
