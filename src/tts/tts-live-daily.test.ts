import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  countByUtcDay,
  fillDailyTtsSeries,
  utcDayKey,
  utcDaysInclusive,
} from './tts-live-daily';

describe('tts live daily', () => {
  it('buckets timestamps onto UTC days and leaves hits empty before recording', () => {
    assert.equal(utcDayKey(new Date('2026-12-20T23:30:00.000Z')), '2026-12-20');
    assert.deepEqual(
      utcDaysInclusive(new Date('2026-12-19T00:00:00.000Z'), new Date('2026-12-21T23:59:59.999Z')),
      ['2026-12-19', '2026-12-20', '2026-12-21'],
    );
    const newLines = countByUtcDay([
      new Date('2026-12-20T01:00:00.000Z'),
      new Date('2026-12-20T22:00:00.000Z'),
    ]);
    assert.equal(newLines.get('2026-12-20'), 2);
    assert.deepEqual(
      fillDailyTtsSeries(
        ['2026-12-19', '2026-12-20'],
        newLines,
        new Map([['2026-12-20', 3]]),
        new Map([['2026-12-20', 9]]),
        '2026-12-20',
      ),
      [
        { day: '2026-12-19', newLines: 0, clips: 0, hits: null },
        { day: '2026-12-20', newLines: 2, clips: 3, hits: 9 },
      ],
    );
  });
});
