import assert from 'node:assert/strict';
import test from 'node:test';
import {
  acceptsHint, hintFor, lastMissedWord, retryHintEnabled, wordFromPrompt,
} from './expected-word';

const word = (w: string, contentId: string | null = null) => ({ word: w, contentId });
const db = (row: unknown) =>
  ({ sttWordAttempt: { findFirst: async () => row } }) as never;

test('a hinted retry replaces a misheard short word', () => {
  assert.equal(acceptsHint('Hi.', 'tired.', word('tired')), true);
  assert.equal(acceptsHint("He's too.", 'teacher.', word('teacher')), true);
});

test('noise never becomes the word', () => {
  for (const noise of ['Thank you.', '♪', '-', 'you', 'Bye.']) {
    assert.equal(acceptsHint(noise, 'teacher.', word('teacher')), false, noise);
  }
});

test('sentences and other taught words stay as heard', () => {
  assert.equal(acceptsHint('I go to school every day', 'book.', word('book')), false);
  assert.equal(acceptsHint('Good.', 'great.', word('Great', 'new_words_praise')), false);
  assert.equal(acceptsHint('create', 'great.', word('Great', 'new_words_praise')), true);
  assert.equal(acceptsHint('tired', 'tired.', word('tired')), false);
  assert.equal(acceptsHint('Hi.', 'high.', word('tired')), false);
  assert.equal(acceptsHint('bag', 'book.', word('book', 'fnd_v7_u05n02')), false);
  assert.equal(acceptsHint('beck', 'bag.', word('bag', 'fnd_v7_u05n02')), true);
});

test('only a fresh miss of a short word gives a hint', async () => {
  const miss = { expected: 'aunt', contentId: 'p', matched: false };
  assert.deepEqual(await lastMissedWord(db(miss), 'u'), word('aunt', 'p'));
  assert.equal(await lastMissedWord(db({ ...miss, matched: true }), 'u'), null);
  assert.equal(await lastMissedWord(db({ ...miss, expected: 'I go to school now' }), 'u'), null);
  assert.equal(await lastMissedWord(db(null), 'u'), null);
});

test('newer apps name the word in the prompt', () => {
  assert.equal(wordFromPrompt(hintFor('aunt')), 'aunt');
  assert.equal(wordFromPrompt('Letters: A B'), null);
  assert.equal(wordFromPrompt(undefined), null);
});

test('the switch turns it off', () => {
  assert.equal(retryHintEnabled({ STT_RETRY_HINT: 'off' }), false);
  assert.equal(retryHintEnabled({}), true);
});
