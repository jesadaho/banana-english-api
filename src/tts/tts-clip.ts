import { createHash } from 'node:crypto';
import type { LessonSceneLine } from '../common/api.types';
import {
  characterVoice,
  conversationVoiceFor,
  teacherScenarioVoice,
} from './conversation-voices';
import { cacheableLiveLine } from './tts-live-lines';
import { ttsBankKey } from './tts-bank';

export type ClipVoice = { voice: string; prompt: string };

/** Same short Teacher B prompt the app sends. Not the server digit-reading prompt. */
export const TEACHER_B_CLIP: ClipVoice = {
  voice: 'Sadachbia',
  prompt:
    'Speak warmly and naturally as Teacher B, a friendly English teacher for Thai learners.',
};

const FEMALE_NPC_VOICE = 'Aoede';
const MALE_NPC_VOICE = 'Puck';

export type RoleplayNpcIdentity = { name: string; emoji: string };

const FEMALE_EMOJI = new Set(['👩', '👩‍🍳', '👩‍💼']);
const MALE_EMOJI = new Set(['👨', '🧔', '👨‍🍳', '👨‍💼']);

/** sha256 of the character voice, the prompt, and the collapsed line. */
export function ttsClipKey(voice: string, prompt: string, text: string): string {
  return createHash('sha256')
    .update(`${voice}\n${prompt}\n${ttsBankKey(text)}`)
    .digest('hex');
}

export function ttsClipObjectPath(textKey: string): string {
  return `tts/live/v1/${textKey}.wav`;
}

export function ttsClipPublicUrl(bucket: string, objectPath: string): string {
  return `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(objectPath)}?alt=media`;
}

export function pendingClipIsStale(
  updatedAt: Date,
  now: number,
  staleMs = 2 * 60 * 1000,
): boolean {
  return now - updatedAt.getTime() >= staleMs;
}

function spokenPrompt(voice: ClipVoice, ttsInstruction?: string | null): ClipVoice {
  const instruction = ttsInstruction?.trim();
  if (!instruction) return voice;
  return { voice: voice.voice, prompt: instruction };
}

function roleplayPrompt(name: string): string {
  const who = name.trim() || 'a friendly store clerk';
  return (
    `Speak naturally as ${who} in this English roleplay. ` +
    'Sound warm, casual, and clear like a real person at work — ' +
    'not like a teacher.'
  );
}

function includesAny(key: string, words: readonly string[]): boolean {
  const folded = key.toLowerCase();
  return words.some((word) => folded.includes(word.toLowerCase()));
}

/** Mirrors the app's roleplay person emoji so Aoede / Puck follows the same face. */
export function roleplayPersonEmoji(name: string, emoji: string): string {
  const key = name;
  const face = emoji.trim();
  if (
    includesAny(key, ['server', 'waiter', 'waitress', 'พนักงานร้านอาหาร']) ||
    face === '🍽️'
  ) {
    return '👩‍🍳';
  }
  if (includesAny(key, ['barista', 'บาริสต้า']) || face === '☕') return '🧔';
  if (
    includesAny(key, [
      'shop assistant',
      'shop',
      'assistant',
      'พนักงานร้าน',
      'พนักงานขาย',
    ]) ||
    face === '🛍️'
  ) {
    return '👩';
  }
  if (
    includesAny(key, ['local guide', 'local', 'guide', 'คนท้องถิ่น']) ||
    face === '👨' ||
    face === '👩'
  ) {
    return face === '👩' ? '👩' : '👨';
  }
  if (includesAny(key, ['ticket seller', 'พนักงานขายตั๋ว']) || face === '🎫') {
    return '👨‍💼';
  }
  if (
    FEMALE_EMOJI.has(face) ||
    MALE_EMOJI.has(face) ||
    face === '🧑' ||
    face === '🧑‍🍳' ||
    face === '🧑‍💼'
  ) {
    return face;
  }
  return face ? '🧑' : '🧑';
}

