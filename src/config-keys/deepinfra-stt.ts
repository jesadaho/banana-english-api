/** DeepInfra Whisper for app builds that know how to call it directly. */

export const DEEPINFRA_STT_MODEL = 'openai/whisper-large-v3-turbo';

export function parseAppVersion(raw: string | undefined): number[] | null {
  if (!raw) return null;
  const core = raw.split('+')[0]?.trim() ?? '';
  if (!/^\d+(\.\d+)*$/.test(core)) return null;
  return core.split('.').map((part) => Number(part));
}

/** Empty minimum means every client may receive DeepInfra. */
export function appVersionAtLeast(
  raw: string | undefined,
  minRaw: string | undefined,
): boolean {
  const min = minRaw?.trim();
  if (!min) return true;
  const current = parseAppVersion(raw);
  const floor = parseAppVersion(min);
  if (!current || !floor) return false;
  const len = Math.max(current.length, floor.length);
  for (let i = 0; i < len; i++) {
    const left = current[i] ?? 0;
    const right = floor[i] ?? 0;
    if (left > right) return true;
    if (left < right) return false;
  }
  return true;
}

export function shouldIssueDeepinfra(opts: {
  provider: string | undefined;
  apiKey: string | undefined;
  appVersion: string | undefined;
  minVersion: string | undefined;
}): boolean {
  if ((opts.provider ?? '').trim().toLowerCase() !== 'deepinfra') return false;
  if (!opts.apiKey?.trim()) return false;
  return appVersionAtLeast(opts.appVersion, opts.minVersion);
}

/** DeepInfra, Together, OpenRouter, and GCP modes stop handing the app a Groq key. */
export function shouldWithholdGroq(provider: string | undefined): boolean {
  const value = (provider ?? '').trim().toLowerCase();
  return (
    value === 'deepinfra' ||
    value === 'together' ||
    value === 'openrouter' ||
    value === 'gcp'
  );
}
