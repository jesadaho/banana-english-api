import { AsyncLocalStorage } from 'async_hooks';
import { randomUUID } from 'crypto';
import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  SESSION_PERSISTENCE,
  type SessionPersistence,
} from './session-persistence';
import type {
  EmojiChoicePrompt,
  EmojiSpeakPrompt,
  GuidedSpeakingPrompt,
  RoleplayIntroPrompt,
  RoleplayNpcPrompt,
  GptIntroReport,
  LessonScene,
  MissionResultResponse,
  SessionRewardSummary,
  SessionType,
  SpeakingMetricsPayload,
  TurnVisualCue,
} from '../common/api.types';
import type { SimulationConfig } from '../simulations/simulations.data';
import { initCheckpointStates } from '../simulations/simulations.data';
import type { LessonConfig } from '../lessons/lessons.data';
import type { InteractiveScenarioDef } from '../interactive-scenario/interactive-scenario.types';
import type { ScenarioRuntimeState } from '../interactive-scenario/interactive-scenario.runtime';
import { initScenarioRuntime } from '../interactive-scenario/interactive-scenario.runtime';
import type {
  PlacementRuntimeState,
  PlacementSessionResult,
} from '../placement/placement.types';
import { teachingLanguageFromConfig, learnerNameFallback } from '../lessons/lesson-prompt';
import type {
  FreeTalkIssueLogEntry,
  FreeTalkLanguageLevel,
  FreeTalkNextAction,
  FreeTalkPhase,
} from '../topics/topics.data';
import { freeTalkSuggestionBudget } from '../topics/topics.data';

export interface ChatTurn {
  v7Step?: number;
  v7Retry?: boolean;
  v7Choice?: string;
  canSkip?: boolean;
  speaker: 'user' | 'ai';
  textEn: string;
  ttsText?: string | null;
  ttsInstruction?: string | null;
  textTh?: string | null;
  audioUrl?: string | null;
  praiseAudioUrl?: string | null;
  /** Raw learner utterance before Thai Mix (user turns only). */
  originalTextEn?: string | null;
  /** This learner turn met a goal of the conversation. */
  metGoal?: boolean;
  /**
   * What the app actually showed after this tutor turn (ai turns only).
   * Replayed to the model so it does not learn from a made-up value.
   */
  expectsUserSpeech?: boolean;
  /** Multi-speaker Scene dialogue (ai turns only). */
  scene?: LessonScene | null;
  /**
   * Exact English the learner should say (ai turns only).
   * Used by the app to bias Whisper on single-word repeat turns.
   */
  expectedSpeech?: string | null;
  assessmentTier?: 'correct' | 'close' | 'incorrect';
  wasSoftAdvance?: boolean;
  completionStatus?:
    | 'completed_independently'
    | 'completed_with_support'
    | 'needs_review';
  /** In-chat Emoji Speak card (ai turns only). */
  emojiSpeak?: EmojiSpeakPrompt | null;
  /** Full Emoji Speak batch (ai turns only). */
  emojiSpeakSet?: EmojiSpeakPrompt[] | null;
  /** Emoji Choice scaffolds (ai turns only). */
  emojiChoice?: EmojiChoicePrompt | null;
  /** Guided Speaking card (ai turns only). */
  guidedSpeaking?: GuidedSpeakingPrompt | null;
  /** Roleplay Intro card (ai turns only). */
  roleplayIntro?: RoleplayIntroPrompt | null;
  /** Active roleplay NPC chrome (ai turns only). */
  roleplayNpc?: RoleplayNpcPrompt | null;
  /** Scenario / lesson visual cue (ai turns only). */
  visual?: TurnVisualCue | null;
  hideNpcTranscript?: boolean;
  placementResult?: PlacementSessionResult | null;
}

export interface ConversationSession {
  id: string;
  sessionType: SessionType;
  topicId?: string;
  simulationId?: string;
  lessonId?: string;
  scenarioId?: string;
  startedAt: string;
  durationLimitSeconds?: number;
  currentTurn?: number;
  maxTurns?: number;
  /** Core Flow progress step (lessons with progressMax). */
  progressTurn?: number;
  /** Designed Core Flow beat count for progress bar. */
  progressMax?: number;
  checkpointStates?: Record<string, boolean>;
  isComplete?: boolean;
  /** Training Engine version (v2 = hybrid scripted + AI gate). */
  engineVersion?: 1 | 2;
}

