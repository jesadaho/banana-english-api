import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fallbackTogetherThenGemini, hedgeAfterDelay, runLlmHedge, type HedgeEvent } from './llm-hedge';

test('primary win before the delay never starts the secondary', async () => {
  let secondaryCalls = 0;
  const result = await hedgeAfterDelay({
    delayMs: 40,
    primary: async () => 'thaillm',
    secondary: async () => {
      secondaryCalls += 1;
      return 'together';
    },
  });
  assert.equal(result, 'thaillm');
  assert.equal(secondaryCalls, 0);
});

test('a slow primary starts the secondary and the first valid reply wins', async () => {
  let primaryAborted = false;
  const winners: string[] = [];
  const result = await hedgeAfterDelay({
    delayMs: 20,
    primary: (signal) => new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => resolve('thaillm'), 80);
      signal.addEventListener('abort', () => {
        primaryAborted = true;
        clearTimeout(timer);
        reject(new Error('aborted'));
      }, { once: true });
    }),
    secondary: async () => 'together',
    onWinner: (winner) => winners.push(winner),
  });
  assert.equal(result, 'together');
  assert.deepEqual(winners, ['secondary']);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(primaryAborted, true);
});

test('winner callback says whether the secondary had started', async () => {
  const early: boolean[] = [];
  await hedgeAfterDelay({
    delayMs: 40,
    primary: async () => 'thaillm',
    secondary: async () => 'together',
    onWinner: (_winner, _elapsedMs, result) => early.push(result.delayed),
  });
  assert.deepEqual(early, [false]);

  const raced: Array<{ winner: string; delayed: boolean }> = [];
  await hedgeAfterDelay({
    delayMs: 15,
    primary: () => new Promise<string>((resolve) => setTimeout(() => resolve('thaillm'), 40)),
    secondary: async () => 'together',
    onWinner: (winner, _elapsedMs, result) => raced.push({ winner, delayed: result.delayed }),
  });
  assert.deepEqual(raced, [{ winner: 'secondary', delayed: true }]);
});

test('primary can still win after the secondary has started', async () => {
  const result = await hedgeAfterDelay({
    delayMs: 15,
    primary: () => new Promise<string>((resolve) => setTimeout(() => resolve('thaillm'), 35)),
    secondary: () => new Promise<string>((resolve) => setTimeout(() => resolve('together'), 80)),
  });
  assert.equal(result, 'thaillm');
});

test('Together answers first and Gemini stays unused', async () => {
  let geminiCalls = 0;
  const result = await fallbackTogetherThenGemini(
    async () => 'together',
    async () => {
      geminiCalls += 1;
      return 'gemini';
    },
  );
  assert.equal(result, 'together');
  assert.equal(geminiCalls, 0);
});

test('Gemini answers only after Together fails', async () => {
  const order: string[] = [];
  const result = await fallbackTogetherThenGemini(
    async () => {
      order.push('together');
      throw new Error('together down');
    },
    async () => {
      order.push('gemini');
      return 'gemini';
    },
  );
  assert.equal(result, 'gemini');
  assert.deepEqual(order, ['together', 'gemini']);
});

test('first valid result wins and cancels the other request', async () => {
  const events: HedgeEvent[] = [];
  const result = await runLlmHedge({
    thaillm: (signal) => new Promise<string>((_, reject) =>
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })),
    gemini: async () => 'gemini result',
  }, e => events.push(e));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(result, 'gemini result');
  assert.ok(events.some(e => e.type === 'winner' && e.provider === 'gemini'));
  assert.ok(events.some(e => e.type === 'cancelled' && e.provider === 'thaillm'));
});

test('an early failure does not beat a later success', async () => {
  const events: HedgeEvent[] = [];
  const result = await runLlmHedge({
    thaillm: async () => { throw new Error('failure'); },
    gemini: async () => 'ok',
  }, e => events.push(e));
  assert.equal(result, 'ok');
  assert.ok(events.some(e => e.type === 'error' && e.provider === 'thaillm'));
});

