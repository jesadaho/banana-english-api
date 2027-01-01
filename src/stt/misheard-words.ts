/**
 * Apps up to 1.0.395 post to `railway-transcribe` without saying which word
 * they wait for, and Whisper guesses lone short words badly ("aunt" → "And").
 * The forms below come from Admin → STT words (December 2026).
 *
 * A form nobody would answer becomes the taught word. A form that is a real
 * answer somewhere keeps its own word too ("cold, cool"): the word games
 * accept a take that contains the word they expect.
 *
 * Newer apps send the word as `prompt` and are never touched.
 * `STT_MISHEARD_WORDS=off` turns this off.
 */
const NEVER_AN_ANSWER: Record<string, string[]> = {
  aunt: ['and', 'end', 'n', 'ant', 'ann'],
  bag: ['beck'],
  baht: ['but', 'bahat'],
  blue: ['boo'],
  club: ['crap', 'crab'],
  cold: ['code', 'coal', 'crow'],
  cousin: ['cutscene'],
  cup: ['cuff'],
  cycle: ['psycho'],
  dawn: ['dao', 'dow'],
  door: ['doll', 'daw', 'doh', 'dawg', 'duh'],
  father: ['photo'],
  fish: ['fitch'],
  good: ['goose', 'ghost'],
  great: ['create'],
  jog: ['chalk', 'chuck', 'ciao'],
  mother: ['martin', 'marty'],
  pen: ['pain'],
  red: ['lit', 'less'],
  rice: ['lies', 'rise'],
  sick: ['seek'],
  sister: ['cedar'],
  surf: ['sup', 'sip', 'self'],
  teacher: ['tissue', 'tisha', 'ticha'],
  uncle: ['anka', 'anchor', 'anker'],
};

const ALSO_AN_ANSWER: Record<string, string[]> = {
  bag: ['back'],
  bake: ['big'],
  cold: ['cool'],
  dawn: ['done'],
  doctor: ['daughter'],
  hot: ['heart'],
  phone: ['fun'],
  rice: ['right'],
  sick: ['see'],
};

const FIXES = new Map<string, string>();
for (const [word, forms] of Object.entries(NEVER_AN_ANSWER)) {
  for (const form of forms) FIXES.set(form, word);
}
for (const [word, forms] of Object.entries(ALSO_AN_ANSWER)) {
  for (const form of forms) FIXES.set(form, `${word}, ${form}`);
}

/** Only a take that is one lone word is ever changed. */
export function fixMisheardWord(
  transcript: string,
  prompt: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (env.STT_MISHEARD_WORDS?.trim().toLowerCase() === 'off') return transcript;
  if (prompt?.trim()) return transcript;
  const word = transcript
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .trim();
  return FIXES.get(word) ?? transcript;
}