export interface FreeTalkSessionState {
  languageLevel: FreeTalkLanguageLevel;
  phase: FreeTalkPhase;
  topic: string | null;
  nextAction: FreeTalkNextAction | null;
  /** Prior memories injected at session start. */
  priorMemories: string[];
  /** Mid-chat grammar soft-recast count this session. */
  grammarSuggestionsUsed: number;
  /** Mid-chat naturalness soft-recast count this session. */
  naturalnessSuggestionsUsed: number;
  grammarSuggestionMax: number;
  naturalnessSuggestionMax: number;
  /** Internal issue log for end-of-session report (not shown mid-chat). */
  issueLog: FreeTalkIssueLogEntry[];
  /** Filled on session end. */
  conversationSummaryEn?: string;
  conversationSummaryTh?: string;
  extractedMemories?: string[];
  /** Full Free Talk report cached after end (avoids a second Gemini call). */
  endedReport?: {
    feedbackEn: string;
    feedbackTh: string;
    bestSentenceEn: string;
    bestSentenceNoteTh: string;
    grammarTip: string;
    grammarTipTh: string;
    vocab: Array<{ word: string; meaningTh: string; exampleEn: string }>;
    pronunciationIssues: Array<{ word: string; scorePercent: number }>;
    turnFeedback?: Array<{
      userTurnIndex: number;
      status: 'great' | 'good' | 'needs_improvement';
      headlineTh: string;
      detailTh?: string | null;
      suggestionEn?: string | null;
      suggestionReasonTh?: string | null;
    }>;
    conversationSummaryEn: string;
    conversationSummaryTh: string;
    memories: string[];
  };
}

export interface SessionData {
  session: ConversationSession;
  turns: ChatTurn[];
  turnCounter: number;
  endedAt: Date | null;
  introReport: GptIntroReport | null;
  simulationConfig?: SimulationConfig;
  lessonConfig?: LessonConfig;
  scenarioConfig?: InteractiveScenarioDef;
  scenarioRuntime?: ScenarioRuntimeState;
  placementRuntime?: PlacementRuntimeState;
  /** Rewards granted when a completed scenario ended (shown on the result). */
  scenarioRewards?: SessionRewardSummary;
  /** Cached Mission-style result so re-opening the screen skips the AI call. */
  scenarioReport?: MissionResultResponse;
  /** The result without the AI report, once it is settled and saved. */
  settledResult?: MissionResultResponse;
  /** First name for 1:1 tutor address (training sessions). */
  learnerFirstName?: string;
  freeTalk?: FreeTalkSessionState;
  /** Hint sheet opens this session. */
  hintsUsed: number;
  /** True if Thai Mix was used on any turn. */
  thaiMixUsed: boolean;
  /** Client-collected per-turn metrics for speaking assessment (simulations). */
  speakingMetrics?: SpeakingMetricsPayload;
}

/** In-progress sessions live this long (memory cache and DB rows). */
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const CLEANUP_EVERY_MS = 30 * 60 * 1000;

