import { TTS_BANK_VOICE } from './tts-bank';

/**
 * Teacher B's longer style prompt gets a single word refused as unsafe, so
 * names and short parts use this one.
 */
const NAME_SPEECH_PROMPT = 'Say this in a warm, friendly voice.';

/** Cloud TTS call for a name or a short part, spoken the Thai way. */
export function nameSpeechRequest(
  text: string,
  accessToken: string,
  projectId: string | null,
  model: string,
): { url: string; init: RequestInit } {
  return {
    url: 'https://texttospeech.googleapis.com/v1/text:synthesize',
    init: {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        ...(projectId ? { 'x-goog-user-project': projectId } : {}),
      },
      body: JSON.stringify({
        input: { prompt: NAME_SPEECH_PROMPT, text },
        voice: { languageCode: 'th-TH', name: TTS_BANK_VOICE, model_name: model },
        audioConfig: { audioEncoding: 'LINEAR16', sampleRateHertz: 24000 },
      }),
    },
  };
}
