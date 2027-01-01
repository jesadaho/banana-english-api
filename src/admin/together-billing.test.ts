import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  bangkokMonthOf,
  togetherBillingKey,
  bangkokMonthsCoveredByUtc,
  togetherBillingMonthReadable,
  togetherMonthsFromWindows,
  utcMonthKeys,
} from './together-billing';

describe('Together project billing', () => {
  it('reads a trimmed project key and ignores a blank one', () => {
    assert.equal(togetherBillingKey('  project-key  '), 'project-key');
    assert.equal(togetherBillingKey('   '), null);
    assert.equal(togetherBillingKey(undefined), null);
  });

  it('puts a UTC hour into the Bangkok month that hour belongs to', () => {
    assert.equal(bangkokMonthOf('2026-11-30T17:00:00Z'), '2026-12');
    assert.equal(bangkokMonthOf('2026-12-31T16:00:00Z'), '2026-12');
    assert.equal(bangkokMonthOf('2026-12-31T17:00:00Z'), '2027-01');
  });

  it('sums prepaid usage into Bangkok months and keeps the December sample', () => {
    const months = togetherMonthsFromWindows(
      [
        {
          start_time: '2026-12-01T00:00:00Z',
          line_items: [
            { cost: '0.100000', applied_credit: { type: 'PREPAID' } },
            { cost: '0.008093' },
          ],
        },
        {
          start_time: '2026-12-31T17:00:00Z',
          line_items: [{ cost: '0.0365' }],
        },
        {
          start_time: '2026-11-30T16:00:00Z',
          line_items: [{ cost: '9' }],
        },
      ],
      new Date('2026-11-30T17:00:00.000Z'),
      new Date('2027-01-01T04:00:00.000Z'),
    );
    assert.deepEqual(months, [
      { month: '2026-12', netUsd: 0.108093 },
      { month: '2027-01', netUsd: 0.0365 },
    ]);
  });

  it('skips months Together billing does not serve yet', () => {
    assert.equal(togetherBillingMonthReadable('2025-12'), false);
    assert.equal(togetherBillingMonthReadable('2026-01'), true);
  });

  it('marks a Bangkok month known only after both UTC months around it are cached', () => {
    assert.deepEqual(bangkokMonthsCoveredByUtc(['2026-12', '2027-01']), ['2027-01']);
    assert.deepEqual(bangkokMonthsCoveredByUtc(['2026-11', '2026-12', '2027-01']), [
      '2026-12',
      '2027-01',
    ]);
  });

  it('lists the UTC months that cover a Bangkok billing window', () => {
    assert.deepEqual(
      utcMonthKeys(new Date('2026-11-30T17:00:00.000Z'), new Date('2027-01-01T04:00:00.000Z')),
      ['2026-11', '2026-12', '2027-01'],
    );
  });
});
