import assert from 'node:assert/strict';
import { test } from 'node:test';
import { speechBreakdown } from './admin-ga-errors.controller';

const row = (dims: string[], events: number, users: number) => ({ dims, events, users });

test('speechBreakdown splits no_speech by reason and source, and counts skipped takes', () => {
  const out = speechBreakdown({
    totals: [row(['stt_ok'], 6000, 400), row(['stt_error'], 2300, 300), row(['stt_skipped'], 700, 150)],
    sttByReason: [
      row(['no_speech', 'hallucination'], 900, 200),
      row(['no_speech', 'prompt_echo'], 800, 180),
      row(['no_speech', '(not set)'], 300, 90),
      row(['timeout', '(not set)'], 150, 40),
      row(['rate_limit', '(not set)'], 150, 30),
    ],
    sttBySource: [row(['no_speech', 'lesson'], 1500, 250), row(['no_speech', 'emoji_speak'], 500, 60), row(['timeout', 'lesson'], 150, 40)],
    skippedByReason: [row(['silent'], 600, 140), row(['too_short'], 100, 30)],
    skippedBySource: [row(['lesson'], 700, 150)],
    hasReason: true,
  });
  assert.equal(out.takes, 9000);
  assert.equal(out.noSpeech.events, 2000);
  assert.deepEqual(out.noSpeech.byReason.map((r) => r.key), ['hallucination', 'prompt_echo', '(not set)']);
  assert.deepEqual(out.noSpeech.bySource.map((r) => r.key), ['lesson', 'emoji_speak']);
  assert.equal(out.otherErrors.events, 300);
  assert.deepEqual(out.otherErrors.byType.map((r) => r.key), ['timeout', 'rate_limit']);
  assert.equal(out.skipped.events, 700);
  assert.equal(out.skipped.byReason[0].key, 'silent');
});

test('speechBreakdown without a registered reason dimension keeps one no_speech bucket', () => {
  const out = speechBreakdown({
    totals: [row(['stt_error'], 100, 10), row(['stt_skipped'], 40, 9)],
    sttByReason: [row(['no_speech'], 80, 8), row(['timeout'], 20, 2)],
    sttBySource: [],
    skippedByReason: [],
    skippedBySource: [],
    hasReason: false,
  });
  assert.deepEqual(out.noSpeech.byReason, [{ key: '(reason not registered)', events: 80, users: 8 }]);
  assert.deepEqual(out.skipped.byReason, [{ key: '(reason not registered)', events: 40, users: 9 }]);
  assert.equal(out.otherErrors.events, 20);
});
