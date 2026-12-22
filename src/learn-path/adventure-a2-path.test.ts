import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  ADVENTURE_A2_COURSE,
  ADVENTURE_A2_PATH_ID,
  ALL_LEARN_PATH_NODES,
  FOUNDATION_V7_CAPABILITIES,
  FOUNDATION_V7_COURSE,
  canonicalFoundationV7RewardId,
  learnCourseById,
  learnCourseForChapter,
  learnCourseForNodeId,
} from './foundation-v7-path.data';
import { hasFoundationV7Content, toFoundationV7ClientChapters } from './foundation-v7-path.view';
import { LearnPathController } from './learn-path.controller';
import { LearnPathService } from './learn-path.service';
import { ADVENTURE_A2_LESSONS, buildFoundationV7Steps, foundationV7LessonSpec } from '../lessons/foundation-v7-lessons.data';
import { getLesson } from '../lessons/lessons.data';
import { TrainingTurnEngine } from '../training/engine/training-turn.engine';
import type { TrainingAiGate } from '../training/engine/ai-gate';
import type { ChatTurn } from '../session-store/session-store.service';
import { finalizeSimulationTurnState, getSimulation } from '../simulations/simulations.data';
import { getInteractiveScenario } from '../interactive-scenario/interactive-scenario.data';
import { emojiSpeakPoolById } from '../emoji-speak/emoji-speak.data';
import { isValidNewWordsPack, newWordsPoolById } from '../new-words/new-words.data';
import { sayItTopicById } from '../say-it/say-it.data';
import { sayItPoolForTopic } from '../say-it/say-it.data';
import { sayItPoolForTopic } from '../say-it/say-it.data';
import { SayItService } from '../say-it/say-it.service';
import { dealListenUpItems, LISTEN_UP_ENABLED, listenUpPoolById } from '../listen-up/listen-up.data';
import { STORY_BITES_ENABLED, storyBitesPoolById } from '../story-bites/story-bites.data';
import { describeItPoolById } from '../describe-it/describe-it.data';
import { initScenarioRuntime, localMatchCurrentBeat, processScenarioTurn } from '../interactive-scenario/interactive-scenario.runtime';

const ZONE_1_CHAPTERS = 8;
const ZONE_2_CHAPTERS = 16;
const ZONE_3_CHAPTERS = 24;
const RELEASED_CHAPTERS = 32;
// Word Cards review nodes are covered in word-cards.test.ts.
const A2_CAPABILITIES = FOUNDATION_V7_CAPABILITIES.filter(
  (cap) => cap !== 'word_cards' && cap !== 'listen_drill',
);
const a2Nodes = ADVENTURE_A2_COURSE.nodes;
const chapterOf = (code: string) => Number(code.split('.')[0]);
const zone1 = a2Nodes.filter((n) => chapterOf(n.code) <= ZONE_1_CHAPTERS);
/** Picture packs ship only once their bundled images exist (seeAndSayImagesReady). */
const AWAITING_ART = new Set(['explain_it']);
const PENDING_SCENARIO = new Set<string>();
/** Owner-written flows exempt from the generated-flow shape contract. */
const HAND_AUTHORED_FLOWS = new Set(
  (JSON.parse(readFileSync('scripts/a2/adventure-a2-course.json', 'utf8')).nodes as { code: string; handAuthoredFlow?: boolean }[])
    .filter((n) => n.handAuthoredFlow)
    .map((n) => `a2_c${n.code.split('.').map((p) => p.padStart(2, '0')).join('n')}`),
);

