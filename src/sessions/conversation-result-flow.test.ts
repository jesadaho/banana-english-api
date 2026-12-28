import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SessionsController } from './sessions.controller';

/** The real controller over an in-memory row, with the AI calls counted. */
function room(options: { met?: boolean; aiFails?: boolean } = {}) {
  const met = options.met ?? true;
  const row: Record<string, unknown> = {
    id: 's1', userId: 'u1', rewardsApplied: false, isDailyMission: false,
    completedAt: null, reportJson: null, simulationId: 'foundation_first_conversation',
  };
  const user = { id: 'u1', streakDays: 4 };
  const count = { report: 0, stats: 0, rewards: 0 };
  const data: Record<string, unknown> = {
    session: {
      id: 's1', sessionType: 'simulation', isComplete: met,
      startedAt: new Date(Date.now() - 60_000).toISOString(),
      checkpointStates: { hello: true, name: met },
    },
    simulationConfig: {
      simulationId: 'foundation_first_conversation', missionTitleTh: 'แนะนำตัว', estimatedMinutes: 2,
    },
    turns: [
      { speaker: 'ai', textEn: "Hi! I'm Max." },
      { speaker: 'user', textEn: 'hello', metGoal: true },
      { speaker: 'ai', textEn: 'What is your name?' },
      { speaker: 'user', textEn: 'my name is Mint', metGoal: met },
    ],
    hintsUsed: 0, thaiMixUsed: false, endedAt: new Date(),
  };
  const store = new Map([['s1', data]]);
  const state = { aiFails: options.aiFails ?? false };
  const controller = new (SessionsController as unknown as new (...a: unknown[]) => SessionsController)(
    { get: (id: string) => store.get(id) },
    {
      generateReport: async (turns: unknown[]) => {
        count.report += 1;
        assert.equal(turns.length, 4);
        if (state.aiFails) throw new Error('AI down');
        return {
          feedbackEn: 'Good', feedbackTh: 'ดี', bestSentenceEn: 'Hello', bestSentenceNoteTh: '',
          grammarTip: '', grammarTipTh: '', pronunciationIssues: [], vocab: [],
          turnFeedback: [{ userTurnIndex: 1, status: 'good', headlineTh: 'ดี', suggestionEn: "I'm Mint." }],
        };
      },
      generateGrammarStats: async () => { count.stats += 1; },
      generateVocabularyStats: async () => { count.stats += 1; },
    },
    {},
    {
      toBalances: () => ({ bananas: 1, xp: 1, seeds: 1 }),
      applyMissionRewards: async () => {
        count.rewards += 1;
        await new Promise((r) => setTimeout(r, 5));
        row.rewardsApplied = true;
        return { xpEarned: 9, seedsEarned: 1, streakDays: 4, previousStreakDays: 3, streakIncreased: true };
      },
    },
    {},
    {
      userSession: {
        findUnique: async () => ({ ...row }),
        update: async ({ data: d }: { data: object }) => Object.assign(row, d),
      },
      user: { findUniqueOrThrow: async () => user },
    },
    {}, {},
    { parseStoredReport: (r: unknown) => r ?? {} },
    { syncForUserSafe: async () => ({ newlyUnlocked: [] }) },
    {}, {}, {}, {},
  );
  const req = { user, headers: {} } as never;
  return { controller, req, row, count, store, state };
}

test('the result is there without any AI call, and rewards are given once', async () => {
  const r = room();
  const [a, b] = await Promise.all([r.controller.getResult(r.req, 's1'), r.controller.getResult(r.req, 's1')]);
  const again = await r.controller.getResult(r.req, 's1');
  assert.deepEqual(r.count, { report: 0, stats: 0, rewards: 1 });
  assert.equal(a, b);
  assert.equal(again.rewards?.streakIncreased, true);
  assert.equal(a.saidEn, 'My name is Mint.');
  assert.deepEqual([a.goalsDone, a.goalsTotal, a.overallScore, a.reportReady], [2, 2, 100, false]);
  assert.equal('pronunciationIssues' in (r.row.reportJson as object), false);
});

test('the report is one AI call, made once, and the sentence stays', async () => {
  const r = room();
  await r.controller.getResult(r.req, 's1');
  const [a] = await Promise.all([r.controller.getReport(r.req, 's1'), r.controller.getReport(r.req, 's1')]);
  await r.controller.getReport(r.req, 's1');
  assert.deepEqual(r.count, { report: 1, stats: 0, rewards: 1 });
  assert.equal(a.reportReady, true);
  assert.equal(a.saidEn, 'My name is Mint.');
  assert.equal(a.turns?.[3].feedback?.suggestionEn, "I'm Mint.");
});

test('both still work after the server forgot the session', async () => {
  const r = room();
  await r.controller.getResult(r.req, 's1');
  r.store.clear();
  assert.equal((await r.controller.getResult(r.req, 's1')).reportReady, false);
  assert.equal(r.count.report, 0);
  assert.equal((await r.controller.getReport(r.req, 's1')).feedbackTh, 'ดี');
});

test('a report that failed can be asked for again', async () => {
  const r = room({ aiFails: true });
  await r.controller.getResult(r.req, 's1');
  await assert.rejects(r.controller.getReport(r.req, 's1'));
  r.state.aiFails = false;
  assert.equal((await r.controller.getReport(r.req, 's1')).reportReady, true);
  assert.equal(r.count.rewards, 1);
});

test('an app from before the split still gets everything from /report', async () => {
  const r = room();
  const report = await r.controller.getReport(r.req, 's1');
  assert.equal(report.feedbackTh, 'ดี');
  assert.equal(report.rewards?.xpEarned, 9);
  assert.equal(r.count.rewards, 1);
});

test('an unfinished talk keeps its count', async () => {
  const r = room({ met: false });
  const a = await r.controller.getResult(r.req, 's1');
  assert.deepEqual([a.goalsDone, a.goalsTotal, a.saidEn], [1, 2, 'Hello.']);
});

test("someone else's session is not found", async () => {
  const r = room();
  r.row.userId = 'other';
  await assert.rejects(r.controller.getResult(r.req, 's1'), /not found/i);
  assert.equal(r.count.rewards, 0);
});
