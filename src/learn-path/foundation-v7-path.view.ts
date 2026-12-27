import { getLesson } from '../lessons/lessons.data';
import { getSimulation } from '../simulations/simulations.data';
import { FOUNDATION_SAY_IT_DEAL_COUNT, foundationSayItDealCount, sayItPoolForTopic, sayItTopicById } from '../say-it/say-it.data';
import { emojiSpeakPoolById } from '../emoji-speak/emoji-speak.data';
import { isValidNewWordsPack, newWordsPoolById } from '../new-words/new-words.data';
import { isValidDescribeItPack, describeItPoolById, DESCRIBE_IT_ENABLED } from '../describe-it/describe-it.data';
import { isValidInfoTaskPack, infoTaskPoolById, INFO_TASK_ENABLED } from '../info-task/info-task.data';
import { getInteractiveScenario } from '../interactive-scenario/interactive-scenario.data';
import { foundationV7LessonLegacyIds } from '../lessons/foundation-v7-lesson-id-aliases';
import { listenUpPoolById, isValidListenUpPack, LISTEN_UP_ENABLED } from '../listen-up/listen-up.data';
import { isValidStoryBitesPack, storyBitesPoolById, STORY_BITES_ENABLED } from '../story-bites/story-bites.data';
import {
  FOUNDATION_V7_COURSE,
  foundationV7LastChapterPlayableId,
  type FoundationV7Capability,
  type FoundationV7Node,
  type LearnCourse,
  wordCardsPoolById,
  WORD_CARDS_COURSES,
  listenDrillPoolById,
  LISTEN_DRILL_COURSES,
  IN_ON_AT_COURSES,
} from './foundation-v7-path.data';
import { LISTEN_DRILL_MIN_ITEMS, listenDrillInsertIndex, listenDrillNodeForChapter } from './listen-drill.data';
import { OBJECT_PRONOUN_NODE_IDS, objectPronounNodesForChapter } from './object-pronouns.path';
import { inOnAtNodeForChapter } from './in-on-at.path';
import { STORY_TALK_FLAG, STORY_TALK_NODE_IDS, isStoryTalkId, storyTalkForChapter } from './story-talk.path';
import { inOnAtTopicById } from '../in-on-at/in-on-at.data';
import { WORD_CARDS_MIN_WORDS, wordCardsInsertIndex, wordCardsNodeForChapter } from './word-cards.data';
import { conversationCutsceneUrl } from './conversation-cutscenes';
import type { FoundationV5ClientNode } from './learn-path.service';

/** Comma-separated feature flags, e.g. `LEARN_PATH_FLAGS=a2_see_and_say_extra,a2_explain_it`. */
export function enabledLearnPathFlags(): Set<string> {
  return new Set(
    (process.env.LEARN_PATH_FLAGS ?? '')
      .split(',')
      .map((flag) => flag.trim())
      .filter(Boolean),
  );
}

export type FoundationV7ClientNode = FoundationV5ClientNode & {
  nodeType: FoundationV7Node['type'];
  beat: string;
  learningTarget: string;
  backendReady: boolean;
  unavailableReason?:
    | 'mechanic_not_implemented'
    | 'missing_content'
    | 'client_capability_required'
    | 'not_released'
    | 'feature_flag_off';
  requiredClientCapabilities: FoundationV7Capability[];
  sayItMode?: 'guided';
  pronunciation?: FoundationV7Node['pronunciation'];
  scenarioId?: string;
  /** Bunny mp4 played before the conversation intro. Omitted when no clip is published. */
  cutsceneUrl?: string;
};

export type FoundationV7ClientFinale = {
  id: string;
  kind: 'finale';
  titleEn: string;
  titleTh: string;
  emoji: string;
  outcome: string;
  items: FoundationV7ClientNode[];
};

type MapContext = {
  capabilities: readonly FoundationV7Capability[];
  released: boolean;
  flags: Set<string>;
};