test('both failures are reported', async () => {
  const events: HedgeEvent[] = [];
  const fail = async () => { throw new Error('failure'); };
  await assert.rejects(runLlmHedge({ thaillm: fail, gemini: fail }, e => events.push(e)), AggregateError);
  assert.ok(events.some(e => e.type === 'both_failed'));
});

test('Gemini and Together race and cancel the slower provider', async () => {
  const events: HedgeEvent[] = [];
  const result = await runLlmHedge({
    gemini: (signal) => new Promise<string>((_, reject) =>
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })),
    together: async () => 'together result',
  }, e => events.push(e));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(result, 'together result');
  assert.ok(events.some(e => e.type === 'winner' && e.provider === 'together'));
  assert.ok(events.some(e => e.type === 'cancelled' && e.provider === 'gemini'));
});

test('schema diagnostics classify issues without retaining output', async () => {
  const { hedgeSchemaIssue } = await import('./llm-hedge');
  const schema = { type: 'object', required: ['textEn', 'role'], properties: {
    textEn: { type: 'string' }, role: { type: 'string', enum: ['teacher'] },
  } };
  assert.equal(hedgeSchemaIssue({}, schema), 'missing_required');
  assert.equal(hedgeSchemaIssue({ textEn: '', role: 'teacher' }, schema), 'empty_text');
  assert.equal(hedgeSchemaIssue({ textEn: 'Hi', role: 'other' }, schema), 'enum');
  assert.equal(hedgeSchemaIssue({ textEn: 4, role: 'teacher' }, schema), 'type');
  assert.equal(hedgeSchemaIssue({ textEn: 'Hi', role: 'teacher' }, schema), null);
});

test('missing required fields are named without keeping reply text', async () => {
  const { hedgeMissingRequiredFields, repairHedgeReply, hedgeSchemaIssue } = await import('./llm-hedge');
  const schema = {
    type: 'object',
    required: ['textEn', 'textTh', 'isLessonComplete', 'expectsUserSpeech', 'expectedSpeech'],
    properties: {
      textEn: { type: 'string' },
      textTh: { type: 'string' },
      isLessonComplete: { type: 'boolean' },
      expectsUserSpeech: { type: 'boolean' },
      expectedSpeech: { type: 'string' },
    },
  };
  assert.deepEqual(
    hedgeMissingRequiredFields({ textEn: 'ลองพูดว่า latte' }, schema),
    ['textTh', 'isLessonComplete', 'expectsUserSpeech', 'expectedSpeech'],
  );
  const unknownStep = repairHedgeReply({ textEn: 'ลองพูดว่า latte' }, schema) as Record<string, unknown>;
  assert.equal(unknownStep.textTh, '');
  assert.equal(unknownStep.isLessonComplete, false);
  assert.equal(unknownStep.expectedSpeech, '');
  assert.equal('expectsUserSpeech' in unknownStep, false);
  assert.equal(hedgeSchemaIssue(unknownStep, schema), 'missing_required');

  const speakStep = repairHedgeReply(
    { textEn: 'ลองพูดว่า latte', expectedSpeech: 'latte' },
    schema,
  ) as Record<string, unknown>;
  assert.equal(speakStep.expectsUserSpeech, true);
  assert.equal(hedgeSchemaIssue(speakStep, schema), null);

  const listenStep = repairHedgeReply(
    { textEn: 'จบบทนี้แล้วครับ', isLessonComplete: true },
    schema,
  ) as Record<string, unknown>;
  assert.equal(listenStep.expectsUserSpeech, false);
  assert.equal(hedgeSchemaIssue(listenStep, schema), null);

  const assessMiss = repairHedgeReply(
    { textEn: 'ลองอีกครั้งครับ', assessmentTier: 'incorrect' },
    schema,
  ) as Record<string, unknown>;
  assert.equal(assessMiss.expectsUserSpeech, true);
  assert.equal(hedgeSchemaIssue(assessMiss, schema), null);

  const hinted = repairHedgeReply(
    { textEn: 'ฟังก่อนนะครับ' },
    schema,
    { expectsUserSpeech: false },
  ) as Record<string, unknown>;
  assert.equal(hinted.expectsUserSpeech, false);
  assert.deepEqual(repairHedgeReply({ textTh: 'สวัสดี' }, schema), { textTh: 'สวัสดี' });
});
