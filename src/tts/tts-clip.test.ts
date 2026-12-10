import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ttsBankKey } from './tts-bank';
import {
  TEACHER_B_CLIP,
  cacheableClipText,
  conversationClipVoice,
  lessonClipVoice,
  pendingClipIsStale,
  roleplayClipVoice,
  scenarioClipVoice,
  sceneLineVoice,
  ttsClipKey,
  ttsClipObjectPath,
  ttsClipPublicUrl,
} from './tts-clip';
import { TtsClipCacheService } from './tts-clip-cache.service';

const MAX = 'a'.repeat(801);

describe('tts clip key', () => {
  it('hashes the voice, the prompt, and the collapsed line', () => {
    const text = '  Hello   there. ';
    const key = ttsClipKey(TEACHER_B_CLIP.voice, TEACHER_B_CLIP.prompt, text);
    const expected = createHash('sha256')
      .update(`${TEACHER_B_CLIP.voice}\n${TEACHER_B_CLIP.prompt}\n${ttsBankKey(text)}`)
      .digest('hex');
    assert.equal(key, expected);
    assert.equal(
      ttsClipKey(TEACHER_B_CLIP.voice, TEACHER_B_CLIP.prompt, 'Hello there.'),
      key,
    );
    assert.notEqual(
      ttsClipKey('Leda', TEACHER_B_CLIP.prompt, 'Hello there.'),
      key,
    );
    assert.notEqual(
      ttsClipKey(TEACHER_B_CLIP.voice, 'Read every digit.', 'Hello there.'),
      key,
    );
    assert.equal(ttsClipObjectPath(key), `tts/live/v1/${key}.wav`);
    assert.equal(
      ttsClipPublicUrl('banana-bucket', ttsClipObjectPath(key)),
      `https://firebasestorage.googleapis.com/v0/b/banana-bucket/o/${encodeURIComponent(`tts/live/v1/${key}.wav`)}?alt=media`,
    );
  });

  it('does not cache a personal, templated, or oversized line', () => {
    assert.equal(cacheableClipText('Hi Somchai.', TEACHER_B_CLIP, 'Somchai'), null);
    assert.equal(cacheableClipText('Hello {name}.', TEACHER_B_CLIP), null);
    assert.equal(cacheableClipText('Hello <b>you</b>.', TEACHER_B_CLIP), null);
    assert.equal(cacheableClipText(MAX, TEACHER_B_CLIP), null);
    assert.equal(cacheableClipText('Hello.', null), null);
    assert.equal(cacheableClipText('  Hello.  ', TEACHER_B_CLIP), 'Hello.');
  });

  it('uses the same speaker the app would speak as', () => {
    assert.equal(
      lessonClipVoice({ englishTeaching: true })?.voice ?? null,
      null,
    );
    assert.equal(
      lessonClipVoice({ englishTeaching: false })?.voice,
      'Sadachbia',
    );
    assert.equal(
      lessonClipVoice({
        englishTeaching: true,
        roleplayNpc: { name: 'Waitress', emoji: '🍽️' },
      })?.voice,
      'Aoede',
    );
    assert.equal(roleplayClipVoice({ name: 'Barista', emoji: '☕' }).voice, 'Puck');
    assert.equal(
      conversationClipVoice('foundation_first_conversation')?.voice,
      'Achird',
    );
    assert.equal(conversationClipVoice('missing') , null);
    assert.equal(scenarioClipVoice('teacher_minnie').voice, 'Autonoe');
    assert.equal(scenarioClipVoice('nina').voice, 'Zephyr');
    assert.equal(scenarioClipVoice('banana').voice, 'Sadachbia');
    assert.equal(scenarioClipVoice(undefined).voice, 'Iapetus');

    const may = sceneLineVoice(
      { speaker: 'May', role: 'npc', textEn: 'Hi.' },
      TEACHER_B_CLIP,
    );
    assert.equal(may?.voice, 'Leda');
    const max = sceneLineVoice(
      { speaker: 'Max', role: 'npc', textEn: 'Hi.' },
      TEACHER_B_CLIP,
    );
    assert.equal(max?.voice, 'Aoede');
    assert.match(max?.prompt ?? '', /Max/);
    const teacher = sceneLineVoice(
      { speaker: 'Teacher', role: 'teacher', textEn: 'Hi.' },
      TEACHER_B_CLIP,
    );
    assert.equal(teacher?.voice, 'Sadachbia');
    assert.equal(
      sceneLineVoice(
        { speaker: 'Teacher', role: 'teacher', textEn: 'Hi.' },
        null,
      ),
      null,
    );
  });

  it('treats a pending row older than two minutes as abandoned', () => {
    const now = Date.now();
    assert.equal(pendingClipIsStale(new Date(now - 119_000), now), false);
    assert.equal(pendingClipIsStale(new Date(now - 120_000), now), true);
  });
});

type Row = {
  textKey: string;
  text: string;
  voice: string;
  prompt: string;
  objectPath: string;
  audioUrl: string | null;
  status: string;
  updatedAt: Date;
};

