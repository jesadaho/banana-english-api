/**
 * Records the shared parts of the lines that say a learner's name
 * (src/tts/name-lines.ts) into src/tts/name-line-parts.json.
 *
 *   npx tsx scripts/build-name-line-parts.ts            # only parts not recorded yet
 *   npx tsx scripts/build-name-line-parts.ts hello im   # record these again
 *
 * Uses the Firebase CLI login, like build-chapter1-tts-bank.ts.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { UserRefreshClient } from 'google-auth-library';
import {
  floatsToPcm,
  medianPitch,
  NAME_AUDIO_RATE,
  pcmToFloats,
  pickTake,
  trimAndLevel,
  wavPcm,
} from '../src/tts/name-audio';
import { NAME_LINE_PARTS, type NameLineRecordings } from '../src/tts/name-lines';
import { nameSpeechRequest } from '../src/tts/name-speech';
import { TTS_BANK_MODEL, TTS_BANK_VOICE } from '../src/tts/tts-bank';

const OUT = resolve(__dirname, '../src/tts/name-line-parts.json');
const TAKES = 3;

async function accessToken(): Promise<string> {
  const source = readFileSync(resolve(__dirname, 'build-chapter1-tts-bank.ts'), 'utf8');
  const id = /CLIENT_ID =\s*'([^']+)'/.exec(source)![1];
  const secret = /CLIENT_SECRET = '([^']+)'/.exec(source)![1];
  const login = JSON.parse(
    readFileSync(resolve(homedir(), '.config/configstore/firebase-tools.json'), 'utf8'),
  ) as { tokens: { refresh_token: string } };
  const { token } = await new UserRefreshClient(
    id,
    secret,
    login.tokens.refresh_token,
  ).getAccessToken();
  return token!;
}

async function speak(token: string, text: string): Promise<Float32Array> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const request = nameSpeechRequest(text, token, 'banana-english-ecf11', TTS_BANK_MODEL);
    const response = await fetch(request.url, request.init);
    if (response.ok) {
      const body = (await response.json()) as { audioContent: string };
      return trimAndLevel(pcmToFloats(wavPcm(Buffer.from(body.audioContent, 'base64'))));
    }
    if (response.status === 403) throw new Error(await response.text());
    await new Promise((done) => setTimeout(done, 1000 * (attempt + 1)));
  }
  throw new Error(`could not record: ${text}`);
}

/** Keeps what comes before the quietest moment: the pause before the name. */
function beforeName(take: Float32Array): Float32Array {
  const hop = 120;
  let best = Infinity;
  let cut = take.length;
  for (let at = Math.round(take.length * 0.25); at < take.length * 0.75; at += hop) {
    let sum = 0;
    for (let i = at - hop; i < at + hop * 2; i++) sum += take[i] * take[i];
    if (sum < best) {
      best = sum;
      cut = at;
    }
  }
  const out = take.slice(0, cut);
  for (let i = 0; i < 240; i++) out[out.length - 1 - i] *= i / 240;
  return out;
}

async function main() {
  const again = new Set(process.argv.slice(2));
  const file: NameLineRecordings = existsSync(OUT)
    ? (JSON.parse(readFileSync(OUT, 'utf8')) as NameLineRecordings)
    : { model: TTS_BANK_MODEL, voice: TTS_BANK_VOICE, parts: {} };
  const todo = Object.entries(NAME_LINE_PARTS).filter(
    ([id]) => again.has(id) || !file.parts[id],
  );
  if (todo.length) {
    const token = await accessToken();
    await Promise.all(
      todo.map(async ([id, part]) => {
        const takes: Float32Array[] = [];
        for (let i = 0; i < TAKES; i++) takes.push(await speak(token, part.cut ?? part.text));
        const best = pickTake(takes);
        const clip = part.cut ? beforeName(best) : best;
        file.parts[id] = floatsToPcm(clip).toString('base64');
        console.log(
          id,
          `${(clip.length / NAME_AUDIO_RATE).toFixed(2)}s`,
          `${Math.round(medianPitch(clip))}Hz`,
          'of',
          takes.map((take) => Math.round(medianPitch(take))).join('/'),
        );
      }),
    );
  }
  const parts = Object.fromEntries(
    Object.keys(NAME_LINE_PARTS).map((id) => [id, file.parts[id]]),
  );
  writeFileSync(OUT, `${JSON.stringify({ ...file, parts }, null, 1)}\n`);
  console.log(Object.keys(parts).length, 'parts in', OUT);
}

main().catch((error) => {
  console.error(String(error instanceof Error ? error.message : error).slice(0, 300));
  process.exit(1);
});
