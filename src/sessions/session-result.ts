import type { StoredChatTurn } from '../common/api.types';

/** What is needed of a turn to choose the sentence under the keepsake photo. */
type SpokenTurn = {
  speaker: 'user' | 'ai';
  textEn: string;
  metGoal?: boolean;
};

const goalsMet = (checkpoints: Record<string, boolean> | undefined) =>
  Object.values(checkpoints ?? {}).filter(Boolean).length;

/** Marks the learner's latest turn when it was the one that met a goal. */
export function markGoalMet(
  turns: SpokenTurn[],
  before: Record<string, boolean> | undefined,
  after: Record<string, boolean> | undefined,
): void {
  if (goalsMet(after) <= goalsMet(before)) return;
  for (let i = turns.length - 1; i >= 0; i--) {
    if (turns[i].speaker !== 'user') continue;
    turns[i].metGoal = true;
    return;
  }
}

const words = (text: string) => text.split(/\s+/).filter(Boolean);
const MAX_WORDS = 9;
const MAX_LETTERS = 46;

/**
 * The learner's own sentence for the photo: the fullest short one among the
 * answers that met a goal. Empty when there is none; never an answer that
 * failed, and never made up.
 */
export function sentenceForPhoto(turns: SpokenTurn[]): string {
  let best = '';
  for (const turn of turns) {
    if (turn.speaker !== 'user' || !turn.metGoal) continue;
    const text = turn.textEn.trim().replace(/\s+/g, ' ');
    if (!/[a-z]/i.test(text) || /[^\x20-\x7e\u2018\u2019]/.test(text)) continue;
    if (words(text).length > MAX_WORDS || text.length > MAX_LETTERS) continue;
    if (words(text).length >= words(best).length) best = text;
  }
  if (!best) return '';
  const capital = best[0].toUpperCase() + best.slice(1);
  return /[.!?]$/.test(capital) ? capital : `${capital}.`;
}

export function goalCounts(checkpoints: Record<string, boolean> | undefined): {
  goalsDone: number;
  goalsTotal: number;
} {
  return {
    goalsDone: goalsMet(checkpoints),
    goalsTotal: Object.keys(checkpoints ?? {}).length,
  };
}

/** One learner's report is made once, however many times it is asked for. */
export class OnceAtATime<T> {
  private readonly running = new Map<string, Promise<T>>();

  run(key: string, work: () => Promise<T>): Promise<T> {
    const going = this.running.get(key);
    if (going) return going;
    const started = work().finally(() => this.running.delete(key));
    this.running.set(key, started);
    return started;
  }
}

/** The turns kept with a result, before any report exists. */
export const learnerTurnCount = (turns: StoredChatTurn[]) =>
  turns.filter((t) => t.speaker === 'user').length;
