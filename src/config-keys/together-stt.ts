/** Together Whisper for app builds that call it directly. */

import { appVersionAtLeast } from './deepinfra-stt';

export const TOGETHER_STT_MODEL = 'openai/whisper-large-v3';

export function shouldIssueTogether(opts: {
  provider: string | undefined;
  apiKey: string | undefined;
  appVersion: string | undefined;
  minVersion: string | undefined;
}): boolean {
  if ((opts.provider ?? '').trim().toLowerCase() !== 'together') return false;
  if (!opts.apiKey?.trim()) return false;
  return appVersionAtLeast(opts.appVersion, opts.minVersion);
}

/** Together is primary; the OpenRouter key is the fallback when present. */
export function shouldIssueOpenRouterFallback(opts: {
  togetherIssued: boolean;
  openrouterApiKey: string | undefined;
}): boolean {
  return opts.togetherIssued && Boolean(opts.openrouterApiKey?.trim());
}