const TYPE_CAPABILITY: Partial<Record<FoundationV7Node['type'], FoundationV7Capability>> = {
  describe_it: 'describe_it',
  interactive_scenario: 'interactive_scenario',
  listen_up: 'listen_up',
  story_bites: 'story_bites',
  explain_it: 'explain_it',
  word_cards: 'word_cards',
  listen_drill: 'listen_drill',
  in_on_at: 'in_on_at',
};

const POOL_GATED_TYPES: ReadonlySet<FoundationV7Node['type']> = new Set([
  'describe_it',
  'info_task',
  'listen_up',
  'story_bites',
  'explain_it',
]);

function mapClientNode(
  node: FoundationV7Node,
  previousPlayableId: string | undefined,
  context: MapContext,
): { node: FoundationV7ClientNode; nextPrevious: string | undefined } {
  const flagOff = Boolean(node.featureFlag && !context.flags.has(node.featureFlag));
  const backendReady = hasFoundationV7Content(node);
  const typeCapability = TYPE_CAPABILITY[node.type];
  const requiredClientCapabilities: FoundationV7Capability[] = [
    ...(node.sayItMode === 'guided' ? (['say_it_guided'] as const) : []),
    ...(typeCapability ? [typeCapability] : []),
  ];
  const needsClient = requiredClientCapabilities.some(
    (cap) => !context.capabilities.includes(cap),
  );
  const unbuilt =
    (node.type === 'story_bites' && !backendReady && (!node.contentRef.poolId || !STORY_BITES_ENABLED)) ||
    node.type === 'explain_it' ||
    (node.type === 'describe_it' && !DESCRIBE_IT_ENABLED) ||
    (node.type === 'listen_up' && !LISTEN_UP_ENABLED) ||
    (node.type === 'info_task' && !INFO_TASK_ENABLED);
  // A See & Say pack with art is playable even when the rest of its chapter
  // is still unreleased, and even when the node was flagged optional.
  const pictureReady = node.type === 'describe_it' && backendReady;
  const releasedForNode = context.released || pictureReady;
  const flagBlocks = flagOff && !pictureReady;
  const comingSoon = !backendReady || needsClient || !releasedForNode || flagBlocks;
  const contentRef =
    POOL_GATED_TYPES.has(node.type) && (!backendReady || !releasedForNode || flagBlocks)
      ? {}
      : node.contentRef;
  const cutsceneUrl =
    node.type === 'conversation' && node.contentRef.simulationId
      ? conversationCutsceneUrl(node.contentRef.simulationId)
      : undefined;
  const result: FoundationV7ClientNode = {
    id: node.id,
    code: node.code,
    titleEn: node.titleEn,
    titleTh: node.titleTh,
    type: node.type === 'conversation' ? 'mission' : node.type,
    nodeType: node.type,
    beat: node.beat,
    learningTarget: node.learningTarget,
    countsTowardProgress: !comingSoon,
    comingSoon,
    backendReady,
    unavailableReason: unbuilt
      ? 'mechanic_not_implemented'
      : !backendReady
        ? 'missing_content'
        : !releasedForNode
          ? 'not_released'
          : flagBlocks
            ? 'feature_flag_off'
            : needsClient
              ? 'client_capability_required'
              : undefined,
    requiredClientCapabilities,
    estimatedMinutes: Math.ceil(
      (node.estimatedMinutes[0] + node.estimatedMinutes[1]) / 2,
    ),
    unlockAfterNodeIds: previousPlayableId ? [previousPlayableId] : [],
    ...contentRef,
    ...(node.type === 'lesson' && contentRef.lessonId
      ? { legacyLessonIds: foundationV7LessonLegacyIds(contentRef.lessonId) }
      : {}),
    ...(node.legacySimulationIds
      ? { legacySimulationIds: node.legacySimulationIds }
      : {}),
    sayItMode: node.sayItMode,
    pronunciation: node.pronunciation,
    ...(cutsceneUrl ? { cutsceneUrl } : {}),
  };
  return {
    node: result,
    nextPrevious: comingSoon ? previousPlayableId : node.id,
  };
}

