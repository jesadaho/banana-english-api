import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_BANANA_DAY_BONUS } from './banana-day-caps';
import { applyBananaBonusArm } from './banana-bonus-ab';
import {
  applyDay0BananaArm,
  day0BananaArmFor,
  hashDay0BananaArm,
  parseDay0BananaAbSettings,
} from './day0-banana-ab';

describe('day-0 banana A/B', () => {
  const start = new Date('2026-12-28T00:00:00+07:00');
  const settings = { enabled: true, start };
  const after = new Date('2026-12-28T08:00:00+07:00');
  const control = applyBananaBonusArm(DEFAULT_BANANA_DAY_BONUS, null);

  it('stays off until the switch is on, and keeps a stored arm', () => {
    const off = parseDay0BananaAbSettings('', '');
    assert.equal(off.enabled, false);
    assert.equal(parseDay0BananaAbSettings('on', '').enabled, true);
    assert.equal(day0BananaArmFor({ id: 'u1', createdAt: after }, off, false), null);
    assert.equal(
      day0BananaArmFor(
        { id: 'u1', createdAt: after, day0BananaArm: 'B' },
        off,
        false,
      ),
      'B',
    );
  });

  it('splits new free users and leaves ads arm B and paid users out', () => {
    assert.equal(
      day0BananaArmFor({ id: 'old', createdAt: new Date('2026-12-01') }, settings, false),
      null,
    );
    assert.equal(day0BananaArmFor({ id: 'paid', createdAt: after }, settings, true), null);
    assert.equal(
      day0BananaArmFor({ id: 'ads', createdAt: after, adsBananaArm: 'B' }, settings, false),
      null,
    );
    const arm = day0BananaArmFor({ id: 'u1', createdAt: after, adsBananaArm: 'A' }, settings, false);
    assert.equal(arm, hashDay0BananaArm('u1'));
    assert.equal(
      day0BananaArmFor({ id: 'u1', createdAt: after }, settings, false),
      arm,
    );
  });

  it('gives arm B six bananas on the first day and leaves control at seven', () => {
    assert.equal(control.baseCap + control.day0, 7);
    const reduced = applyDay0BananaArm(control, 'B', 'A');
    assert.equal(reduced.baseCap + reduced.day0, 6);
    assert.equal(reduced.day0, 1);
    assert.equal(applyDay0BananaArm(control, 'A', null).day0, control.day0);
    assert.equal(applyDay0BananaArm(control, 'B', 'B').day0, control.day0);
    assert.equal(applyDay0BananaArm({ ...control, day0: 1 }, 'B', null).day0, 1);
  });
});
