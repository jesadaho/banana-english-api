import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { liveSpeechLines } from './tts-live-lines';
import { TEACHER_B_CLIP, ttsClipKey } from './tts-clip';
import {
  concatPraiseBody,
  lessonTurnLiveSpeech,
  resolveLessonTurnSpeech,
} from './tts-spoken-turn';
import { spokenTurnClips } from './tts-bank';

const BODY = 'ตอนนี้คุณเล่าเรื่องเพื่อนได้แล้วครับ บทหน้าไปซ้อมที่บ้าน May กัน';
const PRAISE = 'เยี่ยมมากครับ';
const OTHER_PRAISE = 'ดีมากครับ';
const PRAISE_URL = 'https://example.com/praise.mp3';
const BODY_BANK_URL = 'https://example.com/body-bank.mp3';
const BODY_CACHE_URL = 'https://example.com/body-cache.wav';
const CONCAT_CACHE_URL = 'https://example.com/concat-cache.wav';
const OTHER_CONCAT_URL = 'https://example.com/other-concat.wav';

function bank(extra: Record<string, string> = {}) {
  return {
    [PRAISE]: PRAISE_URL,
    [OTHER_PRAISE]: 'https://example.com/other-praise.mp3',
    ...extra,
  };
}

function cacheLookup(ready: Record<string, string>) {
  const seen: string[] = [];
  return {
    seen,
    readyClipUrl: async (text: string, voice: typeof TEACHER_B_CLIP) => {
      seen.push(`${voice.voice}\n${voice.prompt}\n${text}`);
      return ready[text] ?? null;
    },
  };
}

