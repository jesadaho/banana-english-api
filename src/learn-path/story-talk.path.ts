import type { FoundationV7Node } from './foundation-v7-path.data';

/**
 * Story Talk: a short animated scene, then three spoken answers. The scene,
 * lines and audio ship inside the app (`features/story_talk`), so the server
 * only places the node and records completion (`story_bites:<storyId>`).
 *
 * Story Talk is what learners see for the `story_bites` node type. The clip
 * slots in the catalogs keep that type and are left off the path until each one
 * gets its own scene here (STORY_BITES_ENABLED covers the clip mechanic).
 *
 * Sits mid-chapter, right after the lesson that teaches its sentences, so
 * learners who start at this chapter talk to someone on day one. Shown only
 * when LEARN_PATH_FLAGS contains `story_talk`.
 */
export const STORY_TALK_FLAG = 'story_talk';

type StoryTalkDef = {
  id: string;
  code: string;
  chapterId: string;
  /** Node the story follows. */
  after: string;
  storyId: string;
  titleEn: string;
  titleTh: string;
  learningTarget: string;
  examples: string[];
};

const STORY_TALKS: readonly StoryTalkDef[] = [
  {
    id: 'v7_u04_st1',
    code: '4.S',
    chapterId: 'v7_u04',
    // 4.5 My Family: mother / father / sister, jobs and They are are all taught.
    after: 'v7_u04n03',
    storyId: 'flying_photo',
    titleEn: 'The Flying Photo',
    titleTh: 'รูปปลิว!',
    learningTarget: 'บอก Max ว่าคนในรูปคือใคร และทำอาชีพอะไร',
    examples: ['This is my mother.', 'She is a doctor.', 'They are happy.'],
  },
  {
    id: 'v7_u09_st1',
    code: '9.S',
    chapterId: 'v7_u09',
    // 9.4 Clock Faces: What time is it? and seven / seven thirty are taught in 9.3.
    after: 'v7_u09n04',
    storyId: 'wake_up',
    titleEn: "We're Late!",
    titleTh: 'สายแล้ว!',
    learningTarget: 'บอกเวลาให้ Max บอกว่ากระเป๋าใคร และตอบว่าพร้อมหรือยัง',
    examples: ['It is seven thirty.', 'No, this is my bag.', 'Yes, I am ready.'],
  },
  {
    id: 'a2_c01_st1',
    code: '1.S',
    chapterId: 'a2_c01',
    // 1.4 Hobby Pictures: like / enjoy + -ing is taught in 1.2, fishing in 1.3.
    after: 'a2_c01n04',
    storyId: 'club_box',
    titleEn: 'The Club Box',
    titleTh: 'กล่องชมรม',
    learningTarget: 'บอก Bogy ว่าชอบทำอะไร และ Capy ชอบทำอะไร',
    examples: ['No, I do not like baking.', 'I enjoy hiking.', 'Capy enjoys fishing.'],
  },
];

function toNode(def: StoryTalkDef): FoundationV7Node {
  return {
    id: def.id,
    code: def.code,
    order: 0,
    globalOrder: 0,
    titleEn: def.titleEn,
    titleTh: def.titleTh,
    type: 'story_bites',
    beat: 'Talk',
    learningTarget: def.learningTarget,
    activity: 'ดูเรื่องสั้น แล้วตอบตัวละคร 3 ประโยค',
    examples: def.examples,
    estimatedMinutes: [1, 2],
    difficultyAxes: [1, 1, 1, 1, 1],
    contentRef: { poolId: def.storyId },
  };
}

export const STORY_TALK_NODES: readonly FoundationV7Node[] = STORY_TALKS.map(toNode);

export function storyTalkForChapter(
  chapterId: string,
): { after: string; node: FoundationV7Node } | null {
  const index = STORY_TALKS.findIndex((def) => def.chapterId === chapterId);
  const node = STORY_TALK_NODES[index];
  return node ? { after: STORY_TALKS[index]!.after, node } : null;
}

export const STORY_TALK_NODE_IDS: ReadonlySet<string> = new Set(
  STORY_TALK_NODES.map((node) => node.id),
);

export function isStoryTalkId(storyId: string | undefined): boolean {
  return STORY_TALKS.some((def) => def.storyId === storyId);
}
