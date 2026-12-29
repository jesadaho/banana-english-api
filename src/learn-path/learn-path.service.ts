import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Currency, Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { LessonsService } from '../lessons/lessons.service';
import { EconomyService } from '../economy/economy.service';
import {
  FOUNDATION_V7_COURSE,
  FOUNDATION_V7_PATH_ID,
  foundationV7NodeTypeCounts,
  learnCourseById,
  learnCourseForChapter,
  type FoundationV7Capability,
  type FoundationV7Node,
  type LearnCourse,
} from './foundation-v7-path.data';
import { toFoundationV7ClientChapters, toFoundationV7ClientFinale } from './foundation-v7-path.view';
import { placementUnlockPrefix } from '../placement/placement-catalog';
import { canonicalFoundationV7RewardId } from './foundation-v7-path.data';
import {
  FOUNDATION_V7_NODE_MIGRATION,
  FOUNDATION_V7_SIMULATION_MIGRATION,
  migrateFoundationV7NodeId,
} from './foundation-v7-ch14-16-migration';
import { foundationV7LessonLegacyIds } from '../lessons/foundation-v7-lesson-id-aliases';
import { listenDrillNodesForChapter } from './listen-drill.data';
import { wordCardsNodeForChapter } from './word-cards.data';
import { inOnAtNodeForChapter } from './in-on-at.path';
import { OBJECT_PRONOUN_NODES } from './object-pronouns.path';
import {
  dealSkipQuizPhrases,
  isSkipQuizPassed,
  resolveChaptersToSkipOnPass,
  resolveSkipQuizPool,
  SKIP_QUIZ_BANANA_COST,
  skipQuizDealCount,
  skipQuizEligibilityPayload,
} from './foundation-v7-skip-quiz';
import {
  FOUNDATION_V2_CHAPTERS,
  FOUNDATION_V2_PATH_ID,
  FOUNDATION_V2_VERSION,
  flattenFoundationV2Nodes,
  foundationV2CoreTotal,
  type FoundationV2NodeDef,
} from './foundation-v2-path.data';
import {
  FOUNDATION_V5_CATALOG,
  FOUNDATION_V5_PATH_ID,
  FOUNDATION_V5_VERSION,
  flattenFoundationV5Nodes,
  foundationV5NodeTypeCounts,
  type FoundationV5NodeType,
} from './foundation-v5-path.data';
import {
  FOUNDATION_V6_CATALOG,
  FOUNDATION_V6_CONTENT_REFS,
  FOUNDATION_V6_PATH_ID,
  FOUNDATION_V6_VERSION,
  flattenFoundationV6Nodes,
  foundationV6NodeTypeCounts,
  type FoundationV6NodeDef,
  type FoundationV6NodeType,
} from './foundation-v6-path.data';
import {
  completedOnLocalDay,
  resolveUserTimezone,
} from '../common/timezone.util';

export type FoundationV2PathView = {
  pathId: string;
  version: number;
  chapters: typeof FOUNDATION_V2_CHAPTERS;
  progress: {
    completedNodeIds: string[];
    currentNodeId: string | null;
    completedCount: number;
    totalCount: number;
    replayFreeNodeIds: string[];
  };
};

export type FoundationClientNodeType =
  | FoundationV2NodeDef['type']
  | 'story_bites'
  | 'pronunciation'
  | 'new_words'
  | 'info_task'
  | 'interactive_scenario'
  | 'listen_up'
  | 'explain_it'
  | 'word_cards'
  | 'listen_drill'
  | 'in_on_at';

export type FoundationV5ClientNode = {
  id: string;
  code: string;
  titleEn: string;
  titleTh: string;
  type: FoundationClientNodeType;
  nodeType?: string;
  countsTowardProgress: boolean;
  /** Extra practice (e.g. Word Cards review): never blocks or counts. */
  optional?: boolean;
  comingSoon: boolean;
  estimatedMinutes: number;
  unlockAfterNodeIds: string[];
  topicId?: string;
  poolId?: string;
  simulationId?: string;
  lessonId?: string;
  legacyLessonIds?: string[];
  legacySimulationIds?: string[];
  scenarioId?: string;
};

export type FoundationV5ClientChapter = {
  id: string;
  number: number;
  emoji: string;
  titleEn: string;
  titleTh: string;
  items: FoundationV5ClientNode[];
};

export type FoundationV5CatalogView = {
  pathId: string;
  version: number;
  sourceVersion: string;
  releaseStatus: 'preview';
  chapters: FoundationV5ClientChapter[];
  progress: FoundationV2PathView['progress'];
  summary: {
    chapterCount: number;
    nodeCount: number;
    nodeTypeCounts: ReturnType<typeof foundationV5NodeTypeCounts>;
    comingSoonNodeIds: string[];
  };
};

export type FoundationV6ClientNode = FoundationV5ClientNode & {
  nodeType: FoundationV6NodeType;
  learningTarget: string;
  activity: string;
  pronunciation?: FoundationV6NodeDef['pronunciation'];
  sayItMode?: FoundationV6NodeDef['sayItMode'];
};

export type FoundationV6CatalogView = {
  pathId: string;
  version: number;
  sourceVersion: string;
  releaseStatus: 'playtest';
  chapters: Array<Omit<FoundationV5ClientChapter, 'items'> & { items: FoundationV6ClientNode[] }>;
  progress: FoundationV2PathView['progress'];
  summary: {
    chapterCount: number;
    nodeCount: number;
    nodeTypeCounts: ReturnType<typeof foundationV6NodeTypeCounts>;
    comingSoonNodeIds: string[];
  };
};

const V5_PHASE_EMOJI: Record<string, string> = {
  Ki: '🌱',
  Sho: '🌿',
  Ten: '🔥',
  Ketsu: '⭐',
};

