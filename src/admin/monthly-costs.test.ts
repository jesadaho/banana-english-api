import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildMonthlyCosts } from './monthly-costs';

const dec = new Date('2026-12-09T15:00:00.000Z');

describe('monthly operating costs', () => {
  it('shows the current month with Railway even when nobody has gone live', () => {
    const report = buildMonthlyCosts([], dec);
    assert.deepEqual(report.months, [
      {
        month: '2026-12',
        label: 'ธ.ค. 2026',
        sessions: 0,
        railwayUsd: 20,
        devAiUsd: 70,
        revenueThb: 0,
        storeFeeThb: 0,
        liveTalkThb: 0,
        tokenUsd: null,
        netThb: null,
      },
    ]);
  });

  it('bills 200 baht a Live Talk and keeps Railway in a quiet month', () => {
    const report = buildMonthlyCosts(
      [
        { month: '2026-11', sessions: 2 },
        { month: '2026-12', sessions: 1 },
      ],
      dec,
    );
    assert.deepEqual(
      report.months.map((row) => [row.month, row.sessions, row.railwayUsd, row.liveTalkThb]),
      [
        ['2026-12', 1, 20, 200],
        ['2026-11', 2, 20, 400],
      ],
    );
  });

  it('fills the gap month and ignores a lobby-only count of zero', () => {
    const report = buildMonthlyCosts(
      [
        { month: '2026-10', sessions: 1 },
        { month: '2026-12', sessions: 0 },
      ],
      dec,
    );
    assert.deepEqual(
      report.months.map((row) => [row.month, row.sessions, row.liveTalkThb]),
      [
        ['2026-12', 0, 0],
        ['2026-11', 0, 0],
        ['2026-10', 1, 200],
      ],
    );
  });

  it('adds Gemini token spend and a Railway row for that month', () => {
    const report = buildMonthlyCosts([{ month: '2026-12', sessions: 1 }], dec, [
      { month: '2026-11', netUsd: 1.5 },
      { month: '2026-12', netUsd: 0.25 },
    ]);
    assert.deepEqual(
      report.months.map((row) => [row.month, row.tokenUsd, row.railwayUsd, row.liveTalkThb]),
      [
        ['2026-12', 0.25, 20, 200],
        ['2026-11', 1.5, 20, 0],
      ],
    );
  });

  it('nets list-price revenue against the store fee, Live Talk, and a baht token bill', () => {
    const report = buildMonthlyCosts(
      [{ month: '2026-12', sessions: 1 }],
      dec,
      [
        { month: '2026-11', netUsd: 1500 },
        { month: '2026-12', netUsd: 200.4 },
      ],
      [
        { month: '2026-11', revenueThb: 500, storeThb: 0 },
        { month: '2026-12', revenueThb: 1000, storeThb: 800 },
      ],
      'THB',
    );
    assert.equal(report.storeFeeRate, 0.15);
    assert.deepEqual(
      report.months.map((row) => [row.month, row.revenueThb, row.storeFeeThb, row.netThb]),
      [
        ['2026-12', 1000, 120, 480],
        ['2026-11', 500, 0, -1000],
      ],
    );
  });
});
