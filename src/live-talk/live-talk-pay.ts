import { bangkokMonthKey, LIVE_TALK_THB_PER_SESSION } from '../admin/monthly-costs';

const THAI_MONTHS = [
  'ม.ค.',
  'ก.พ.',
  'มี.ค.',
  'เม.ย.',
  'พ.ค.',
  'มิ.ย.',
  'ก.ค.',
  'ส.ค.',
  'ก.ย.',
  'ต.ค.',
  'พ.ย.',
  'ธ.ค.',
];

export type PayBooking = {
  id: string;
  hostUserId: string;
  displayName: string;
  email: string | null;
  hostLevel: string;
  title: string;
  status: string;
  startsAt: Date;
  durationMin: number;
};

export type PayRoom = {
  id: string;
  hostUserId: string;
  displayName: string;
  email: string | null;
  hostLevel: string;
  title: string;
  createdAt: Date;
  endedAt: Date | null;
  /** Null means the room reached Live. */
  waitingUntil: Date | null;
};

export type LiveTalkPayResult =
  | 'paid'
  | 'booked_not_opened'
  | 'opened_without_booking'
  | 'cancelled';

export type LiveTalkPaySession = {
  month: string;
  label: string;
  at: string;
  userId: string;
  displayName: string;
  email: string | null;
  hostLevel: string;
  bookingTitle: string | null;
  bookingStatus: string | null;
  roomTitle: string | null;
  roomStartedAt: string | null;
  roomEndedAt: string | null;
  minutes: number | null;
  result: LiveTalkPayResult;
  paid: boolean;
  payThb: number;
};

export type HostLivePayRow = {
  month: string;
  label: string;
  userId: string;
  displayName: string;
  email: string | null;
  hostLevel: string;
  sessions: number;
  payThb: number;
};

function monthLabel(key: string): string {
  const [year, monthRaw] = key.split('-');
  return `${THAI_MONTHS[Number(monthRaw) - 1]} ${year}`;
}

function roomWentLive(room: PayRoom): boolean {
  return room.waitingUntil == null;
}

function liveEnd(room: PayRoom, now: Date): number {
  return (room.endedAt ?? now).getTime();
}

function liveMinutes(room: PayRoom, now: Date): number {
  const ms = Math.max(0, liveEnd(room, now) - room.createdAt.getTime());
  return Math.round(ms / 6000) / 10;
}

function overlapsBooking(room: PayRoom, booking: PayBooking, now: Date): boolean {
  if (!roomWentLive(room) || room.hostUserId !== booking.hostUserId) return false;
  const slotEnd = booking.startsAt.getTime() + booking.durationMin * 60_000;
  return room.createdAt.getTime() < slotEnd && liveEnd(room, now) > booking.startsAt.getTime();
}

/**
 * A paid Live Talk needs a scheduled booking and a room by the same host
 * that reached Live during that booked slot. Each room pays at most once.
 * When several rooms overlap one booking, the longest room is the one that counts.
 */
export function matchLiveTalkPay(
  bookings: readonly PayBooking[],
  rooms: readonly PayRoom[],
  now = new Date(),
  rate = LIVE_TALK_THB_PER_SESSION,
): { sessions: LiveTalkPaySession[]; hosts: HostLivePayRow[]; months: { month: string; sessions: number }[] } {
  const payRate = Number.isFinite(rate) && rate > 0 ? rate : LIVE_TALK_THB_PER_SESSION;
  const liveRooms = rooms.filter(roomWentLive);
  const used = new Set<string>();
  const sessions: LiveTalkPaySession[] = [];

  const scheduled = bookings
    .filter((booking) => booking.status === 'scheduled')
    .slice()
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());

  for (const booking of scheduled) {
    const candidates = liveRooms
      .filter((room) => !used.has(room.id) && overlapsBooking(room, booking, now))
      .sort((a, b) => {
        const duration = liveEnd(b, now) - b.createdAt.getTime() - (liveEnd(a, now) - a.createdAt.getTime());
        if (duration !== 0) return duration;
        return Math.abs(a.createdAt.getTime() - booking.startsAt.getTime())
          - Math.abs(b.createdAt.getTime() - booking.startsAt.getTime());
      });
    const room = candidates[0];
    if (room) used.add(room.id);
    const month = bangkokMonthKey(booking.startsAt);
    sessions.push({
      month,
      label: monthLabel(month),
      at: booking.startsAt.toISOString(),
      userId: booking.hostUserId,
      displayName: booking.displayName.trim() || 'เพื่อน',
      email: booking.email,
      hostLevel: booking.hostLevel || 'none',
      bookingTitle: booking.title,
      bookingStatus: booking.status,
      roomTitle: room?.title ?? null,
      roomStartedAt: room?.createdAt.toISOString() ?? null,
      roomEndedAt: room?.endedAt?.toISOString() ?? null,
      minutes: room ? liveMinutes(room, now) : null,
      result: room ? 'paid' : 'booked_not_opened',
      paid: Boolean(room),
      payThb: room ? payRate : 0,
    });
  }

  for (const booking of bookings.filter((row) => row.status === 'cancelled')) {
    const month = bangkokMonthKey(booking.startsAt);
    sessions.push({
      month,
      label: monthLabel(month),
      at: booking.startsAt.toISOString(),
      userId: booking.hostUserId,
      displayName: booking.displayName.trim() || 'เพื่อน',
      email: booking.email,
      hostLevel: booking.hostLevel || 'none',
      bookingTitle: booking.title,
      bookingStatus: booking.status,
      roomTitle: null,
      roomStartedAt: null,
      roomEndedAt: null,
      minutes: null,
      result: 'cancelled',
      paid: false,
      payThb: 0,
    });
  }

  for (const room of liveRooms) {
    if (used.has(room.id)) continue;
    const month = bangkokMonthKey(room.createdAt);
    sessions.push({
      month,
      label: monthLabel(month),
      at: room.createdAt.toISOString(),
      userId: room.hostUserId,
      displayName: room.displayName.trim() || 'เพื่อน',
      email: room.email,
      hostLevel: room.hostLevel || 'none',
      bookingTitle: null,
      bookingStatus: null,
      roomTitle: room.title,
      roomStartedAt: room.createdAt.toISOString(),
      roomEndedAt: room.endedAt?.toISOString() ?? null,
      minutes: liveMinutes(room, now),
      result: 'opened_without_booking',
      paid: false,
      payThb: 0,
    });
  }

  sessions.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

  const hostMap = new Map<string, HostLivePayRow>();
  const monthMap = new Map<string, number>();
  for (const session of sessions) {
    if (!session.paid) continue;
    monthMap.set(session.month, (monthMap.get(session.month) ?? 0) + 1);
    const key = `${session.month}:${session.userId}`;
    const current = hostMap.get(key);
    if (current) {
      current.sessions += 1;
      current.payThb += session.payThb;
    } else {
      hostMap.set(key, {
        month: session.month,
        label: session.label,
        userId: session.userId,
        displayName: session.displayName,
        email: session.email,
        hostLevel: session.hostLevel,
        sessions: 1,
        payThb: session.payThb,
      });
    }
  }

  const hosts = [...hostMap.values()].sort((a, b) => {
    if (a.month !== b.month) return a.month < b.month ? 1 : -1;
    if (a.payThb !== b.payThb) return b.payThb - a.payThb;
    return a.displayName.localeCompare(b.displayName, 'th');
  });
  const months = [...monthMap.entries()]
    .map(([month, count]) => ({ month, sessions: count }))
    .sort((a, b) => (a.month < b.month ? -1 : 1));

  return { sessions, hosts, months };
}