function mapV5NodeType(type: FoundationV5NodeType): FoundationClientNodeType {
  switch (type) {
    case 'say_it':
      return 'say_it';
    case 'emoji_speak':
      return 'emoji_speak';
    case 'describe_it':
      return 'describe_it';
    case 'conversation':
      return 'mission';
    case 'skill_check':
    case 'story_bites':
    case 'sentence_builder':
      return 'review';
    case 'pronunciation':
      return 'pronunciation';
    case 'lesson':
    default:
      return 'lesson';
  }
}

function mapV6NodeType(type: FoundationV6NodeType): FoundationClientNodeType {
  return mapV5NodeType(type as FoundationV5NodeType);
}

function isLessonLikeType(type: FoundationClientNodeType): boolean {
  return type === 'lesson' || type === 'pronunciation';
}

function miniGameCandidateIds(node: {
  id: string;
  topicId?: string;
  poolId?: string;
  scenarioId?: string;
}): string[] {
  return [
    node.id,
    node.topicId,
    node.poolId,
    node.scenarioId,
    node.topicId ? `say_it:${node.topicId}` : null,
    node.poolId ? `emoji_speak:${node.poolId}` : null,
    node.poolId ? `new_words:${node.poolId}` : null,
    node.poolId ? `describe_it:${node.poolId}` : null,
    node.poolId ? `info_task:${node.poolId}` : null,
    node.poolId ? `listen_up:${node.poolId}` : null,
    node.poolId ? `story_bites:${node.poolId}` : null,
    node.poolId ? `explain_it:${node.poolId}` : null,
    node.poolId ? `word_cards:${node.poolId}` : null,
    node.poolId ? `listen_drill:${node.poolId}` : null,
    node.topicId ? `in_on_at:${node.topicId}` : null,
    node.scenarioId ? `interactive_scenario:${node.scenarioId}` : null,
  ].filter((value): value is string => !!value);
}

/** Lesson / simulation / scenario / mini-game keys that mark progress on one course. */
function collectCourseProgressKeys(course: LearnCourse): {
  sessionContentIds: string[];
  miniGameReferenceIds: string[];
  scenarioIds: string[];
} {
  const sessionContentIds = new Set<string>();
  const miniIds = new Set<string>();
  const scenarioIds = new Set<string>();

  const addMini = (id: string) => {
    miniIds.add(id);
    miniIds.add(`mini_game:${id}`);
    const canonical = canonicalFoundationV7RewardId(id);
    if (canonical) {
      miniIds.add(canonical);
      miniIds.add(`mini_game:${canonical}`);
    }
  };

  const addNode = (node: FoundationV7Node) => {
    const ref = node.contentRef;
    sessionContentIds.add(node.id);
    if (ref.lessonId) {
      sessionContentIds.add(ref.lessonId);
      for (const legacy of foundationV7LessonLegacyIds(ref.lessonId)) {
        sessionContentIds.add(legacy);
      }
    }
    if (ref.simulationId) sessionContentIds.add(ref.simulationId);
    for (const legacy of node.legacySimulationIds ?? []) {
      sessionContentIds.add(legacy);
    }
    if (ref.scenarioId) {
      scenarioIds.add(ref.scenarioId);
      // Interactive-scenario sessions store the scenario id in simulationId.
      sessionContentIds.add(ref.scenarioId);
    }
    for (const id of miniGameCandidateIds({
      id: node.id,
      topicId: ref.topicId,
      poolId: ref.poolId,
      scenarioId: ref.scenarioId,
    })) {
      addMini(id);
    }
  };

  for (const node of course.nodes) addNode(node);

  if (course.pathId === FOUNDATION_V7_PATH_ID) {
    for (const node of OBJECT_PRONOUN_NODES) addNode(node);
    for (const chapter of course.catalog.chapters) {
      for (const { node } of listenDrillNodesForChapter(chapter)) addNode(node);
      const wordCards = wordCardsNodeForChapter(chapter);
      if (wordCards) addNode(wordCards);
      const inOnAt = inOnAtNodeForChapter(chapter);
      if (inOnAt) addNode(inOnAt);
    }
    for (const [legacy, next] of Object.entries(FOUNDATION_V7_NODE_MIGRATION)) {
      if (!next) continue;
      sessionContentIds.add(legacy);
      addMini(legacy);
      addMini(`say_it:${legacy}`);
      addMini(`new_words:${legacy}`);
      addMini(`emoji_speak:${legacy}`);
      addMini(`info_task:${legacy}`);
    }
    for (const simulationId of Object.keys(FOUNDATION_V7_SIMULATION_MIGRATION)) {
      sessionContentIds.add(simulationId);
    }
  }

  return {
    sessionContentIds: [...sessionContentIds],
    miniGameReferenceIds: [...miniIds].filter((id) => id.startsWith('mini_game:')),
    scenarioIds: [...scenarioIds],
  };
}

function legacyIdsForNode(nodeId: string): string[] {
  return Object.entries(FOUNDATION_V7_NODE_MIGRATION)
    .filter(([, next]) => next === nodeId)
    .map(([legacy]) => legacy);
}

function shippedContentForMappedType(
  titleEn: string,
  type: FoundationClientNodeType,
): FoundationV2NodeDef | undefined {
  if (
    type === 'story_bites' ||
    type === 'new_words' ||
    type === 'info_task' ||
    type === 'interactive_scenario' ||
    type === 'listen_up' ||
    type === 'explain_it' ||
    type === 'word_cards' ||
    type === 'listen_drill' ||
    type === 'in_on_at'
  ) {
    return undefined;
  }
  return v2ContentForV5Title(
    titleEn,
    type === 'pronunciation' ? 'lesson' : type,
  );
}

