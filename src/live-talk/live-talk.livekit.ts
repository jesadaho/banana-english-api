import { createHmac, randomInt, randomUUID } from 'crypto';
import { liveKitConfigForRoom, liveKitConfigFromEnv, newLiveKitRoomName, type LiveKitProject } from './live-talk.token';

function b64url(data: string | Buffer): string {
  const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
  return buf.toString('base64url');
}

function liveKitHttpOrigin(url: string): string {
  return url.replace(/^ws/i, 'http');
}

/**
 * Server token for RoomService / AgentDispatchService. Room-scoped calls must
 * name the room in the grant (LiveKit checks `roomAdmin` + `room` match,
 * like the official server SDK does per call).
 */
export function mintLiveKitServiceJwt(
  apiKey: string,
  apiSecret: string,
  room?: string,
): string {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64url(
    JSON.stringify({
      iss: apiKey,
      nbf: now - 10,
      exp: now + 60,
      jti: randomUUID(),
      video: {
        roomList: true,
        roomCreate: true,
        roomAdmin: true,
        ...(room ? { room } : {}),
      },
    }),
  );
  const sig = createHmac('sha256', apiSecret)
    .update(`${header}.${payload}`)
    .digest();
  return `${header}.${payload}.${b64url(sig)}`;
}

type LiveKitTrack = {
  sid?: string;
  type?: string | number;
  source?: string | number;
};

type LiveKitParticipant = {
  identity?: string;
  tracks?: LiveKitTrack[];
};

export function isLiveKitAudioTrack(track: LiveKitTrack): boolean {
  const type = track.type;
  if (type === 'AUDIO' || type === 0 || type === '0') return true;
  const source = track.source;
  return (
    source === 'MICROPHONE' ||
    source === 2 ||
    source === '2' ||
    source === 'SCREEN_SHARE_AUDIO' ||
    source === 4 ||
    source === '4'
  );
}

