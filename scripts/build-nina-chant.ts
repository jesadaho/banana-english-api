/**
 * Teacher Nina tense chant clips (one file per phrase) for the Banana Tense
 * Chant music video. Output: Claude outputs/nina-chant/*.mp3
 *
 *   npx tsx scripts/build-nina-chant.ts
 *
 * Same Cloud TTS voice + prompt as Teacher Nina in the app (Zephyr).
 * (Below: helpers copied from build-conversation-tts-bank.ts.)
 *
 *   npx tsx scripts/build-conversation-tts-bank.ts
 *   npx tsx scripts/build-conversation-tts-bank.ts --only-listen-drill  # A1 Listen Up (easy) NPC lines
 *
 * Resumes from src/tts/conversation-tts-bank.json. A missing clip stays on
 * live TTS; this script never writes the Teacher B bank.
 */
import { createSign, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as admin from 'firebase-admin';
import { UserRefreshClient } from 'google-auth-library';
import {
  CONVERSATION_TTS_MODEL,
  collectConversationBankJobs,
  collectTeacherScenarioBankJobs,
  conversationClipObjectPath,
  type ConversationTtsBank,
} from '../src/tts/conversation-tts-bank';
import { synthesisText } from '../src/tts/tts-speech-text';

const BANK_PATH = resolve(__dirname, '../src/tts/conversation-tts-bank.json');
const FIREBASE_CLI_CLIENT_ID =
  '563584335869-fgrhgmd47bqnekij5i8b5pr03ho849e6.apps.googleusercontent.com';
const FIREBASE_CLI_CLIENT_SECRET = 'j9iVZfS8kkCEFUPaAeJV0sAi';

function loadDotEnv() {
  const envPath = resolve(__dirname, '../.env');
  try {
    const text = readFileSync(envPath, 'utf8');
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let value = line.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (process.env[key] == null || process.env[key] === '') {
        process.env[key] = value.replace(/\\n/g, '\n');
      }
    }
  } catch {
    // Local .env is optional when credentials are already in the environment.
  }
}

loadDotEnv();

function storageBucketName(): string {
  const projectId =
    process.env.FIREBASE_PROJECT_ID?.trim() || 'banana-english-ecf11';
  return (
    process.env.FIREBASE_STORAGE_BUCKET?.trim() ||
    `${projectId}.firebasestorage.app`
  );
}

function base64Url(input: string | Buffer): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function ttsCredentials(): { client_email: string; private_key: string } | null {
  const jsonRaw = process.env.GOOGLE_CLOUD_TTS_CREDENTIALS_JSON?.trim();
  if (jsonRaw) {
    const parsed = JSON.parse(jsonRaw) as {
      client_email?: string;
      private_key?: string;
    };
    if (parsed.client_email && parsed.private_key) {
      return {
        client_email: parsed.client_email,
        private_key: parsed.private_key.replace(/\\n/g, '\n'),
      };
    }
  }
  const clientEmail = process.env.GOOGLE_CLOUD_TTS_CLIENT_EMAIL?.trim();
  const privateKey = process.env.GOOGLE_CLOUD_TTS_PRIVATE_KEY?.replace(
    /\\n/g,
    '\n',
  )?.trim();
  if (clientEmail && privateKey) {
    return { client_email: clientEmail, private_key: privateKey };
  }
  return null;
}