const V5_TITLE_ALIASES: Record<string, string> = {
  'first conversation': 'introduce yourself',
  'meet max': 'first conversation',
  'i am / you are': 'i am / you are',
  "i'm / you're": 'i am / you are',
  'he / she / it / we / they': 'we / they',
  'family': 'family',
  'color and size': 'basic colors',
  'numbers 11–20 and age': 'numbers 11–20',
  'numbers 11-20 and age': 'numbers 11–20',
  'money and prices': 'money & prices',
  'likes and dislikes': 'likes & dislikes',
  'want, need, have': 'wants / needs / have',
  'action verbs': 'daily actions',
  'my day': 'daily actions',
  'do / does questions': 'asking questions',
  'i need help': 'use survival english',
  'meet my family': 'talk about family',
  'buy one thing': 'buy something',
  'talk about yourself': 'three things about me',
  'three lines about me': 'about me',
  'people & family': 'people, feelings & family',
  'people and family': 'people, feelings & family',
  'these, those & details': 'these and those',
  'age and spelling': 'numbers 11–20',
  'time and prices': 'money & prices',
  'likes and questions': 'likes & dislikes',
  'he / she and do / does': 'asking questions',
  'be + ing and questions': 'is she...? what are they doing?',
  'what are they doing?': 'is she...? what are they doing?',
  'where, when and how': 'where or when',
  'ask me': 'ask the right question',
};

