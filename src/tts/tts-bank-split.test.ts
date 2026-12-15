import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  audioUrlForTurn,
  audioUrlsForSpokenTurn,
  audioUrlsForSplitTurn,
  loadTtsBank,
  lookupTtsBankUrl,
  spokenTurnClips,
  stripLeadingPraise,
  ttsBankLookupKey,
} from './tts-bank';
import { collectInteractiveScenarioBankLines } from '../interactive-scenario/interactive-scenario.runtime';
import {
  getInteractiveScenario,
  listInteractiveScenarioIds,
} from '../interactive-scenario/interactive-scenario.data';

describe('tts bank lookup', () => {
  it('ignores emoji', () => {
    assert.equal(
      ttsBankLookupKey('สุดยอดครับ! 🎉 เก่งมาก 🍌✨'),
      ttsBankLookupKey('สุดยอดครับ! เก่งมาก'),
    );
  });

  it('lookup hits when only the banked line has emoji', () => {
    const body = 'ต่อไป Excuse me ใช้ทักคน หรือขอผ่าน และ Sorry ใช้ขอโทษ ลองพูดตามว่า Excuse me.';
    const withEmoji =
      'ต่อไป Excuse me ใช้ทักคน หรือขอผ่าน 🙋 และ Sorry ใช้ขอโทษ 😔 ลองพูดตามว่า Excuse me.';
    const url = 'https://example.com/excuse.mp3';
    assert.equal(lookupTtsBankUrl({ [withEmoji]: url }, body), url);
    assert.equal(lookupTtsBankUrl({ [body]: url }, withEmoji), url);
  });

  it('strips leading praise then finds the body clip', () => {
    const body = 'I go swimming on weekends. วันหยุดฉันไปว่ายน้ำ';
    const url = 'https://example.com/swim.mp3';
    assert.equal(stripLeadingPraise(`Very good! ${body}`), body);
    assert.equal(
      lookupTtsBankUrl({ [`Very good! ${body}`]: url }, body),
      url,
    );
  });

  it('plays a praise-glued clip once instead of adding a second praise', () => {
    const body = 'ถึงจุดตรวจ เจ้าหน้าที่ถามว่าอะไรครับ';
    const glued = `That's right! ${body}`;
    const lines = {
      [glued]: 'https://example.com/glued.mp3',
      "That's right!": 'https://example.com/praise.mp3',
      'Very good!': 'https://example.com/very.mp3',
    };
    const same = spokenTurnClips(lines, { ttsText: body, praiseText: "That's right!" });
    assert.equal(same.audioUrl, 'https://example.com/glued.mp3');
    assert.equal(same.praiseAudioUrl, null);
    assert.equal(same.praiseInAudio, "That's right!");
    const other = spokenTurnClips(lines, { ttsText: body, praiseText: 'Very good!' });
    assert.equal(other.audioUrl, 'https://example.com/glued.mp3');
    assert.equal(other.praiseAudioUrl, null);
    assert.equal(other.praiseInAudio, "That's right!");
  });

  it('keeps the short praise clip when the body recording has no praise', () => {
    const body = 'We have to go to Gate 9.';
    const lines = {
      [body]: 'https://example.com/body.mp3',
      "That's right! body extra": 'https://example.com/other.mp3',
      "That's right!": 'https://example.com/praise.mp3',
    };
    const clips = spokenTurnClips(lines, { ttsText: body, praiseText: "That's right!" });
    assert.equal(clips.audioUrl, 'https://example.com/body.mp3');
    assert.equal(clips.praiseAudioUrl, 'https://example.com/praise.mp3');
    assert.equal(clips.praiseInAudio, null);
  });

  it('uses the glued clip that matches the praise for this answer', () => {
    const body = 'You have to show your passport.';
    const lines = {
      [`That's right! ${body}`]: 'https://example.com/thats.mp3',
      [`Very good! ${body}`]: 'https://example.com/very.mp3',
      "That's right!": 'https://example.com/praise.mp3',
      'Very good!': 'https://example.com/very-short.mp3',
    };
    const clips = spokenTurnClips(lines, { ttsText: body, praiseText: 'Very good!' });
    assert.equal(clips.audioUrl, 'https://example.com/very.mp3');
    assert.equal(clips.praiseAudioUrl, null);
    assert.equal(clips.praiseInAudio, 'Very good!');
  });

  it('plays the clean checkpoint sentence after a separate praise clip', () => {
    const body =
      'ถึงจุดตรวจ เจ้าหน้าที่ยิ้มแล้วโบกมือว่าตรงนี้ไม่ต้องโชว์บอร์ดดิ้งพาส ถ้าไม่ต้องทำ ใช้ You don\'t have to ... เจ้าหน้าที่พูดว่าอะไรครับ';
    const lines = loadTtsBank().lines;
    const clips = audioUrlsForSpokenTurn({ ttsText: body, praiseText: "That's right!" });
    assert.equal(clips.praiseAudioUrl, lines["That's right!"]);
    assert.equal(clips.audioUrl, lines[body]);
    assert.equal(clips.praiseInAudio, null);
    assert.notEqual(clips.audioUrl, lines[`That's right! ${body}`]);
  });

  it('split turn: banked halves win over the joined line', () => {
    const banked = Object.keys(loadTtsBank().lines).filter(
      (l) => l.length > 8 && !l.includes('{'),
    );
    const [a, b] = banked;
    assert.ok(a && b);
    const both = audioUrlsForSplitTurn(`${a} ${b} zz-not-banked`, { lead: a, body: b });
    assert.equal(both.praiseAudioUrl, audioUrlForTurn(a));
    assert.equal(both.audioUrl, audioUrlForTurn(b));
    const preferHalves = audioUrlsForSplitTurn(a, { lead: a, body: b });
    assert.equal(preferHalves.praiseAudioUrl, audioUrlForTurn(a));
    assert.equal(preferHalves.audioUrl, audioUrlForTurn(b));
    const half = audioUrlsForSplitTurn(`${a} zz-unknown`, { lead: a, body: 'zz-unknown line' });
    assert.deepEqual(half, { audioUrl: null, praiseAudioUrl: null });
    const whole = audioUrlsForSplitTurn(a, { lead: 'zz', body: 'zz' });
    assert.deepEqual(whole, { audioUrl: audioUrlForTurn(a), praiseAudioUrl: null });
  });
});

describe('interactive scenario bank lines', () => {
  const scenarios = listInteractiveScenarioIds()
    .map((id) => getInteractiveScenario(id))
    .filter((s): s is NonNullable<typeof s> => s != null);
  const lines = collectInteractiveScenarioBankLines(scenarios);

  it('covers the Final Interview opening, prompts and praise as separate clips', () => {
    assert.ok(lines.some((l) => l.startsWith('Finally… you made it to the top.')));
    assert.ok(lines.includes('Look at the table. How many apples are there?'));
    assert.ok(lines.includes('Yes! Three apples. Excellent!'));
    assert.ok(lines.includes('Hmm… not yet. Try again!'));
    assert.ok(lines.includes("I'm good at exploring new places!"));
    assert.ok(lines.includes('Saturday evening? Great!'));
    assert.ok(lines.includes("Hello! I am Teacher Minnie. What's your name?"));
    assert.equal(
      lines.some((l) => l.includes('Yes! Three apples') && l.includes('What')),
      false,
    );
  });

  it('skips learner-specific {slot} lines', () => {
    assert.equal(lines.some((l) => l.includes('{')), false);
  });
});