describe('Adventure A2 course registry', () => {
  it('registers as a second course with a2_ ids that never collide with Foundation V7', () => {
    assert.equal(ADVENTURE_A2_COURSE.pathId, ADVENTURE_A2_PATH_ID);
    assert.equal(learnCourseById('adventure-a2'), ADVENTURE_A2_COURSE);
    assert.equal(learnCourseById('adventure_a2'), ADVENTURE_A2_COURSE);
    assert.equal(learnCourseById('foundation-v7'), FOUNDATION_V7_COURSE);
    assert.equal(learnCourseById('adventure-a3'), undefined);
    assert.equal(a2Nodes.length, 331);
    assert.equal(ADVENTURE_A2_COURSE.catalog.chapters.length, 32);
    assert.equal(new Set(ALL_LEARN_PATH_NODES.map((n) => n.id)).size, ALL_LEARN_PATH_NODES.length);
    for (const node of a2Nodes) {
      assert.match(node.id, /^a2_c\d{2}n\d{2}$/);
      const ref = Object.values(node.contentRef);
      assert.ok(ref.every((id) => id === node.id), `${node.id} contentRef must equal node id`);
      assert.equal(learnCourseForNodeId(node.id), ADVENTURE_A2_COURSE);
    }
    assert.equal(learnCourseForChapter('a2_c01'), ADVENTURE_A2_COURSE);
    assert.equal(learnCourseForChapter('v7_u01'), FOUNDATION_V7_COURSE);
  });

  it('releases Zones 1–4 (chapters 1–32)', () => {
    assert.equal(ADVENTURE_A2_COURSE.catalog.metadata.releasedChapterCount, RELEASED_CHAPTERS);
    const chapters = toFoundationV7ClientChapters(A2_CAPABILITIES, ADVENTURE_A2_COURSE);
    const zone2Playable = chapters
      .slice(ZONE_1_CHAPTERS, ZONE_2_CHAPTERS)
      .flatMap((c) => c.items)
      .filter((i) => !i.comingSoon && i.nodeType !== 'describe_it');
    assert.ok(zone2Playable.length >= 40, `only ${zone2Playable.length} playable in Zone 2`);
    const zone3Playable = chapters
      .slice(ZONE_2_CHAPTERS, ZONE_3_CHAPTERS)
      .flatMap((c) => c.items)
      .filter((i) => !i.comingSoon && i.nodeType !== 'describe_it');
    assert.ok(zone3Playable.length >= 40, `only ${zone3Playable.length} playable in Zone 3`);
    const zone4Playable = chapters
      .slice(ZONE_3_CHAPTERS, RELEASED_CHAPTERS)
      .flatMap((c) => c.items)
      .filter((i) => !i.comingSoon && i.nodeType !== 'describe_it');
    assert.ok(zone4Playable.length >= 40, `only ${zone4Playable.length} playable in Zone 4`);
    for (const chapter of chapters.slice(RELEASED_CHAPTERS)) {
      for (const item of chapter.items) {
        if (item.nodeType === 'describe_it' && item.backendReady) {
          assert.equal(item.comingSoon, false, item.id);
          assert.equal(item.countsTowardProgress, true, item.id);
          continue;
        }
        assert.equal(item.comingSoon, true, item.id);
        assert.equal(item.countsTowardProgress, false, item.id);
      }
    }
    assert.equal(chapters[0].zone, 1);
    assert.equal(chapters[8].zone, 2);
    assert.equal(chapters[16].zone, 3);
    assert.equal(chapters[24].zone, 4);
  });

  it('opens Section 2 without finishing the Zone 1 finale', () => {
    const chapters = toFoundationV7ClientChapters(A2_CAPABILITIES, ADVENTURE_A2_COURSE);
    const ch9 = chapters[8].items.filter((i) => !i.comingSoon);
    assert.equal(ch9[0].id, 'a2_c09n01');
    assert.deepEqual(ch9[0].unlockAfterNodeIds, []);
    assert.deepEqual(ch9[1].unlockAfterNodeIds, [ch9[0].id]);
  });

  it('opens Section 3 without finishing the Zone 2 finale', () => {
    const chapters = toFoundationV7ClientChapters(A2_CAPABILITIES, ADVENTURE_A2_COURSE);
    const ch17 = chapters[16].items.filter((i) => !i.comingSoon);
    assert.equal(ch17[0].id, 'a2_c17n01');
    assert.deepEqual(ch17[0].unlockAfterNodeIds, []);
    assert.deepEqual(ch17[1].unlockAfterNodeIds, [ch17[0].id]);
  });

  it('opens Section 4 without finishing the Zone 3 finale', () => {
    const chapters = toFoundationV7ClientChapters(A2_CAPABILITIES, ADVENTURE_A2_COURSE);
    const ch25 = chapters[24].items.filter((i) => !i.comingSoon);
    assert.equal(ch25[0].id, 'a2_c25n01');
    assert.deepEqual(ch25[0].unlockAfterNodeIds, []);
    assert.deepEqual(ch25[1].unlockAfterNodeIds, [ch25[0].id]);
  });
});

