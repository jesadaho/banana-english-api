import type { SimulationConfig } from './simulations.data';
import v7Specs from './foundation-v7-simulations.authoring.json';
import a2Specs from './adventure-a2-simulations.authoring.json';
import filmSpecs from './film-conversations.authoring.json';

type GoalSpec = {
  id: string;
  th: string;
  en: string;
  example: string;
  hints?: { intentTh: string; starterEn: string; modelEn: string; cueTh?: string };
  /** Short learner-facing label; goals without one stay backstage. */
  introTh?: string;
  introEn?: string;
  /** Animated scenes: an earlier reply may already say it. */
  early?: boolean;
  /** Animated scenes: words that reach the goal when it is being asked for. */
  accept?: string;
};

type SimulationSpec = {
  simulationId: string;
  nodeId?: string;
  titleEn: string;
  scenarioTh: string;
  openingEn: string;
  role: string;
  goals: GoalSpec[];
  minTurns: number;
  maxTurns: number;
  completionEn: string;
  completionTh: string;
  aiClosing?: boolean;
  /** Animated scenes: the character's line for each goal. */
  lines?: Array<{ en: string; th: string }>;
};

const specs = v7Specs as SimulationSpec[];

function introGoals(goals: GoalSpec[]) {
  const shown = goals.flatMap((g, i) => (g.introTh ? [{ g, i }] : []));
  if (shown.length === 0) return {};
  return {
    introGoalsTh: shown.map(({ g }) => g.introTh!),
    introGoalsEn: shown.map(({ g }) => g.introEn ?? g.introTh!),
    introGoalIndexes: shown.map(({ i }) => i),
  };
}

/** Chapter 1's first conversation (simulations.data.ts) stays at 1 banana. */
export const FOUNDATION_CONVERSATION_BANANA_COST = 3;
export const ADVENTURE_A2_CONVERSATION_BANANA_COST = 3;

function toSimulationConfig(
  spec: SimulationSpec,
  index: number,
  courseLabel = 'Foundation A1 V7',
  bananaCost = FOUNDATION_CONVERSATION_BANANA_COST,
): SimulationConfig {
  return {
  simulationId: spec.simulationId, title: spec.titleEn, missionNumber: index + 2,
  missionTitleTh: spec.titleEn, scenarioTh: spec.scenarioTh,
  goalsTh: spec.goals.map((g: GoalSpec) => g.th),
  goalsEn: spec.goals.map((g: GoalSpec) => g.en),
  goalHints: spec.goals.map((g: GoalSpec) => g.hints ?? null),
  goalExamples: spec.goals.map((g: GoalSpec) => g.example),
  ...introGoals(spec.goals),
  difficulty: 'easy' as const, estimatedMinutes: spec.maxTurns >= 5 ? 4 : 3, bananaCost,
  foundationMission: true, minTurns: spec.minTurns, maxTurns: spec.maxTurns,
  successCriteria: spec.goals.map((g: GoalSpec) => g.id),
  systemInstruction: `${courseLabel} conversation: ${spec.titleEn}. ${spec.role}\n
Learner-visible role brief: ${spec.scenarioTh}\n
Communication goals:\n${spec.goals.map((g: GoalSpec) => `${g.id}: ${g.en}; example, not a mandatory script: ${g.example}`).join('\n')}
Use the V2 mission philosophy: create a concrete situation, let the learner use recently taught language to change it, react to what they actually say, and finish with the concrete outcome stated in the role. You are an NPC in that situation, not an oral examiner. Lead the interaction instead of reading out a grammar checklist. This mission needs at least ${spec.minTurns} meaningful learner replies before it may close; if the learner packs several goals into one reply, credit them, react naturally, and create the next relevant situation beat instead of ending early. Never add filler solely to reach the minimum. Keep each reply under fifteen English words where possible, with one question at most. textTh must translate aiResponse faithfully, not add unrelated coaching or the next mission hint${spec.simulationId === 'foundation_v7_u13n06' && !spec.lines ? ", except when the role asks you to append a short vocab gloss such as 'too = ด้วย'" : ''}. Use slow, clear, natural English; allow repetition. Accept short meaningful answers, minor mistakes and fictional profiles. Mark a checkpoint only when the learner actually communicates it; never mark every goal true just because a turn elapsed. Packed meaningful replies may satisfy more than one goal, but do not treat a generic yes as all goals. Never claim there is an image unless it was provided. Never invent mechanics or new required grammar. When the mission succeeds, state its concrete outcome before closing. At the reply cap close neutrally if goals remain; never fabricate success.`,
  openingPrompt: `Open with exactly: "${spec.openingEn}". Do not add another question or extra sentence. Translate it into Thai in textTh. This is the opening, so all checkpoints remain false.`,
  completionReplyEn: spec.completionEn, completionReplyTh: spec.completionTh,
  ...(spec.aiClosing ? { aiClosing: true } : {}),
  ...(spec.lines
    ? {
        filmSteps: spec.goals.map((goal, i) => ({
          ...spec.lines![i]!,
          early: goal.early === true,
          ...(goal.accept ? { accept: new RegExp(goal.accept, 'i') } : {}),
        })),
      }
    : {}),
  fallbackReplyEn: 'Thanks for practising. You can try again anytime.', fallbackReplyTh: 'ขอบคุณที่มาฝึกด้วยกันครับ กลับมาลองใหม่ได้เสมอครับ',
  vocabDrill: spec.simulationId.startsWith('a2_')
    ? []
    : [
        ...spec.goals.map((g: GoalSpec) => ({word: g.example, meaningTh: g.th, pronunciation: ''})),
        ...(spec.simulationId === 'foundation_v7_u13n06' && !spec.lines
          ? [{ word: 'too', meaningTh: 'ด้วย', pronunciation: 'ทู' }]
          : []),
      ],
};
}

