import type { PrismaService } from '../prisma/prisma.service';
import { emojiSpeakPoolById } from '../emoji-speak/emoji-speak.data';
import { getLesson } from '../lessons/lessons.data';
import { newWordsPoolById } from '../new-words/new-words.data';

/**
 * Whisper hears a lone word said with a Thai accent far better when it is told
 * which word to wait for. Released apps do not say it, but they report every
 * miss, and a learner who misses a word says the same word again. So the word
 * missed a moment ago is used as the hint for the next take.
 *
 * A hint also makes Whisper write the word over plain noise, so the take is
 * always heard without the hint too, and that result can veto the hint.
 * `STT_RETRY_HINT=off` turns the whole thing off.
 */
export const RETRY_WINDOW_MS = 45_000;

export type ExpectedWord = { word: string; contentId: string | null };

/** What Whisper writes when nobody spoke. */
const NOISE = new Set([
  '', 'you', 'thank you', 'thank you very much', 'thank you for watching',
  'thanks', 'thanks for watching', 'okay', 'ok', 'oh', 'uh', 'um', 'hmm', 'mm',
  'music', 'subtitles', 'bye', 'bye bye',
]);

export function plainWords(text: string): string {
  return text
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isShort(word: string): boolean {
  const count = plainWords(word).split(' ').filter(Boolean).length;
  return count >= 1 && count <= 3;
}

function holds(text: string, word: string): boolean {
  return ` ${plainWords(text)} `.includes(` ${plainWords(word)} `);
}

export function retryHintEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.STT_RETRY_HINT?.trim().toLowerCase() !== 'off';
}

export function hintFor(word: string): string {
  const bare = word.replace(/[.!?]+$/, '').trim();
  return `${bare}. ${bare}. ${bare}.`;
}

/** Newer apps send the word themselves as "aunt. aunt. aunt." */
export function wordFromPrompt(prompt: string | undefined): string | null {
  const parts = (prompt ?? '').split('.').map((p) => p.trim()).filter(Boolean);
  return parts.length === 3 && parts.every((p) => p === parts[0]) && isShort(parts[0])
    ? parts[0]
    : null;
}

/** The word this learner missed a moment ago, if their last take was a miss. */
export async function lastMissedWord(
  prisma: PrismaService,
  userId: string,
  now = Date.now(),
): Promise<ExpectedWord | null> {
  const last = await prisma.sttWordAttempt.findFirst({
    where: { createdAt: { gte: new Date(now - RETRY_WINDOW_MS) }, userId },
    orderBy: { createdAt: 'desc' },
    select: { expected: true, contentId: true, matched: true },
  });
  if (!last || last.matched || !isShort(last.expected)) return null;
  return { word: last.expected, contentId: last.contentId };
}

function taughtAnswers(contentId: string | null): string[] {
  if (!contentId) return [];
  const answers: string[] = [];
  for (const item of emojiSpeakPoolById(contentId)?.items ?? []) answers.push(item.answer);
  for (const item of newWordsPoolById(contentId)?.items ?? []) answers.push(item.answer);
  for (const phrase of getLesson(contentId)?.targetPhrases ?? []) answers.push(phrase);
  return answers;
}

/** True when the take clearly is another word the same game or lesson teaches. */
function isOtherTaughtWord(heard: string, expected: ExpectedWord): boolean {
  const target = plainWords(expected.word);
  const spoken = plainWords(heard);
  return taughtAnswers(expected.contentId).some(
    (answer) => plainWords(answer) === spoken && plainWords(answer) !== target,
  );
}

/** Whether the hinted take may replace what was heard without the hint. */
export function acceptsHint(
  plain: string,
  hinted: string,
  expected: ExpectedWord,
): boolean {
  const heard = plainWords(plain);
  if (NOISE.has(heard)) return false;
  // A real sentence is not a retry of one word.
  if (heard.split(' ').length > plainWords(expected.word).split(' ').length + 2) return false;
  if (holds(plain, expected.word)) return false;
  if (isOtherTaughtWord(plain, expected)) return false;
  return plainWords(hinted) === plainWords(expected.word);
}
