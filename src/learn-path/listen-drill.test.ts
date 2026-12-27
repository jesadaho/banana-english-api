import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  FOUNDATION_V7_CAPABILITIES,
  FOUNDATION_V7_CATALOG,
  canonicalFoundationV7RewardId,
  listenDrillPoolById,
} from './foundation-v7-path.data';
import { toFoundationV7ClientChapters } from './foundation-v7-path.view';
import {
  LISTEN_DRILL_MIN_ITEMS,
  listenDrillItemsForChapter,
  listenDrillMidAfter,
  listenDrillNodeId,
  listenDrillPoolId,
} from './listen-drill.data';

const WITHOUT = FOUNDATION_V7_CAPABILITIES.filter((cap) => cap !== 'listen_drill');

describe('Listen Up (easy) chapter drills', () => {
  it('has authored sentences for every A1 chapter, incl. conversation questions', () => {
    for (const chapter of FOUNDATION_V7_CATALOG.chapters) {
      const items = listenDrillItemsForChapter(chapter.id);
      assert.ok(items.length >= LISTEN_DRILL_MIN_ITEMS, chapter.id);
      assert.equal(new Set(items.map((i) => i.id)).size, items.length);
      for (const item of items) {
        assert.ok(item.text && item.textTh, chapter.id);
        assert.doesNotMatch(item.text, /\{name\}|[=👉]/u);
        const words = item.text.split(/\s+/).length;
        assert.ok(words >= 2 && words <= 10, `${chapter.id}: ${item.text}`);
      }
      const hasConversation = chapter.items.some((n) => n.type === 'conversation' || n.type === 'interactive_scenario');
      if (hasConversation) {
        assert.ok(items.some((i) => i.source === 'conversation'), chapter.id);
      }
    }
  });

  it('sits right before the conversation, after Word Cards, for new clients only', () => {
    const withDrill = toFoundationV7ClientChapters(FOUNDATION_V7_CAPABILITIES);
    const without = toFoundationV7ClientChapters(WITHOUT);
    for (let i = 0; i < withDrill.length; i++) {
      const ch = withDrill[i];
      const idx = ch.items.findIndex((n) => n.id === listenDrillNodeId(ch.id));
      assert.ok(idx >= 0, ch.id);
      const drill = ch.items[idx];
      assert.equal(drill.id, listenDrillNodeId(ch.id));
      assert.equal(drill.poolId, listenDrillPoolId(ch.id));
      assert.equal(drill.optional, true);
      assert.equal(drill.countsTowardProgress, false);
      assert.equal(drill.comingSoon, false, ch.id);
      const next = ch.items[idx + 1];
      if (next) assert.ok(['conversation', 'interactive_scenario'].includes(next.nodeType), `${ch.id}: ${next.nodeType}`);
      assert.ok(!without[i].items.some((n) => n.nodeType === 'listen_drill'));
    }
  });

  it('Ch 8 drill comes before the conversation, not between it and the interview', () => {
    const ch8 = toFoundationV7ClientChapters(FOUNDATION_V7_CAPABILITIES)[7];
    const idx = ch8.items.findIndex((n) => n.nodeType === 'listen_drill');
    assert.equal(ch8.items[idx + 1].id, 'v7_u08n10');
  });

  it('long chapters get a second drill right after the node that taught it', () => {
    const chapters = toFoundationV7ClientChapters(FOUNDATION_V7_CAPABILITIES);
    const withMid = chapters.filter((ch) => listenDrillMidAfter(ch.id));
    assert.deepEqual(
      withMid.map((ch) => ch.id),
      ['v7_u05', 'v7_u06', 'v7_u09', 'v7_u10', 'v7_u14', 'v7_u14_time_numbers', 'v7_u15'],
    );
    for (const ch of withMid) {
      const idx = ch.items.findIndex((n) => n.id === listenDrillNodeId(ch.id, 'mid'));
      assert.ok(idx > 0, ch.id);
      assert.equal(ch.items[idx - 1].id, listenDrillMidAfter(ch.id), ch.id);
      assert.equal(ch.items[idx].poolId, listenDrillPoolId(ch.id, 'mid'));
      assert.ok(idx < ch.items.findIndex((n) => n.id === listenDrillNodeId(ch.id)), ch.id);
      const pool = listenDrillPoolById(listenDrillPoolId(ch.id, 'mid'));
      assert.ok(pool && pool.items.length >= LISTEN_DRILL_MIN_ITEMS, ch.id);
      assert.ok(pool.items.some((i) => i.review), `${ch.id}: has review`);
    }
  });

  it('review lines are copies of an earlier chapter (same text, same speaker → same clip)', () => {
    for (const chapter of FOUNDATION_V7_CATALOG.chapters) {
      for (const slot of ['main', 'mid'] as const) {
        for (const item of listenDrillItemsForChapter(chapter.id, slot)) {
          if (!item.review) continue;
          assert.ok(item.review < chapter.number, `${chapter.id}: ${item.text}`);
          const from = FOUNDATION_V7_CATALOG.chapters[item.review - 1];
          const original = [
            ...listenDrillItemsForChapter(from.id, 'main'),
            ...listenDrillItemsForChapter(from.id, 'mid'),
          ].find((o) => o.text === item.text && !o.review);
          assert.ok(original, `${chapter.id}: ${item.text} not in chapter ${item.review}`);
          if (original.speaker) assert.equal(item.speaker, original.speaker, item.text);
        }
      }
    }
  });

  it('Ch 1–3 show the Thai meaning first, later chapters do not', () => {
    assert.equal(listenDrillPoolById(listenDrillPoolId('v7_u03'))?.showMeaning, true);
    assert.equal(listenDrillPoolById(listenDrillPoolId('v7_u04'))?.showMeaning, false);
  });

  it('serves the pool and accepts the reward id', () => {
    const poolId = listenDrillPoolId('v7_u02');
    const pool = listenDrillPoolById(poolId);
    assert.ok(pool);
    assert.equal(pool.chapterId, 'v7_u02');
    assert.ok(pool.items.some((i) => i.text === 'Is this your student card?'));
    assert.equal(canonicalFoundationV7RewardId(poolId), `listen_drill:${poolId}`);
    assert.equal(canonicalFoundationV7RewardId(listenDrillNodeId('v7_u02')), `listen_drill:${poolId}`);
  });
});
