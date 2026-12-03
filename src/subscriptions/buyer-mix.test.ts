import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buyerMix } from './buyer-mix';

describe('buyerMix', () => {
  it('counts each paying user once and keeps a known device', () => {
    const mix = buyerMix([
      {
        userId: 'a',
        platform: 'ios',
        appPlatform: 'ios',
        ageRange: '25_34',
        source: 'tiktok',
      },
      {
        userId: 'a',
        platform: null,
        appPlatform: null,
        ageRange: '25_34',
        source: 'tiktok',
      },
      {
        userId: 'b',
        platform: null,
        appPlatform: 'android',
        ageRange: null,
        source: null,
      },
    ]);
    assert.equal(mix.buyers, 2);
    assert.deepEqual(mix.device, [
      { value: 'android', n: 1, pct: 50 },
      { value: 'ios', n: 1, pct: 50 },
    ]);
    assert.deepEqual(mix.age[0], { value: '25_34', n: 1, pct: 50 });
    assert.equal(mix.source.find((row) => row.value === 'unknown')?.n, 1);
  });
});