function memoryCache() {
  const rows = new Map<string, Row>();
  let synthesizeCalls = 0;
  let release: ((audio: Buffer) => void) | null = null;
  let failNext = false;
  const store = {
    async findUnique(args: { where: { textKey: string } }) {
      return rows.get(args.where.textKey) ?? null;
    },
    async create(args: { data: Record<string, unknown> }) {
      const textKey = String(args.data.textKey);
      if (rows.has(textKey)) {
        const error = new Error('unique') as Error & { code?: string };
        error.code = 'P2002';
        throw error;
      }
      const row: Row = {
        textKey,
        text: String(args.data.text),
        voice: String(args.data.voice),
        prompt: String(args.data.prompt),
        objectPath: String(args.data.objectPath),
        audioUrl: null,
        status: String(args.data.status),
        updatedAt: new Date(),
      };
      rows.set(textKey, row);
      return row;
    },
    async update(args: { where: { textKey: string }; data: Record<string, unknown> }) {
      const row = rows.get(args.where.textKey);
      if (!row) throw new Error('missing');
      Object.assign(row, args.data, { updatedAt: new Date() });
      return row;
    },
    async delete(args: { where: { textKey: string } }) {
      rows.delete(args.where.textKey);
    },
  };
  const service = new TtsClipCacheService(
    { ttsClip: store } as never,
    {
      synthesizeClip: () => {
        synthesizeCalls += 1;
        if (failNext) {
          failNext = false;
          return Promise.reject(new Error('gemini down'));
        }
        return new Promise<Buffer>((resolve) => {
          release = resolve;
        });
      },
    } as never,
    {
      uploadPublicFile: async (_path: string) => ({
        bucket: 'banana-bucket',
        path: _path,
      }),
    } as never,
  );
  return {
    service,
    rows,
    calls: () => synthesizeCalls,
    finish: (audio = Buffer.from('wav')) => {
      const done = release;
      release = null;
      done?.(audio);
    },
    failNext: () => {
      failNext = true;
    },
  };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

describe('tts clip cache', () => {
  it('returns a ready file without starting synthesis', async () => {
    const cache = memoryCache();
    const key = ttsClipKey(TEACHER_B_CLIP.voice, TEACHER_B_CLIP.prompt, 'Hello.');
    cache.rows.set(key, {
      textKey: key,
      text: 'Hello.',
      voice: TEACHER_B_CLIP.voice,
      prompt: TEACHER_B_CLIP.prompt,
      objectPath: ttsClipObjectPath(key),
      audioUrl: 'https://example.com/hello.wav',
      status: 'ready',
      updatedAt: new Date(),
    });
    assert.equal(
      await cache.service.urlFor('Hello.', TEACHER_B_CLIP),
      'https://example.com/hello.wav',
    );
    assert.equal(cache.calls(), 0);
  });

  it('starts synthesis on a miss and answers before the file exists', async () => {
    const cache = memoryCache();
    const url = await cache.service.urlFor('See you tomorrow.', TEACHER_B_CLIP);
    assert.equal(url, null);
    assert.equal(cache.calls(), 1);
    const row = [...cache.rows.values()][0];
    assert.equal(row?.status, 'pending');
    assert.equal(row?.voice, 'Sadachbia');
    cache.finish();
    await settle();
    assert.equal(row?.status, 'ready');
    assert.match(row?.audioUrl ?? '', /banana-bucket/);
    assert.equal(
      await cache.service.urlFor('See you tomorrow.', TEACHER_B_CLIP),
      row?.audioUrl,
    );
    assert.equal(cache.calls(), 1);
  });

  it('does not start a second file while one is pending', async () => {
    const cache = memoryCache();
    await cache.service.urlFor('Hold on.', TEACHER_B_CLIP);
    assert.equal(await cache.service.urlFor('Hold on.', TEACHER_B_CLIP), null);
    assert.equal(cache.calls(), 1);
    assert.equal(cache.rows.size, 1);
  });

  it('replaces a pending row the process abandoned', async () => {
    const cache = memoryCache();
    const key = ttsClipKey(TEACHER_B_CLIP.voice, TEACHER_B_CLIP.prompt, 'Again.');
    cache.rows.set(key, {
      textKey: key,
      text: 'Again.',
      voice: TEACHER_B_CLIP.voice,
      prompt: TEACHER_B_CLIP.prompt,
      objectPath: ttsClipObjectPath(key),
      audioUrl: null,
      status: 'pending',
      updatedAt: new Date(Date.now() - 3 * 60 * 1000),
    });
    assert.equal(await cache.service.urlFor('Again.', TEACHER_B_CLIP), null);
    assert.equal(cache.calls(), 1);
    assert.equal(cache.rows.get(key)?.status, 'pending');
  });

  it('replaces a failed row and records the next failure', async () => {
    const cache = memoryCache();
    const key = ttsClipKey(TEACHER_B_CLIP.voice, TEACHER_B_CLIP.prompt, 'Try once.');
    cache.rows.set(key, {
      textKey: key,
      text: 'Try once.',
      voice: TEACHER_B_CLIP.voice,
      prompt: TEACHER_B_CLIP.prompt,
      objectPath: ttsClipObjectPath(key),
      audioUrl: null,
      status: 'failed',
      updatedAt: new Date(),
    });
    cache.failNext();
    assert.equal(await cache.service.urlFor('Try once.', TEACHER_B_CLIP), null);
    await settle();
    assert.equal(cache.rows.get(key)?.status, 'failed');
    assert.equal(cache.calls(), 1);
  });

  it('leaves a line alone when another request already reserved it', async () => {
    const cache = memoryCache();
    const key = ttsClipKey(TEACHER_B_CLIP.voice, TEACHER_B_CLIP.prompt, 'Race.');
    const original = cache.rows.set.bind(cache.rows);
    cache.rows.set = (id, row) => {
      if (id === key) {
        original(id, row);
        const error = new Error('unique') as Error & { code?: string };
        error.code = 'P2002';
        throw error;
      }
      return original(id, row);
    };
    assert.equal(await cache.service.urlFor('Race.', TEACHER_B_CLIP), null);
    assert.equal(cache.calls(), 0);
  });

  it('does not store a line that names the learner', async () => {
    const cache = memoryCache();
    assert.equal(
      await cache.service.urlFor('Nice work, Mali.', TEACHER_B_CLIP, 'Mali'),
      null,
    );
    assert.equal(cache.calls(), 0);
    assert.equal(cache.rows.size, 0);
  });
});
