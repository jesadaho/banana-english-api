import {
  bankedPraiseUrl,
  loadTtsBank,
  spokenTurnClips,
  ttsBankKey,
  type SpokenTurnClips,
} from './tts-bank';
import type { ClipVoice } from './tts-clip';

export type LessonTurnSpeech = SpokenTurnClips & {
  bodyText: string;
  praiseText: string;
  /** String the app should live-synthesize when both URLs are missing. */
  ttsText: string;
  /**
   * Line to store in the clip cache on a miss. Null when a URL is already
   * available or this lesson has no server cache voice.
   */
  cacheText: string | null;
};

export function concatPraiseBody(praise: string, body: string): string {
  return `${praise} ${body}`.trim();
}

/**
 * Lesson-turn clip lookup.
 * Bank bare body, then a glued bank clip for this praise, then a ready
 * body cache clip, then a ready concat cache clip for this praise.
 * A miss keeps concatenated ttsText and caches the body when that body
 * can be replayed later with a banked praise clip.
 */
export async function resolveLessonTurnSpeech(input: {
  bodyText: string;
  praiseText?: string | null;
  voice: ClipVoice | null;
  excludeName?: string | null;
  lines?: Record<string, string>;
  readyClipUrl?: (
    text: string,
    voice: ClipVoice,
    excludeName?: string | null,
  ) => Promise<string | null>;
}): Promise<LessonTurnSpeech> {
  const body = ttsBankKey(input.bodyText);
  const praise = input.praiseText?.trim() ?? '';
  const lines = input.lines ?? loadTtsBank().lines;
  const empty: LessonTurnSpeech = {
    audioUrl: null,
    praiseAudioUrl: null,
    praiseInAudio: null,
    bodyText: body,
    praiseText: praise,
    ttsText: '',
    cacheText: null,
  };
  if (!body) {
    return { ...empty, ttsText: praise };
  }

  const banked = spokenTurnClips(lines, { ttsText: body, praiseText: praise });
  if (banked.audioUrl) {
    return { ...banked, bodyText: body, praiseText: praise, ttsText: body, cacheText: null };
  }

  const praiseUrl = bankedPraiseUrl(lines, praise);
  const praiseBanked = Boolean(praiseUrl);
  const canPlayBodyAlone = !praise || praiseBanked;
  const concat = praise ? concatPraiseBody(praise, body) : body;

  if (input.voice && input.readyClipUrl) {
    if (canPlayBodyAlone) {
      const bodyUrl = await input.readyClipUrl(body, input.voice, input.excludeName);
      if (bodyUrl) {
        return {
          audioUrl: bodyUrl,
          praiseAudioUrl: praiseBanked ? praiseUrl : null,
          praiseInAudio: null,
          bodyText: body,
          praiseText: praise,
          ttsText: body,
          cacheText: null,
        };
      }
    }
    if (praise) {
      const concatUrl = await input.readyClipUrl(
        concat,
        input.voice,
        input.excludeName,
      );
      if (concatUrl) {
        return {
          audioUrl: concatUrl,
          praiseAudioUrl: null,
          praiseInAudio: praise,
          bodyText: body,
          praiseText: praise,
          ttsText: body,
          cacheText: null,
        };
      }
    }
  }

  const ttsText = praise ? concat : body;
  let cacheText: string | null = null;
  if (input.voice) {
    cacheText = praise && !praiseBanked ? ttsText : body;
  }
  return {
    audioUrl: null,
    praiseAudioUrl: null,
    praiseInAudio: null,
    bodyText: body,
    praiseText: praise,
    ttsText,
    cacheText,
  };
}

/** After a miss starts synthesis, a clip that became ready can still play. */
export function applyStartedClip(
  speech: LessonTurnSpeech,
  startedUrl: string | null,
  lines?: Record<string, string>,
): LessonTurnSpeech {
  if (speech.audioUrl || !startedUrl || !speech.cacheText) return speech;
  const bank = lines ?? loadTtsBank().lines;
  const concat =
    speech.praiseText && speech.cacheText === concatPraiseBody(speech.praiseText, speech.bodyText);
  if (concat) {
    return {
      ...speech,
      audioUrl: startedUrl,
      praiseAudioUrl: null,
      praiseInAudio: speech.praiseText,
      ttsText: speech.bodyText,
      cacheText: null,
    };
  }
  const praiseUrl = bankedPraiseUrl(bank, speech.praiseText);
  if (speech.praiseText && !praiseUrl) return speech;
  return {
    ...speech,
    audioUrl: startedUrl,
    praiseAudioUrl: praiseUrl,
    praiseInAudio: null,
    ttsText: speech.bodyText,
    cacheText: null,
  };
}

/** Live-line counter input: only the sentence the app actually synthesizes. */
export function lessonTurnLiveSpeech(input: {
  ttsText: string;
  audioUrl: string | null;
  praiseAudioUrl?: string | null;
  sceneLines?: Array<{ textEn?: string | null }> | null;
}): {
  text: string;
  audioUrl: string | null;
  praiseText: string;
  praiseAudioUrl: string | null;
  sceneLines?: Array<{ textEn?: string | null }> | null;
} {
  if (input.audioUrl) {
    return {
      text: '',
      audioUrl: input.audioUrl,
      praiseText: '',
      praiseAudioUrl: input.praiseAudioUrl ?? null,
      sceneLines: input.sceneLines,
    };
  }
  return {
    text: input.ttsText,
    audioUrl: null,
    praiseText: '',
    praiseAudioUrl: input.praiseAudioUrl ?? null,
    sceneLines: input.sceneLines,
  };
}
