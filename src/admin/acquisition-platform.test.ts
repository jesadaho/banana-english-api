import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  acquisitionPlatform,
  latestFcmPlatformByUser,
  sourceDetailPlatformRows,
} from './acquisition-platform';

describe('acquisition platform', () => {
  it('prefers the saved app platform over the FCM token', () => {
    assert.equal(acquisitionPlatform('android', 'ios'), 'android');
    assert.equal(acquisitionPlatform('iOS', 'android'), 'ios');
  });

  it('falls back to the latest FCM platform', () => {
    assert.equal(acquisitionPlatform(null, 'android'), 'android');
    assert.equal(acquisitionPlatform('', 'iphone'), 'ios');
  });

  it('stays unknown when neither side names iOS or Android', () => {
    assert.equal(acquisitionPlatform(null, null), 'unknown');
    assert.equal(acquisitionPlatform('web', 'other'), 'unknown');
  });

  it('keeps the first token for each user', () => {
    const latest = latestFcmPlatformByUser([
      { userId: 'a', platform: 'android' },
      { userId: 'a', platform: 'ios' },
      { userId: 'b', platform: 'ios' },
    ]);
    assert.equal(latest.get('a'), 'android');
    assert.equal(latest.get('b'), 'ios');
  });
});

describe('sourceDetailPlatformRows', () => {
  it('splits each source follow-up by platform, biggest source first', () => {
    const rows = sourceDetailPlatformRows([
      { source: 'tiktok', detail: 'organic', platform: 'android' },
      { source: 'facebook', detail: 'ad', platform: 'ios' },
      { source: 'facebook', detail: 'ad', platform: 'android' },
      { source: ' facebook ', detail: 'organic', platform: 'unknown' },
      { source: 'facebook', detail: null, platform: 'ios' },
    ]);
    assert.deepEqual(rows, [
      { source: 'facebook', detail: 'ad', total: 2, platforms: { ios: 1, android: 1, unknown: 0 } },
      { source: 'facebook', detail: 'none', total: 1, platforms: { ios: 1, android: 0, unknown: 0 } },
      { source: 'facebook', detail: 'organic', total: 1, platforms: { ios: 0, android: 0, unknown: 1 } },
      { source: 'tiktok', detail: 'organic', total: 1, platforms: { ios: 0, android: 1, unknown: 0 } },
    ]);
  });

  it('skips unset sources and sources without any follow-up', () => {
    assert.deepEqual(
      sourceDetailPlatformRows([
        { source: null, detail: 'ad', platform: 'ios' },
        { source: 'google', detail: '', platform: 'ios' },
      ]),
      [],
    );
  });
});
