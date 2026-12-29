import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  clipChannelOf,
  defaultDictationHide,
  guessClipCategory,
  limitDictationHide,
  normalizeClipCategory,
  normalizeDictation,
  normalizeHighlights,
  parseTranscript,
  parseYoutubeId,
  pickRecommendedClips,
  recommendedClipLevel,
  sortClipsForLearner,
  validateTimedLines,
} from './clips.rules';

describe('clips rules', () => {
  it('maps titles and Parroto hints to the Clips tab rails', () => {
    assert.equal(guessClipCategory('TOEIC Listening Practice 1'), 'toeic');
    assert.equal(guessClipCategory('IELTS Listening Section 2'), 'ielts');
    assert.equal(guessClipCategory('English in a Minute: Fair and Square'), 'learning');
    assert.equal(guessClipCategory('Kiki\'s Delivery Service Trailer', 'Movie short clip'), 'cartoons');
    assert.equal(guessClipCategory('Crazy Rich Asians Meeting His Mother Scene', 'Movie short clip'), 'movies');
    assert.equal(guessClipCategory('Emma Watson Plays With Kittens', 'Entertainment'), 'celebs');
    assert.equal(guessClipCategory('A1 English Listening Practice - Pets', 'Listening Time'), 'listening');
    assert.equal(guessClipCategory('How to Improve Spelling', 'Learning resources'), 'learning');
    assert.equal(normalizeClipCategory('tips'), 'learning');
    assert.equal(guessClipCategory('Why Fear Doesn\'t Hold Me Back | Charlie Day', 'motivation'), 'motivation');
    assert.equal(guessClipCategory('Jack Ma life lesson', 'YouTube · Goalcast'), 'motivation');
    assert.equal(guessClipCategory('What day is it today?', 'Daily English Conversation'), 'daily');
    assert.equal(normalizeClipCategory('news'), 'learning');
    assert.equal(normalizeClipCategory('stories'), 'cartoons');
  });

  it('parses YouTube ids from common URLs', () => {
    assert.equal(parseYoutubeId('https://youtu.be/dQw4w9WgXcQ?t=3'), 'dQw4w9WgXcQ');
    assert.equal(parseYoutubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=x'), 'dQw4w9WgXcQ');
    assert.equal(parseYoutubeId('https://youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.equal(parseYoutubeId('dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.equal(parseYoutubeId('https://example.com'), null);
  });

  it('parses SRT with times and plain text without', () => {
    const srt = '1\n00:00:01,000 --> 00:00:02,500\nHi! What can I get\nfor you?\n\n2\n00:00:03,000 --> 00:00:04,000\nHmm, let me think.';
    assert.deepEqual(parseTranscript(srt), [
      { startMs: 1000, endMs: 2500, text: 'Hi! What can I get for you?' },
      { startMs: 3000, endMs: 4000, text: 'Hmm, let me think.' },
    ]);
    assert.deepEqual(parseTranscript('Hello there.\n\nBye!'), [
      { startMs: 0, endMs: 0, text: 'Hello there.' },
      { startMs: 0, endMs: 0, text: 'Bye!' },
    ]);
  });

  it('validates timing', () => {
    assert.equal(validateTimedLines([]), 'no_sentences');
    assert.equal(validateTimedLines([{ startMs: 0, endMs: 0, text: 'x' }]), 'bad_time_1');
    assert.equal(
      validateTimedLines([
        { startMs: 2000, endMs: 3000, text: 'a' },
        { startMs: 1000, endMs: 1500, text: 'b' },
      ]),
      'out_of_order_2',
    );
    assert.equal(validateTimedLines([{ startMs: 0, endMs: 900, text: 'ok' }]), null);
  });

  it('hides every word in short lines, key words in long ones', () => {
    assert.deepEqual(defaultDictationHide('Can I get a large latte?'), [0, 1, 2, 3, 4, 5]);
    const long = 'I usually take the bus to work because the traffic is terrible';
    const hide = defaultDictationHide(long);
    assert.ok(hide.length <= 6 && hide.length > 0);
    assert.ok(!hide.includes(3)); // "the"
  });

  it('normalizes dictation and drops distractors that are in the line', () => {
    const d = normalizeDictation({ hide: [4, 99, 4], distractors: ['lunch', 'large', ' '] }, 'Can I get a large latte?');
    assert.deepEqual(d, { hide: [4], distractors: ['lunch'] });
  });

  it('keeps valid non-overlapping phrase/pattern highlights', () => {
    const line = 'I need to figure out what to do next';
    const h = normalizeHighlights(
      [
        { start: 3, end: 5, kind: 'phrase', labelTh: 'figure out = คิดออก' },
        { start: 4, end: 7, kind: 'pattern', labelTh: 'overlap' },
        { start: 0, end: 1, kind: 'phrase', labelTh: 'too short' },
        { start: 5, end: 8, kind: 'pattern', labelTh: 'what to do = จะทำอะไร' },
        { start: 0, end: 2, kind: 'nope', labelTh: 'bad kind' },
      ],
      line,
    );
    assert.deepEqual(h, [
      { start: 3, end: 5, kind: 'phrase', labelTh: 'figure out = คิดออก' },
      { start: 5, end: 8, kind: 'pattern', labelTh: 'what to do = จะทำอะไร' },
    ]);
  });

  it('caps dictation blanks on long lines, keeping longer words', () => {
    const t = 'I told you that we would never ever go back there again, right?';
    const d = normalizeDictation({ hide: Array.from({ length: 13 }, (_, i) => i), distractors: [] }, t);
    assert.equal(d.hide.length, 6);
    assert.ok(!d.hide.includes(0));
    assert.deepEqual(limitDictationHide(['To', 'go,', 'please.'], [0, 1, 2]), [0, 1, 2]);
  });
});

describe('clipChannelOf', () => {
  it('maps credit lines to channel tiles', () => {
    assert.equal(clipChannelOf('YouTube · BBC Learning English'), 'bbc');
    assert.equal(clipChannelOf('Voice of America (VOA Learning English) · public domain'), 'voa');
    assert.equal(clipChannelOf('YouTube · Listening Time'), 'listening_time');
    assert.equal(clipChannelOf(''), 'banana');
    assert.equal(clipChannelOf('YouTube · Netflix'), null);
  });
});

describe('recommended clips', () => {
  it('picks the level from practice, then Level Test, then survey', () => {
    assert.equal(recommendedClipLevel({ practisedLevels: ['B1', 'B1', 'A2'] }), 'B1');
    assert.equal(recommendedClipLevel({ practisedLevels: [], placementBand: 'Seed++' }), 'A1');
    assert.equal(recommendedClipLevel({ practisedLevels: [], placementBand: 'B1' }), 'B1');
    assert.equal(recommendedClipLevel({ practisedLevels: [], selfReported: 'advanced' }), 'B2');
    assert.equal(recommendedClipLevel({ practisedLevels: [] }), 'A2');
    // Placement beats clips the learner happened to try.
    assert.equal(
      recommendedClipLevel({ practisedLevels: ['B1', 'B1'], placementBand: 'A1' }),
      'A1',
    );
    assert.equal(
      recommendedClipLevel({ practisedLevels: ['B1'], selfReported: 'beginner' }),
      'A1',
    );
  });
  it('orders own level, then harder, then easier; skips started clips', () => {
    const clips = [
      { id: 'a', level: 'B2' },
      { id: 'b', level: 'A2' },
      { id: 'c', level: 'B1' },
      { id: 'd', level: 'A2' },
      { id: 'e', level: 'A1' },
    ];
    const got = pickRecommendedClips(clips, {
      level: 'A2',
      startedIds: new Set(['d']),
      popularity: () => 0,
    }).map((c) => c.id);
    assert.deepEqual(got, ['b', 'c', 'a', 'e']);
  });
  it('sortClipsForLearner: own level, harder levels, then easier; popularity within a level', () => {
    const clips = [
      { id: 'a', level: 'B2' },
      { id: 'b', level: 'A2' },
      { id: 'c', level: 'B1' },
      { id: 'd', level: 'A2' },
      { id: 'e', level: 'A1' },
    ];
    const views: Record<string, number> = { b: 10, d: 50, c: 5, e: 99, a: 1 };
    const out = sortClipsForLearner(clips, { level: 'A2', popularity: (c) => views[c.id] });
    assert.deepEqual(out.map((c) => c.id), ['d', 'b', 'c', 'a', 'e']);
  });
});
