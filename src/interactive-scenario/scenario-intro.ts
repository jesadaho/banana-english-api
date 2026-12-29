import type { InteractiveScenarioTeacher } from './interactive-scenario.types';
import type { TtsVoiceProfileId } from '../tts/tts-voice-profiles';

/** Pre-chat hero lines. English only — same strings the intro screen speaks. */
export const SCENARIO_INTRO_EN = {
  john: "Ready for your final challenge with me? Let's use the English you've practiced.",
  minnie: "Ready to show me what you've learned? Let's talk!",
  nina: "Hi! I'm Nina. Let's get to know each other!",
  checkpoint:
    "It's checkpoint time! Let's use everything you've learned in this zone.",
} as const;

export type ScenarioIntroNarration = {
  teacher: Exclude<InteractiveScenarioTeacher, 'banana'>;
  profile: Extract<
    TtsVoiceProfileId,
    'teacher_john' | 'teacher_minnie' | 'teacher_nina'
  >;
  text: string;
};

const JOHN: ScenarioIntroNarration = {
  teacher: 'john',
  profile: 'teacher_john',
  text: SCENARIO_INTRO_EN.john,
};

const MINNIE: ScenarioIntroNarration = {
  teacher: 'minnie',
  profile: 'teacher_minnie',
  text: SCENARIO_INTRO_EN.minnie,
};

const NINA: ScenarioIntroNarration = {
  teacher: 'nina',
  profile: 'teacher_nina',
  text: SCENARIO_INTRO_EN.nina,
};

const CHECKPOINT: ScenarioIntroNarration = {
  teacher: 'nina',
  profile: 'teacher_nina',
  text: SCENARIO_INTRO_EN.checkpoint,
};

function profileFor(
  id: string | null | undefined,
): ScenarioIntroNarration | null {
  switch (id?.trim()) {
    case 'john':
    case 'teacher_john':
      return JOHN;
    case 'minnie':
    case 'teacher_minnie':
      return MINNIE;
    case 'nina':
    case 'teacher_nina':
      return NINA;
    default:
      return null;
  }
}

/**
 * Hero-screen line + teacher voice. Placement Bee has no teacher clip.
 * Unpublished A2 checkpoints still use Nina's zone-check line.
 */
export function scenarioIntroNarration(
  scenarioId: string,
  scenario?: {
    introEn?: string;
    teacher?: string;
    ttsVoiceProfile?: string | null;
  } | null,
): ScenarioIntroNarration | null {
  const id = scenarioId.trim();
  if (!id || id === 'onboarding_placement_bee') return null;

  if (scenario?.introEn?.trim()) {
    const named = profileFor(scenario.ttsVoiceProfile ?? scenario.teacher);
    if (named) return { ...named, text: scenario.introEn.trim() };
  }

  if (id === 'final_interview_minnie') return MINNIE;
  if (id === 'a2_c08n10') return NINA;
  if (id.startsWith('a2_')) return CHECKPOINT;
  return JOHN;
}
