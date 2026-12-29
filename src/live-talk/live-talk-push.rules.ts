/**
 * "Room opened" push for Live Talk (production only). Mode and limits come
 * from Firebase Remote Config so they can change without a deploy:
 *
 * - `live_talk_open_push`: `all` = visible push to everyone who allows it
 *   (topic `live_talk_push`) · `in_app` = only the in-app banner for people
 *   with the app open (silent data, today's behaviour) · `off`.
 * - `live_talk_open_push_cooldown_min`: min minutes between pushes (default 30).
 * - `live_talk_open_push_quiet_hours`: Bangkok hours with no push, "22-8".
 */

export type LiveTalkOpenPushMode = 'all' | 'in_app' | 'off';

export const LIVE_TALK_PUSH_TOPIC = 'live_talk_push';

export const LIVE_TALK_PUSH_RC = {
  mode: 'live_talk_open_push',
  cooldownMin: 'live_talk_open_push_cooldown_min',
  quietHours: 'live_talk_open_push_quiet_hours',
} as const;

export function parseOpenPushMode(raw: string | undefined): LiveTalkOpenPushMode {
  const v = (raw ?? '').trim().toLowerCase();
  if (v === 'all' || v === 'off') return v;
  return 'in_app';
}

export function parseCooldownMin(raw: string | undefined): number {
  const v = (raw ?? '').trim();
  if (!v) return 30; // unset in Remote Config ≠ "no cooldown"
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 24 * 60 ? n : 30;
}

/** "22-8" → hours 22..23 and 0..7 are quiet. "" / "off" → none. */
export function isQuietHour(raw: string | undefined, now: Date): boolean {
  const v = (raw ?? '22-8').trim().toLowerCase();
  if (!v || v === 'off') return false;
  const m = /^(\d{1,2})\s*-\s*(\d{1,2})$/.exec(v);
  if (!m) return false;
  const from = Number(m[1]) % 24;
  const to = Number(m[2]) % 24;
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      hourCycle: 'h23',
      timeZone: 'Asia/Bangkok',
    }).format(now),
  );
  if (from === to) return false;
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

/** Only the production API sends pushes (staging shares the Firebase project). */
export function liveTalkPushEnvAllowed(
  env: NodeJS.Dict<string | undefined> = process.env,
): boolean {
  const flag = (env.LIVE_TALK_OPEN_PUSH_ENV ?? '').trim().toLowerCase();
  if (flag === 'true' || flag === '1') return true;
  if (flag === 'false' || flag === '0') return false;
  const hay = [env.RAILWAY_ENVIRONMENT, env.RAILWAY_ENVIRONMENT_NAME]
    .join(' ')
    .toLowerCase();
  return hay.includes('production');
}

/** Title only: "Gyoto is starting Live Talk! 🎙️" (no body). */
export function buildOpenPushMessage(hostName: string): {
  title: string;
  body: string;
} {
  const host = hostName.trim() || 'A host';
  return { title: `${host} is starting Live Talk! 🎙️`, body: '' };
}
