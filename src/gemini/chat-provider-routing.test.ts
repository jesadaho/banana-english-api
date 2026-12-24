import { ConfigService } from '@nestjs/config';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GroqChatService } from '../groq/groq-chat.service';
import { GeminiChatService } from './gemini-chat.service';
import { TogetherChatService } from './together-chat.service';
import { ThaiLlmChatService } from './thaillm-chat.service';

test('keeps all Free Talk levels on Gemini and routes other chat to Together', async (t) => {
  const config = new ConfigService({
    CHAT_LLM_PROVIDER: 'together',
    TOGETHER_API_KEY: 'test-together',
    GEMINI_API_KEY: 'test-gemini',
    GEMINI_CHAT_MODEL: 'gemini-3.1-flash-lite',
  });
  const chat = new GeminiChatService(
    config,
    new GroqChatService(config),
    new TogetherChatService(config),
    new ThaiLlmChatService(config),
  );
  const hosts: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const host = new URL(url).hostname;
    hosts.push(host);
    const reply = {
      textEn: host === 'api.together.ai'
        ? 'Nice to meet you!'
        : 'สวัสดีครับ Nice to meet you!',
      textTh: 'ยินดีที่ได้รู้จักครับ',
      grammar_errors: 0,
      sentence_count: 1,
    };
    const content = JSON.stringify(reply);
    if (host === 'api.together.ai') {
      const body = JSON.parse(init.body as string);
      assert.deepEqual(body.reasoning, { enabled: false });
      return Response.json({ choices: [{ message: { content } }] });
    }
    return Response.json({ candidates: [{ content: { parts: [{ text: content }] } }] });
  });

  for (const languageLevel of ['easy', 'balanced', 'englishOnly'] as const) {
    await chat.generateFreeTalkOpening({ languageLevel, learnerFirstName: 'Sam' });
  }
  await chat.generateGrammarStats(['I like coffee.'], 'balanced');
  await chat.generateGrammarStats(['I like coffee.'], 'englishOnly');
  await chat.generateOpening('coffee');
  assert.equal(chat.trainingLlmProvider(), 'together');
  assert.deepEqual(hosts, [
    'generativelanguage.googleapis.com',
    'generativelanguage.googleapis.com',
    'generativelanguage.googleapis.com',
    'generativelanguage.googleapis.com',
    'generativelanguage.googleapis.com',
    'api.together.ai',
  ]);
});
