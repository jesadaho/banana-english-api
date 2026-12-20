import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { attachAiDebug, readTurnAiDebug } from '../common/ai-debug';
import {
  bucketPercentile,
  summarizeTurnLatency,
  TURN_LATENCY_BUCKET_COUNT,
  turnAudioKind,
  turnLatencyBucket,
  turnLatencySessionLabel,
} from './turn-latency';

describe('turn latency', () => {
  it('maps sessions to the GA session_type labels', () => {
    assert.equal(turnLatencySessionLabel({ sessionType: 'training' }), 'lesson');
    assert.equal(turnLatencySessionLabel({ sessionType: 'simulation' }), 'mission');
    assert.equal(
      turnLatencySessionLabel({ sessionType: 'interactive_scenario' }),
      'interactive_scenario',
    );
    assert.equal(turnLatencySessionLabel({ sessionType: 'intro' }), 'intro');
    assert.equal(turnLatencySessionLabel({ sessionType: 'legacy', freeTalk: true }), 'free_talk');
    assert.equal(turnLatencySessionLabel({ sessionType: 'legacy', topicId: 'cafe' }), 'conversation');
  });

  it('tells ready clips from replies the app must speak live', () => {
    assert.equal(turnAudioKind({ aiResponse: 'Hi', audioUrl: 'https://x' }), 'clip');
    assert.equal(turnAudioKind({ aiResponse: 'Hi', audioUrl: null }), 'live');
    assert.equal(turnAudioKind({ aiResponse: '' }), 'none');
    assert.equal(
      turnAudioKind({ aiResponse: 'x', scene: { lines: [{ audioUrl: 'a' }, { audioUrl: 'b' }] } }),
      'clip',
    );
    assert.equal(
      turnAudioKind({ aiResponse: 'x', scene: { lines: [{ audioUrl: 'a' }, { textEn: 'b' }] } }),
      'live',
    );
  });

  it('buckets handler time and reads percentiles', () => {
    assert.equal(turnLatencyBucket(100), 0);
    assert.equal(turnLatencyBucket(999), 2);
    assert.equal(turnLatencyBucket(1000), 3);
    assert.equal(turnLatencyBucket(9000), TURN_LATENCY_BUCKET_COUNT - 1);
    const buckets = new Array<number>(TURN_LATENCY_BUCKET_COUNT).fill(0);
    buckets[2] = 5; // < 1000
    buckets[5] = 5; // < 3000
    assert.equal(bucketPercentile(buckets, 0.5), 1000);
    assert.equal(bucketPercentile(buckets, 0.9), 3000);
    assert.equal(bucketPercentile(new Array(TURN_LATENCY_BUCKET_COUNT).fill(0), 0.5), null);
  });

  it('splits handler time into LLM and the rest', () => {
    const empty = new Array<number>(TURN_LATENCY_BUCKET_COUNT).fill(0);
    const s = summarizeTurnLatency([
      { day: 'd', sessionType: 'lesson', audio: 'live', turns: 3, handlerMsSum: 6000, llmTurns: 3, llmMsSum: 4500, handlerBuckets: empty },
      { day: 'd', sessionType: 'lesson', audio: 'clip', turns: 1, handlerMsSum: 200, llmTurns: 0, llmMsSum: 0, handlerBuckets: empty },
    ]);
    assert.equal(s.turns, 4);
    assert.equal(s.handlerMs, 1550);
    assert.equal(s.llmMs, 1125);
    assert.equal(s.otherServerMs, 425);
    assert.equal(s.liveTtsShare, 0.75);
  });

  it('keeps AI timing off the JSON body but readable by the route', () => {
    const out = attachAiDebug({ aiResponse: 'Hi' }, false, { source: 'gemini', geminiMs: 1234, geminiAttempts: 1 } as never, performance.now());
    assert.equal(readTurnAiDebug(out)?.geminiMs, 1234);
    assert.deepEqual(JSON.parse(JSON.stringify(out)), { aiResponse: 'Hi' });
  });
});
