import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { latencySlice, roundLatencyMs } from './admin-latency';

describe('admin latency', () => {
  it('rounds registered averages and leaves missing metrics empty', () => {
    assert.equal(roundLatencyMs(1840.6), 1841);
    assert.equal(roundLatencyMs(null), null);
    assert.deepEqual(latencySlice([12, 5, 2100.4, 900.2], ['latency_ms', 'stt_ms']), {
      events: 12,
      users: 5,
      latencyMs: 2100,
      sttMs: 900,
      responseMs: null,
    });
  });
});
