import { readFileSync, writeFileSync } from 'node:fs';
import { audioUrlForTurn, loadTtsBank } from '../src/tts/tts-bank';
import {
  audioClipsForConversationReply,
  collectConversationBankJobs,
} from '../src/tts/conversation-tts-bank';
import { conversationSimulationIds } from '../src/tts/conversation-voices';

const input = process.argv[2];

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (c !== '\r') cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const csvCell = (v: unknown) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const raw = readFileSync(input, 'utf8').replace(/^\uFEFF/, '');
const [header, ...body] = parseCsv(raw).filter((r) => r.length > 1);
const idx = Object.fromEntries(header.map((h, i) => [h, i]));

// Known vocabulary: every word that appears in banked or scripted lines.
const vocab = new Set<string>();
const addWords = (t: string) => {
  for (const w of t.match(/[A-Za-z][A-Za-z'-]*/g) ?? []) vocab.add(w.toLowerCase());
};
Object.keys(loadTtsBank().lines).forEach(addWords);
collectConversationBankJobs().forEach((j) => addWords(j.text));
addWords(readFileSync('src/simulations/simulations.data.ts', 'utf8'));

// Default display names shared by many users, so they repeat like scripted lines.
['newbie', 'rookie', 'banana', 'emoji', 'ok', 'okay'].forEach((w) => vocab.add(w));

function nameSuspect(text: string, guess: string): string {
  // Thai lessons mix English words on purpose, so ignore the export's Thai flag.
  if (guess && guess !== 'thai-in-english' && !vocab.has(guess.toLowerCase())) {
    return guess;
  }
  // Capitalized word mid-sentence that never appears in our own content.
  const words = text.match(/(?<![.!?]\s|^)\b[A-Z][a-z][A-Za-z'-]*/g) ?? [];
  const unknown = words.filter((w) => !vocab.has(w.toLowerCase()));
  return unknown.join(' ');
}

const sims = conversationSimulationIds();
function bankedInConversation(text: string): boolean {
  return sims.some((sim) => {
    const clips = audioClipsForConversationReply(sim, text);
    return Boolean(clips.audioUrl);
  });
}

type Row = { hits: number; source: string; text: string; suspect: string; last: string };
const todo: Row[] = [];
const named: Row[] = [];
let banked = 0;
let bankedHits = 0;
for (const r of body) {
  const text = r[idx.text] ?? '';
  const hits = Number(r[idx.hits] ?? 0);
  const source = r[idx.source] ?? '';
  const inBank =
    Boolean(audioUrlForTurn(text)) ||
    (source === 'conversation' && bankedInConversation(text));
  if (inBank) {
    banked++;
    bankedHits += hits;
    continue;
  }
  const row = {
    hits,
    source,
    text,
    suspect: nameSuspect(text, r[idx.name_guess] ?? ''),
    last: r[idx.last_seen] ?? '',
  };
  (row.suspect ? named : todo).push(row);
}

const write = (path: string, rows: Row[]) =>
  writeFileSync(
    path,
    '\uFEFF' +
      ['hits,source,text,name_suspect,last_seen']
        .concat(
          rows
            .sort((a, b) => b.hits - a.hits)
            .map((r) => [r.hits, r.source, r.text, r.suspect, r.last].map(csvCell).join(',')),
        )
        .join('\n') +
      '\n',
  );

write('/Users/jesada/Downloads/live-tts-to-bank.csv', todo);
write('/Users/jesada/Downloads/live-tts-name-suspects.csv', named);

const sum = (rows: Row[]) => rows.reduce((s, r) => s + r.hits, 0);
const bySource = (rows: Row[]) => {
  const m: Record<string, [number, number]> = {};
  for (const r of rows) {
    m[r.source] ??= [0, 0];
    m[r.source][0]++;
    m[r.source][1] += r.hits;
  }
  return m;
};
console.log(`rows ${body.length}`);
console.log(`already banked now: ${banked} lines, ${bankedHits} hits`);
console.log(`to bank (no name): ${todo.length} lines, ${sum(todo)} hits`, bySource(todo));
console.log(`name suspects: ${named.length} lines, ${sum(named)} hits`, bySource(named));
console.log('top 25 to bank:');
for (const r of todo.slice(0, 25)) console.log(`  ${r.hits}\t${r.source}\t${r.text}`);
console.log('top 15 suspects:');
for (const r of named.slice(0, 15)) console.log(`  ${r.hits}\t${r.source}\t[${r.suspect}]\t${r.text}`);
