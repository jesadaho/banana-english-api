const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'you',
  'are',
  'was',
  'were',
  'this',
  'that',
  'with',
  'have',
  'has',
  'had',
  'but',
  'not',
  'your',
  'from',
  'they',
  'she',
  'him',
  'her',
  'his',
  'its',
  'our',
  'out',
  'about',
  'into',
  'just',
  'can',
  'will',
  'all',
  'any',
  'too',
  'very',
  'then',
  'than',
  'what',
  'when',
  'who',
  'how',
  'why',
]);

export type PracticeWordIssue = { word: string; scorePercent: number };

function normalizeWord(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z]+/g, '')
    .trim();
}

function looksLikeEnglishWord(word: string): boolean {
  return word.length >= 3 && word.length <= 16 && /[aeiouy]/.test(word);
}

function extractWords(text: string): string[] {
  const matches = text.toLowerCase().match(/[a-z]+(?:'[a-z]+)?/g) ?? [];
  const words: string[] = [];
  const seen = new Set<string>();
  for (const raw of matches) {
    const word = normalizeWord(raw);
    if (!looksLikeEnglishWord(word) || STOP_WORDS.has(word) || seen.has(word)) {
      continue;
    }
    seen.add(word);
    words.push(word);
  }
  return words;
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = i - 1;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const next = row[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + cost);
      prev = next;
    }
  }
  return row[b.length];
}

function maxEditDistance(word: string): number {
  return word.length <= 3 ? 1 : Math.min(3, Math.ceil(word.length * 0.34));
}

function displayWord(word: string): string {
  return word.length <= 1 ? word : word[0].toUpperCase() + word.slice(1);
}

function closestCanonical(issue: string, canonical: string[]): string | null {
  if (!issue) return null;
  if (canonical.includes(issue)) return issue;
  let best: string | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const word of canonical) {
    if (word.includes(issue) || issue.includes(word)) {
      const shorter = word.length < issue.length ? word : issue;
      const longer = word.length < issue.length ? issue : word;
      if (shorter.length >= 3 && longer.length - shorter.length <= 3) {
        return word;
      }
    }
    const dist = levenshtein(issue, word);
    if (dist <= maxEditDistance(word) && dist < bestDist) {
      best = word;
      bestDist = dist;
    }
  }
  return best;
}

/** Keep only real practice words from vocab / the best sentence / coaching. */
export function resolvePronunciationPracticeWords(input: {
  issues: PracticeWordIssue[];
  canonicalTexts: string[];
}): PracticeWordIssue[] {
  const canonical = [
    ...new Set(input.canonicalTexts.flatMap((text) => extractWords(text))),
  ];
  if (canonical.length === 0) return [];

  const resolved: PracticeWordIssue[] = [];
  const seen = new Set<string>();
  for (const issue of input.issues) {
    const mapped = closestCanonical(normalizeWord(issue.word), canonical);
    if (!mapped || seen.has(mapped)) continue;
    seen.add(mapped);
    const score = Number.isFinite(issue.scorePercent)
      ? Math.max(0, Math.min(100, Math.round(issue.scorePercent)))
      : 60;
    resolved.push({ word: displayWord(mapped), scorePercent: score });
    if (resolved.length >= 3) break;
  }
  return resolved;
}