describe('Adventure A2 Zone 1 content', () => {
  it('has real content behind every Zone 1 node except pending picture packs', () => {
    const missing = zone1
      .filter((n) => !PENDING_SCENARIO.has(n.id) && !AWAITING_ART.has(n.type) && !(n.type === 'describe_it' && !describeItPoolById(n.id)) && !(n.type === 'listen_up' && !LISTEN_UP_ENABLED) && !(n.type === 'story_bites' && !STORY_BITES_ENABLED))
      .filter((n) => !hasFoundationV7Content(n))
      .map((n) => `${n.code} ${n.type}`);
    assert.deepEqual(missing, []);
  });

  it('keeps Listen Up nodes coming soon while Listen Up is off', { skip: LISTEN_UP_ENABLED }, () => {
    const items = toFoundationV7ClientChapters(A2_CAPABILITIES, ADVENTURE_A2_COURSE)
      .flatMap((c) => c.items)
      .filter((i) => i.nodeType === 'listen_up');
    assert.ok(items.length > 0);
    assert.ok(items.every((i) => i.comingSoon && !i.poolId));
  });

  it('leaves old Story Bites slots off the path while Story Bites is off', { skip: STORY_BITES_ENABLED }, () => {
    const items = toFoundationV7ClientChapters(A2_CAPABILITIES, ADVENTURE_A2_COURSE)
      .flatMap((c) => c.items);
    assert.ok(a2Nodes.some((n) => n.type === 'story_bites'));
    assert.deepEqual(items.filter((i) => i.nodeType === 'story_bites'), []);
    // Nothing on the path waits for a node that is no longer sent.
    const ids = new Set(items.map((i) => i.id));
    const dangling = items.flatMap((i) => i.unlockAfterNodeIds).filter((id) => !ids.has(id));
    assert.deepEqual(dangling, []);
  });

  it('opens playable Zone 1 nodes in a linear chain', () => {
    const items = toFoundationV7ClientChapters(A2_CAPABILITIES, ADVENTURE_A2_COURSE)
      .slice(0, ZONE_1_CHAPTERS)
      .flatMap((c) => c.items);
    const playable = items.filter((i) => !i.comingSoon);
    assert.ok(playable.length >= 70, `only ${playable.length} playable`);
    assert.deepEqual(playable[0].unlockAfterNodeIds, []);
    for (let i = 1; i < playable.length; i++) {
      assert.deepEqual(playable[i].unlockAfterNodeIds, [playable[i - 1].id]);
    }
    for (const item of items.filter((i) => i.nodeType === 'describe_it' && i.comingSoon)) {
      assert.equal(item.poolId, undefined, `${item.id} must not leak a pool before its art ships`);
    }
  });

  it('wires every content type through its existing lookup', () => {
    for (const node of zone1) {
      const id = node.id;
      switch (node.type) {
        case 'new_words': assert.ok(isValidNewWordsPack(newWordsPoolById(id)), id); break;
        case 'emoji_speak': assert.ok((emojiSpeakPoolById(id)?.items.length ?? 0) >= 4, id); break;
        case 'say_it': assert.ok(sayItTopicById(id), id); break;
        case 'listen_up': assert.ok(listenUpPoolById(id), id); break;
        case 'story_bites': assert.equal(storyBitesPoolById(id)?.questions.length, 3, id); break;
        case 'lesson':
        case 'pronunciation': assert.ok(getLesson(id), id); break;
        case 'conversation': assert.ok(getSimulation(id), id); break;
        case 'interactive_scenario':
          if (PENDING_SCENARIO.has(id)) {
            assert.equal(getInteractiveScenario(id), undefined, id);
            break;
          }
          assert.ok(getInteractiveScenario(id), id);
          break;
        case 'describe_it': {
          const expected: Record<string, number> = {
            a2_c02n10: 6,
            a2_c03n08: 6,
            a2_c04n09: 5,
            a2_c05n07: 5,
            a2_c06n10: 5,
            a2_c07n10: 5,
            a2_c08n05: 5,
          };
          const pool = describeItPoolById(id);
          assert.equal(pool?.items.length, expected[id], id);
          assert.ok(pool?.items.every((item) => item.answerTh.trim().length > 0), id);
          break;
        }
      }
    }
  });

  it('ships the Nina Zone 1 interview as the chapter 8 finale', () => {
    const node = zone1.find((n) => n.id === 'a2_c08n10');
    assert.equal(node?.type, 'interactive_scenario');
    const scenario = getInteractiveScenario('a2_c08n10')!;
    assert.equal(scenario.teacher, 'nina');
    assert.equal(scenario.beats.length, 12);
    assert.equal(scenario.maxAttemptsPerBeat, 1);
    const item = toFoundationV7ClientChapters(A2_CAPABILITIES, ADVENTURE_A2_COURSE)
      .flatMap((c) => c.items)
      .find((i) => i.id === 'a2_c08n10');
    assert.equal(item?.nodeType, 'interactive_scenario');
    assert.equal(item?.comingSoon, false);
    assert.equal(item?.countsTowardProgress, true);
  });

  it('serves 2.5 frequency words as a five-row list pack with bars', () => {
    const pool = newWordsPoolById('a2_c02n05')!;
    assert.equal(pool.layout, 'list');
    assert.equal(pool.note, 'แถบแสดงความถี่โดยประมาณ');
    assert.deepEqual(pool.items.map((w) => [w.answer, w.level]), [
      ['always', 5], ['usually', 4], ['often', 3], ['sometimes', 2], ['never', 0],
    ]);
    assert.ok(isValidNewWordsPack(pool));
    assert.ok(!isValidNewWordsPack({ ...pool, layout: undefined }), 'card packs stay at 4 words');
  });

  it('serves the scale packs (10.3, 11.5, 21.8, 29.4) as list packs; 29.4 uses stars', () => {
    const scales: Record<string, string[]> = {
      a2_c10n03: ['too', 'really', 'quite', 'a bit'],
      a2_c11n05: ['a lot of', 'some', 'a little', 'not much', 'no'],
      a2_c21n08: ['will', 'probably', 'might', "won't"],
      a2_c29n04: ['amazing', 'great', 'OK', 'bad', 'awful'],
    };
    for (const [id, words] of Object.entries(scales)) {
      const pool = newWordsPoolById(id)!;
      assert.equal(pool.layout, 'list', id);
      assert.deepEqual(pool.items.map((w) => w.answer), words, id);
      assert.ok(isValidNewWordsPack(pool), id);
    }
    assert.equal(newWordsPoolById('a2_c29n04')!.levelStyle, 'stars');
  });

  it('deals every Listen Up item instead of a 5-item slice', () => {
    const pool = listenUpPoolById('a2_c07n07')!;
    assert.ok(pool.items.length > 5);
    const items = dealListenUpItems('a2_c07n07');
    assert.equal(items.length, pool.items.length);
    assert.equal(new Set(items.map((item) => item.id)).size, pool.items.length);
  });

  it('shows the How Often frequency bar on sentences that name a frequency', () => {
    const levels = sayItPoolForTopic('a2_c02n06').map((phrase) => phrase.level);
    assert.deepEqual(levels, [undefined, 4, 2, 0, 5, 3, undefined]);
  });

  it('deals all 7 Say It 1.7 prompts per round', () => {
    const deal = new SayItService().dealForTopic('a2_c01n07', 5);
    assert.equal(deal.dealCount, 7);
    assert.equal(new Set(deal.phrases.map((p) => p.id)).size, 7);
  });

  it('keeps A2 Say It topics out of the Games hub and gives every item two hints', () => {
    const hub = new SayItService().listTopics().map((t) => t.id);
    assert.ok(!hub.some((id) => id.startsWith('a2_')));
    for (const node of zone1.filter((n) => n.type === 'emoji_speak')) {
      for (const item of emojiSpeakPoolById(node.id)!.items) {
        assert.equal(item.hints?.length, 2, `${node.id} ${item.answer}`);
        assert.doesNotMatch(item.hint, /_{2,} _/, 'letter hints keep word gaps');
      }
    }
  });

  it('builds authored lesson flows that respect the V7 step contract', () => {
    assert.ok(ADVENTURE_A2_LESSONS.length >= 71);
    for (const lesson of ADVENTURE_A2_LESSONS) {
      const steps = buildFoundationV7Steps(lesson.lessonId);
      const isFlow = Boolean(foundationV7LessonSpec(lesson.lessonId)?.flow);
      assert.equal(steps.at(-1)!.kind, 'complete', lesson.lessonId);
      if (HAND_AUTHORED_FLOWS.has(lesson.lessonId)) {
        assert.ok(isFlow, lesson.lessonId);
      } else if (isFlow) {
        const checks = steps.filter((s) => s.presentation?.answerMode === 'single' && s.presentation.options.length);
        assert.ok(checks.length >= 2, `${lesson.lessonId} needs two recognition checks`);
        assert.ok(steps.some((s) => s.expectsUserSpeech && !s.presentation?.options.length && !s.skippable),
          `${lesson.lessonId} needs a hidden recall step`);
      } else {
        assert.equal(steps[0].kind, 'welcome', lesson.lessonId);
        assert.equal(steps.filter((s) => s.kind === 'choice').length, 1, lesson.lessonId);
      }
      for (const step of steps.filter((s) => s.expectsUserSpeech)) {
        assert.ok(step.expectedSpeech?.trim(), `${lesson.lessonId} ${step.kind} needs expectedSpeech`);
      }
      assert.equal(lesson.difficulty, 'intermediate');
      assert.match(lesson.systemInstruction, /Adventure A2/);
    }
  });

  it('plays every lesson through the server runtime with its model answers', async () => {
    const engine = new TrainingTurnEngine({} as unknown as TrainingAiGate);
    for (const lesson of ADVENTURE_A2_LESSONS) {
      let reply = engine.buildOpening(lesson, 'Nana').reply;
      const turns: ChatTurn[] = [{ speaker: 'ai', ...reply }];
      for (let guard = 0; !reply.isLessonComplete; guard++) {
        assert.ok(guard < 40, `${lesson.lessonId} never completes`);
        const userText = reply.expectsUserSpeech ? reply.expectedSpeech! : 'continue';
        turns.push({ speaker: 'user', textEn: userText });
        reply = (await engine.runTurn({
          config: lesson, turns, userText, originalText: userText,
          learnerFirstName: 'Nana', sessionProgressTurn: reply.v7Step,
        })).reply;
        assert.ok(!reply.v7Retry, `${lesson.lessonId} rejected "${userText}"`);
        turns.push({ speaker: 'ai', ...reply });
      }
    }
  });

  it('lets learners skip repeat-after-me turns but never question turns', async () => {
    const engine = new TrainingTurnEngine({} as unknown as TrainingAiGate);
    for (const lesson of ADVENTURE_A2_LESSONS) {
      const steps = buildFoundationV7Steps(lesson.lessonId);
      let reply = engine.buildOpening(lesson, 'Nana').reply;
      const turns: ChatTurn[] = [{ speaker: 'ai', ...reply }];
      for (let guard = 0; !reply.isLessonComplete; guard++) {
        assert.ok(guard < 60, `${lesson.lessonId} never completes`);
        const step = steps[reply.v7Step! - 1];
        const isRepeat = step.kind === 'model_repeat' || step.kind === 'repeat' || step.skippable === true;
        assert.equal(!!reply.canSkip, isRepeat && reply.expectsUserSpeech, `${lesson.lessonId} ${step.kind}`);
        const send = async (userText: string) => {
          turns.push({ speaker: 'user', textEn: userText });
          const next = (await engine.runTurn({
            config: lesson, turns, userText, originalText: userText,
            learnerFirstName: 'Nana', sessionProgressTurn: reply.v7Step,
          })).reply;
          turns.push({ speaker: 'ai', ...next });
          return next;
        };
        if (!reply.expectsUserSpeech) {
          reply = await send('continue');
        } else if (reply.canSkip) {
          const next = await send('(tapped Skip)');
          assert.equal(next.v7Step, reply.v7Step! + 1, `${lesson.lessonId} skip should advance`);
          reply = next;
        } else {
          const stay = await send('(tapped Skip)');
          assert.equal(stay.v7Step, reply.v7Step, `${lesson.lessonId} ${step.kind} must not skip`);
          reply = await send(reply.expectedSpeech!);
        }
      }
    }
  });

  it('gives every conversation three to six goals', () => {
    for (const node of zone1.filter((n) => n.type === 'conversation')) {
      const sim = getSimulation(node.id)!;
      assert.ok(sim.successCriteria.length >= 3 && sim.successCriteria.length <= 6, node.id);
    }
  });

  it('lets New Friends close with the AI line using the learner name', () => {
    const sim = getSimulation('a2_c01n09')!;
    assert.equal(sim.aiClosing, true);
    assert.match(sim.openingPrompt ?? '', /Open with exactly: "Hi! Welcome to the team! What's your name\?"/);
    assert.deepEqual(sim.successCriteria, ['intro', 'hobby', 'weekend', 'ask_back', 'dislike']);
    assert.deepEqual(sim.introGoalsTh, ['บอกสิ่งที่ชอบ', 'เล่ากิจกรรมวันหยุด', 'ถาม Nina กลับ', 'บอกสิ่งที่ไม่ชอบ']);
    assert.deepEqual(sim.introGoalIndexes, [1, 2, 3, 4]);
    assert.equal(sim.goalHints?.[3]?.intentTh, 'ลองถาม Nina ว่าเธอทำอะไรในวันหยุด');
    assert.equal(sim.goalHints?.[4]?.intentTh, 'คุณไม่ชอบทำอะไร?');
    assert.deepEqual(sim.goalHints?.map((h) => h?.cueTh ?? null), [
      null, null, null,
      'ลองถาม Nina ว่าเธอทำอะไรในวันหยุด',
      null,
    ]);
    const done = Object.fromEntries(sim.successCriteria.map((k) => [k, true]));
    const recap = finalizeSimulationTurnState(sim, 5, done, {
      aiResponse: "Thanks, Ploy! Let's be friends. See you at the club!",
      textTh: 'ขอบคุณนะ Ploy! แล้วเจอกันที่ชมรม!',
    });
    assert.equal(recap.isTaskComplete, true);
    assert.equal(recap.reply.aiResponse, "Thanks, Ploy! Let's be friends. See you at the club!");
    const asking = finalizeSimulationTurnState(sim, 5, done, {
      aiResponse: 'What else do you like?', textTh: 'ชอบอะไรอีก?',
    });
    assert.equal(asking.reply.aiResponse, sim.completionReplyEn);
  });
});

