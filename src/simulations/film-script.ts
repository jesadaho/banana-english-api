import type { SimulationConfig } from './simulations.data';

type Checkpoints = Record<string, boolean>;
type Reply = { aiResponse: string; textTh: string };

const plain = (text: string) => text.toLowerCase().replace(/[^a-z ]+/g, '').trim();

/**
 * The goals these words clearly reach: the one being asked for, and any after
 * it that the same reply may already answer.
 */
export function clearFilmAnswers(
  config: SimulationConfig,
  before: Checkpoints,
  userText: string,
): string[] {
  const steps = config.filmSteps ?? [];
  const goals = config.successCriteria;
  const text = userText.trim().replace(/\u2019/g, "'");
  const asked = goals.findIndex((key) => !before[key]);
  // "I don't know" is a call for help, not a no.
  if (/\b(don't|do not|didn't) (know|understand|get it)\b/i.test(text)) return [];
  if (asked < 0 || !steps[asked]?.accept?.test(text)) return [];
  const reached = [goals[asked]!];
  for (let i = asked + 1; steps[i]?.early && steps[i]!.accept?.test(text); i++) {
    reached.push(goals[i]!);
  }
  return reached;
}

/**
 * An animated conversation shows what the character says (the wrong dish, the
 * red bag), so the story moves one step at a time and in the written words.
 * The model judges the learner's answer and words the second tries.
 */
export function followFilmScript(
  config: SimulationConfig,
  before: Checkpoints,
  after: Checkpoints,
  reply: Reply,
  userText = '',
): { checkpoints: Checkpoints; reply: Reply } {
  const steps = config.filmSteps;
  if (!steps) return { checkpoints: after, reply };

  const goals = config.successCriteria;
  const asked = goals.findIndex((key) => !before[key]);
  if (asked < 0) return { checkpoints: after, reply };

  const checkpoints = { ...after };
  // Clear words count even when the model misses them.
  for (const key of clearFilmAnswers(config, before, userText)) {
    checkpoints[key] = true;
  }
  goals.forEach((key, i) => {
    // Nobody can accept an apology that has not been made yet.
    if (i > asked && !before[key] && !steps[i]!.early) checkpoints[key] = false;
  });

  const next = goals.findIndex((key) => !checkpoints[key]);
  // Everything is said: finalizeSimulationTurnState closes.
  if (next < 0) return { checkpoints, reply };

  const line = { aiResponse: steps[next]!.en, textTh: steps[next]!.th };
  if (next !== asked) return { checkpoints, reply: line };

  const said = plain(reply.aiResponse);
  const isScripted = steps.some((step) => said.includes(plain(step.en)));
  // A bare "Almost! Try again." would leave the learner without the question.
  const isBare = said === 'almost try again' || said === 'almost' || said === 'try again';
  if (said && !isScripted && !isBare) return { checkpoints, reply };
  return {
    checkpoints,
    reply: {
      aiResponse: `Almost! Try again. ${line.aiResponse}`,
      textTh: `เกือบแล้ว! ลองอีกครั้งนะ ${line.textTh}`,
    },
  };
}
