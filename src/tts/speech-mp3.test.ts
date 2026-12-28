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

test('an old WAV clip is converted once, then the MP3 is kept', async () => {
  const row: any = { textKey: 'k', status: 'ready', audioUrl: 'https://x/old.wav?alt=media' };
  let downloads = 0;
  globalThis.fetch = (async () => {
    downloads++;
    return new Response(new Uint8Array(pcmToWav(speech(1))));
  }) as typeof fetch;
  const uploads: Buffer[] = [];
  const service = new TtsClipCacheService(
    {
      ttsClip: {
        findUnique: async () => ({ ...row }),
        update: async ({ data }: any) => Object.assign(row, data),
      },
    } as any,
    {} as any,
    {
      uploadPublicFile: async (path: string, body: Buffer) => {
        uploads.push(body);
        return { bucket: 'b', path };
      },
    } as any,
  );
  const urls = await Promise.all([
    service.readyUrlFor('Nice to meet you.', TEACHER_B_CLIP),
    service.urlFor('Nice to meet you.', TEACHER_B_CLIP),
  ]);
  assert.match(urls[0]!, /\.mp3/);
  assert.equal(urls[0], urls[1]);
  assert.equal(await service.urlFor('Nice to meet you.', TEACHER_B_CLIP), urls[0]);
  assert.equal(downloads, 1);
  assert.ok(Math.abs(secondsInApp(uploads[0]) - 1) < 0.15);
});

test('a clip that cannot be converted is spoken live instead', async () => {
  globalThis.fetch = (async () => new Response('', { status: 404 })) as typeof fetch;
  const service = new TtsClipCacheService(
    {
      ttsClip: {
        findUnique: async () => ({ textKey: 'k', status: 'ready', audioUrl: 'https://x/a.wav' }),
      },
    } as any,
    {} as any,
    {} as any,
  );
  assert.equal(await service.urlFor('Nice to meet you.', TEACHER_B_CLIP), null);
});