export function hasFoundationV7Content(node: FoundationV7Node): boolean {
  const ref = node.contentRef;
  switch (node.type) {
    case 'lesson':
    case 'pronunciation':
      return Boolean(ref.lessonId && getLesson(ref.lessonId));
    case 'conversation':
      return Boolean(ref.simulationId && getSimulation(ref.simulationId));
    case 'say_it':
      return Boolean(
        ref.topicId &&
          sayItTopicById(ref.topicId) &&
          sayItPoolForTopic(ref.topicId).length >=
            Math.min(foundationSayItDealCount(ref.topicId), FOUNDATION_SAY_IT_DEAL_COUNT),
      );
    case 'emoji_speak':
      return Boolean(
        ref.poolId && (emojiSpeakPoolById(ref.poolId)?.items.length ?? 0) > 0,
      );
    case 'new_words':
      return Boolean(
        ref.poolId && isValidNewWordsPack(newWordsPoolById(ref.poolId)),
      );
    case 'describe_it':
      if (!DESCRIBE_IT_ENABLED) return false;
      return Boolean(
        ref.poolId && isValidDescribeItPack(describeItPoolById(ref.poolId)),
      );
    case 'info_task':
      if (!INFO_TASK_ENABLED) return false;
      return Boolean(
        ref.poolId && isValidInfoTaskPack(infoTaskPoolById(ref.poolId)),
      );
    case 'interactive_scenario':
      return Boolean(
        ref.scenarioId && getInteractiveScenario(ref.scenarioId),
      );
    case 'listen_up':
      if (!LISTEN_UP_ENABLED) return false;
      return Boolean(ref.poolId && isValidListenUpPack(listenUpPoolById(ref.poolId)));
    case 'story_bites':
      if (isStoryTalkId(ref.poolId)) return true;
      if (!STORY_BITES_ENABLED) return false;
      return Boolean(
        ref.poolId && isValidStoryBitesPack(storyBitesPoolById(ref.poolId)),
      );
    case 'word_cards':
      return Boolean(
        ref.poolId &&
          (wordCardsPoolById(ref.poolId)?.items.length ?? 0) >= WORD_CARDS_MIN_WORDS,
      );
    case 'listen_drill':
      return Boolean(
        ref.poolId &&
          (listenDrillPoolById(ref.poolId)?.items.length ?? 0) >= LISTEN_DRILL_MIN_ITEMS,
      );
    case 'in_on_at':
      return Boolean(ref.topicId && inOnAtTopicById(ref.topicId));
    default:
      return false;
  }
}

function isChapterReleased(course: LearnCourse, chapterNumber: number): boolean {
  const limit = course.catalog.metadata.releasedChapterCount;
  return limit === undefined || chapterNumber <= limit;
}

/** Exact content references only; no title alias or fallback to a different mechanic. */
export function toFoundationV7ClientChapters(
  capabilities: readonly FoundationV7Capability[] = [],
  course: LearnCourse = FOUNDATION_V7_COURSE,
) {
  const flags = enabledLearnPathFlags();
  const emoji = course.catalog.metadata.chapterEmoji ?? '🍌';
  let previousPlayableId: string | undefined;
  return course.catalog.chapters.map((chapter) => {
    if (course.openChapterStarts?.includes(chapter.number)) previousPlayableId = undefined;
    const context: MapContext = {
      capabilities,
      released: isChapterReleased(course, chapter.number),
      flags,
    };
    return {
      id: chapter.id,
      number: chapter.number,
      titleEn: chapter.titleEn,
      titleTh: chapter.titleTh,
      emoji,
      outcome: chapter.outcome,
      ...(chapter.zone !== undefined ? { zone: chapter.zone } : {}),
      items: withWordCards(chapter, capabilities, course).map((node): FoundationV7ClientNode => {
        const mapped = mapClientNode(node, previousPlayableId, context);
        if (
          node.type === 'word_cards' ||
          node.type === 'listen_drill' ||
          OBJECT_PRONOUN_NODE_IDS.has(node.id) ||
          node.type === 'in_on_at'
        ) {
          // Optional review: unlocks with the chapter flow but never gates
          // the next node or counts toward progress.
          return { ...mapped.node, countsTowardProgress: false, optional: true };
        }
        if (STORY_TALK_NODE_IDS.has(node.id)) {
          return { ...mapped.node, countsTowardProgress: false };
        }
        previousPlayableId = mapped.nextPrevious;
        return mapped.node;
      }),
    };
  });
}

