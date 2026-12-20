import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseSttWordAttempt, rankSttWords } from './stt-word-attempt';

describe('parseSttWordAttempt', () => {
  it('keeps a scored miss and lowercases the expected word', () => {
    const parsed = parseSttWordAttempt({
      activity: 'emoji_speak',
      contentId: 'fnd_v7_u10n02',
      expected: 'Tea',
      heard: ' T. ',
      matched: false,
      provider: 'DeepInfra',
      reason: 'scored',
    });
    assert.deepEqual(parsed, {
      activity: 'emoji_speak',
      contentId: 'fnd_v7_u10n02',
      expected: 'tea',
      heard: 'T.',
      matched: false,
      provider: 'deepinfra',
      reason: 'scored',
    });
  });

  it('stores a silent take as an empty miss', () => {
    const parsed = parseSttWordAttempt({
      activity: 'new_words',
      expected: 'tea',
      heard: 'should be ignored',
      matched: true,
      reason: 'no_speech',
    });
    assert.equal(parsed?.heard, '');
    assert.equal(parsed?.matched, false);
  });

  it('rejects an unknown activity', () => {
    assert.equal(
      parseSttWordAttempt({
        activity: 'free_talk',
        expected: 'tea',
        heard: 'tea',
        matched: true,
      }),
      null,
    );
  });

  it('keeps Together as the provider name', () => {
    const parsed = parseSttWordAttempt({
      activity: 'emoji_speak',
      expected: 'tea',
      heard: 'play',
      matched: false,
      provider: 'Together',
      reason: 'scored',
    });
    assert.equal(parsed?.provider, 'together');
  });
});

describe('rankSttWords', () => {
  it('ranks the expected word with the most misses and keeps heard forms', () => {
    const ranked = rankSttWords([
      { userId: 'a', expected: 'tea', heard: 'T.', matched: false },
      { userId: 'b', expected: 'tea', heard: 'T.', matched: false },
      { userId: 'a', expected: 'tea', heard: '', matched: false },
      { userId: 'c', expected: 'tea', heard: 'tea', matched: true },
      { userId: 'a', expected: 'coffee', heard: 'coffee', matched: true },
      { userId: 'b', expected: 'coffee', heard: 'copy', matched: false },
      { userId: 'b', expected: 'book', heard: 'book', matched: true },
    ]);

    assert.equal(ranked.length, 2);
    assert.equal(ranked[0].expected, 'tea');
    assert.equal(ranked[0].misses, 3);
    assert.equal(ranked[0].attempts, 4);
    assert.equal(ranked[0].users, 3);
    assert.deepEqual(ranked[0].heard, [
      { heard: 't.', count: 2 },
      { heard: '(empty)', count: 1 },
    ]);
    assert.equal(ranked[1].expected, 'coffee');
    assert.equal(ranked[1].misses, 1);
  });
});
