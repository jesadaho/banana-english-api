import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseDateRange } from './admin-metrics.util';
import { resolveCfoPeriod } from './cfo-period';

/** 01:00 Asia/Bangkok on 29 Dec 2026, still 28 Dec in UTC. */
const BANGKOK_MORNING = new Date('2026-12-28T18:00:00.000Z');

describe('CFO Bangkok period handling', () => {
  it('uses the Bangkok calendar day when UTC is still the previous date', () => {
    const daily = resolveCfoPeriod({ period: 'daily', now: BANGKOK_MORNING });
    assert.equal(daily.timezone, 'Asia/Bangkok');
    assert.equal(daily.from, '2026-12-29');
    assert.equal(daily.to, '2026-12-29');
    assert.equal(daily.fromAt.toISOString(), '2026-12-28T17:00:00.000Z');
    assert.equal(daily.toAt.toISOString(), '2026-12-29T16:59:59.999Z');

    const utc = parseDateRange('2026-12-29', '2026-12-29');
    assert.equal(utc.from.toISOString(), '2026-12-29T00:00:00.000Z');
    assert.notEqual(daily.fromAt.toISOString(), utc.from.toISOString());
  });

  it('defaults to the current Bangkok month-to-date', () => {
    const monthly = resolveCfoPeriod({ now: BANGKOK_MORNING });
    assert.equal(monthly.period, 'monthly');
    assert.equal(monthly.from, '2026-12-01');
    assert.equal(monthly.to, '2026-12-29');
    assert.equal(monthly.compare, 'previous_period');
    assert.equal(monthly.compareFrom, '2026-11-02');
    assert.equal(monthly.compareTo, '2026-11-30');
  });

  it('builds a Bangkok Monday-to-today week', () => {
    const weekly = resolveCfoPeriod({ period: 'weekly', now: BANGKOK_MORNING });
    assert.equal(weekly.from, '2026-12-28');
    assert.equal(weekly.to, '2026-12-29');
  });

  it('compares a monthly window with the previous Bangkok month', () => {
    const monthly = resolveCfoPeriod({
      period: 'monthly',
      compare: 'previous_month',
      now: BANGKOK_MORNING,
    });
    assert.equal(monthly.compareFrom, '2026-11-01');
    assert.equal(monthly.compareTo, '2026-11-29');
  });

  it('requires Bangkok from/to dates for a custom period', () => {
    assert.throws(
      () => resolveCfoPeriod({ period: 'custom', now: BANGKOK_MORNING }),
      /custom period requires from and to/,
    );
    const custom = resolveCfoPeriod({
      period: 'custom',
      from: '2026-12-10',
      to: '2026-12-12',
      compare: 'previous_month',
      now: BANGKOK_MORNING,
    });
    assert.deepEqual(custom.days, ['2026-12-10', '2026-12-11', '2026-12-12']);
    assert.equal(custom.compareFrom, '2026-11-10');
    assert.equal(custom.compareTo, '2026-11-12');
    assert.equal(custom.fromAt.toISOString(), '2026-12-09T17:00:00.000Z');
  });

  it('rejects an unknown period or compare value', () => {
    assert.throws(() => resolveCfoPeriod({ period: 'yearly', now: BANGKOK_MORNING }));
    assert.throws(() =>
      resolveCfoPeriod({ period: 'daily', compare: 'year_ago', now: BANGKOK_MORNING }),
    );
  });
});
