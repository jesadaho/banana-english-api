/**
 * Joining a learner's name into recorded sentences. Everything here is mono
 * speech at {@link NAME_AUDIO_RATE}, as floats from -1 to 1.
 */
export const NAME_AUDIO_RATE = 24000;

const HOP = 240;

export function pcmToFloats(pcm: Buffer): Float32Array {
  const out = new Float32Array(Math.floor(pcm.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = pcm.readInt16LE(i * 2) / 32768;
  return out;
}

export function floatsToPcm(samples: Float32Array): Buffer {
  const out = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]));
    out.writeInt16LE(Math.round(value * 32767), i * 2);
  }
  return out;
}

/** Samples of a 16-bit mono WAV, wherever its data chunk starts. */
export function wavPcm(wav: Buffer): Buffer {
  if (wav.toString('latin1', 0, 4) !== 'RIFF') return wav;
  let at = 12;
  while (at + 8 <= wav.length) {
    const id = wav.toString('latin1', at, at + 4);
    const size = wav.readUInt32LE(at + 4);
    if (id === 'data') return wav.subarray(at + 8, Math.min(wav.length, at + 8 + size));
    at += 8 + size + (size % 2);
  }
  throw new Error('WAV has no data chunk');
}

function loudness(samples: Float32Array): number[] {
  const out: number[] = [];
  for (let i = 0; i + HOP <= samples.length; i += HOP) {
    let sum = 0;
    for (let j = i; j < i + HOP; j++) sum += samples[j] * samples[j];
    out.push(Math.sqrt(sum / HOP));
  }
  return out;
}

/** Cuts the silence at both ends and brings every clip to the same loudness. */
export function trimAndLevel(samples: Float32Array): Float32Array {
  const levels = loudness(samples);
  const top = Math.max(0, ...levels);
  if (top < 0.003) throw new Error('clip is silent');
  const first = levels.findIndex((v) => v > top * 0.03);
  let last = levels.length - 1;
  while (last > first && levels[last] <= top * 0.03) last--;
  const out = samples.slice(Math.max(0, first - 3) * HOP, (last + 7) * HOP);

  const voiced = levels.filter((v) => v > top * 0.15);
  const rms = Math.sqrt(voiced.reduce((sum, v) => sum + v * v, 0) / voiced.length);
  const gain = 0.11 / rms;
  for (let i = 0; i < out.length; i++) out[i] = Math.tanh(out[i] * gain);
  const fadeIn = Math.min(96, out.length);
  const fadeOut = Math.min(480, out.length);
  for (let i = 0; i < fadeIn; i++) out[i] *= i / fadeIn;
  for (let i = 0; i < fadeOut; i++) out[out.length - 1 - i] *= i / fadeOut;
  return out;
}

/** Middle pitch of a voice in Hz, or 0 when nothing in it is voiced. */
export function medianPitch(samples: Float32Array): number {
  const size = 1200;
  const found: number[] = [];
  for (let at = 0; at + size <= samples.length; at += HOP * 2) {
    const frame = new Float32Array(size);
    let energy = 0;
    for (let i = 0; i < size; i++) {
      const window = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
      frame[i] = samples[at + i] * window;
      energy += frame[i] * frame[i];
    }
    if (Math.sqrt(energy / size) < 0.03) continue;
    let best = 0;
    let bestLag = 0;
    for (let lag = 80; lag < 300; lag++) {
      let sum = 0;
      for (let i = lag; i < size; i++) sum += frame[i] * frame[i - lag];
      if (sum > best) {
        best = sum;
        bestLag = lag;
      }
    }
    if (bestLag && best > 0.4 * energy) found.push(NAME_AUDIO_RATE / bestLag);
  }
  if (!found.length) return 0;
  found.sort((a, b) => a - b);
  return found[Math.floor(found.length / 2)];
}

/** Teacher B's usual pitch in the recorded sentences. */
export const TEACHER_B_PITCH = 155;

/** The take whose pitch sits closest to the sentences around it. */
export function pickTake(takes: Float32Array[]): Float32Array {
  if (!takes.length) throw new Error('no takes');
  const distance = (take: Float32Array) => {
    const pitch = medianPitch(take);
    return pitch ? Math.abs(Math.log(pitch / TEACHER_B_PITCH)) : Infinity;
  };
  return takes
    .map((take) => ({ take, away: distance(take) }))
    .sort((a, b) => a.away - b.away)[0].take;
}

/** Clips one after another; a number is that many milliseconds of silence. */
export function joinClips(pieces: Array<Float32Array | number>): Float32Array {
  const parts = pieces.map((piece) =>
    typeof piece === 'number'
      ? new Float32Array(Math.round((piece / 1000) * NAME_AUDIO_RATE))
      : piece,
  );
  const out = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
