import { ConfigService } from '@nestjs/config';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { GroqChatService } from '../groq/groq-chat.service';
import { GeminiChatService } from './gemini-chat.service';
import { TogetherChatService } from './together-chat.service';
import { ThaiLlmChatService } from './thaillm-chat.service';

const TOGETHER = 'api.together.ai';
const THAILLM = 'api.thaillm.or.th';
const GEMINI = 'generativelanguage.googleapis.com';

function setup(t: TestContext, env: Record<string, string>, down: string[] = [], slowTogetherMs = 0) {
  const config = new ConfigService({
    CHAT_LLM_PROVIDER: 'thaillm',
    THAILLM_HEDGE_ENABLED: 'true',
    TOGETHER_API_KEY: 'test',
    THAILLM_API_KEY: 'test',
    GEMINI_API_KEY: 'test',
    GEMINI_CHAT_MODEL: 'gemini-3.5-flash-lite',
    ...env,
  });
  const chat = new GeminiChatService(
    config,
    new GroqChatService(config),
    new TogetherChatService(config),
    new ThaiLlmChatService(config),
  );
  const hosts: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    const host = new URL(url).hostname;
    hosts.push(host);
    if (down.includes(host)) return new Response('{}', { status: 503 });
    if (host === TOGETHER && slowTogetherMs) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, slowTogetherMs);
        init?.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('aborted')); });
      });
    }
    const content = JSON.stringify({
      textEn: 'ดีครับ', textTh: 'Good', isLessonComplete: false,
      expectsUserSpeech: false, expectedSpeech: '', assessmentTier: 'correct',
    });
    return host === GEMINI
      ? Response.json({ candidates: [{ content: { parts: [{ text: content }] } }] })
      : Response.json({ choices: [{ message: { content } }] });
  });
  const judge = () => chat.generateTrainingV2Turn({
    lessonTitle: 'My Family', coreStep: 1, coreStepMax: 6, stepHint: 'judge', userPayload: 'mode=assess',
    historyLines: [], learnerFirstName: 'Sam', assessMode: true,
  });
  return { chat, hosts, judge };
}

test('a lesson answer is judged by Together alone when it replies in time', async (t) => {
  const { hosts, judge } = setup(t, {});
  const { reply, aiDebug } = await judge();
  assert.equal(reply.assessmentTier, 'correct');
  assert.equal(aiDebug.source, 'together');
  assert.deepEqual(hosts, [TOGETHER]);
});

test('ThaiLLM takes the lesson at once when Together fails', async (t) => {
  const { hosts, judge } = setup(t, {}, [TOGETHER]);
  assert.equal((await judge()).aiDebug.source, 'thaillm');
  assert.deepEqual(hosts, [TOGETHER, THAILLM]);
});

test('ThaiLLM joins a slow Together and can win', async (t) => {
  const { hosts, judge } = setup(t, {}, [], 3000);
  assert.equal((await judge()).aiDebug.source, 'thaillm');
  assert.deepEqual(hosts, [TOGETHER, THAILLM]);
});

test('Gemini judges the lesson when both others fail', async (t) => {
  const { hosts, judge } = setup(t, {}, [TOGETHER, THAILLM]);
  assert.equal((await judge()).aiDebug.source, 'gemini');
  assert.deepEqual(hosts, [TOGETHER, THAILLM, GEMINI]);
});

test('LESSON_LLM_PRIMARY=thaillm puts ThaiLLM back first', async (t) => {
  const { hosts, judge } = setup(t, { LESSON_LLM_PRIMARY: 'thaillm' });
  assert.equal((await judge()).aiDebug.source, 'thaillm');
  assert.deepEqual(hosts, [THAILLM]);
});

test('other chat still asks ThaiLLM first', async (t) => {
  const { chat, hosts } = setup(t, {});
  await chat.generateOpening('coffee');
  assert.deepEqual(hosts, [THAILLM]);
});
