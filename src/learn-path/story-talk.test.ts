import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { FOUNDATION_V7_CAPABILITIES, canonicalFoundationV7RewardId } from './foundation-v7-path.data';
import { toFoundationV7ClientChapters } from './foundation-v7-path.view';
import { STORY_TALK_NODES, storyTalkForChapter } from './story-talk.path';

const before = process.env.LEARN_PATH_FLAGS;
afterEach(() => {
  if (before === undefined) delete process.env.LEARN_PATH_FLAGS;
  else process.env.LEARN_PATH_FLAGS = before;
});

const chapter4 = (caps = [...FOUNDATION_V7_CAPABILITIES]) =>
  toFoundationV7ClientChapters(caps).find((c) => c.id === 'v7_u04')!.items;

describe('Story Talk path node', () => {
  it('follows 4.5 My Family when the flag and the capability are on', () => {
    process.env.LEARN_PATH_FLAGS = 'story_talk';
    const items = chapter4();
    const at = items.findIndex((n) => n.id === 'v7_u04_st1');
    assert.equal(items[at - 1]?.id, storyTalkForChapter('v7_u04')!.after);
    assert.equal(items[at - 1]?.code, '4.5');
    const node = items[at]!;
    assert.equal(node.nodeType, 'story_bites');
    assert.equal(node.comingSoon, false);
    assert.equal(node.unavailableReason, undefined);
    // The clip slot in the same chapter still waits for its scene.
    assert.equal(items.find((n) => n.id === 'v7_u04n04'), undefined);
    assert.equal(node.poolId, 'flying_photo');
    assert.equal(node.countsTowardProgress, false);
    assert.deepEqual(node.unlockAfterNodeIds, [items[at - 1]!.id]);
    // It never gates 4.6.
    assert.deepEqual(items[at + 1]?.unlockAfterNodeIds, [items[at - 1]!.id]);
  });

  it('stays hidden without the flag, and from builds that cannot open it', () => {
    delete process.env.LEARN_PATH_FLAGS;
    assert.ok(!chapter4().some((n) => n.id === 'v7_u04_st1'));
    process.env.LEARN_PATH_FLAGS = 'story_talk';
    const old = FOUNDATION_V7_CAPABILITIES.filter((c) => c !== 'story_bites');
    assert.ok(!chapter4(old).some((n) => n.id === 'v7_u04_st1'));
  });

  it('shows the three authored scenes and removes unfinished story slots', () => {
    process.env.LEARN_PATH_FLAGS = 'story_talk';
    const chapters = toFoundationV7ClientChapters([...FOUNDATION_V7_CAPABILITIES]);
    const expected = [
      ['v7_u04', 'flying_photo', 'v7_u04n03'],
      ['v7_u09', 'wake_up', 'v7_u09n03'],
      ['v7_u10', 'club_box', 'v7_u10n03'],
    ];
    for (const [chapterId, poolId, after] of expected) {
      const items = chapters.find(c => c.id === chapterId)!.items;
      const at = items.findIndex(n => n.poolId === poolId);
      assert.ok(at > 0);
      assert.equal(items[at - 1]?.id, after);
      assert.equal(items[at]?.comingSoon, false);
      assert.equal(items[at]?.countsTowardProgress, false);
      assert.deepEqual(items[at + 1]?.unlockAfterNodeIds, [after]);
    }
    assert.ok(!chapters.flatMap(c => c.items).some(n =>
      n.nodeType === 'story_bites' && n.comingSoon));
  });

  it('claims rewards under story_bites:<storyId>', () => {
    for (const node of STORY_TALK_NODES) {
      const id = `story_bites:${node.contentRef.poolId}`;
      assert.equal(canonicalFoundationV7RewardId(id), id);
      assert.equal(canonicalFoundationV7RewardId(node.id), id);
    }
  });
});
