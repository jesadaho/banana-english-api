import type { TrainingTurnReply } from '../gemini/gemini-chat.service';
import { englishPraiseFor } from '../tts/english-praises';
import type { TrainingEngineTurnInput } from '../training/engine/training-turn.engine';
import type { TrainingAiGate } from '../training/engine/ai-gate';
import { scriptedAiDebug } from '../common/ai-debug';
import {
  buildFoundationV7Steps,
  foundationV7ChoiceBeat,
  foundationV7LessonSpec,
  type V7TeachingStep,
} from './foundation-v7-lessons.data';
import { userTurnWasContinue, userTurnWasSkip } from './foundation-v7-turn-guard';

const normalize = (value: string) => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[’']/g, '').replace(/[^a-z0-9]/g, '');

function expandSpeechForms(value: string): string[] {
  const forms = new Set([value]);
  const add = (next: string) => { if (next.trim()) forms.add(next); };
  add(value.replace(/\bdon't\b/gi, 'do not'));
  add(value.replace(/\bdo not\b/gi, "don't"));
  add(value.replace(/\bcan't\b/gi, 'cannot'));
  add(value.replace(/\bcannot\b/gi, "can't"));
  add(value.replace(/\bcan not\b/gi, "can't"));
  add(value.replace(/\s*o['’]?clock\.?/gi, '').replace(/\s+/g, ' ').trim());
  return [...forms];
}

function speechMatches(expected: string, got: string): boolean {
  const gotN = normalize(got);
  if (
    expandSpeechForms(expected).some(form => normalize(form) === gotN)
    || expandSpeechForms(got).some(form => normalize(form) === normalize(expected))
  ) {
    return true;
  }
  return syllableCountSpeechMatches(expected, gotN);
}

/** Accept short answers for "One syllable." / "Two syllables." without forcing "syllables". */
export function syllableCountSpeechMatches(expected: string, gotNormalized: string): boolean {
  const expN = normalize(expected);
  if (!gotNormalized) return false;
  if (expN === 'onesyllable' || expN === 'onesyllables') {
    return (
      gotNormalized === 'one'
      || gotNormalized === 'onesyllable'
      || gotNormalized === 'onesyllables'
      || gotNormalized === 'ithasonesyllable'
      || gotNormalized === 'ithasonesyllables'
      || (gotNormalized.includes('one') && gotNormalized.includes('syllable'))
    );
  }
  if (expN === 'twosyllable' || expN === 'twosyllables') {
    return (
      gotNormalized === 'two'
      || gotNormalized === 'twosyllable'
      || gotNormalized === 'twosyllables'
      || gotNormalized === 'ithastwosyllable'
      || gotNormalized === 'ithastwosyllables'
      || (gotNormalized.includes('two') && gotNormalized.includes('syllable'))
    );
  }
  return false;
}
/** Repeat-after-me turns may be skipped; question/answer and choice turns may not. */
function isSkippableStep(step: V7TeachingStep): boolean {
  return step.expectsUserSpeech
    && (step.kind === 'model_repeat' || step.kind === 'repeat' || step.skippable === true)
    && !step.presentation?.options.length;
}

const OFF_TOPIC_PROBES = new Set(['goodmorning', 'hellothere']);

const NUMBER_TH: Record<string, string> = {
  zero: 'ศูนย์', one: 'หนึ่ง', two: 'สอง', three: 'สาม', four: 'สี่',
  five: 'ห้า', six: 'หก', seven: 'เจ็ด', eight: 'แปด', nine: 'เก้า', ten: 'สิบ',
};

export const A2_ENGLISH_PRAISES = ["That's right!", 'Very good!', 'Excellent!'] as const;
const THAI_PRAISE_OPENER_RE =
  /^(?:ถูกต้อง|ทำได้ดีมาก|เยี่ยมเลย|เยี่ยมมาก|เยี่ยม|สุดยอด|เก่งมาก|ดีมาก|ดีเลย|ดีครับ)(?:ครับ)?[!！]?[ \t]*/u;
const A2_THAI_PRAISE_OPENER_RE =
  /^(?:ถูกต้อง|ทำได้ดีมาก|เยี่ยมเลย|เยี่ยมมาก|เยี่ยม|สุดยอด|เก่งมาก|ดีมาก|ดีเลย|ดีครับ|ใช่เลย|เป๊ะเลย|เหมาะเลย)(?:ครับ)?[!！]?[ \t]*/u;

/** A2 praises in English: swap a leading Thai praise for one, or put one before a recap. */
function a2EnglishPraisePrefix(prefix: string, seed: string): string {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  const praise = A2_ENGLISH_PRAISES[hash % A2_ENGLISH_PRAISES.length];
  const rest = prefix.replace(A2_THAI_PRAISE_OPENER_RE, '');
  if (rest !== prefix || /^[A-Za-z“"]/.test(rest)) {
    if (!rest.trim()) return praise + (rest.includes('\n') ? '\n' : ' ');
    return praise + (rest.startsWith('\n') ? '' : ' ') + rest;
  }
  return prefix;
}

function v7CorrectPrefix(step: V7TeachingStep, spoken: string): string {
  const option = [...step.presentation?.options ?? [], ...step.presentation?.extraAnswers ?? []]
    .find(o => speechMatches(o.speak, spoken));
  if (option?.recapText) return option.recapText;
  const authored = step.presentation?.successText;
  if (authored) return authored;
  if (option?.meaningTh) return option.speak + ' แปลว่า “' + option.meaningTh + '” ครับ ';
  const numberTh = NUMBER_TH[normalize(spoken)];
  if (numberTh) return spoken + ' แปลว่า “' + numberTh + '” ครับ ';
  return 'ดีครับ ';
}

/** PoolGate off-topic probes must stay incorrect even if Gemini likes the English. */
export function isFoundationV7OffTopicProbe(
  userText: string,
  expected?: string | null,
): boolean {
  const got = normalize(userText);
  if (!got || !OFF_TOPIC_PROBES.has(got)) return false;
  return got !== normalize(expected ?? '');
}
export function renderV7Turn(id: string, stepNumber: number, chosen?: string): TrainingTurnReply {
  const spec = foundationV7LessonSpec(id)!;
  const steps = buildFoundationV7Steps(id);
  const index = Math.min(Math.max(stepNumber - 1, 0), steps.length - 1);
  const step = steps[index];
  const choice = foundationV7ChoiceBeat(id)!;
  const blockIndex = steps.slice(0, index + 1).filter(s => s.kind === 'model_repeat' || s.kind === 'model_group').length - 1;
  const block = spec.blocks[blockIndex];
  let text = '';
  let expected = step.expectedSpeech;
  let board: TrainingTurnReply['guidedSpeaking'];
  if (step.kind === 'welcome') text = 'วันนี้เราจะฝึก' + spec.goalTh + 'ครับ';
  if (step.kind === 'model_repeat' || step.kind === 'model_group') {
    text = block.tipTh + 'ครับ ' + block.models.join(' · ');
    if (step.kind === 'model_repeat') text += ' ลองพูดตามว่า “' + block.repeat + '” ครับ';
  }
  if (step.kind === 'repeat') text = 'ลองพูดตามว่า “' + block.repeat + '” ครับ';
  if (step.kind === 'choice') {
    text = choice.promptTh + 'ครับ เลือกคำช่วยแล้วพูดผ่านไมค์ครับ';
    board = { stem: choice.stem, ...choice.options[0], options: choice.options.map(o => ({ ...o })) };
    expected = choice.expectedSpeech ?? choice.options[0].speak;
  }
  if (step.kind === 'guided_use') {
    const stem = step.instruction.split('teacher bubble: ')[1]?.split('. Omit choice')[0] ?? '';
    text = spec.recall.promptTh + 'ครับ เริ่มด้วย “' + stem + '”';
  }
  if (step.kind === 'recall') {
    if (step.instruction.startsWith('Choice reuse:')) {
      expected = chosen || choice.options[0].speak;
      text = 'ลองพูดประโยคที่คุณเลือกเมื่อกี้อีกครั้ง โดยไม่ดูตัวช่วยครับ';
    } else text = spec.recall.promptTh + 'ครับ';
  }
  if (step.kind === 'complete') {
    text = 'จบบทนี้แล้วครับ วันนี้เราได้ฝึก' + spec.goalTh + ' ขอบคุณที่ฝึกด้วยกันครับ';
    expected = undefined;
  }
  if (step.presentation) {
    text = step.presentation.text;
    const p = step.presentation;
    board = p.options.length ? { stem: p.stem, ...p.options[0], options: p.options } : undefined;
  }
  return {
    textEn: text, textTh: '', ttsText: text,
    expectsUserSpeech: step.expectsUserSpeech, expectedSpeech: expected,
    guidedSpeaking: board, emojiChoice: undefined,
    isLessonComplete: step.kind === 'complete',
    v7Step: index + 1, v7Retry: false, v7Choice: chosen,
    ...(isSkippableStep(step) ? { canSkip: true } : {}),
  };
}

export async function runV7Turn(input: TrainingEngineTurnInput, gate: TrainingAiGate) {
  const id = input.config.lessonId;
  const last = [...input.turns].reverse().find(t => t.speaker === 'ai');
  const stepNumber = last?.v7Step ?? input.sessionProgressTurn ?? 1;
  const current = renderV7Turn(id, stepNumber, last?.v7Choice);
  const step = buildFoundationV7Steps(id)[current.v7Step! - 1];
  const choice = step.presentation ?? foundationV7ChoiceBeat(id)!;
  const isChoice = step.kind === 'choice' || !!step.presentation?.options.length;
  if (current.isLessonComplete) return { reply: current, aiDebug: scriptedAiDebug() };
  // Continue is a UI action, never evidence of a spoken attempt.
  if (step.expectsUserSpeech && userTurnWasContinue(input.userText)) {
    return { reply: { ...current, v7Retry: last?.v7Retry }, aiDebug: scriptedAiDebug() };
  }
  if (userTurnWasSkip(input.userText)) {
    if (!isSkippableStep(step)) {
      return { reply: { ...current, v7Retry: last?.v7Retry }, aiDebug: scriptedAiDebug() };
    }
    const next = renderV7Turn(id, stepNumber + 1, last?.v7Choice);
    return { reply: { ...next, wasSoftAdvance: true }, aiDebug: scriptedAiDebug() };
  }
  if (!step.expectsUserSpeech) {
    return { reply: renderV7Turn(id, stepNumber + 1, last?.v7Choice), aiDebug: scriptedAiDebug() };
  }
  const accepted = isChoice && choice.answerMode === 'any'
    ? [...choice.options, ...step.presentation?.extraAnswers ?? []].map(o => o.speak)
    : [current.expectedSpeech!];
  const exact = accepted.find(answer => speechMatches(answer, input.userText));
  const saidLabelOnly = isChoice && !exact && choice.options.some(o =>
    speechMatches(o.label, input.userText) && !speechMatches(o.speak, input.userText));
  // A distractor with the wrong meaning must not pass a single-answer choice.
  const distractor = isChoice && choice.answerMode === 'single' &&
    (choice.options.some(o => speechMatches(o.speak, input.userText)) || saidLabelOnly) && !exact;
  let tier: 'correct' | 'close' | 'incorrect' = exact ? 'correct' : 'incorrect';
  let aiDebug = scriptedAiDebug();
  if (!exact && isFoundationV7OffTopicProbe(input.userText, current.expectedSpeech)) {
    tier = 'incorrect';
  } else if (!exact && input.inputMode === 'tap') {
    // Tap Mode: chips are either in the right order or not — no AI judging
    // a jumbled sentence as "close".
    tier = 'incorrect';
  } else if (!exact && !distractor) {
    const result = await gate.runChoiceLessonAssess({
      lessonTitle: input.config.titleEn, coreStep: stepNumber,
      coreStepMax: input.config.progressMax!,
      expectedSpeech: current.expectedSpeech ?? null,
      exampleAnswer: current.expectedSpeech ?? null,
      tutorQuestion: current.textEn + (isChoice && choice.answerMode === 'any'
        ? '\nEvery option is valid; accept truthful alternatives. ' + accepted.join(' | ') : ''),
      incorrectHintTh: choice.incorrectHintTh ?? null,
      userText: input.userText, originalText: input.originalText,
      history: input.turns, learnerFirstName: input.learnerFirstName,
      teachingLanguage: 'thai', languageMix: input.config.languageMix,
    });
    tier = result.reply.assessmentTier ?? 'incorrect';
    aiDebug = result.aiDebug;
  }
  if (tier === 'incorrect' && !last?.v7Retry) {
    const hint = saidLabelOnly
      ? 'พูดประโยคเต็มตามตัวช่วยครับ อย่าพูดแค่คำสั้น ๆ'
      : choice.incorrectHintTh;
    const text = (hint || 'ลองอีกครั้งครับ พูดว่า “' + current.expectedSpeech + '”') + ' ' + current.textEn;
    return { reply: { ...current, textEn: text, ttsText: text, assessmentTier: tier, v7Retry: true }, aiDebug };
  }
  const chosen = isChoice && choice.answerMode === 'any'
    ? (exact ?? (tier === 'correct' ? input.userText : current.expectedSpeech))
    : last?.v7Choice;
  const next = renderV7Turn(id, stepNumber + 1, chosen);
  const spokenAnswer = exact ?? chosen ?? current.expectedSpeech ?? input.userText;
  const correctPrefix = tier === 'correct' ? v7CorrectPrefix(step, spokenAnswer) : '';
  let praiseText: string | undefined;
  let prefix: string;
  if (tier !== 'correct') {
    prefix = 'ประโยคนี้พูดว่า “' + current.expectedSpeech + '” ครับ ลองฝึกต่อด้วยกันนะครับ ';
  } else if (id.startsWith('a2_')) {
    prefix = a2EnglishPraisePrefix(correctPrefix, id + stepNumber + spokenAnswer);
  } else {
    const rest = correctPrefix.replace(THAI_PRAISE_OPENER_RE, '');
    praiseText = englishPraiseFor(`${id}\n${stepNumber}\n${spokenAnswer}`, id);
    // Drop a prefix that is only a short praise. Keep a teaching sentence
    // that happens to start with the same words.
    prefix = rest.trim() ? correctPrefix : '';
  }
  const separator = id.startsWith('a2_') && prefix && next.textEn &&
    !/\s$/u.test(prefix) && !/^\s/u.test(next.textEn) ? '\n' : '';
  const text = prefix + separator + next.textEn;
  return { reply: { ...next, textEn: text, ttsText: text, praiseText, assessmentTier: tier,
    wasSoftAdvance: tier === 'incorrect' }, aiDebug };
}
