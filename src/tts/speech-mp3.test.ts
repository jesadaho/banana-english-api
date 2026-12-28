import { runWithAppVersion } from '../common/request-app';
import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import { pcmToWav } from '../gemini/pcm-to-wav.util';
import { pcmToMp3, wavToMp3 } from './speech-mp3';
import { TEACHER_B_CLIP } from './tts-clip';
import { TtsClipCacheService } from './tts-clip-cache.service';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const speech = (seconds: number) => {
  const pcm = Buffer.alloc(48000 * seconds);
  for (let i = 0; i < pcm.length / 2; i++) {
    pcm.writeInt16LE(Math.round(8000 * Math.sin(i / 20) * Math.sin(i / 900)), i * 2);
  }
  return pcm;
};

/** Seconds the app reads out of the file: MPEG-2 frames of 576 samples at 24 kHz. */
function secondsInApp(mp3: Buffer): number {
  let frames = 0;
  let at = 0;
  while (at + 4 <= mp3.length) {
    assert.equal(mp3[at], 0xff, `frame ${frames} starts at ${at}`);
    assert.equal(mp3[at + 1] & 0xfe, 0xf2);
    assert.equal(mp3[at + 2] >> 4, 6, '48 kbps');
    at += 144 + ((mp3[at + 2] >> 1) & 1);
    frames++;
  }
  return (frames * 576) / 24000;
}

test('the app reads the right length from the file', async () => {
  const mp3 = await pcmToMp3(speech(3), 24000);
  assert.ok(Math.abs(secondsInApp(mp3) - 3) < 0.15);
  assert.ok(mp3.length < 20_000);
  assert.deepEqual(await wavToMp3(pcmToWav(speech(3))), mp3);
  assert.throws(() => wavToMp3(Buffer.from('mp3 already')), /not a WAV/);
});

const WAV_CLIP = 'https://x/tts%2Flive%2Fv1%2Fk.wav?alt=media';

function clips(made = false) {
  const calls: string[] = [];
  const uploads = new Map<string, Buffer>();
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${/\.mp3/.test(url) ? 'mp3' : 'wav'}`);
    if (init?.method === 'HEAD') return new Response(null, { status: made ? 200 : 404 });
    return new Response(new Uint8Array(pcmToWav(speech(1))));
  }) as typeof fetch;
  const service = new TtsClipCacheService(
    {
      ttsClip: {
        findUnique: async () => ({ textKey: 'k', status: 'ready', audioUrl: WAV_CLIP }),
        update: async () => assert.fail('the saved clip must not change'),
      },
    } as any,
    {} as any,
    {
      getStorageBucket: () => 'b',
      uploadPublicFile: async (path: string, body: Buffer) => {
        uploads.set(path, body);
        return { bucket: 'b', path };
      },
    } as any,
  );
  const url = () => service.urlFor('Nice to meet you.', TEACHER_B_CLIP);
  const ready = () => service.readyUrlFor('Nice to meet you.', TEACHER_B_CLIP);
  return { calls, uploads, url, ready };
}

test('older apps, and requests without a version, keep the saved clip', async () => {
  for (const version of [undefined, '1.0.365+365', '1.0.392+392', 'junk']) {
    const t = clips();
    assert.equal(await runWithAppVersion(version, t.url), WAV_CLIP);
    assert.equal(await runWithAppVersion(version, t.ready), WAV_CLIP);
    assert.deepEqual(t.calls, []);
    assert.equal(t.uploads.size, 0);
  }
});

test('newer apps get the clip as MP3, made once', async () => {
  const t = clips();
  const [a, b] = await runWithAppVersion('1.0.393+393', () => Promise.all([t.ready(), t.url()]));
  assert.match(a!, /v2%2F.*\.mp3/);
  assert.equal(a, b);
  assert.deepEqual(t.calls, ['HEAD mp3', 'GET wav']);
  assert.ok(Math.abs(secondsInApp([...t.uploads.values()][0]) - 1) < 0.15);
  assert.equal(await runWithAppVersion(undefined, t.url), WAV_CLIP);
});

test('an MP3 made before a restart is used again', async () => {
  const t = clips(true);
  assert.match((await runWithAppVersion('1.0.394+394', t.url))!, /\.mp3/);
  assert.deepEqual(t.calls, ['HEAD mp3']);
});

test('a clip that cannot be converted is spoken live instead', async () => {
  const t = clips();
  globalThis.fetch = (async () => new Response('', { status: 404 })) as typeof fetch;
  assert.equal(await runWithAppVersion('1.0.393', t.url), null);
});
