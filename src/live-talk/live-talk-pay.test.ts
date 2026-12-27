import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { matchLiveTalkPay, type PayBooking, type PayRoom } from './live-talk-pay';

const now = new Date('2026-12-27T04:00:00.000Z');

function booking(partial: Partial<PayBooking> & Pick<PayBooking, 'id' | 'startsAt'>): PayBooking {
  return {
    hostUserId: 'fah',
    displayName: 'Fah',
    email: 'fah@example.com',
    hostLevel: 'official',
    title: 'Talk',
    status: 'scheduled',
    durationMin: 60,
    ...partial,
  };
}

function room(partial: Partial<PayRoom> & Pick<PayRoom, 'id' | 'createdAt'>): PayRoom {
  return {
    hostUserId: 'fah',
    displayName: partial.hostUserId === 'nalyn' ? 'Nalyn' : 'Fah',
    email: null,
    hostLevel: partial.hostUserId === 'nalyn' ? 'host' : 'official',
    title: 'Room',
    endedAt: new Date(partial.createdAt.getTime() + 60 * 60_000),
    waitingUntil: null,
    ...partial,
  };
}

describe('live talk host pay', () => {
  it('pays only when the host booked and opened the room', () => {
    const report = matchLiveTalkPay(
      [booking({ id: 'b1', startsAt: new Date('2026-12-10T13:00:00.000Z') })],
      [room({ id: 'r1', createdAt: new Date('2026-12-10T13:00:00.000Z') })],
      now,
    );
    assert.equal(report.sessions[0]?.result, 'paid');
    assert.equal(report.hosts[0]?.payThb, 200);
    assert.deepEqual(report.months, [{ month: '2026-12', sessions: 1 }]);
  });

  it('does not pay a booking with no opened room, or a room with no booking', () => {
    const report = matchLiveTalkPay(
      [booking({ id: 'b1', startsAt: new Date('2026-12-10T13:00:00.000Z') })],
      [room({ id: 'r1', hostUserId: 'nalyn', createdAt: new Date('2026-12-24T14:06:00.000Z') })],
      now,
    );
    assert.deepEqual(
      report.sessions.map((row) => row.result).sort(),
      ['booked_not_opened', 'opened_without_booking'],
    );
    assert.equal(report.hosts.length, 0);
    assert.equal(report.months.length, 0);
  });

  it('keeps a cancelled booking unpaid and ignores a lobby that never went live', () => {
    const report = matchLiveTalkPay(
      [booking({ id: 'b1', status: 'cancelled', startsAt: new Date('2026-12-19T13:00:00.000Z') })],
      [
        room({
          id: 'lobby',
          createdAt: new Date('2026-12-16T12:54:00.000Z'),
          endedAt: new Date('2026-12-16T12:54:20.000Z'),
          waitingUntil: new Date('2026-12-17T13:00:00.000Z'),
        }),
      ],
      now,
    );
    assert.equal(report.sessions.length, 1);
    assert.equal(report.sessions[0]?.result, 'cancelled');
    assert.equal(report.hosts.length, 0);
  });

  it('pays the longest room when a short open sits on the same booking', () => {
    const startsAt = new Date('2026-12-26T13:00:00.000Z');
    const report = matchLiveTalkPay(
      [booking({ id: 'b1', startsAt })],
      [
        room({
          id: 'short',
          createdAt: new Date('2026-12-26T13:05:00.000Z'),
          endedAt: new Date('2026-12-26T13:06:30.000Z'),
        }),
        room({
          id: 'long',
          title: 'Long room',
          createdAt: new Date('2026-12-26T13:14:00.000Z'),
          endedAt: new Date('2026-12-26T15:28:00.000Z'),
        }),
      ],
      now,
    );
    const paid = report.sessions.filter((row) => row.paid);
    const extra = report.sessions.filter((row) => row.result === 'opened_without_booking');
    assert.equal(paid.length, 1);
    assert.equal(paid[0]?.roomTitle, 'Long room');
    assert.equal(paid[0]?.minutes, 134);
    assert.equal(extra.length, 1);
    assert.equal(report.hosts[0]?.sessions, 1);
  });
});
