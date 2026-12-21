import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  acquisitionPlatform,
  latestFcmPlatformByUser,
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
