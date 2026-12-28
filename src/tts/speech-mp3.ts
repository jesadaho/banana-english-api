import { Mp3Encoder } from 'lamejs';
import { wavPcm } from './name-audio';

const FRAME = 1152;
const KBPS = 48;

/**
 * Speech as MP3. Installed apps read the length of every server clip as MP3:
 * a WAV looks many times longer than it is, so the turn never ends, and it is
 * eight times bigger to download.
 */
export async function pcmToMp3(pcm: Buffer, sampleRate: number): Promise<Buffer> {
  const samples = new Int16Array(Math.floor(pcm.length / 2));
  for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(i * 2);
  const encoder = new Mp3Encoder(1, sampleRate, KBPS);
  const out: Buffer[] = [];
  for (let at = 0; at < samples.length; at += FRAME) {
    out.push(Buffer.from(encoder.encodeBuffer(samples.subarray(at, at + FRAME))));
    // Let other requests through about once per second of speech.
    if (at % (FRAME * 20) === 0) await new Promise((next) => setImmediate(next));
  }
  out.push(Buffer.from(encoder.flush()));
  return Buffer.concat(out);
}

/** 16-bit mono WAV to MP3. */
export function wavToMp3(wav: Buffer): Promise<Buffer> {
  if (wav.length < 44 || wav.toString('latin1', 0, 4) !== 'RIFF') {
    throw new Error('not a WAV');
  }
  if (wav.readUInt16LE(22) !== 1 || wav.readUInt16LE(34) !== 16) {
    throw new Error('not 16-bit mono');
  }
  return pcmToMp3(wavPcm(wav), wav.readUInt32LE(24));
}
