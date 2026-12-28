import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pcmToFloats } from './name-audio';
import { ttsBankKey } from './tts-bank';

/** What to play, in order: a recorded part, the learner's name, or a pause in ms. */
export type NameLineStep = string | number;
export const NAME_STEP = '{name}';

/** Words of every recorded part. `cut` parts were cut out of a longer take. */
export const NAME_LINE_PARTS: Record<string, { text: string; cut?: string }> = {
  hello: { text: 'สวัสดีครับ คุณ' },
  helloPlain: { text: 'สวัสดีครับ' },
  introToday: { text: 'วันนี้เราจะมาฝึกแนะนำตัวเป็นภาษาอังกฤษกันครับ' },
  myNameIs: { text: 'My name is', cut: 'My name is Pim.' },
  im: { text: "I'm", cut: "I'm Pim." },
  means: { text: 'แปลว่า ฉันชื่อ' },
  repeat: { text: 'ทีนี้ลองพูดตามผมดูนะครับ พร้อมแล้วเริ่มเลย' },
  greatShort: { text: 'เก่งมากครับ! หรือจะพูดแบบสั้นๆ ว่า' },
  short: { text: 'หรือจะพูดแบบสั้นๆ ว่า' },
  forReal: { text: 'ทีนี้ลองใช้จริงครับ ช่วยบอกครูหน่อยว่าคุณชื่ออะไร?' },
  almost: { text: 'เกือบถูกแล้วครับ! พูดว่า' },
  here: { text: 'ตรงนี้พูดว่า' },
  goOn: { text: 'ไปต่อกันเลยครับ' },
  meetNew: {
    text: 'ต่อไปเวลาเจอคนใหม่ เราพูดว่า Nice to meet you. แปลว่า ยินดีที่ได้รู้จัก ลองพูดตามว่า Nice to meet you. ครับ',
  },
  startWith: { text: 'ยังไม่ตรงครับ ลองเริ่มด้วย' },
  addOne: {
    text: "แล้วเพิ่มอีกหนึ่งอย่าง เช่น I'm from..., I live in... หรือ I work as... ครับ",
  },
};

const SHORT_FORM = ['short', 90, 'im', 20, NAME_STEP, 400, 'forReal'];

/**
 * Lesson lines that say the learner's name, as the app shows them, and the
 * recording for each. A line that is not here keeps using live speech.
 */
export const NAME_LINES: Array<{ text: string; steps: NameLineStep[] }> = [
  {
    text: 'สวัสดีครับ คุณ {name} วันนี้เราจะมาฝึกแนะนำตัวเป็นภาษาอังกฤษกันครับ 📝 My name is {name}. แปลว่า “ฉันชื่อ {name}” ทีนี้ลองพูดตามผมดูนะครับ พร้อมแล้วเริ่มเลย “My name is {name}.”',
    steps: [
      'hello', 30, NAME_STEP, 300, 'introToday', 350,
      'myNameIs', 30, NAME_STEP, 400, 'means', 50, NAME_STEP, 450,
      'repeat', 350, 'myNameIs', 30, NAME_STEP,
    ],
  },
  {
    text: "เก่งมากครับ! หรือจะพูดแบบสั้นๆ ว่า I'm {name}. ทีนี้ลองใช้จริงครับ ช่วยบอกครูหน่อยว่าคุณชื่ออะไร?",
    steps: ['greatShort', ...SHORT_FORM.slice(1)],
  },
  {
    text: "หรือจะพูดแบบสั้นๆ ว่า I'm {name}. ทีนี้ลองใช้จริงครับ ช่วยบอกครูหน่อยว่าคุณชื่ออะไร?",
    steps: SHORT_FORM,
  },
  {
    text: "เกือบถูกแล้วครับ! พูดว่า My name is {name}. 📝 หรือจะพูดแบบสั้นๆ ว่า I'm {name}. ทีนี้ลองใช้จริงครับ ช่วยบอกครูหน่อยว่าคุณชื่ออะไร?",
    steps: ['almost', 90, 'myNameIs', 30, NAME_STEP, 450, ...SHORT_FORM],
  },
  {
    text: "ตรงนี้พูดว่า \"My name is {name}.\" ครับ 📝 ไปต่อกันเลย — หรือจะพูดแบบสั้นๆ ว่า I'm {name}. ทีนี้ลองใช้จริงครับ ช่วยบอกครูหน่อยว่าคุณชื่ออะไร?",
    steps: ['here', 90, 'myNameIs', 30, NAME_STEP, 400, 'goOn', 300, ...SHORT_FORM],
  },
  {
    text: "เกือบถูกแล้วครับ! พูดว่า I'm {name}. 💬 ต่อไปเวลาเจอคนใหม่ เราพูดว่า Nice to meet you. แปลว่า “ยินดีที่ได้รู้จัก” ลองพูดตามว่า “Nice to meet you.” ครับ",
    steps: ['almost', 90, 'im', 20, NAME_STEP, 450, 'meetNew'],
  },
  {
    text: "ตรงนี้พูดว่า \"I'm {name}.\" ครับ 💬 ไปต่อกันเลย — ต่อไปเวลาเจอคนใหม่ เราพูดว่า Nice to meet you. แปลว่า “ยินดีที่ได้รู้จัก” ลองพูดตามว่า “Nice to meet you.” ครับ",
    steps: ['here', 90, 'im', 20, NAME_STEP, 400, 'goOn', 300, 'meetNew'],
  },
  {
    text: "ยังไม่ตรงครับ ลองเริ่มด้วย “I'm {name}.” แล้วเพิ่มอีกหนึ่งอย่าง เช่น “I'm from...”, “I live in...” หรือ “I work as...” ครับ",
    steps: ['startWith', 90, 'im', 20, NAME_STEP, 250, 'addOne'],
  },
];

/** The line that reads exactly like [spoken] once [name] is filled in. */
export function nameLineFor(
  spoken: string | null | undefined,
  name: string | null | undefined,
): (typeof NAME_LINES)[number] | null {
  const shown = ttsBankKey(spoken);
  const who = name?.trim();
  if (!shown || !who) return null;
  return (
    NAME_LINES.find((line) => ttsBankKey(line.text.replaceAll(NAME_STEP, () => who)) === shown) ??
    null
  );
}

/** The same line for someone whose name cannot be said: the name is left out. */
export function stepsWithoutName(steps: NameLineStep[]): NameLineStep[] {
  return steps
    .filter((step) => step !== NAME_STEP)
    .map((step) => (step === 'hello' ? 'helloPlain' : step));
}

export type NameLineRecordings = { model: string; voice: string; parts: Record<string, string> };

let loaded: { parts: Map<string, Float32Array>; version: string } | null = null;

/** Recorded parts from name-line-parts.json: 16-bit mono PCM in base64. */
export function loadNameLineParts(): { parts: Map<string, Float32Array>; version: string } {
  if (loaded) return loaded;
  const raw = readFileSync(join(__dirname, 'name-line-parts.json'), 'utf8');
  const file = JSON.parse(raw) as NameLineRecordings;
  const parts = new Map(
    Object.entries(file.parts).map(([id, pcm]) => [id, pcmToFloats(Buffer.from(pcm, 'base64'))]),
  );
  // New recordings or pauses make new files instead of replaying the old ones.
  const version = createHash('sha256')
    .update('mp3, any nickname')
    .update(raw)
    .update(JSON.stringify(NAME_LINES))
    .digest('hex')
    .slice(0, 12);
  loaded = { parts, version };
  return loaded;
}
