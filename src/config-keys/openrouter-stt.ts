/** OpenRouter Whisper pinned to Groq for app builds that call it directly. */

import { appVersionAtLeast } from './deepinfra-stt';

export const OPENROUTER_STT_MODEL = 'openai/whisper-large-v3-turbo';

export function shouldIssueOpenRouter(opts: {
  provider: string | undefined;
  apiKey: string | undefined;
  appVersion: string | undefined;
  minVersion: string | undefined;
}): boolean {
  if ((opts.provider ?? '').trim().toLowerCase() !== 'openrouter') return false;
  if (!opts.apiKey?.trim()) return false;
  return appVersionAtLeast(opts.appVersion, opts.minVersion);
}