describe('Adventure A2 endpoint', () => {
  it('serves the A2 course with its own pathId and level', async () => {
    const service = new LearnPathService({
      economyTransaction: { findMany: async () => [] },
      userSession: { findMany: async () => [] },
      foundationChapterSkip: { findMany: async () => [] },
    } as any, { getCompletedLessonIds: async () => new Set<string>() } as any, {} as any);
    const controller = new LearnPathController(service);
    const res = await controller.coursePath({ user: { id: 'a2-test' } } as any, 'adventure-a2', A2_CAPABILITIES.join(','));
    assert.equal(res.pathId, ADVENTURE_A2_PATH_ID);
    assert.equal(res.level, 'A2');
    assert.equal(res.chapters.length, 32);
    assert.equal(res.progress.currentNodeId, 'a2_c01n01');
  });

  it('resumes after the furthest finished node, not leftover Section 1', async () => {
    const playable = toFoundationV7ClientChapters(A2_CAPABILITIES, ADVENTURE_A2_COURSE)
      .flatMap((chapter) => chapter.items)
      .filter((node) => !node.comingSoon && node.countsTowardProgress);
    const first = playable[0];
    const section2 = playable.find((node) => node.id.startsWith('a2_c09'));
    assert.equal(first.id, 'a2_c01n01');
    assert.ok(section2);
    const through = playable.slice(0, playable.indexOf(section2) + 1);
    const leftoverSkip = through.filter((node) => node.id !== first.id);
    const lessons = leftoverSkip.flatMap((n) => (n.lessonId ? [n.lessonId] : []));
    const mini = leftoverSkip.flatMap((n) => [
      n.topicId ? `say_it:${n.topicId}` : null,
      n.scenarioId ? `interactive_scenario:${n.scenarioId}` : null,
      n.poolId ? `emoji_speak:${n.poolId}` : null,
      n.poolId ? `new_words:${n.poolId}` : null,
      n.poolId ? `describe_it:${n.poolId}` : null,
      n.poolId ? `info_task:${n.poolId}` : null,
      n.poolId ? `listen_up:${n.poolId}` : null,
      n.poolId ? `story_bites:${n.poolId}` : null,
      n.poolId ? `word_cards:${n.poolId}` : null,
    ].filter((id): id is string => !!id));
    const simulations = leftoverSkip.flatMap((n) =>
      n.simulationId ? [n.simulationId] : [],
    );
    const service = new LearnPathService({
      economyTransaction: {
        findMany: async () => mini.map((id) => ({ referenceId: `mini_game:${id}` })),
      },
      userSession: {
        findMany: async () => simulations.map((simulationId) => ({ simulationId })),
      },
      foundationChapterSkip: { findMany: async () => [] },
    } as any, { getCompletedLessonIds: async () => new Set(lessons) } as any, {} as any);
    const view = await service.getFoundationV7('user', A2_CAPABILITIES, ADVENTURE_A2_COURSE);
    assert.notEqual(view.progress.currentNodeId, first.id);
    const currentIndex = playable.findIndex((n) => n.id === view.progress.currentNodeId);
    assert.ok(currentIndex > 0);
  });

  it('keys A2 rewards by the a2_ content id', () => {
    for (const node of zone1) {
      const canonical = canonicalFoundationV7RewardId(node.id);
      if (canonical) assert.ok(canonical.endsWith(`:${node.id}`), `${node.id} -> ${canonical}`);
    }
  });
});

