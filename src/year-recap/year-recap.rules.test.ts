import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cohortStandings, selectYearAchievement, type YearRecapInput } from './year-recap.rules';

const baseline: YearRecapInput = {
  stats: { speaking: 1248, streak: 32, practiceDays: 64 },
  rankings: {},
  practice: {},
};

test('primary group beats a stronger event and preserves the approved Level Test copy', () => {
  const card = selectYearAchievement({
    ...baseline,
    rankings: { speaking: { atOrAbove: 400, population: 5000 }, levelTest: { atOrAbove: 47, population: 1000 } },
    competitions: [{ kind: 'event', id: 'winter', name: 'Winter Challenge', atOrAbove: 1, population: 100 }],
    practice: { liveTalk: { total: 12, days: 7 } },
  });
  assert.equal(card?.kind, 'levelTest');
  assert.equal(card?.title, 'ดาวเด่นภาษาอังกฤษ');
  assert.equal(card?.headline, 'ปีนี้เราติด Top 5% ด้านการสนทนาภาษาอังกฤษ');
  assert.equal(card?.footer, 'ใน Banana English เลยนะ');
  assert.equal(card?.award, 'star');
  assert.equal(selectYearAchievement({
    ...baseline,
    rankings: {
      speaking: { atOrAbove: 1, population: 1000 },
      levelTest: { atOrAbove: 200, population: 1000 },
    },
  })?.kind, 'levelTest');
  assert.equal(selectYearAchievement({
    ...baseline,
    rankings: {
      speaking: { atOrAbove: 1, population: 1000 },
      levelTest: { atOrAbove: 251, population: 1000 },
    },
  })?.kind, 'speaking');
});

test('unrounded percent decides first and primary order breaks exact ties', () => {
  assert.equal(selectYearAchievement({
    ...baseline,
    rankings: { speaking: { atOrAbove: 49, population: 1000 }, streak: { atOrAbove: 48, population: 1000 } },
  })?.kind, 'streak');
  const speaking = selectYearAchievement({
    ...baseline,
    rankings: { speaking: { atOrAbove: 49, population: 1000 }, streak: { atOrAbove: 98, population: 2000 } },
  });
  assert.equal(speaking?.kind, 'speaking');
  assert.equal(speaking?.headline, 'ปีนี้เราติด Top 5% ที่ฝึกพูดมากที่สุด');
  assert.equal(speaking?.footer, 'ใน Banana English เลยนะ');
  assert.equal(selectYearAchievement({
    ...baseline,
    rankings: { practiceDays: { atOrAbove: 10, population: 100 } },
  })?.headline, 'ปีนี้เราติด Top 10% ด้านความขยัน');
});

test('event beats minigame at equal standing and eligible competition beats secondary', () => {
  const card = selectYearAchievement({
    ...baseline,
    rankings: { speaking: { atOrAbove: 26, population: 100 } },
    competitions: [
      { kind: 'minigame', id: 'a', name: 'Emoji Speak', atOrAbove: 1, population: 4 },
      { kind: 'event', id: 'b', name: 'Winter Challenge', atOrAbove: 2, population: 8 },
    ],
    practice: { liveTalk: { total: 12, days: 7 } },
  });
  assert.equal(card?.kind, 'event');
  assert.equal(card?.topPercent, 25);
  assert.match(card!.headline, /Winter Challenge/);
});

test('secondary uses active days and Live Talk deduped-room threshold', () => {
  const practice = {
    liveTalk: { total: 3, days: 3 },
    shadowing: { total: 86, days: 3 },
    dictation: { total: 120, days: 2 },
  };
  assert.equal(selectYearAchievement({ ...baseline, practice })?.kind, 'liveTalk');
  assert.equal(selectYearAchievement({
    ...baseline,
    practice: { ...practice, liveTalk: { total: 2, days: 4 } },
  })?.kind, 'shadowing');
});

test('CEFR, speaking, practice days and empty activity fall back in order', () => {
  assert.equal(selectYearAchievement({ ...baseline, cefr: 'B1' })?.kind, 'cefr');
  assert.equal(selectYearAchievement(baseline)?.title, 'คนกล้าที่เริ่มพูด');
  assert.equal(selectYearAchievement({
    ...baseline, stats: { speaking: 0, streak: 0, practiceDays: 4 },
  })?.title, 'นักเรียนผู้เริ่มต้น');
  assert.equal(selectYearAchievement({
    ...baseline, stats: { speaking: 0, streak: 0, practiceDays: 0 },
  }), null);
});

test('cohort ties include all peers with the same score', () => {
  const standings = cohortStandings(new Map([['a', 12], ['b', 12], ['c', 2], ['d', 0]]));
  assert.deepEqual(standings.get('a'), { atOrAbove: 2, population: 4 });
  assert.deepEqual(standings.get('a'), standings.get('b'));
  assert.deepEqual(standings.get('d'), { atOrAbove: 4, population: 4 });
});
