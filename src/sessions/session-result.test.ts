import assert from 'node:assert/strict';
import { test } from 'node:test';
import { goalCounts, markGoalMet, OnceAtATime, sentenceForPhoto } from './session-result';

type Turn = { speaker: 'user' | 'ai'; textEn: string; metGoal?: boolean };
const me = (textEn: string, metGoal = false): Turn => ({ speaker: 'user', textEn, metGoal });

test('the photo gets the fullest short sentence that met a goal', () => {
  assert.equal(
    sentenceForPhoto([me('hello', true), me('my name is Mint', true), me('i very like go shopping mall yesterday')]),
    'My name is Mint.',
  );
});

test('a failed, Thai, long or missing answer never goes on the photo', () => {
  assert.equal(sentenceForPhoto([me('I want hot coffee one')]), '');
  assert.equal(sentenceForPhoto([me('ฉันชื่อ Mint', true)]), '');
  assert.equal(sentenceForPhoto([me('I am from Thailand and I live in a very big house', true)]), '');
  assert.equal(sentenceForPhoto([{ speaker: 'ai', textEn: 'Nice to meet you.', metGoal: true }]), '');
  assert.equal(sentenceForPhoto([]), '');
});

test('punctuation the learner has is kept', () => {
  assert.equal(sentenceForPhoto([me('I like your star!', true)]), 'I like your star!');
  assert.equal(sentenceForPhoto([me("i\u2019m from Thailand", true)]), 'I\u2019m from Thailand.');
});

test('only the turn that met a new goal is marked', () => {
  const turns = [me('hello'), { speaker: 'ai' as const, textEn: 'Hi!' }, me('erm')];
  markGoalMet(turns, { a: false, b: false }, { a: false, b: false });
  assert.equal(turns.some((t) => 'metGoal' in t && t.metGoal), false);
  markGoalMet(turns, { a: false, b: false }, { a: true, b: false });
  assert.equal((turns[2] as Turn).metGoal, true);
  assert.equal((turns[0] as Turn).metGoal, false);
});

test('goals are counted', () => {
  assert.deepEqual(goalCounts({ a: true, b: false, c: true }), { goalsDone: 2, goalsTotal: 3 });
  assert.deepEqual(goalCounts(undefined), { goalsDone: 0, goalsTotal: 0 });
});

test('asking twice at once does the work once, and a failure can be tried again', async () => {
  const once = new OnceAtATime<number>();
  let made = 0;
  const work = async () => { made += 1; await new Promise((r) => setTimeout(r, 5)); return made; };
  assert.deepEqual(await Promise.all([once.run('s', work), once.run('s', work)]), [1, 1]);
  await assert.rejects(once.run('s', async () => { throw new Error('down'); }));
  assert.equal(await once.run('s', work), 2);
});