describe('lesson turn speech lookup', () => {
  it('returns bank body and banked praise URLs together', async () => {
    const lines = bank({ [BODY]: BODY_BANK_URL });
    const clips = spokenTurnClips(lines, { ttsText: BODY, praiseText: PRAISE });
    assert.equal(clips.audioUrl, BODY_BANK_URL);
    assert.equal(clips.praiseAudioUrl, PRAISE_URL);
    const speech = await resolveLessonTurnSpeech({
      bodyText: BODY,
      praiseText: PRAISE,
      voice: TEACHER_B_CLIP,
      lines,
    });
    assert.equal(speech.audioUrl, BODY_BANK_URL);
    assert.equal(speech.praiseAudioUrl, PRAISE_URL);
    assert.equal(speech.ttsText, BODY);
    assert.equal(speech.cacheText, null);
  });

  it('returns a ready body-only cache clip plus the banked praise URL', async () => {
    const cache = cacheLookup({ [BODY]: BODY_CACHE_URL });
    const speech = await resolveLessonTurnSpeech({
      bodyText: BODY,
      praiseText: PRAISE,
      voice: TEACHER_B_CLIP,
      lines: bank(),
      readyClipUrl: cache.readyClipUrl,
    });
    assert.equal(speech.audioUrl, BODY_CACHE_URL);
    assert.equal(speech.praiseAudioUrl, PRAISE_URL);
    assert.equal(speech.cacheText, null);
    assert.equal(
      cache.seen[0],
      `${TEACHER_B_CLIP.voice}\n${TEACHER_B_CLIP.prompt}\n${BODY}`,
    );
  });

  it('plays a matching ready concat cache clip without live synthesis', async () => {
    const concat = concatPraiseBody(PRAISE, BODY);
    const cache = cacheLookup({ [concat]: CONCAT_CACHE_URL });
    const speech = await resolveLessonTurnSpeech({
      bodyText: BODY,
      praiseText: PRAISE,
      voice: TEACHER_B_CLIP,
      lines: bank(),
      readyClipUrl: cache.readyClipUrl,
    });
    assert.equal(speech.audioUrl, CONCAT_CACHE_URL);
    assert.equal(speech.praiseAudioUrl, null);
    assert.equal(speech.praiseInAudio, PRAISE);
    assert.equal(speech.cacheText, null);
    assert.deepEqual(
      liveSpeechLines(
        lessonTurnLiveSpeech({
          ttsText: speech.ttsText,
          audioUrl: speech.audioUrl,
          praiseAudioUrl: speech.praiseAudioUrl,
        }),
      ),
      [],
    );
  });

  it('on a total miss keeps concatenated ttsText and caches the body only', async () => {
    const cache = cacheLookup({});
    const speech = await resolveLessonTurnSpeech({
      bodyText: BODY,
      praiseText: PRAISE,
      voice: TEACHER_B_CLIP,
      lines: bank(),
      readyClipUrl: cache.readyClipUrl,
    });
    assert.equal(speech.audioUrl, null);
    assert.equal(speech.praiseAudioUrl, null);
    assert.equal(speech.ttsText, concatPraiseBody(PRAISE, BODY));
    assert.equal(speech.cacheText, BODY);
    assert.deepEqual(
      liveSpeechLines(
        lessonTurnLiveSpeech({
          ttsText: speech.ttsText,
          audioUrl: speech.audioUrl,
          praiseAudioUrl: speech.praiseAudioUrl,
        }),
      ),
      [concatPraiseBody(PRAISE, BODY)],
    );
  });

  it('does not return a lone body URL when praise is unbanked', async () => {
    const lines = { [BODY]: BODY_BANK_URL };
    const clips = spokenTurnClips(lines, {
      ttsText: BODY,
      praiseText: 'Brand new praise!',
    });
    assert.equal(clips.audioUrl, null);
    assert.equal(clips.praiseAudioUrl, null);

    const cache = cacheLookup({ [BODY]: BODY_CACHE_URL });
    const speech = await resolveLessonTurnSpeech({
      bodyText: BODY,
      praiseText: 'Brand new praise!',
      voice: TEACHER_B_CLIP,
      lines,
      readyClipUrl: cache.readyClipUrl,
    });
    assert.equal(speech.audioUrl, null);
    assert.equal(speech.praiseAudioUrl, null);
    assert.equal(speech.ttsText, concatPraiseBody('Brand new praise!', BODY));
    assert.equal(speech.cacheText, concatPraiseBody('Brand new praise!', BODY));
    assert.equal(cache.seen.includes(`${TEACHER_B_CLIP.voice}\n${TEACHER_B_CLIP.prompt}\n${BODY}`), false);
  });

  it('does not increment praise on a cache hit', async () => {
    const cache = cacheLookup({ [BODY]: BODY_CACHE_URL });
    const speech = await resolveLessonTurnSpeech({
      bodyText: BODY,
      praiseText: PRAISE,
      voice: TEACHER_B_CLIP,
      lines: bank(),
      readyClipUrl: cache.readyClipUrl,
    });
    assert.deepEqual(
      liveSpeechLines({
        text: BODY,
        audioUrl: speech.audioUrl,
        praiseText: PRAISE,
        praiseAudioUrl: speech.praiseAudioUrl,
      }),
      [],
    );
    assert.deepEqual(
      liveSpeechLines(
        lessonTurnLiveSpeech({
          ttsText: speech.ttsText,
          audioUrl: speech.audioUrl,
          praiseAudioUrl: speech.praiseAudioUrl,
        }),
      ),
      [],
    );
  });

  it('does not reuse another praise concat clip', async () => {
    const otherConcat = concatPraiseBody(OTHER_PRAISE, BODY);
    const cache = cacheLookup({ [otherConcat]: OTHER_CONCAT_URL });
    const speech = await resolveLessonTurnSpeech({
      bodyText: BODY,
      praiseText: PRAISE,
      voice: TEACHER_B_CLIP,
      lines: bank(),
      readyClipUrl: cache.readyClipUrl,
    });
    assert.equal(speech.audioUrl, null);
    assert.equal(speech.ttsText, concatPraiseBody(PRAISE, BODY));
    assert.equal(speech.cacheText, BODY);
    assert.equal(
      cache.seen.includes(
        `${TEACHER_B_CLIP.voice}\n${TEACHER_B_CLIP.prompt}\n${concatPraiseBody(PRAISE, BODY)}`,
      ),
      true,
    );
    assert.notEqual(
      ttsClipKey(TEACHER_B_CLIP.voice, TEACHER_B_CLIP.prompt, otherConcat),
      ttsClipKey(
        TEACHER_B_CLIP.voice,
        TEACHER_B_CLIP.prompt,
        concatPraiseBody(PRAISE, BODY),
      ),
    );
  });

  it('treats a retry prefix with no praise as body-only', async () => {
    const retry = `ประโยคนี้พูดว่า “I go jogging on weekends.” ครับ ลองฝึกต่อด้วยกันนะครับ ${BODY}`;
    const cache = cacheLookup({ [retry]: BODY_CACHE_URL });
    const speech = await resolveLessonTurnSpeech({
      bodyText: retry,
      praiseText: '',
      voice: TEACHER_B_CLIP,
      lines: bank(),
      readyClipUrl: cache.readyClipUrl,
    });
    assert.equal(speech.audioUrl, BODY_CACHE_URL);
    assert.equal(speech.praiseAudioUrl, null);
    assert.equal(speech.ttsText, retry);
  });
});