async function liveKitAdminCall(
  method: string,
  body: unknown,
  env = process.env,
  fetchFn: typeof fetch = fetch,
  timeoutMs = 2500,
  service = 'livekit.RoomService',
  project?: LiveKitProject,
): Promise<unknown | null> {
  const roomName = body && typeof body === 'object' && 'room' in body ? String(body.room ?? '') : '';
  const cfg = project ? liveKitConfigFromEnv(env, project) : liveKitConfigForRoom(roomName, env);
  if (!cfg) return null;
  try {
    const room =
      body && typeof body === 'object' && 'room' in body
        ? String((body as { room?: unknown }).room ?? '')
        : '';
    const token = mintLiveKitServiceJwt(cfg.apiKey, cfg.apiSecret, room || undefined);
    const res = await fetchFn(
      `${liveKitHttpOrigin(cfg.url)}/twirp/${service}/${method}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      },
    );
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 200);
      console.warn(`[live-talk] LiveKit ${service}/${method} -> ${res.status} ${detail}`);
      return null;
    }
    const text = await res.text();
    if (!text) return {};
    return JSON.parse(text) as unknown;
  } catch (err) {
    console.warn(`[live-talk] LiveKit ${service}/${method} failed: ${(err as Error)?.message ?? err}`);
    return null;
  }
}

/**
 * Allocate the actual room on a project before publishing it to users. A failed
 * CreateRoom (including auth/quota errors) tries the other project. Cooldowns
 * are process-local and expire automatically, so a recovered project is retried.
 */
export function createLiveKitRoomAllocator() {
  const retryAfter = new Map<LiveKitProject, number>();
  const cooldownMs = 30_000;
  return async (
    env = process.env,
    fetchFn: typeof fetch = fetch,
    now: () => number = Date.now,
  ): Promise<string | null> => {
    const projects: LiveKitProject[] = (['primary', 'secondary'] as const)
      .filter((project) => !!liveKitConfigFromEnv(env, project));
    // Preserve the unconfigured local-development behavior.
    if (!projects.length) return newLiveKitRoomName();
    if (projects.length === 2 && randomInt(2) === 1) projects.reverse();
    for (const project of projects) {
      if ((retryAfter.get(project) ?? 0) > now()) continue;
      const room = newLiveKitRoomName(project);
      const created = await liveKitAdminCall(
        'CreateRoom', { name: room, empty_timeout: 60 }, env, fetchFn, 2500,
        'livekit.RoomService', project,
      );
      if (created !== null) {
        retryAfter.delete(project);
        return room;
      }
      retryAfter.set(project, now() + cooldownMs);
    }
    return null;
  };
}

export const allocateLiveKitRoom = createLiveKitRoomAllocator();

/** LiveKit occupancy by room name. `null` = skip (no config or request failed). */
export async function fetchLiveKitOccupancy(
  env = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<Map<string, number> | null> {
  if (!liveKitConfigFromEnv(env)) return null;
  const projects: LiveKitProject[] = ['primary'];
  if (liveKitConfigFromEnv(env, 'secondary')) projects.push('secondary');
  const map = new Map<string, number>();
  for (const project of projects) {
    const body = (await liveKitAdminCall(
      'ListRooms', {}, env, fetchFn, 2500, 'livekit.RoomService', project,
    )) as {
      rooms?: Array<{ name?: string; num_participants?: number; numParticipants?: number }>;
    } | null;
    // Never sweep rooms using an incomplete occupancy snapshot.
    if (!body) return null;
    for (const room of body.rooms ?? []) {
      const name = room.name?.trim();
      if (name) map.set(name, room.numParticipants ?? room.num_participants ?? 0);
    }
  }
  return map;
}

export async function deleteLiveKitRoom(
  roomName: string,
  env = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<boolean> {
  const result = await liveKitAdminCall('DeleteRoom', { room: roomName }, env, fetchFn);
  return result !== null;
}

export async function removeLiveKitParticipant(
  roomName: string,
  identity: string,
  env = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<boolean> {
  const result = await liveKitAdminCall(
    'RemoveParticipant',
    { room: roomName, identity },
    env,
    fetchFn,
  );
  return result !== null;
}

export async function setLiveKitParticipantMuted(
  roomName: string,
  identity: string,
  muted: boolean,
  env = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<boolean> {
  const listed = (await liveKitAdminCall(
    'ListParticipants',
    { room: roomName },
    env,
    fetchFn,
  )) as { participants?: LiveKitParticipant[] } | null;
  const person = listed?.participants?.find((p) => p.identity === identity);
  for (const track of person?.tracks ?? []) {
    if (!track.sid || !isLiveKitAudioTrack(track)) continue;
    await liveKitAdminCall(
      'MutePublishedTrack',
      {
        room: roomName,
        identity,
        track_sid: track.sid,
        muted,
      },
      env,
      fetchFn,
    );
  }
  const updated = await liveKitAdminCall(
    'UpdateParticipant',
    {
      room: roomName,
      identity,
      permission: {
        can_subscribe: true,
        can_publish: !muted,
        can_publish_data: true,
      },
    },
    env,
    fetchFn,
  );
  return updated !== null;
}

/**
 * Let [identity] publish on their current connection (co-host promotion),
 * without touching their tracks, so a self-muted mic stays muted.
 */
export async function grantLiveKitPublish(
  roomName: string,
  identity: string,
  env = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<boolean> {
  const updated = await liveKitAdminCall(
    'UpdateParticipant',
    {
      room: roomName,
      identity,
      permission: {
        can_subscribe: true,
        can_publish: true,
        can_publish_data: true,
      },
    },
    env,
    fetchFn,
  );
  return updated !== null;
}

/** Agent name for Live Talk captions; `off` / empty disables dispatch. */
export function liveKitCaptionsAgentName(env = process.env): string | null {
  const raw = (env.LIVE_TALK_CAPTIONS_AGENT ?? 'banana-captions').trim();
  if (!raw || raw.toLowerCase() === 'off') return null;
  return raw;
}

/**
 * Ask LiveKit Cloud to send the captions agent into this room (host-only STT).
 * Best effort: `false` when disabled, unconfigured or the call failed.
 */
/**
 * Server → room data packet (reliable) on [topic]. Used for Live Talk game
 * state; the app filters by topic. `destinationIdentities` empty = everyone.
 */
export async function sendLiveKitData(
  roomName: string,
  payload: string,
  topic: string,
  destinationIdentities: string[] = [],
  env = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<boolean> {
  const result = await liveKitAdminCall(
    'SendData',
    {
      room: roomName,
      data: Buffer.from(payload, 'utf8').toString('base64'),
      kind: 'RELIABLE',
      destination_identities: destinationIdentities,
      topic,
    },
    env,
    fetchFn,
  );
  return result !== null;
}

export async function dispatchCaptionsAgent(
  roomName: string,
  hostId: string,
  env = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<boolean> {
  const agentName = liveKitCaptionsAgentName(env);
  if (!agentName) return false;
  const result = await liveKitAdminCall(
    'CreateDispatch',
    {
      agent_name: agentName,
      room: roomName,
      metadata: JSON.stringify({ hostId }),
    },
    env,
    fetchFn,
    4000,
    'livekit.AgentDispatchService',
  );
  return result !== null;
}
