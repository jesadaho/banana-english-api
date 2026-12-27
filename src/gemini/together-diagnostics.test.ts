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