/**
 * Chapter items plus the generated optional nodes (new clients only):
 * … Word Cards, Listen Up (easy), in · on · at, then the closing conversation.
 */
function withWordCards(
  chapter: LearnCourse['catalog']['chapters'][number],
  capabilities: readonly FoundationV7Capability[],
  course: LearnCourse,
): FoundationV7Node[] {
  // Unfinished clip slots have no playable content. Keep them out of the path
  // until a real pack is available; authored Story Talks are inserted below.
  const items = chapter.items.filter(
    (node) => node.type !== 'story_bites' || hasFoundationV7Content(node),
  );
  if (capabilities.includes('object_pronouns') && course === FOUNDATION_V7_COURSE) {
    const extras = objectPronounNodesForChapter(chapter.id);
    const at = extras ? items.findIndex((item) => item.id === extras.after) : -1;
    if (extras && at >= 0) items.splice(at + 1, 0, ...extras.nodes);
  }
  if (capabilities.includes('story_bites') && course === FOUNDATION_V7_COURSE &&
      enabledLearnPathFlags().has(STORY_TALK_FLAG)) {
    const story = storyTalkForChapter(chapter.id);
    const at = story ? items.findIndex((item) => item.id === story.after) : -1;
    if (story && at >= 0) items.splice(at + 1, 0, story.node);
  }
  if (capabilities.includes('word_cards') && WORD_CARDS_COURSES.includes(course)) {
    const review = wordCardsNodeForChapter(chapter);
    if (review) items.splice(wordCardsInsertIndex(items), 0, review);
  }
  if (capabilities.includes('listen_drill') && LISTEN_DRILL_COURSES.includes(course)) {
    const drill = listenDrillNodeForChapter(chapter);
    if (drill) items.splice(listenDrillInsertIndex(items), 0, drill);
  }
  if (capabilities.includes('in_on_at') && IN_ON_AT_COURSES.includes(course)) {
    const practice = inOnAtNodeForChapter(chapter);
    // End of the chapter's lessons, just before the closing talk.
    if (practice) items.splice(listenDrillInsertIndex(items), 0, practice);
  }
  return items;
}

/** Path Finale block — after the last chapter, not numbered as a chapter. */
export function toFoundationV7ClientFinale(
  capabilities: readonly FoundationV7Capability[] = [],
  course: LearnCourse = FOUNDATION_V7_COURSE,
): FoundationV7ClientFinale | null {
  const finale = course.catalog.pathFinale;
  if (!finale) return null;
  const unlockAfter = foundationV7LastChapterPlayableId(course);
  const lastChapter = course.catalog.chapters[course.catalog.chapters.length - 1];
  const context: MapContext = {
    capabilities,
    released: lastChapter ? isChapterReleased(course, lastChapter.number) : true,
    flags: enabledLearnPathFlags(),
  };
  return {
    id: finale.id,
    kind: 'finale',
    titleEn: finale.titleEn,
    titleTh: finale.titleTh,
    emoji: course.catalog.metadata.finaleEmoji ?? '🎓',
    outcome: finale.outcome,
    items: finale.items.map((node) => {
      const mapped = mapClientNode(node, unlockAfter, context);
      return mapped.node;
    }),
  };
}