function normalizeTitle(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function v2ContentForV5Title(
  titleEn: string,
  type: FoundationV2NodeDef['type'],
): FoundationV2NodeDef | undefined {
  const nodes = flattenFoundationV2Nodes();
  const wanted = normalizeTitle(V5_TITLE_ALIASES[normalizeTitle(titleEn)] ?? titleEn);
  const typed = nodes.find(
    (node) => node.type === type && normalizeTitle(node.titleEn) === wanted,
  );
  if (typed) return typed;
  return nodes.find((node) => normalizeTitle(node.titleEn) === wanted);
}

function toFoundationV5ClientChapters(): FoundationV5ClientChapter[] {
  return FOUNDATION_V5_CATALOG.chapters.map((chapter) => ({
    id: chapter.id,
    number: chapter.number,
    emoji: V5_PHASE_EMOJI[chapter.phase] ?? '🍌',
    titleEn: chapter.titleEn,
    titleTh: chapter.titleEn,
    items: chapter.items.map((node) => {
      const type = mapV5NodeType(node.type);
      const shipped = shippedContentForMappedType(node.titleEn, type);
      const lessonId = isLessonLikeType(type) ? shipped?.id : undefined;
      const hasContent = Boolean(
        (isLessonLikeType(type) && lessonId) ||
          shipped?.topicId ||
          shipped?.poolId ||
          shipped?.simulationId,
      );
      return {
        id: node.id,
        code: node.code,
        titleEn: node.titleEn,
        titleTh: node.titleEn,
        type,
        nodeType: node.type,
        countsTowardProgress: true,
        comingSoon: node.comingSoon || !hasContent,
        estimatedMinutes: node.estimatedMinutes,
        unlockAfterNodeIds: node.prerequisiteNodeIds,
        topicId: shipped?.topicId,
        poolId: shipped?.poolId,
        simulationId: shipped?.simulationId,
        lessonId,
      };
    }),
  }));
}

export function toFoundationV6ClientChapters(): FoundationV6CatalogView['chapters'] {
  return FOUNDATION_V6_CATALOG.chapters.map((chapter) => ({
    id: chapter.id,
    number: chapter.number,
    emoji: V5_PHASE_EMOJI[chapter.phase] ?? '🍌',
    titleEn: chapter.titleEn,
    titleTh: chapter.titleEn,
    items: chapter.items.map((node) => {
      const type = mapV6NodeType(node.type);
      const shipped = shippedContentForMappedType(node.titleEn, type);
      const contentRef = FOUNDATION_V6_CONTENT_REFS[node.id];
      const lessonId = isLessonLikeType(type)
        ? (contentRef?.lessonId ?? shipped?.id)
        : undefined;
      const hasContent = Boolean(
        (isLessonLikeType(type) && lessonId) ||
          contentRef?.topicId ||
          contentRef?.poolId ||
          shipped?.topicId ||
          shipped?.poolId ||
          shipped?.simulationId,
      );
      return {
        id: node.id,
        code: node.code,
        titleEn: node.titleEn,
        titleTh: node.titleEn,
        type,
        nodeType: node.type,
        countsTowardProgress: true,
        comingSoon: node.comingSoon || !hasContent,
        estimatedMinutes: node.estimatedMinutes,
        unlockAfterNodeIds: node.prerequisiteNodeIds,
        topicId: contentRef?.topicId ?? shipped?.topicId,
        poolId: contentRef?.poolId ?? shipped?.poolId,
        simulationId: shipped?.simulationId,
        lessonId,
        learningTarget: node.learningTarget,
        activity: node.activity,
        pronunciation: node.pronunciation,
        sayItMode: node.sayItMode,
      };
    }),
  }));
}

@Injectable()
export class LearnPathService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lessons: LessonsService,
    private readonly economy: EconomyService,
  ) {}

  async getFoundationV7(
    userId: string,
    capabilities: readonly FoundationV7Capability[] = [],
    course: LearnCourse = FOUNDATION_V7_COURSE,
  ) {
    const chapters = toFoundationV7ClientChapters(capabilities, course).map((chapter) => {
      const skip = resolveSkipQuizPool(chapter.id);
      return {
        ...chapter,
        skipQuizEligible: skip.eligible,
        skipQuizQuestionCount: skipQuizDealCount(skip.availableCount),
      };
    });
    const pathFinale = toFoundationV7ClientFinale(capabilities, course);
    const nodes = [
      ...chapters.flatMap((chapter) => chapter.items),
      ...(pathFinale?.items ?? []),
    ];
    const playable = nodes.filter(node => !node.comingSoon);
    const completed = await this.resolveCompletedV5NodeIds(userId, playable);
    if (course.pathId === FOUNDATION_V7_PATH_ID) {
      await this.applyFoundationV7NodeMigration(userId, completed, playable);
    }
    const skippedNodeIds = await this.resolveSkippedV7NodeIds(userId, course.pathId);
    const placement = await this.prisma.user?.findUnique?.({
      where: { id: userId },
      select: {
        timezone: true,
        placementEntryPathId: true,
        placementEntryNodeId: true,
      } as Prisma.UserSelect,
    });
    const placementUnlockedNodeIds =
      placement &&
      (placement as { placementEntryPathId?: string | null }).placementEntryPathId ===
        course.pathId &&
      (placement as { placementEntryNodeId?: string | null }).placementEntryNodeId
        ? placementUnlockPrefix(
            course.pathId,
            (placement as { placementEntryNodeId: string }).placementEntryNodeId,
          )
        : [];
    const satisfied = new Set([
      ...completed,
      ...skippedNodeIds,
      ...placementUnlockedNodeIds,
    ]);
    // Optional nodes (Word Cards review) don't change the progress bar.
    const progressNodeIds = new Set(
      playable.filter((node) => node.countsTowardProgress).map((node) => node.id),
    );
    const metadata = course.catalog.metadata;
    const replayFreeNodeIds = await this.resolveReplayFreeNodeIds(
      userId,
      playable,
      completed,
      resolveUserTimezone(
        (placement as { timezone?: string | null } | null)?.timezone,
      ),
    );
    const lastCompletedNodeId = await this.resolveLastCompletedNodeId(
      userId,
      playable,
      completed,
    );
    return {
      pathId: course.pathId, version: metadata.version,
      sourceVersion: metadata.sourceVersion, releaseStatus: metadata.releaseStatus,
      ...(metadata.level ? { level: metadata.level } : {}),
      chapters,
      pathFinale,
      progress: {
        completedNodeIds: [...completed],
        skippedNodeIds: [...skippedNodeIds],
        placementUnlockedNodeIds,
        replayFreeNodeIds,
        currentNodeId: this.resolveCurrentNodeId(nodes, satisfied),
        // Node finished most recently (any device). The app resumes right
        // after it, so an earlier-played Final Interview can't hijack resume.
        lastCompletedNodeId,
        completedCount: [...new Set([...completed, ...skippedNodeIds])].filter((id) =>
          progressNodeIds.has(id),
        ).length,
        totalCount: progressNodeIds.size,
      },
      summary: {
        chapterCount: chapters.length, nodeCount: nodes.length, nodeTypeCounts: foundationV7NodeTypeCounts(course),
        backendReadyCount: nodes.filter(node => node.backendReady).length,
        playableCount: playable.length, comingSoonNodeIds: nodes.filter(node => node.comingSoon).map(node => node.id),
      },
    };
  }

  getSkipQuizEligibility(targetChapterId: string, expectedPathId?: string) {
    this.assertKnownChapter(targetChapterId, expectedPathId);
    return skipQuizEligibilityPayload(targetChapterId);
  }

  async startSkipQuiz(
    userId: string,
    targetChapterId: string,
    idempotencyKey: string,
    displayName?: string | null,
    expectedPathId?: string,
  ) {
    const pathId = this.assertKnownChapter(targetChapterId, expectedPathId);
    const key = idempotencyKey?.trim();
    if (!key) throw new BadRequestException('idempotencyKey is required');

    const existing = await this.prisma.foundationSkipQuizAttempt.findUnique({
      where: { userId_idempotencyKey: { userId, idempotencyKey: key } },
    });
    if (existing) return this.formatSkipQuizAttempt(existing);

    const resolved = resolveSkipQuizPool(targetChapterId);
    if (!resolved.eligible || !resolved.previousChapterId) {
      throw new BadRequestException(
        resolved.reason === 'no_previous'
          ? 'No previous chapter to quiz'
          : resolved.reason === 'below_minimum'
            ? 'Not enough Say It phrases for skip quiz'
            : 'No Say It content for skip quiz',
      );
    }

    const items = dealSkipQuizPhrases(targetChapterId, displayName);
    if (items.length < 5) {
      throw new BadRequestException('Not enough Say It phrases for skip quiz');
    }

    const spendRef = randomUUID();
    try {
      await this.economy.spendBananas(userId, SKIP_QUIZ_BANANA_COST, spendRef, 'skip_quiz_start');
    } catch (err) {
      throw err;
    }

    try {
      const attempt = await this.prisma.foundationSkipQuizAttempt.create({
        data: {
          userId,
          pathId,
          targetChapterId,
          previousChapterId: resolved.previousChapterId,
          idempotencyKey: key,
          items: items as unknown as Prisma.InputJsonValue,
          totalCount: items.length,
          bananaCost: SKIP_QUIZ_BANANA_COST,
          spendRef,
          status: 'started',
        },
      });
      return this.formatSkipQuizAttempt(attempt);
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        await this.economy.refundBananas(
          userId,
          SKIP_QUIZ_BANANA_COST,
          spendRef,
          'skip_quiz_start_refund',
        );
        const raced = await this.prisma.foundationSkipQuizAttempt.findUniqueOrThrow({
          where: { userId_idempotencyKey: { userId, idempotencyKey: key } },
        });
        return this.formatSkipQuizAttempt(raced);
      }
      await this.economy.refundBananas(
        userId,
        SKIP_QUIZ_BANANA_COST,
        spendRef,
        'skip_quiz_start_refund',
      );
      throw err;
    }
  }

  async completeSkipQuiz(
    userId: string,
    targetChapterId: string,
    attemptId: string,
    correctCount: number,
    expectedPathId?: string,
  ) {
    const pathId = this.assertKnownChapter(targetChapterId, expectedPathId);
    if (!Number.isInteger(correctCount) || correctCount < 0) {
      throw new BadRequestException('correctCount must be a non-negative integer');
    }

    const attempt = await this.prisma.foundationSkipQuizAttempt.findFirst({
      where: { id: attemptId, userId, pathId },
    });
    if (!attempt) throw new NotFoundException('Skip quiz attempt not found');
    if (attempt.targetChapterId !== targetChapterId) {
      throw new BadRequestException('attemptId does not match chapter');
    }

    if (attempt.status === 'completed') {
      const chaptersToSkip = resolveChaptersToSkipOnPass(targetChapterId);
      const skippedNodeIds = chaptersToSkip.flatMap((ch) => ch.playableNodeIds);
      return {
        passed: Boolean(attempt.passed),
        skippedChapterId: attempt.passed ? attempt.previousChapterId : null,
        skippedChapterIds: attempt.passed
          ? chaptersToSkip.map((ch) => ch.chapterId)
          : [],
        skippedNodeIds: attempt.passed ? skippedNodeIds : [],
        correctCount: attempt.correctCount ?? correctCount,
        totalCount: attempt.totalCount,
      };
    }

    if (correctCount > attempt.totalCount) {
      throw new BadRequestException('correctCount exceeds totalCount');
    }

    const passed = isSkipQuizPassed(correctCount, attempt.totalCount);
    const chaptersToSkip = resolveChaptersToSkipOnPass(targetChapterId);
    let skippedNodeIds: string[] = [];

    if (passed) {
      skippedNodeIds = chaptersToSkip.flatMap((ch) => ch.playableNodeIds);
      for (const chapter of chaptersToSkip) {
        await this.prisma.foundationChapterSkip.upsert({
          where: {
            userId_pathId_chapterId: {
              userId,
              pathId,
              chapterId: chapter.chapterId,
            },
          },
          create: {
            userId,
            pathId,
            chapterId: chapter.chapterId,
            skippedNodeIds: chapter.playableNodeIds,
            quizCorrect: correctCount,
            quizTotal: attempt.totalCount,
          },
          update: {
            skippedNodeIds: chapter.playableNodeIds,
            quizCorrect: correctCount,
            quizTotal: attempt.totalCount,
          },
        });
      }
    }

    await this.prisma.foundationSkipQuizAttempt.update({
      where: { id: attempt.id },
      data: {
        status: 'completed',
        correctCount,
        passed,
      },
    });

    await this.economy.recordMiniGameScore({
      userId,
      gameId: `skip_quiz:${targetChapterId}`,
      kind: 'skip_quiz',
      correctCount,
      totalCount: attempt.totalCount,
      passed,
    });

    return {
      passed,
      skippedChapterId: passed ? attempt.previousChapterId : null,
      skippedChapterIds: passed ? chaptersToSkip.map((ch) => ch.chapterId) : [],
      skippedNodeIds: passed ? skippedNodeIds : [],
      correctCount,
      totalCount: attempt.totalCount,
    };
  }

  /** Returns the pathId of the course that owns the chapter. */
  private assertKnownChapter(chapterId: string, expectedPathId?: string): string {
    const course = learnCourseForChapter(chapterId);
    if (!course || (expectedPathId && course.pathId !== expectedPathId)) {
      throw new NotFoundException('Chapter not found');
    }
    return course.pathId;
  }

  private async resolveSkippedV7NodeIds(
    userId: string,
    pathId: string = FOUNDATION_V7_PATH_ID,
  ): Promise<Set<string>> {
    const rows = await this.prisma.foundationChapterSkip.findMany({
      where: { userId, pathId },
      select: { skippedNodeIds: true },
    });
    const ids = new Set<string>();
    for (const row of rows) {
      const list = row.skippedNodeIds;
      if (!Array.isArray(list)) continue;
      for (const id of list) {
        if (typeof id === 'string') ids.add(id);
      }
    }
    return ids;
  }

  private formatSkipQuizAttempt(attempt: {
    id: string;
    items: Prisma.JsonValue;
    totalCount: number;
    bananaCost: number;
  }) {
    return {
      attemptId: attempt.id,
      items: attempt.items,
      totalCount: attempt.totalCount,
      bananaCost: attempt.bananaCost,
    };
  }

  async getFoundationV5(userId: string): Promise<FoundationV5CatalogView> {
    const sourceNodes = flattenFoundationV5Nodes();
    const chapters = toFoundationV5ClientChapters();
    const nodes = chapters.flatMap((chapter) => chapter.items);
    const completed = await this.resolveCompletedV5NodeIds(userId, nodes);
    const completedCore = [...completed];
    const currentNodeId = this.resolveCurrentNodeId(nodes, completed);
    const replayFreeNodeIds = await this.resolveReplayFreeNodeIds(
      userId,
      nodes,
      completed,
      await this.userTimezone(userId),
    );

    return {
      pathId: FOUNDATION_V5_PATH_ID,
      version: FOUNDATION_V5_VERSION,
      sourceVersion: FOUNDATION_V5_CATALOG.metadata.sourceVersion,
      releaseStatus: 'preview',
      chapters,
      progress: {
        completedNodeIds: completedCore,
        replayFreeNodeIds,
        currentNodeId,
        completedCount: completedCore.length,
        totalCount: nodes.filter((node) => !node.comingSoon).length,
      },
      summary: {
        chapterCount: FOUNDATION_V5_CATALOG.chapters.length,
        nodeCount: sourceNodes.length,
        nodeTypeCounts: foundationV5NodeTypeCounts(),
        comingSoonNodeIds: sourceNodes
          .filter((node) => node.comingSoon)
          .map((node) => node.id),
      },
    };
  }

  async getFoundationV6(userId: string): Promise<FoundationV6CatalogView> {
    const sourceNodes = flattenFoundationV6Nodes();
    const chapters = toFoundationV6ClientChapters();
    const nodes = chapters.flatMap((chapter) => chapter.items);
    const completed = await this.resolveCompletedV5NodeIds(userId, nodes);
    const currentNodeId = this.resolveCurrentNodeId(nodes, completed);
    const replayFreeNodeIds = await this.resolveReplayFreeNodeIds(
      userId,
      nodes,
      completed,
      await this.userTimezone(userId),
    );

    return {
      pathId: FOUNDATION_V6_PATH_ID,
      version: FOUNDATION_V6_VERSION,
      sourceVersion: FOUNDATION_V6_CATALOG.metadata.sourceVersion,
      releaseStatus: 'playtest',
      chapters,
      progress: {
        completedNodeIds: [...completed],
        replayFreeNodeIds,
        currentNodeId,
        completedCount: completed.size,
        totalCount: nodes.filter((node) => !node.comingSoon).length,
      },
      summary: {
        chapterCount: chapters.length,
        nodeCount: sourceNodes.length,
        nodeTypeCounts: foundationV6NodeTypeCounts(),
        comingSoonNodeIds: nodes
          .filter((node) => node.comingSoon)
          .map((node) => node.id),
      },
    };
  }

  async getFoundationV2(userId: string): Promise<FoundationV2PathView> {
    const nodes = flattenFoundationV2Nodes();
    const completed = await this.resolveCompletedNodeIds(userId, nodes);
    const coreIds = new Set(
      nodes.filter((n) => n.countsTowardProgress).map((n) => n.id),
    );
    const completedCore = [...completed].filter((id) => coreIds.has(id));
    const currentNodeId = this.resolveCurrentNodeId(nodes, completed);

    return {
      pathId: FOUNDATION_V2_PATH_ID,
      version: FOUNDATION_V2_VERSION,
      chapters: FOUNDATION_V2_CHAPTERS,
      progress: {
        completedNodeIds: [...completed],
        replayFreeNodeIds: [],
        currentNodeId,
        completedCount: completedCore.length,
        totalCount: foundationV2CoreTotal(),
      },
    };
  }

  private async resolveCompletedNodeIds(
    userId: string,
    nodes: FoundationV2NodeDef[],
  ): Promise<Set<string>> {
    const completedLessonIds = await this.lessons.getCompletedLessonIds(userId);

    const completedSimulationIds = await this.getCompletedSimulationIds(userId);
    const completedMiniGameIds = await this.getCompletedMiniGameIds(userId);

    const completed = new Set<string>();

    for (const node of nodes) {
      if (node.type === 'lesson') {
        if (completedLessonIds.has(node.id)) completed.add(node.id);
        continue;
      }

      if (node.type === 'mission' && node.simulationId) {
        const simulationIds = [
          node.simulationId,
          ...(node.legacySimulationIds ?? []),
        ];
        if (simulationIds.some((id) => completedSimulationIds.has(id))) {
          completed.add(node.id);
        }
        continue;
      }

      // say_it / emoji_speak / number_challenge / review / describe_it
      // complete via POST /mini-games/:gameId/complete (gameId = node.id)
      // also accept topic/pool/review ids for convenience
      const candidates = [
        node.id,
        node.topicId,
        node.poolId,
        node.reviewId,
        node.topicId ? `say_it:${node.topicId}` : null,
        node.poolId ? `emoji_speak:${node.poolId}` : null,
        node.poolId ? `new_words:${node.poolId}` : null,
        node.poolId ? `describe_it:${node.poolId}` : null,
      ].filter((v): v is string => !!v);

      if (candidates.some((id) => completedMiniGameIds.has(id))) {
        completed.add(node.id);
      }
    }

    return completed;
  }

  private async resolveCompletedV5NodeIds(
    userId: string,
    nodes: FoundationV5ClientNode[],
  ): Promise<Set<string>> {
    const [completedLessonIds, completedMiniGameIds, completedSimulationIds] =
      await Promise.all([
        this.lessons.getCompletedLessonIds(userId),
        this.getCompletedMiniGameIds(userId),
        this.getCompletedSimulationIds(userId),
      ]);

    const completed = new Set<string>();
    for (const node of nodes) {
      if (isLessonLikeType(node.type)) {
        if (
          completedLessonIds.has(node.id) ||
          (node.lessonId && completedLessonIds.has(node.lessonId)) ||
          (node.legacyLessonIds ?? []).some((id) => completedLessonIds.has(id))
        ) {
          completed.add(node.id);
        }
        continue;
      }
      if (node.simulationId) {
        const simulationIds = [
          node.simulationId,
          ...(node.legacySimulationIds ?? []),
        ];
        if (simulationIds.some((id) => completedSimulationIds.has(id))) {
          completed.add(node.id);
        }
        continue;
      }
      if (miniGameCandidateIds(node).some((id) => completedMiniGameIds.has(id))) {
        completed.add(node.id);
      }
    }
    return completed;
  }

  /** Credit closest Ch14–16 successors when legacy node IDs appear in progress stores. */
  private async applyFoundationV7NodeMigration(
    userId: string,
    completed: Set<string>,
    playable: FoundationV5ClientNode[],
  ): Promise<void> {
    const playableIds = new Set(playable.map((node) => node.id));
    const [completedLessonIds, completedMiniGameIds, completedSimulationIds] =
      await Promise.all([
        this.lessons.getCompletedLessonIds(userId),
        this.getCompletedMiniGameIds(userId),
        this.getCompletedSimulationIds(userId),
      ]);

    for (const [legacy, next] of Object.entries(FOUNDATION_V7_NODE_MIGRATION)) {
      if (!next || !playableIds.has(next) || completed.has(next)) continue;
      if (
        completed.has(legacy) ||
        completedLessonIds.has(legacy) ||
        completedMiniGameIds.has(legacy) ||
        completedMiniGameIds.has(`say_it:${legacy}`) ||
        completedMiniGameIds.has(`new_words:${legacy}`) ||
        completedMiniGameIds.has(`emoji_speak:${legacy}`) ||
        completedMiniGameIds.has(`info_task:${legacy}`)
      ) {
        completed.add(next);
      }
    }

    for (const [simulationId, next] of Object.entries(
      FOUNDATION_V7_SIMULATION_MIGRATION,
    )) {
      if (!playableIds.has(next) || completed.has(next)) continue;
      if (completedSimulationIds.has(simulationId)) completed.add(next);
    }

    // Also migrate any already-completed live IDs that themselves remapped.
    for (const id of [...completed]) {
      const migrated = migrateFoundationV7NodeId(id);
      if (migrated && playableIds.has(migrated)) completed.add(migrated);
    }
  }

  /**
   * Settings → Reset course: wipe learn-path progress so the map starts over.
   * Keeps bananas, subscription, streak, outfits, and placement band.
   * With `pathId` (foundation_v7 / adventure_a2 or slug): only that course.
   * Without `pathId`: wipe every catalog course (legacy clients).
   */
  async resetCourse(
    userId: string,
    pathIdOrSlug?: string,
  ): Promise<{ ok: true; pathId: string | 'all' }> {
    const course = pathIdOrSlug?.trim()
      ? learnCourseById(pathIdOrSlug.trim())
      : undefined;
    if (pathIdOrSlug?.trim() && !course) {
      throw new BadRequestException(
        'Unknown course. Use foundation-v7 or adventure-a2.',
      );
    }

    if (!course) {
      await this.prisma.$transaction(async (tx) => {
        await tx.userSession.deleteMany({ where: { userId } });
        await tx.foundationChapterSkip.deleteMany({ where: { userId } });
        await tx.foundationSkipQuizAttempt.deleteMany({ where: { userId } });
        await tx.economyTransaction.deleteMany({
          where: {
            userId,
            source: 'mini_game_reward',
            referenceId: { startsWith: 'mini_game:' },
          },
        });
        await tx.interactiveScenarioProgress.deleteMany({ where: { userId } });
        await tx.user.update({
          where: { id: userId },
          data: {
            placementEntryPathId: null,
            placementEntryNodeId: null,
          } as Prisma.UserUpdateInput,
        });
      });
      return { ok: true, pathId: 'all' };
    }

    const keys = collectCourseProgressKeys(course);
    await this.prisma.$transaction(async (tx) => {
      if (keys.sessionContentIds.length > 0) {
        await tx.userSession.deleteMany({
          where: {
            userId,
            OR: [
              { lessonId: { in: keys.sessionContentIds } },
              { simulationId: { in: keys.sessionContentIds } },
            ],
          },
        });
      }
      await tx.foundationChapterSkip.deleteMany({
        where: { userId, pathId: course.pathId },
      });
      await tx.foundationSkipQuizAttempt.deleteMany({
        where: { userId, pathId: course.pathId },
      });
      if (keys.miniGameReferenceIds.length > 0) {
        await tx.economyTransaction.deleteMany({
          where: {
            userId,
            source: 'mini_game_reward',
            referenceId: { in: keys.miniGameReferenceIds },
          },
        });
      }
      if (keys.scenarioIds.length > 0) {
        await tx.interactiveScenarioProgress.deleteMany({
          where: { userId, scenarioId: { in: keys.scenarioIds } },
        });
      }
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { placementEntryPathId: true },
      });
      if (user?.placementEntryPathId === course.pathId) {
        await tx.user.update({
          where: { id: userId },
          data: {
            placementEntryPathId: null,
            placementEntryNodeId: null,
          } as Prisma.UserUpdateInput,
        });
      }
    });
    return { ok: true, pathId: course.pathId };
  }

  private async userTimezone(userId: string): Promise<string> {
    const row = await this.prisma.user?.findUnique?.({
      where: { id: userId },
      select: { timezone: true },
    });
    return resolveUserTimezone(
      (row as { timezone?: string | null } | null)?.timezone,
    );
  }

  /**
   * The completed node on this path the learner finished most recently
   * (lesson session, mini-game reward or simulation). Null when unknown.
   */
  private async resolveLastCompletedNodeId(
    userId: string,
    nodes: FoundationV5ClientNode[],
    completed: Set<string>,
  ): Promise<string | null> {
    const completedNodes = nodes.filter((node) => completed.has(node.id));
    if (completedNodes.length === 0) return null;
    try {
      const [lessonRows, miniRows, simulationRows] = await Promise.all([
        this.prisma.userSession.findMany({
          where: {
            userId,
            sessionType: 'training',
            lessonId: { not: null },
            rewardsApplied: true,
          },
          select: { lessonId: true, completedAt: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
          take: 50,
        }),
        this.prisma.economyTransaction.findMany({
          where: {
            userId,
            source: 'mini_game_reward',
            currency: Currency.XP,
            referenceId: { startsWith: 'mini_game:' },
          },
          select: { referenceId: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
          take: 50,
        }),
        this.prisma.userSession.findMany({
          where: {
            userId,
            sessionType: 'simulation',
            simulationId: { not: null },
            rewardsApplied: true,
          },
          select: { simulationId: true, completedAt: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
          take: 50,
        }),
      ]);

      // Content id → path node id (only nodes already completed).
      const nodeByContent = new Map<string, string>();
      const add = (contentId: string | null | undefined, nodeId: string) => {
        if (contentId && !nodeByContent.has(contentId)) {
          nodeByContent.set(contentId, nodeId);
        }
      };
      for (const node of completedNodes) {
        add(node.id, node.id);
        add(node.lessonId, node.id);
        for (const id of node.legacyLessonIds ?? []) add(id, node.id);
        add(node.simulationId, node.id);
        for (const id of node.legacySimulationIds ?? []) add(id, node.id);
        for (const id of miniGameCandidateIds(node)) add(id, node.id);
        for (const id of legacyIdsForNode(node.id)) add(id, node.id);
      }

      const events: { contentId: string; at: Date }[] = [];
      for (const row of lessonRows) {
        if (row.lessonId) {
          events.push({
            contentId: row.lessonId,
            at: row.completedAt ?? row.createdAt,
          });
        }
      }
      for (const row of miniRows) {
        const ref = row.referenceId;
        if (!ref?.startsWith('mini_game:')) continue;
        const id = ref.slice('mini_game:'.length);
        events.push({ contentId: id, at: row.createdAt });
        const canonical = canonicalFoundationV7RewardId(id);
        if (canonical) events.push({ contentId: canonical, at: row.createdAt });
      }
      for (const row of simulationRows) {
        if (row.simulationId) {
          events.push({
            contentId: row.simulationId,
            at: row.completedAt ?? row.createdAt,
          });
        }
      }
      events.sort((a, b) => b.at.getTime() - a.at.getTime());
      for (const event of events) {
        const nodeId = nodeByContent.get(event.contentId);
        if (nodeId) return nodeId;
      }
      return null;
    } catch {
      // Resume hint only — never fail the path payload over it.
      return null;
    }
  }

  /** Nodes finished on the learner's local calendar day — UI can waive banana cost. */
  private async resolveReplayFreeNodeIds(
    userId: string,
    nodes: FoundationV5ClientNode[],
    completed: Set<string>,
    timezone: string,
    now = new Date(),
  ): Promise<string[]> {
    const completedNodes = nodes.filter((node) => completed.has(node.id));
    if (completedNodes.length === 0) return [];

    const [lessonRows, miniRows] = await Promise.all([
      this.prisma.userSession.findMany({
        where: {
          userId,
          sessionType: 'training',
          lessonId: { not: null },
          rewardsApplied: true,
        },
        select: { lessonId: true, completedAt: true, createdAt: true },
      }),
      this.prisma.economyTransaction.findMany({
        where: {
          userId,
          source: 'mini_game_reward',
          currency: Currency.XP,
          referenceId: { startsWith: 'mini_game:' },
        },
        select: { referenceId: true, createdAt: true },
      }),
    ]);

    const lessonToday = new Set<string>();
    for (const row of lessonRows) {
      if (!row.lessonId) continue;
      if (completedOnLocalDay(row.completedAt ?? row.createdAt, timezone, now)) {
        lessonToday.add(row.lessonId);
      }
    }

    const miniToday = new Set<string>();
    for (const row of miniRows) {
      const ref = row.referenceId;
      if (!ref?.startsWith('mini_game:')) continue;
      if (!completedOnLocalDay(row.createdAt, timezone, now)) continue;
      const id = ref.slice('mini_game:'.length);
      miniToday.add(id);
      const canonical = canonicalFoundationV7RewardId(id);
      if (canonical) miniToday.add(canonical);
    }

    const free: string[] = [];
    for (const node of completedNodes) {
      if (isLessonLikeType(node.type)) {
        const ids = [
          node.id,
          node.lessonId,
          ...(node.legacyLessonIds ?? []),
          ...legacyIdsForNode(node.id),
        ].filter((id): id is string => !!id);
        if (ids.some((id) => lessonToday.has(id))) free.push(node.id);
        continue;
      }
      if (node.simulationId) continue;
      const candidates = [
        ...miniGameCandidateIds(node),
        ...legacyIdsForNode(node.id),
      ];
      if (candidates.some((id) => miniToday.has(id))) free.push(node.id);
    }
    return free;
  }

  private async getCompletedSimulationIds(
    userId: string,
  ): Promise<Set<string>> {
    const rows = await this.prisma.userSession.findMany({
      where: {
        userId,
        sessionType: 'simulation',
        simulationId: { not: null },
        rewardsApplied: true,
      },
      select: { simulationId: true },
      distinct: ['simulationId'],
    });

    return new Set(
      rows
        .map((r) => r.simulationId)
        .filter((id): id is string => id != null),
    );
  }

  private async getCompletedMiniGameIds(userId: string): Promise<Set<string>> {
    const rows = await this.prisma.economyTransaction.findMany({
      where: {
        userId,
        source: 'mini_game_reward',
        currency: Currency.XP,
        referenceId: { startsWith: 'mini_game:' },
      },
      select: { referenceId: true },
    });

    const ids = new Set<string>();
    for (const row of rows) {
      const ref = row.referenceId;
      if (!ref?.startsWith('mini_game:')) continue;
      ids.add(ref.slice('mini_game:'.length));
      const canonical = canonicalFoundationV7RewardId(ref.slice('mini_game:'.length));
      if (canonical) ids.add(canonical);
    }
    return ids;
  }

  private isPrerequisiteSatisfied(
    id: string,
    byId: Map<
      string,
      { id: string; countsTowardProgress: boolean; comingSoon?: boolean; unlockAfterNodeIds: string[] }
    >,
    completed: Set<string>,
  ): boolean {
    if (completed.has(id)) return true;
    const prereq = byId.get(id);
    if (!prereq) return false;
    if (prereq.countsTowardProgress === false) return true;
    if (prereq.comingSoon) {
      return prereq.unlockAfterNodeIds.every((pid) =>
        this.isPrerequisiteSatisfied(pid, byId, completed),
      );
    }
    return false;
  }

  /**
   * Next stage to resume: first unlocked incomplete core node *after* the
   * furthest finished one. Walking from chapter 1 would send a Section 2
   * learner back to a leftover Section 1 node.
   */
  private resolveCurrentNodeId(
    nodes: Array<{
      id: string;
      countsTowardProgress: boolean;
      comingSoon?: boolean;
      unlockAfterNodeIds: string[];
    }>,
    completed: Set<string>,
  ): string | null {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const core = nodes.filter((node) => node.countsTowardProgress);
    let lastDoneIndex = -1;
    for (let i = 0; i < core.length; i++) {
      if (completed.has(core[i].id)) lastDoneIndex = i;
    }
    const pickFrom = (start: number): string | null => {
      for (let i = start; i < core.length; i++) {
        const node = core[i];
        if (completed.has(node.id)) continue;
        if (node.comingSoon) continue;
        const unlocked = node.unlockAfterNodeIds.every((id) =>
          this.isPrerequisiteSatisfied(id, byId, completed),
        );
        if (unlocked) return node.id;
      }
      return null;
    };
    const forward = pickFrom(lastDoneIndex + 1);
    if (forward) return forward;
    // Don't rewind to leftover earlier chapters once the learner has
    // progressed. A finished path has no current node.
    if (lastDoneIndex >= 0) return null;
    return pickFrom(0);
  }
}
