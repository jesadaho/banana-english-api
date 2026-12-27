import { gunzipSync } from 'node:zlib';
import { BadGatewayException } from '@nestjs/common';

const MAX_AUDIO_BYTES = 4 * 1024 * 1024;

/** Decode only explicitly marked WAV uploads, with a strict expansion limit. */
export function lessonAudioUpload(bytes: Buffer, filename: string, mime: string) {
  if (!filename.toLowerCase().endsWith('.wav.gz')) {
    return { bytes, filename, mime };
  }
  const decoded = gunzipSync(bytes, { maxOutputLength: MAX_AUDIO_BYTES });
  if (decoded.length < 44 || decoded.toString('ascii', 0, 4) !== 'RIFF' ||
      decoded.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Invalid WAV');
  return { bytes: decoded, filename: filename.slice(0, -3), mime: 'audio/wav' };
}

export async function transcribeRailwayAudio(
  upload: ReturnType<typeof lessonAudioUpload>,
  body: { language?: string; prompt?: string },
  includeWords = false,
  timeoutMs = 15000,
) {
  const form = new FormData();
  const ext = /\.(m4a|wav|mp3|aac|ogg|webm|mp4)$/i.exec(upload.filename)?.[1] ?? 'm4a';
  form.append('file', new Blob([new Uint8Array(upload.bytes)], { type: upload.mime }), 'recording.' + ext);
  form.append('model', process.env.TOGETHER_STT_MODEL?.trim() || 'openai/whisper-large-v3');
  form.append('response_format', includeWords ? 'verbose_json' : 'json');
  if (includeWords) form.append('timestamp_granularities[]', 'word');
  if (body.language === 'en') form.append('language', 'en');
  if (body.prompt) form.append('prompt', body.prompt.slice(0, 600));
  try {
    const response = await fetch('https://api.together.ai/v1/audio/transcriptions', {
      method: 'POST', headers: { Authorization: 'Bearer ' + process.env.TOGETHER_API_KEY },
      body: form, signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error('STT failed');
    const json = await response.json() as {
      text?: string;
      words?: { word?: string; start?: number; end?: number }[];
      segments?: { start?: number; end?: number; avg_logprob?: number }[];
    };
    const transcript = (json.text ?? '').trim();
    if (!transcript) throw new Error('Empty transcription');
    const words = Array.isArray(json.words) ? json.words.map(word => {
      const segment = Array.isArray(json.segments) && typeof word.start === 'number'
        ? json.segments.find(s => typeof s.start === 'number' && typeof s.end === 'number' &&
            word.start! >= s.start && word.start! <= s.end)
        : undefined;
      return { ...word, ...(typeof segment?.avg_logprob === 'number'
        ? { segmentAvgLogprob: segment.avg_logprob } : {}) };
    }) : [];
    return { transcript, words };
  } catch {
    throw new BadGatewayException({ code: 'AUDIO_TRANSCRIPTION_UNAVAILABLE', message: 'Audio transcription failed' });
  }
}