const activeSpecs = specs.filter(
  (spec) => !String(spec.role ?? '').startsWith('Archived'),
);
const archivedSpecs = specs.filter((spec) =>
  String(spec.role ?? '').startsWith('Archived'),
);

export const FOUNDATION_V7_SIMULATIONS: SimulationConfig[] = activeSpecs.map(
  (spec, index) => toSimulationConfig(spec, index),
);

/** Preserved off-path missions (e.g. Around Town for A2) so old completions still resolve. */
export const FOUNDATION_V7_PRESERVED_SIMULATIONS: SimulationConfig[] =
  archivedSpecs.map((spec, index) =>
    toSimulationConfig(
      spec,
      FOUNDATION_V7_SIMULATIONS.length + index,
      undefined,
      1, // off the path: keeps its old price
    ),
  );

/** Adventure A2 path missions; same runtime, A2 scope (past, future, comparisons, reasons). */
export const ADVENTURE_A2_SIMULATIONS: SimulationConfig[] = (a2Specs as SimulationSpec[]).map(
  (spec, index) =>
    toSimulationConfig(
      spec,
      index,
      'Adventure A2',
      ADVENTURE_A2_CONVERSATION_BANANA_COST,
    ),
);

/** The same missions rewritten for an animated scene, by simulation id. */
export const FILM_CONVERSATIONS: ReadonlyMap<string, SimulationConfig> = new Map(
  (filmSpecs as SimulationSpec[]).map((spec) => {
    const isA2 = spec.simulationId.startsWith('a2_');
    const course = isA2 ? (a2Specs as SimulationSpec[]) : activeSpecs;
    const index = course.findIndex(
      (old) => old.simulationId === spec.simulationId,
    );
    return [
      spec.simulationId,
      isA2
        ? toSimulationConfig(
            spec,
            index,
            'Adventure A2',
            ADVENTURE_A2_CONVERSATION_BANANA_COST,
          )
        : toSimulationConfig(spec, index),
    ];
  }),
);
