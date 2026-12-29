import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { liveKitConfigForRoom, liveKitProjectForRoom, newLiveKitRoomName } from './live-talk.token';
import { createLiveKitRoomAllocator, fetchLiveKitOccupancy, sendLiveKitData } from './live-talk.livekit';

const env = {
  LIVEKIT_URL: 'wss://primary.example',
  LIVEKIT_API_KEY: 'primary-key',
  LIVEKIT_API_SECRET: 'primary-secret',
  LIVEKIT_URL_2: 'wss://secondary.example',
  LIVEKIT_API_KEY_2: 'secondary-key',
  LIVEKIT_API_SECRET_2: 'secondary-secret',
};

describe('LiveKit projects', () => {
  it('keeps existing rooms on primary and routes secondary rooms consistently', () => {
    assert.equal(liveKitProjectForRoom('lt_old'), 'primary');
    assert.equal(liveKitConfigForRoom('lt2_new', env)?.url, env.LIVEKIT_URL_2);
    assert.equal(liveKitConfigForRoom('lt2_new', { ...env, LIVEKIT_API_SECRET_2: '' }), null);
    const primaryOnly = { ...env, LIVEKIT_API_SECRET_2: '' };
    assert.match(newLiveKitRoomName(), /^lt_/);
  });

  it('fails over on room creation errors and respects the cooldown', async () => {
    const allocate = createLiveKitRoomAllocator();
    const attempts: string[] = [];
    let time = 1000;
    const fetchFn = (async (url: string) => {
      attempts.push(url);
      return new Response('{}', { status: attempts.length === 1 ? 429 : 200 });
    }) as unknown as typeof fetch;
    const room = await allocate(env, fetchFn, () => time);
    assert.ok(room);
    assert.equal(attempts.length, 2);
    assert.notEqual(new URL(attempts[0]!).host, new URL(attempts[1]!).host);
    const failedHost = new URL(attempts[0]!).host;
    attempts.length = 0;
    const next = await allocate(env, (async (url: string) => {
      assert.notEqual(new URL(url).host, failedHost);
      return new Response('{}');
    }) as unknown as typeof fetch, () => time);
    assert.ok(next);
    time += 30_001;
    const primaryOnly = { ...env, LIVEKIT_API_SECRET_2: '' };
    assert.ok(await allocate(primaryOnly, (async () => new Response('{}')) as unknown as typeof fetch, () => time));
  });

  it('returns unavailable when both projects fail', async () => {
    const allocate = createLiveKitRoomAllocator();
    const fail = (async () => new Response('{}', { status: 503 })) as unknown as typeof fetch;
    assert.equal(await allocate(env, fail), null);
    let calls = 0;
    assert.equal(await allocate(env, (async () => { calls++; return new Response('{}'); }) as unknown as typeof fetch), null);
    assert.equal(calls, 0);
  });

  it('sends room data to the matching project', async () => {
    const urls: string[] = [];
    const fetchFn = (async (url: string) => {
      urls.push(url);
      return new Response('{}');
    }) as unknown as typeof fetch;
    assert.equal(await sendLiveKitData('lt2_new', '{}', 'game', [], env, fetchFn), true);
    assert.match(urls[0]!, /^https:\/\/secondary\.example\//);
  });

  it('merges occupancy and skips sweeping if either project fails', async () => {
    const fetchFn = (async (url: string) => new Response(JSON.stringify({
      rooms: [{ name: url.includes('secondary') ? 'lt2_new' : 'lt_old', numParticipants: 2 }],
    }))) as unknown as typeof fetch;
    const result = await fetchLiveKitOccupancy(env, fetchFn);
    assert.equal(result?.get('lt_old'), 2);
    assert.equal(result?.get('lt2_new'), 2);
    const failing = (async (url: string) => new Response('{}', {
      status: url.includes('secondary') ? 503 : 200,
    })) as unknown as typeof fetch;
    assert.equal(await fetchLiveKitOccupancy(env, failing), null);
  });
});
