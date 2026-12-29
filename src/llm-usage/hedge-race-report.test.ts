import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeHedgeRace } from './hedge-race-report';

test('race report keeps delayed winners apart from early replies and groups by mode and day', () => {
  const report = summarizeHedgeRace([
    { day: '2026-12-29', provider: 'hedge_delay', model: 'lesson', calls: 3, totalMs: 3600 },
    { day: '2026-12-29', provider: 'hedge_winner_thaillm', model: 'lesson', calls: 8, totalMs: 8000 },
    { day: '2026-12-29', provider: 'hedge_winner_together', model: 'lesson', calls: 2, totalMs: 4600 },
    { day: '2026-12-29', provider: 'hedge_race_thaillm', model: 'lesson', calls: 1, totalMs: 1800 },
    { day: '2026-12-29', provider: 'hedge_race_together', model: 'lesson', calls: 2, totalMs: 4600 },
    { day: '2026-12-29', provider: 'hedge_early_thaillm', model: 'assessment', calls: 5, totalMs: 1500 },
    { day: '2026-12-28', provider: 'hedge_winner_thaillm', model: 'conversation', calls: 4, totalMs: 3200 },
    { day: '2026-12-29', provider: 'hedge_fallback_together', model: 'lesson', calls: 9, totalMs: 9000 },
  ]);

  assert.equal(report.started.calls, 3);
  assert.equal(report.started.avgMs, 1200);
  assert.equal(report.thaillm.calls, 12);
  assert.equal(report.together.calls, 2);
  assert.equal(report.raceThaillm.calls, 1);
  assert.equal(report.raceTogether.avgMs, 2300);
  assert.equal(report.earlyThaillm.calls, 5);
  assert.deepEqual(report.byMode.map((row) => row.mode), ['lesson', 'conversation', 'assessment']);
  assert.equal(report.byMode[0].raceTogether, 2);
  assert.equal(report.byMode.find((row) => row.mode === 'assessment')?.earlyThaillm, 5);
  assert.deepEqual(report.daily.map((row) => row.day), ['2026-12-29', '2026-12-28']);
  assert.equal(report.daily[1].thaillm, 4);
});
