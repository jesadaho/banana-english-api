import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { hedgeTimeoutForMode, isThaiLlmTimeout, pickTimeoutFallback, THAI_TIMEOUT_AB_MS } from './thai-timeout-ab';

test('only timeout errors enter the timeout experiment', () => {
  assert.equal(THAI_TIMEOUT_AB_MS, 1200);
  assert.equal(isThaiLlmTimeout(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), true);
  assert.equal(isThaiLlmTimeout(new Error('ThaiLLM chat failed (HTTP 429)')), false);
  assert.equal(isThaiLlmTimeout(new Error('Invalid JSON')), false);
});

test('forced timeout fallback overrides random assignment', () => {
  assert.equal(pickTimeoutFallback('gemini'), 'gemini');
  assert.equal(pickTimeoutFallback('together'), 'together');
});

test('hedge waits longer for lesson and conversation only', () => {
  assert.equal(hedgeTimeoutForMode('assessment', 1200), 1200);
  assert.equal(hedgeTimeoutForMode('conversation', 1200), 1500);
  assert.equal(hedgeTimeoutForMode('lesson', 1200), 2000);
  assert.equal(hedgeTimeoutForMode('hints', 1200), 1200);
  assert.equal(hedgeTimeoutForMode('assessment', 5000), 1200);
});
