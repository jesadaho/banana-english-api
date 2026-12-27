import { Logger } from '@nestjs/common';
import { join } from 'node:path';
import * as ort from 'onnxruntime-web';

const logger = new Logger('WavVad');
const SAMPLE_RATE = 16000;
const FRAME = 512;
const CONTEXT = 64;
const THRESHOLD = 0.35;
const SILENCE_MS = 800;
const PAD_MS = 300;

type Wav = {
  pcm: Buffer;
  rate: number;
  channels: number;
};

export type VadResult = {
  audio: Buffer;
  originalMs: number;
  outputMs: number;
  speechDetected: boolean;
};

let sessionPromise: Promise<ort.InferenceSession> | undefined;
let retryAfter = 0;

function getSession(): Promise<ort.InferenceSession> {
  if (Date.now() < retryAfter) {
    return Promise.reject(new Error('VAD initialization cooling down'));
  }
  if (!sessionPromise) {
    // A single WASM thread also works in the Alpine production image.
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    sessionPromise = ort.InferenceSession.create(
      join(__dirname, 'silero-vad.onnx'),
      { executionProviders: ['wasm'] },
    ).catch((error: unknown) => {
      sessionPromise = undefined;
      retryAfter = Date.now() + 60_000;
      throw error;
    });
  }
  return sessionPromise;
}

// Only handle uncompressed 16-bit PCM WAV. Other encodings pass through.
function readWav(input: Buffer): Wav | undefined {
  if (input.length < 44 || input.toString('ascii', 0, 4) !== 'RIFF' ||
      input.toString('ascii', 8, 12) !== 'WAVE') return undefined;
  let rate = 0;
  let channels = 0;
  let pcm: Buffer | undefined;
  for (let offset = 12; offset + 8 <= input.length;) {
    const id = input.toString('ascii', offset, offset + 4);
    const size = input.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (size > input.length - start) return undefined;
    if (id === 'fmt ' && size >= 16) {
      if (input.readUInt16LE(start) !== 1 || input.readUInt16LE(start + 14) !== 16) {
        return undefined;
      }
      channels = input.readUInt16LE(start + 2);
      rate = input.readUInt32LE(start + 4);
      if (input.readUInt16LE(start + 12) !== channels * 2) return undefined;
    }
    if (id === 'data' && !pcm) pcm = input.subarray(start, start + size);
    offset = start + size + (size & 1);
  }
  if (!pcm || (channels !== 1 && channels !== 2) || rate < 8000 || rate > 48000 ||
      pcm.length === 0 || pcm.length % (channels * 2) !== 0) return undefined;
  return { pcm, rate, channels };
}

function toModelSamples(wav: Wav): Float32Array {
  const frames = wav.pcm.length / (wav.channels * 2);
  const count = Math.floor(frames * SAMPLE_RATE / wav.rate);
  const result = new Float32Array(count);
  const sample = (frame: number): number => {
    let sum = 0;
    for (let c = 0; c < wav.channels; c++) {
      sum += wav.pcm.readInt16LE((frame * wav.channels + c) * 2);
    }
    return sum / (32768 * wav.channels);
  };
  for (let i = 0; i < count; i++) {
    const position = i * wav.rate / SAMPLE_RATE;
    const left = Math.floor(position);
    const right = Math.min(left + 1, frames - 1);
    const fraction = position - left;
    result[i] = sample(left) * (1 - fraction) + sample(right) * fraction;
  }
  return result;
}

function encodeWav(pcm: Buffer, rate: number, channels: number): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export async function trimWavWithVad(input: Buffer): Promise<VadResult | undefined> {
  const wav = readWav(input);
  if (!wav) return undefined;
  const samples = toModelSamples(wav);
  const originalMs = Math.round(wav.pcm.length / (wav.rate * wav.channels * 2) * 1000);
  const session = await getSession();
  let state: ort.Tensor = new ort.Tensor('float32', new Float32Array(2 * 128), [2, 1, 128]);
  const rate = new ort.Tensor('int64', BigInt64Array.of(BigInt(SAMPLE_RATE)), []);
  let context = new Float32Array(CONTEXT);
  const hits: Array<{ start: number; end: number }> = [];
  for (let pos = 0; pos < samples.length; pos += FRAME) {
    const frame = new Float32Array(CONTEXT + FRAME);
    frame.set(context);
    frame.set(samples.subarray(pos, pos + FRAME), CONTEXT);
    const output = await session.run({
      input: new ort.Tensor('float32', frame, [1, CONTEXT + FRAME]),
      state,
      sr: rate,
    });
    state = output.stateN as ort.Tensor;
    context = frame.slice(FRAME, FRAME + CONTEXT);
    if (Number(output.output.data[0]) >= THRESHOLD) {
      const start = pos * 1000 / SAMPLE_RATE;
      const end = Math.min(pos + FRAME, samples.length) * 1000 / SAMPLE_RATE;
      const previous = hits[hits.length - 1];
      if (previous && start - previous.end <= SILENCE_MS) previous.end = end;
      else hits.push({ start, end });
    }
  }
  // Keep the original if VAD misses a quiet or very short utterance.
  if (!hits.length) return { audio: input, originalMs, outputMs: originalMs, speechDetected: false };
  const ranges: Array<{ start: number; end: number }> = [];
  for (const hit of hits) {
    const start = Math.max(0, hit.start - PAD_MS);
    const end = Math.min(originalMs, hit.end + PAD_MS);
    const previous = ranges[ranges.length - 1];
    if (previous && start <= previous.end) previous.end = Math.max(previous.end, end);
    else ranges.push({ start, end });
  }
  const block = wav.channels * 2;
  const pieces = ranges.map(({ start, end }) => wav.pcm.subarray(
    Math.floor(start * wav.rate / 1000) * block,
    Math.min(wav.pcm.length, Math.ceil(end * wav.rate / 1000) * block),
  ));
  const pcm = Buffer.concat(pieces);
  const outputMs = Math.round(pcm.length / (wav.rate * block) * 1000);
  if (outputMs >= originalMs) {
    return { audio: input, originalMs, outputMs: originalMs, speechDetected: true };
  }
  return { audio: encodeWav(pcm, wav.rate, wav.channels), originalMs, outputMs, speechDetected: true };
}
