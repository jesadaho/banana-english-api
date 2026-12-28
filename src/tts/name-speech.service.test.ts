import { runWithAppVersion } from '../common/request-app';
import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import { NAME_LINES, NAME_STEP } from './name-lines';
import { NameSpeechService, spokenNameKey } from './name-speech.service';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const shown = (who: string, index = 1) => NAME_LINES[index].text.replaceAll(NAME_STEP, () => who);

const testInNewApp = (name: string, work: () => Promise<void>) =>
  test(name, () => runWithAppVersion('1.0.393+393', work));

function setup(read: (name: string) => Promise<string | null>, voiceStatus = 200) {
  const rows = new Map<string, any>();
  const files = new Map<string, Buffer>();
  const calls = { read: 0, voice: 0 };
  const wave = Buffer.alloc(24000);
  for (let i = 0; i < 12000; i++) {
    wave.writeInt16LE(Math.round(9000 * Math.sin((2 * Math.PI * 155 * i) / 24000)), i * 2);
  }
  globalThis.fetch = (async () => {
    calls.voice++;
    return new Response(JSON.stringify({ audioContent: wave.toString('base64') }), {
      status: voiceStatus,
    });
  }) as typeof fetch;
  const service = new NameSpeechService(
    {
      spokenName: {
        findUnique: async ({ where }: any) => rows.get(where.name) ?? null,
        upsert: async ({ where, create, update }: any) => {
          const row = { ...(rows.get(where.name) ?? create), ...update, updatedAt: new Date() };
          rows.set(where.name, row);
          return row;
        },
      },
    } as any,
    { readSpokenName: (name: string) => (calls.read++, read(name)) } as any,
    {
      getStorageBucket: () => 'bucket',
      uploadPublicFile: async (path: string, body: Buffer) => {
        files.set(path, body);
        return { bucket: 'bucket', path };
      },
    } as any,
    {
      isConfigured: () => true,
      mintAccessToken: async () => ({ accessToken: 't', projectId: 'p' }),
    } as any,
  );
  const fileOf = (url: string | null) =>
    files.get(decodeURIComponent(/\/o\/([^?]+)/.exec(url ?? '')?.[1] ?? ''));
  const settled = async (name: string) => {
    while (!rows.has(name)) await new Promise((next) => setImmediate(next));
  };
  return { service, rows, files, calls, fileOf, settled };
}

testInNewApp('reads and records a name once, then every line is ready', async () => {
  const t = setup(async () => 'พิม');
  const [a, b] = await Promise.all([
    t.service.urlFor(shown('Pim'), 'Pim'),
    t.service.urlFor(shown('Pim', 2), 'Pim'),
  ]);
  assert.ok(t.fileOf(a) && t.fileOf(b) && a !== b);
  await t.settled('pim');
  assert.equal(t.files.size, NAME_LINES.length);
  await t.service.urlFor(shown('PIM'), 'PIM');
  assert.deepEqual(t.calls, { read: 1, voice: 3 });
});

testInNewApp('something that is not a name plays the line without it', async () => {
  const t = setup(async () => null);
  const url = await t.service.urlFor(shown('xx99'), 'xx99');
  assert.match(url ?? '', /plain/);
  assert.ok(t.fileOf(url));
  assert.equal(t.calls.voice, 0);
});

testInNewApp('a learner without a name hears the line without one, and no AI is asked', async () => {
  const t = setup(async () => 'เพื่อน');
  assert.match((await t.service.urlFor(shown('เพื่อน'), 'เพื่อน')) ?? '', /plain/);
  assert.deepEqual(t.calls, { read: 0, voice: 0 });
});

testInNewApp('a refused name falls back, and is not paid for again right away', async () => {
  const t = setup(async () => 'พิม', 400);
  assert.match((await t.service.urlFor(shown('Pim'), 'Pim')) ?? '', /plain/);
  await t.settled('pim');
  assert.equal(t.rows.get('pim').status, 'failed');
  await t.settled('');
  const paid = t.calls.voice;
  await t.service.urlFor(shown('Pim'), 'Pim');
  assert.equal(t.calls.voice, paid);
});

testInNewApp('leaves every other line alone', async () => {
  const t = setup(async () => 'พิม');
  assert.equal(await t.service.urlFor('Nice to meet you.', 'Pim'), null);
  assert.equal(t.calls.read, 0);
  assert.equal(spokenNameKey('  Nong Fah'), 'nong');
  assert.equal(spokenNameKey(null), '');
});

testInNewApp('the opening can play before the other lines are done', async () => {
  const t = setup(async () => 'พิม');
  const url = await t.service.urlFor(shown('Pim', 0), 'Pim');
  assert.ok(t.fileOf(url));
  assert.ok(t.files.size < NAME_LINES.length);
  await t.settled('pim');
  assert.equal(t.files.size, NAME_LINES.length);
  assert.equal(await t.service.urlFor(shown('Pim', 0), 'Pim'), url);
});

test('older apps never start a recording or get a name file', async () => {
  const t = setup(async () => 'พิม');
  t.service.prepareAhead('Pim');
  assert.equal(await t.service.urlFor(shown('Pim', 0), 'Pim'), null);
  await runWithAppVersion('1.0.392+392', async () => {
    t.service.prepareAhead('Pim');
    assert.equal(await t.service.urlFor(shown('Pim', 0), 'Pim'), null);
  });
  assert.deepEqual(t.calls, { read: 0, voice: 0 });
  assert.equal(t.rows.size + t.files.size, 0);
});
