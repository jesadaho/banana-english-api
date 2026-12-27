import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { lessonAudioUpload, transcribeRailwayAudio } from './lesson-audio-upload';

test('plain AAC is passed through', () => {
  const bytes = Buffer.from('aac');
  assert.deepEqual(lessonAudioUpload(bytes, 'recording.m4a', 'audio/mp4'),
    { bytes, filename: 'recording.m4a', mime: 'audio/mp4' });
});

test('compressed WAV is decoded and invalid compressed input is rejected', () => {
  const wav = Buffer.alloc(44);
  wav.write('RIFF', 0); wav.write('WAVE', 8);
  const result = lessonAudioUpload(gzipSync(wav), 'recording.wav.gz', 'application/gzip');
  assert.deepEqual(result.bytes, wav);
  assert.equal(result.mime, 'audio/wav');
  assert.equal(result.filename, 'recording.wav');
  assert.throws(() => lessonAudioUpload(gzipSync(Buffer.from('bad')), 'recording.wav.gz', 'application/gzip'));
});

test('provider failure is marked as safe to retry before grading', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response('unavailable', { status: 503 });
  try {
    await assert.rejects(transcribeRailwayAudio(
      lessonAudioUpload(Buffer.from('aac'), 'recording.m4a', 'audio/mp4'), {},
    ), (error: any) => error.getResponse()?.code === 'AUDIO_TRANSCRIPTION_UNAVAILABLE');
  } finally { globalThis.fetch = original; }
});

test('STT deadline returns the safe fallback response before grading', async () => {
  const original = globalThis.fetch;
  const keepAlive = setTimeout(() => {}, 1000);
  globalThis.fetch = async (_url, options) => new Promise((_resolve, reject) => {
    options!.signal!.addEventListener('abort', () => reject(new Error('timeout')), { once: true });
  });
  try {
    await assert.rejects(transcribeRailwayAudio(
      lessonAudioUpload(Buffer.from('aac'), 'recording.m4a', 'audio/mp4'), {}, false, 20,
    ), (error: any) => error.getStatus() === 502 &&
      error.getResponse()?.code === 'AUDIO_TRANSCRIPTION_UNAVAILABLE');
  } finally {
    clearTimeout(keepAlive);
    globalThis.fetch = original;
  }
});
