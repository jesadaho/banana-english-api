import { AsyncLocalStorage } from 'node:async_hooks';
import { appVersionAtLeast } from '../config-keys/deepinfra-stt';
import { clientInfoFrom } from './client-info';

/** App version of the request being answered. */
const requestApp = new AsyncLocalStorage<string | undefined>();

export function runWithAppVersion<T>(version: string | undefined, work: () => T): T {
  return requestApp.run(version, work);
}

export function requestAppMiddleware(
  req: { headers: Record<string, string | string[] | undefined> },
  _res: unknown,
  next: () => void,
): void {
  runWithAppVersion(clientInfoFrom(req.headers).version, next);
}

/**
 * The animated A2 conversations: their script and the character's voice
 * belong to the scene, so apps without the scene keep the old conversation.
 * CONVERSATION_FILMS_MIN_APP=off keeps the old ones for everyone.
 */
export function conversationFilmsForThisApp(): boolean {
  const min = process.env.CONVERSATION_FILMS_MIN_APP?.trim() || '1.0.396';
  return appVersionAtLeast(requestApp.getStore(), min);
}

/**
 * Recorded names, the introductions script written for them, and MP3 clips.
 * Older apps, and requests without a version, keep exactly what they had.
 * NAME_VOICE_MIN_APP=off turns it off for everyone.
 */
export function nameVoiceForThisApp(): boolean {
  const min = process.env.NAME_VOICE_MIN_APP?.trim() || '1.0.393';
  return appVersionAtLeast(requestApp.getStore(), min);
}
