import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ConfigService } from '@nestjs/config';
import { TogetherChatService } from './together-chat.service';

test('counts each HTTP attempt when Together retries invalid JSON', async () => {
  const original = globalThis.fetch;
  let requests = 0;
  let attempts = 0;
  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: ++requests === 1 ? 'invalid json' : '{"ok":true}' } }],
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  try {
    const service = new TogetherChatService(new ConfigService({ TOGETHER_API_KEY: 'test' }));
    const result = await service.generateJson<{ ok: boolean }>({
      contents: [{ role: 'user', parts: [{ text: 'test' }] }],
      onAttempt: () => { attempts++; },
    });
    assert.equal(result.value.ok, true);
    assert.equal(attempts, 2);
    assert.equal(result.aiDebug.geminiAttempts, 2);
  } finally {
    globalThis.fetch = original;
  }
});

test('holds the reply to its schema, and drops to plain JSON when the schema is refused', async () => {
  const original = globalThis.fetch;
  const sent: Array<{ model: string; response_format: { type: string; json_schema?: { schema: unknown } } }> = [];
  let refuse = false;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    sent.push(body);
    if (refuse && body.response_format.type === 'json_schema') return new Response('{}', { status: 400 });
    return Response.json({ choices: [{ message: { content: '{"ok":true}' } }] });
  };
  try {
    const service = new TogetherChatService(new ConfigService({ TOGETHER_API_KEY: 'test' }));
    const schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] };
    const ask = () => service.generateJson<{ ok: boolean }>({
      contents: [{ role: 'user', parts: [{ text: 'test' }] }],
      schema,
      singleAttempt: true,
    });
    await ask();
    assert.equal(sent[0].model, 'nvidia/NVIDIA-Nemotron-3.5-Super-VL');
    assert.deepEqual(sent[0].response_format.json_schema?.schema, schema);
    refuse = true;
    assert.equal((await ask()).value.ok, true);
    assert.deepEqual(sent.map((b) => b.response_format.type), ['json_schema', 'json_schema', 'json_object']);
  } finally {
    globalThis.fetch = original;
  }
});

test('a reply with Japanese letters is not shown to a Thai learner', async () => {
  const original = globalThis.fetch;
  let text = 'アイ เว็นต์';
  globalThis.fetch = async () =>
    Response.json({ choices: [{ message: { content: JSON.stringify({ text }) } }] });
  try {
    const service = new TogetherChatService(new ConfigService({ TOGETHER_API_KEY: 'test' }));
    const ask = () => service.generateJson<{ text: string }>({
      contents: [{ role: 'user', parts: [{ text: 'test' }] }],
      singleAttempt: true,
    });
    await assert.rejects(ask());
    text = 'ไอ เว็นต์ 😊 — “went”';
    assert.equal((await ask()).value.text, text);
  } finally {
    globalThis.fetch = original;
  }
});
