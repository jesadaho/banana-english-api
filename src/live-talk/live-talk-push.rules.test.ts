import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildOpenPushMessage,
  isQuietHour,
  liveTalkPushEnvAllowed,
  parseCooldownMin,
  parseOpenPushMode,
} from './live-talk-push.rules';

describe('live talk open push rules', () => {
  it('parses mode with in_app as the safe default', () => {
    assert.equal(parseOpenPushMode('all'), 'all');
    assert.equal(parseOpenPushMode(' OFF '), 'off');
    assert.equal(parseOpenPushMode('in_app'), 'in_app');
    assert.equal(parseOpenPushMode(undefined), 'in_app');
    assert.equal(parseOpenPushMode('everyone'), 'in_app');
  });

  it('parses cooldown', () => {
    assert.equal(parseCooldownMin('15'), 15);
    assert.equal(parseCooldownMin('x'), 30);
    assert.equal(parseCooldownMin(undefined), 30);
  });

  it('checks quiet hours in Bangkok time', () => {
    // 16:00Z = 23:00 Bangkok, 05:00Z = 12:00 Bangkok
    assert.equal(isQuietHour('22-8', new Date('2026-11-09T16:00:00Z')), true);
    assert.equal(isQuietHour('22-8', new Date('2026-11-09T05:00:00Z')), false);
    assert.equal(isQuietHour('off', new Date('2026-11-09T16:00:00Z')), false);
  });

  it('sends only from production', () => {
    assert.equal(liveTalkPushEnvAllowed({ RAILWAY_ENVIRONMENT_NAME: 'production' }), true);
    assert.equal(liveTalkPushEnvAllowed({ RAILWAY_ENVIRONMENT_NAME: 'staging' }), false);
    assert.equal(liveTalkPushEnvAllowed({}), false);
    assert.equal(liveTalkPushEnvAllowed({ LIVE_TALK_OPEN_PUSH_ENV: 'true' }), true);
  });

  it('builds a title-only message from the host name', () => {
    const msg = buildOpenPushMessage(' Gyoto ');
    assert.equal(msg.title, 'Gyoto is starting Live Talk! 🎙️');
    assert.equal(msg.body, '');
    assert.equal(buildOpenPushMessage('').title, 'A host is starting Live Talk! 🎙️');
  });
});