export function roleplayNpcIsFemale(name: string, emoji: string): boolean {
  const person = roleplayPersonEmoji(name, emoji);
  if (
    includesAny(name, [
      'waitress',
      'shop assistant',
      'server',
      'พนักงานร้านอาหาร',
      'พนักงานร้าน',
      'พนักงานขาย',
    ])
  ) {
    if (person === '👨‍🍳' || person === '🧔' || person === '👨') return false;
    return true;
  }
  if (
    includesAny(name, [
      'barista',
      'local guide',
      'ticket seller',
      'waiter',
      'บาริสต้า',
      'คนท้องถิ่น',
      'พนักงานขายตั๋ว',
    ])
  ) {
    return false;
  }
  if (FEMALE_EMOJI.has(person)) return true;
  if (MALE_EMOJI.has(person)) return false;
  return false;
}

export function roleplayClipVoice(npc: RoleplayNpcIdentity): ClipVoice {
  return {
    voice: roleplayNpcIsFemale(npc.name, npc.emoji) ? FEMALE_NPC_VOICE : MALE_NPC_VOICE,
    prompt: roleplayPrompt(npc.name),
  };
}

/**
 * Lesson body voice. English-mode lessons pick the teacher on the device,
 * so those lines are not cached. An active roleplay NPC is known.
 */
export function lessonClipVoice(input: {
  englishTeaching: boolean;
  roleplayNpc?: RoleplayNpcIdentity | null;
  roleplayIntro?: unknown | null;
  ttsInstruction?: string | null;
}): ClipVoice | null {
  if (input.roleplayNpc && !input.roleplayIntro) {
    return spokenPrompt(roleplayClipVoice(input.roleplayNpc), input.ttsInstruction);
  }
  if (input.englishTeaching) return null;
  return spokenPrompt(TEACHER_B_CLIP, input.ttsInstruction);
}

export function conversationClipVoice(
  simulationId: string,
  ttsInstruction?: string | null,
): ClipVoice | null {
  const voice = conversationVoiceFor(simulationId);
  if (!voice) return null;
  return spokenPrompt(
    { voice: voice.voice, prompt: voice.prompt },
    ttsInstruction,
  );
}

/** Scenario tutor. Unknown teachers follow the app and speak as John. */
export function scenarioClipVoice(profile: string | null | undefined): ClipVoice {
  const known = teacherScenarioVoice(profile);
  if (known) return { voice: known.voice, prompt: known.prompt };
  if (profile?.trim().toLowerCase() === 'banana') return TEACHER_B_CLIP;
  const john = teacherScenarioVoice('john');
  return john
    ? { voice: john.voice, prompt: john.prompt }
    : TEACHER_B_CLIP;
}

function scenePrompt(line: LessonSceneLine, teacher: ClipVoice | null): string | null {
  if (line.role === 'teacher') return teacher?.prompt ?? null;
  if (line.speaker === 'May') return characterVoice('May')?.prompt ?? null;
  if (line.speaker === 'Max') return characterVoice('Max')?.prompt ?? null;
  return roleplayPrompt(line.speaker);
}

/** One scene line, in the voice the app would use for that speaker. */
export function sceneLineVoice(
  line: LessonSceneLine,
  teacher: ClipVoice | null,
): ClipVoice | null {
  const prompt = scenePrompt(line, teacher);
  if (!prompt) return null;
  const explicit = line.voice?.trim();
  if (explicit) return { voice: explicit, prompt };
  if (line.role === 'teacher') return teacher;
  if (line.speaker === 'May') {
    const may = characterVoice('May');
    return may ? { voice: may.voice, prompt } : null;
  }
  return { voice: FEMALE_NPC_VOICE, prompt };
}

export function cacheableClipText(
  text: string | null | undefined,
  voice: ClipVoice | null,
  excludeName?: string | null,
): string | null {
  if (!voice?.voice || !voice.prompt) return null;
  return cacheableLiveLine(text, excludeName);
}

/** The same clip as MP3, for apps that take it. */
export function ttsClipMp3Path(textKey: string): string {
  return `tts/live/v2/${textKey}.mp3`;
}