@Injectable()
export class SessionStoreService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SessionStoreService.name);
  private readonly sessions = new Map<string, SessionData>();
  /** Session ids touched during the current request (see runInRequest). */
  private readonly touched = new AsyncLocalStorage<Set<string>>();
  private cleanupTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly config: ConfigService,
    @Optional()
    @Inject(SESSION_PERSISTENCE)
    private readonly persistence?: SessionPersistence,
  ) {}

  onModuleInit(): void {
    if (!this.persistence) return;
    this.cleanupTimer = setInterval(() => void this.cleanup(), CLEANUP_EVERY_MS);
    this.cleanupTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
  }

  /** Run one request with touch tracking so flushTouched() knows what to save. */
  runInRequest<T>(fn: () => Promise<T>): Promise<T> {
    return this.touched.run(new Set<string>(), fn);
  }

  /** Load a session from the DB into memory when this instance lacks it. */
  async hydrate(sessionId: string): Promise<void> {
    if (!this.persistence || this.sessions.has(sessionId)) return;
    try {
      const data = await this.persistence.load(sessionId);
      if (data && !this.sessions.has(sessionId)) this.sessions.set(sessionId, data);
    } catch (err) {
      this.logger.warn(`Live session load failed ${sessionId}: ${String(err).slice(0, 160)}`);
    }
  }

  /** Write every session touched in this request. Never throws. */
  async flushTouched(): Promise<void> {
    const ids = this.touched.getStore();
    if (!this.persistence || !ids?.size) return;
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await Promise.all(
      [...ids].map(async (id) => {
        const data = this.sessions.get(id);
        if (!data) return;
        try {
          await this.persistence!.save(id, data, expiresAt);
        } catch (err) {
          this.logger.warn(`Live session save failed ${id}: ${String(err).slice(0, 160)}`);
        }
      }),
    );
  }

  /** Drop expired rows and memory entries older than the TTL. */
  async cleanup(now = new Date()): Promise<void> {
    const cutoff = now.getTime() - SESSION_TTL_MS;
    for (const [id, data] of this.sessions) {
      const started = Date.parse(data.session.startedAt);
      if (Number.isFinite(started) && started < cutoff) this.sessions.delete(id);
    }
    try {
      await this.persistence?.deleteExpired(now);
    } catch (err) {
      this.logger.warn(`Live session cleanup failed: ${String(err).slice(0, 160)}`);
    }
  }

  private touch(sessionId: string): void {
    this.touched.getStore()?.add(sessionId);
  }

  create(
    topicId: string,
    options?: {
      durationLimitSeconds?: number;
      freeTalk?: {
        languageLevel: FreeTalkLanguageLevel;
        priorMemories?: string[];
      };
    },
  ): SessionData {
    const sessionId = `session_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const sessionType: SessionType = topicId === 'intro' ? 'intro' : 'legacy';
    const session: ConversationSession = {
      id: sessionId,
      sessionType,
      topicId,
      startedAt: new Date().toISOString(),
      durationLimitSeconds:
        options?.durationLimitSeconds ??
        this.config.get<number>('SESSION_DURATION_SECONDS', 300),
    };
    const budget = freeTalkSuggestionBudget(options?.durationLimitSeconds);
    const data: SessionData = {
      session,
      turns: [],
      turnCounter: 0,
      endedAt: null,
      introReport: null,
      hintsUsed: 0,
      thaiMixUsed: false,
      freeTalk: options?.freeTalk
        ? {
            languageLevel: options.freeTalk.languageLevel,
            phase: 'greeting',
            topic: null,
            nextAction: null,
            priorMemories: options.freeTalk.priorMemories ?? [],
            grammarSuggestionsUsed: 0,
            naturalnessSuggestionsUsed: 0,
            grammarSuggestionMax: budget.grammarMax,
            naturalnessSuggestionMax: budget.naturalnessMax,
            issueLog: [],
          }
        : undefined,
    };
    this.sessions.set(sessionId, data);
    this.touch(sessionId);
    return data;
  }

  createSimulation(config: SimulationConfig): SessionData {
    const sessionId = `session_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const session: ConversationSession = {
      id: sessionId,
      sessionType: 'simulation',
      simulationId: config.simulationId,
      startedAt: new Date().toISOString(),
      currentTurn: 0,
      maxTurns: config.maxTurns,
      checkpointStates: initCheckpointStates(config.successCriteria),
      isComplete: false,
    };
    const data: SessionData = {
      session,
      turns: [],
      turnCounter: 0,
      endedAt: null,
      introReport: null,
      simulationConfig: config,
      hintsUsed: 0,
      thaiMixUsed: false,
    };
    this.sessions.set(sessionId, data);
    this.touch(sessionId);
    return data;
  }

  createTraining(
    config: LessonConfig,
    learnerFirstName?: string,
    options?: { engineVersion?: 1 | 2 },
  ): SessionData {
    const lang = teachingLanguageFromConfig(config);
    const name = learnerFirstName?.trim() || learnerNameFallback(lang);
    const sessionId = `session_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const session: ConversationSession = {
      id: sessionId,
      sessionType: 'training',
      lessonId: config.lessonId,
      startedAt: new Date().toISOString(),
      currentTurn: 0,
      maxTurns: config.maxTurns,
      progressTurn: 0,
      progressMax: config.progressMax,
      isComplete: false,
      ...(options?.engineVersion != null
        ? { engineVersion: options.engineVersion }
        : {}),
    };
    const data: SessionData = {
      session,
      turns: [],
      turnCounter: 0,
      endedAt: null,
      introReport: null,
      lessonConfig: config,
      learnerFirstName: name,
      hintsUsed: 0,
      thaiMixUsed: false,
    };
    this.sessions.set(sessionId, data);
    this.touch(sessionId);
    return data;
  }

  createInteractiveScenario(config: InteractiveScenarioDef): SessionData {
    const sessionId = `session_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const runtime = initScenarioRuntime(config);
    const session: ConversationSession = {
      id: sessionId,
      sessionType: 'interactive_scenario',
      scenarioId: config.id,
      startedAt: new Date().toISOString(),
      currentTurn: 0,
      checkpointStates: { ...runtime.checkpoints },
      isComplete: false,
    };
    const data: SessionData = {
      session,
      turns: [],
      turnCounter: 0,
      endedAt: null,
      introReport: null,
      scenarioConfig: config,
      scenarioRuntime: runtime,
      hintsUsed: 0,
      thaiMixUsed: false,
    };
    this.sessions.set(sessionId, data);
    this.touch(sessionId);
    return data;
  }

  get(sessionId: string): SessionData | undefined {
    const data = this.sessions.get(sessionId);
    // Handlers mutate the returned object directly, so a read counts as a touch.
    if (data) this.touch(sessionId);
    return data;
  }

  addTurn(sessionId: string, turn: ChatTurn): number {
    const data = this.require(sessionId);
    data.turns.push(turn);
    data.turnCounter += 1;
    return data.turnCounter;
  }

  /** Undo the last stored turn after a failed AI exchange (keeps turn counter in sync). */
  removeLastTurn(sessionId: string): void {
    const data = this.require(sessionId);
    if (data.turns.length === 0) return;
    data.turns.pop();
    data.turnCounter = Math.max(0, data.turnCounter - 1);
  }

  updateFreeTalkState(
    sessionId: string,
    updates: Partial<FreeTalkSessionState>,
  ): void {
    const data = this.require(sessionId);
    if (!data.freeTalk) return;
    data.freeTalk = { ...data.freeTalk, ...updates };
  }

  updateSimulationState(
    sessionId: string,
    updates: {
      currentTurn: number;
      checkpointStates: Record<string, boolean>;
      isComplete: boolean;
    },
  ): void {
    const data = this.require(sessionId);
    data.session.currentTurn = updates.currentTurn;
    data.session.checkpointStates = updates.checkpointStates;
    data.session.isComplete = updates.isComplete;
  }

  updateTrainingState(
    sessionId: string,
    updates: {
      currentTurn: number;
      isComplete: boolean;
      progressTurn?: number;
    },
  ): void {
    const data = this.require(sessionId);
    data.session.currentTurn = updates.currentTurn;
    data.session.isComplete = updates.isComplete;
    if (updates.progressTurn !== undefined) {
      data.session.progressTurn = updates.progressTurn;
    }
  }

  markEnded(sessionId: string): void {
    const data = this.require(sessionId);
    data.endedAt = new Date();
  }

  markHintUsed(sessionId: string): void {
    const data = this.require(sessionId);
    data.hintsUsed += 1;
  }

  markThaiMixUsed(sessionId: string): void {
    const data = this.require(sessionId);
    data.thaiMixUsed = true;
  }

  setIntroReport(sessionId: string, report: GptIntroReport): void {
    const data = this.require(sessionId);
    data.introReport = report;
  }

  setSpeakingMetrics(
    sessionId: string,
    metrics: SpeakingMetricsPayload,
  ): void {
    const data = this.require(sessionId);
    data.speakingMetrics = metrics;
  }

  private require(sessionId: string): SessionData {
    const data = this.get(sessionId);
    if (!data) {
      throw new Error(sessionId);
    }
    return data;
  }
}
