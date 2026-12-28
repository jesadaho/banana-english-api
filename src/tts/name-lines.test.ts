import { runWithAppVersion } from '../common/request-app';
import assert from 'node:assert/strict';
import test from 'node:test';
import { collectNameTemplates } from './chapter1-tts-lines';
import { joinClips, medianPitch, pickTake, trimAndLevel } from './name-audio';
import {
  loadNameLineParts,
  NAME_LINES,
  NAME_STEP,
  nameLineFor,
  stepsWithoutName,
} from './name-lines';
import { ttsBankKey } from './tts-bank';

const tone = (hz: number, seconds: number, level = 0.3) =>
  Float32Array.from({ length: Math.round(24000 * seconds) }, (_, i) =>
    level * Math.sin((2 * Math.PI * hz * i) / 24000),
  );

test('every introduction line with a name has a recording', () => {
  const recorded = new Set(NAME_LINES.map((line) => ttsBankKey(line.text)));
  const spoken = runWithAppVersion('1.0.393', () => collectNameTemplates('introductions'));
  assert.equal(spoken.length, NAME_LINES.length);
  assert.deepEqual(spoken.filter((line) => !recorded.has(ttsBankKey(line))), []);
});

test('older apps keep the introduction script they had', () => {
  const lines = (version?: string) =>
    runWithAppVersion(version, () => collectNameTemplates('introductions'));
  assert.deepEqual(lines('1.0.392+392'), lines());
  assert.ok(lines().some((line) => line.includes('และพูดแบบสั้นว่า')));
  assert.ok(!lines().some((line) => line.includes('หรือจะพูดแบบสั้นๆ')));
});

test('every part that a line plays is recorded, with and without a name', () => {
  const { parts } = loadNameLineParts();
  for (const line of NAME_LINES) {
    assert.ok(line.steps.includes(NAME_STEP));
    for (const step of [...line.steps, ...stepsWithoutName(line.steps)]) {
      if (typeof step === 'number' || step === NAME_STEP) continue;
      assert.ok((parts.get(step)?.length ?? 0) > 2400, step);
    }
    assert.ok(!stepsWithoutName(line.steps).includes(NAME_STEP));
  }
});

test('finds a line by the words on screen', () => {
  const shown = (who: string) => NAME_LINES[2].text.replaceAll(NAME_STEP, () => who);
  assert.equal(nameLineFor(shown('Pim'), 'Pim'), NAME_LINES[2]);
  assert.equal(nameLineFor(shown('ต้นกล้า'), ' ต้นกล้า '), NAME_LINES[2]);
  assert.equal(nameLineFor(shown('$&'), '$&'), NAME_LINES[2]);
  assert.equal(nameLineFor(shown('Pim'), 'Ploy'), null);
  assert.equal(nameLineFor('Nice to meet you.', 'Pim'), null);
  assert.equal(nameLineFor(shown('Pim'), ''), null);
});

test('trims silence, levels loudness, and keeps the take nearest Teacher B', () => {
  const quiet = joinClips([500, tone(155, 0.5, 0.05), 500]);
  const loud = joinClips([500, tone(155, 0.5, 0.6), 500]);
  const a = trimAndLevel(quiet);
  const b = trimAndLevel(loud);
  assert.ok(a.length < 24000 * 0.65);
  assert.ok(Math.abs(Math.max(...a) - Math.max(...b)) < 0.02);
  assert.ok(Math.abs(medianPitch(a) - 155) < 3);
  assert.equal(pickTake([tone(230, 0.5), a, tone(100, 0.5)]), a);
  assert.throws(() => trimAndLevel(new Float32Array(24000)), /silent/);
});