describe('Adventure A2 generator', () => {
  it('generated JSON is up to date with the course spec and overlays', () => {
    execFileSync('python3', ['scripts/build-learn-course.py', '--check'], { stdio: 'pipe' });
  });

  it('passes the course QA script', () => {
    const out = execFileSync('python3', ['scripts/a2/qa.py'], { encoding: 'utf8' });
    assert.match(out, /ERRORS: 0/);
  });

  it('plays the hand-written I Enjoy Baking flow', async () => {
    const engine = new TrainingTurnEngine({} as unknown as TrainingAiGate);
    const config = { ...getLesson('a2_c01n02')!, lessonId: 'a2_c01n02' };
    const turns: ChatTurn[] = [];
    const say = async (text: string) => {
      turns.push({ speaker: 'user', textEn: text } as ChatTurn);
      const { reply } = await engine.runTurn({
        config, turns, userText: text, originalText: text, learnerFirstName: 'Nana',
      });
      turns.push({ speaker: 'ai', ...reply } as ChatTurn);
      return reply;
    };
    const intro = engine.buildOpening(config, 'Nana').reply;
    turns.push({ speaker: 'ai', ...intro } as ChatTurn);
    assert.equal(intro.expectsUserSpeech, false);
    assert.match(intro.textEn, /bake → baking/);
    const repeat = await say('(tapped Continue)');
    assert.equal(repeat.canSkip, true);
    const gaming = await say('I enjoy baking.');
    assert.equal(gaming.guidedSpeaking?.options.length, 2);
    const a2Praise = /^(?:That's right!|Very good!|Excellent!)$/;
    const hiking = await say('I enjoy gaming.');
    assert.match(hiking.praiseText ?? '', a2Praise);
    assert.equal(/^(?:That's right!|Very good!|Excellent!)/.test(hiking.textEn), false);
    assert.match(hiking.textEn, /I enjoy gaming\./);
    assert.match(hiking.textEn, /ฉันสนุกกับการเล่นเกม/);
    assert.equal(hiking.expectedSpeech, 'I enjoy hiking.');
    assert.equal(hiking.guidedSpeaking?.options.length, 4);
    const likeLove = await say('I enjoy hiking.');
    assert.equal(likeLove.expectsUserSpeech, false);
    const pickVerb = await say('(tapped Continue)');
    assert.equal(pickVerb.expectedSpeech, 'I love gaming.');
    const dont = await say('I love gaming.');
    assert.match(dont.praiseText ?? '', a2Praise);
    assert.match(dont.textEn, /I love gaming\./);
    assert.equal(dont.expectedSpeech, "I don't like gaming.");
    assert.equal(dont.canSkip, true);
    const dontPick = await say("I don't like gaming.");
    assert.equal(dontPick.expectedSpeech, "I don't like cycling.");
    const pick = await say("I don't like cycling.");
    assert.match(pick.praiseText ?? '', a2Praise);
    assert.match(pick.textEn, /I don't like cycling\./);
    assert.match(pick.textEn, /ฉันไม่ชอบปั่นจักรยาน/);
    assert.equal(pick.guidedSpeaking?.options.length, 4);
    const closing = await say("I don't like baking.");
    assert.equal(closing.isLessonComplete, true);
    assert.equal(closing.assessmentTier, 'correct');
    assert.match(closing.praiseText ?? '', a2Praise);
    assert.match(closing.textEn, /I don't like baking\./);
    assert.match(closing.textEn, /ฉันไม่ชอบอบขนม/);
    assert.match(closing.textEn, /ครูบีรู้จักคุณมากขึ้นแล้ว/);
  });

  it('plays the hand-written On Weekends flow', async () => {
    const engine = new TrainingTurnEngine({} as unknown as TrainingAiGate);
    const config = { ...getLesson('a2_c01n06')!, lessonId: 'a2_c01n06' };
    const turns: ChatTurn[] = [];
    const say = async (text: string) => {
      turns.push({ speaker: 'user', textEn: text } as ChatTurn);
      const { reply } = await engine.runTurn({
        config, turns, userText: text, originalText: text, learnerFirstName: 'Nana',
      });
      turns.push({ speaker: 'ai', ...reply } as ChatTurn);
      return reply;
    };
    const intro = engine.buildOpening(config, 'Nana').reply;
    turns.push({ speaker: 'ai', ...intro } as ChatTurn);
    assert.equal(intro.expectsUserSpeech, false);
    const ask = await say('(tapped Continue)');
    assert.equal(ask.expectedSpeech, 'What do you like doing?');
    assert.equal(ask.canSkip, undefined);
    const meToo = await say('What do you like doing?');
    assert.equal(meToo.expectedSpeech, 'Me too!');
    assert.match(meToo.textEn, /ครูบีตอบว่า I enjoy jogging\./);
    const askWeekend = await say('Me too!');
    assert.equal(askWeekend.expectedSpeech, 'What do you do on weekends?');
    assert.equal(askWeekend.canSkip, true);
    const pick = await say('What do you do on weekends?');
    assert.equal(pick.expectedSpeech, 'I go swimming on weekends.');
    assert.equal(pick.guidedSpeaking?.options?.length, 2);
    const answer = await say('I go swimming on weekends.');
    assert.equal(answer.expectedSpeech, 'I go jogging on weekends.');
    assert.equal(answer.canSkip, undefined);
    const askBack = await say('I go jogging on weekends.');
    assert.equal(askBack.expectedSpeech, 'How about you?');
    assert.equal(askBack.canSkip, true);
    const closing = await say('How about you?');
    assert.equal(closing.isLessonComplete, true);
    assert.match(closing.textEn, /วันนี้คุณถามได้ทั้งว่าอีกฝ่ายชอบทำอะไร/);
  });
});