async function mintAccessToken(): Promise<string> {
  const creds = ttsCredentials();
  if (creds) {
    const nowSec = Math.floor(Date.now() / 1000);
    const header = { alg: 'RS256', typ: 'JWT' };
    const payload = {
      iss: creds.client_email,
      sub: creds.client_email,
      aud: 'https://oauth2.googleapis.com/token',
      iat: nowSec,
      exp: nowSec + 3600,
      scope: 'https://www.googleapis.com/auth/cloud-platform',
      jti: randomUUID(),
    };
    const unsigned = `${base64Url(JSON.stringify(header))}.${base64Url(JSON.stringify(payload))}`;
    const signer = createSign('RSA-SHA256');
    signer.update(unsigned);
    signer.end();
    const assertion = `${unsigned}.${base64Url(signer.sign(creds.private_key))}`;
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    });
    if (!response.ok) {
      const errText = await response.text();
      throw new Error(
        `Google token mint failed (${response.status}): ${errText.slice(0, 180)}`,
      );
    }
    const data = (await response.json()) as { access_token?: string };
    if (!data.access_token) throw new Error('Google token response missing access_token');
    return data.access_token;
  }

  const refreshToken = firebaseCliRefreshToken();
  if (!refreshToken) {
    throw new Error(
      'Cloud TTS credentials missing. Set GOOGLE_CLOUD_TTS_* or run firebase login.',
    );
  }
  const client = new UserRefreshClient(
    FIREBASE_CLI_CLIENT_ID,
    FIREBASE_CLI_CLIENT_SECRET,
    refreshToken,
  );
  const { token } = await client.getAccessToken();
  if (!token) throw new Error('Could not refresh Firebase CLI access token');
  return token;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function synthesizeMp3(
  token: string,
  text: string,
  voice: string,
  prompt: string,
): Promise<Buffer> {
  let lastError = 'TTS failed';
  for (let attempt = 1; attempt <= 8; attempt++) {
    const response = await fetch(
      'https://texttospeech.googleapis.com/v1/text:synthesize',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'x-goog-user-project':
            process.env.FIREBASE_PROJECT_ID?.trim() || 'banana-english-ecf11',
        },
        body: JSON.stringify({
          input: { prompt, text },
          voice: {
            languageCode: 'en-US',
            name: voice,
            model_name: CONVERSATION_TTS_MODEL,
          },
          audioConfig: {
            audioEncoding: 'MP3',
            sampleRateHertz: 24000,
          },
        }),
      },
    );
    if (response.ok) {
      const data = (await response.json()) as { audioContent?: string };
      if (!data.audioContent) throw new Error('TTS response missing audioContent');
      return Buffer.from(data.audioContent, 'base64');
    }
    const errText = await response.text();
    lastError = `TTS failed (${response.status}): ${errText.slice(0, 240)}`;
    if (response.status !== 429 || attempt === 8) {
      throw new Error(lastError);
    }
    console.error(`rate limited, waiting ${attempt * 15}s`);
    await sleep(attempt * 15_000);
  }
  throw new Error(lastError);
}

function firebaseCliRefreshToken(): string | null {
  try {
    const cfgPath = resolve(
      process.env.HOME ?? '',
      '.config/configstore/firebase-tools.json',
    );
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8')) as {
      tokens?: { refresh_token?: string };
    };
    return cfg.tokens?.refresh_token?.trim() || null;
  } catch {
    return null;
  }
}

const OUT_DIR = resolve(__dirname, '../Claude outputs/nina-chant');
const NINA_VOICE = 'Zephyr';
const CHANT_PROMPT =
  'Speak as Teacher Nina, a friendly adventure English teacher, leading a fun classroom chant. ' +
  'Bright, warm and energetic. Say the words crisply and rhythmically, with a lively sing-song chant feel, ' +
  'like kids repeat after you. No pauses before or after.';

const VERBS: Array<[string, string, string, string]> = [
  ['go', 'went', 'will go', 'going'],
  ['eat', 'ate', 'will eat', 'eating'],
  ['play', 'played', 'will play', 'playing'],
  ['sing', 'sang', 'will sing', 'singing'],
];

function phrases(): Array<{ id: string; text: string }> {
  const out: Array<{ id: string; text: string }> = [];
  VERBS.forEach(([base, past, future, ing], i) => {
    const n = i + 1;
    out.push({ id: `${n}a_every_day`, text: `Every day, I ${base}!` });
    out.push({ id: `${n}b_yesterday`, text: `Yesterday, I ${past}!` });
    out.push({ id: `${n}c_tomorrow`, text: `Tomorrow, I ${future}!` });
    out.push({ id: `${n}d_now`, text: `Now, I'm ${ing}!` });
    // Whole line too, in case it flows better as one take.
    out.push({
      id: `${n}_line`,
      text: `Every day I ${base}, yesterday I ${past}, tomorrow I ${future}, now I'm ${ing}!`,
    });
  });
  return out;
}

async function main() {
  const { mkdirSync, existsSync } = await import('node:fs');
  mkdirSync(OUT_DIR, { recursive: true });
  const token = await mintAccessToken();
  for (const p of phrases()) {
    const path = resolve(OUT_DIR, `${p.id}.mp3`);
    if (existsSync(path) && !process.argv.includes('--force')) {
      console.log(`skip ${p.id}`);
      continue;
    }
    const audio = await synthesizeMp3(token, p.text, NINA_VOICE, CHANT_PROMPT);
    writeFileSync(path, audio);
    console.log(`ok   ${p.id}  "${p.text}"`);
  }
  console.log(`done → ${OUT_DIR}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
