import listenDrillJson from './listen-drill.foundation-v7.json';
import type { FoundationV7Node } from './foundation-v7-path.data';

/**
 * Listen Up (easy): hear a sentence, then tap the words in order (like clip
 * Dictation). Every chapter has one before its conversation (`main`): the
 * chapter's sentences + the questions the conversation partner asks. Long
 * chapters add a second one mid-chapter (`mid`, after a given node). Both
 * mix in review sentences from earlier chapters, spoken by the same
 * character so the existing clips are reused. Optional — never blocks.
 */
export const LISTEN_DRILL_MIN_ITEMS = 4;

/** Chapters 1–3 show the Thai meaning before answering (beginners). */
export const LISTEN_DRILL_SHOW_MEANING_UNTIL_CHAPTER = 3;

export type ListenDrillSlot = 'main' | 'mid';
export const LISTEN_DRILL_SLOTS: readonly ListenDrillSlot[] = ['main', 'mid'];

export type ListenDrillItem = {
  id: string;
  text: string;
  textTh: string;
  source: 'lesson' | 'conversation';
  speaker?: string;
  /** Review from this earlier chapter number. */
  review?: number;
};

type AuthoredItem = Omit<ListenDrillItem, 'id'>;
type AuthoredChapter =
  | AuthoredItem[]
  | { items: AuthoredItem[]; mid?: { after: string; items: AuthoredItem[] } };

const authored = listenDrillJson as Record<string, AuthoredChapter>;

type ChapterLike = {
  id: string;
  number: number;
};

export function listenDrillNodeId(chapterId: string, slot: ListenDrillSlot = 'main'): string {
  return slot === 'mid' ? `${chapterId}_ld2` : `${chapterId}_ld`;
}

export function listenDrillPoolId(chapterId: string, slot: ListenDrillSlot = 'main'): string {
  return slot === 'mid' ? `listen_drill_${chapterId}_2` : `listen_drill_${chapterId}`;
}

function authoredFor(chapterId: string, slot: ListenDrillSlot): AuthoredItem[] {
  const raw = authored[chapterId];
  if (!raw) return [];
  if (Array.isArray(raw)) return slot === 'main' ? raw : [];
  return slot === 'main' ? raw.items ?? [] : raw.mid?.items ?? [];
}

/** Catalog node the mid-chapter drill goes after (null = no mid drill). */
export function listenDrillMidAfter(chapterId: string): string | null {
  const raw = authored[chapterId];
  return raw && !Array.isArray(raw) && raw.mid?.after ? raw.mid.after : null;
}

export function listenDrillItemsForChapter(
  chapterId: string,
  slot: ListenDrillSlot = 'main',
): ListenDrillItem[] {
  const prefix = slot === 'mid' ? `${chapterId}_ld2` : `${chapterId}_ld`;
  return authoredFor(chapterId, slot)
    .filter((item) => item.text?.trim() && item.textTh?.trim())
    .map((item, index) => ({
      id: `${prefix}_${index + 1}`,
      text: item.text.trim(),
      textTh: item.textTh.trim(),
      source: item.source === 'conversation' ? 'conversation' : 'lesson',
      ...(item.speaker ? { speaker: item.speaker } : {}),
      ...(typeof item.review === 'number' ? { review: item.review } : {}),
    }));
}

const isTalkNode = (node: Pick<FoundationV7Node, 'type'>) =>
  node.type === 'conversation' || node.type === 'interactive_scenario';

/**
 * Before the chapter's closing talk block (e.g. Ch 8: conversation then the
 * Minnie interview → before the conversation). Generated optional nodes in
 * between are skipped. End of chapter when it has no talk node.
 */
export function listenDrillInsertIndex(items: readonly Pick<FoundationV7Node, 'type'>[]): number {
  let index = items.length;
  for (let i = items.length - 1; i >= 0; i--) {
    const type = items[i].type;
    if (isTalkNode(items[i])) index = i;
    else if (type === 'word_cards' || type === 'listen_drill') continue;
    else if (index < items.length) break;
  }
  return index;
}

/** The talk node the main drill prepares for (its voice is used for its lines). */
export function listenDrillTalkNode<T extends Pick<FoundationV7Node, 'type'>>(
  items: readonly T[],
): T | undefined {
  const node = items[listenDrillInsertIndex(items)];
  return node && isTalkNode(node) ? node : undefined;
}

/** Catalog-shaped node, or null when that drill has too few sentences. */
export function listenDrillNodeForChapter(
  chapter: ChapterLike,
  slot: ListenDrillSlot = 'main',
): FoundationV7Node | null {
  const items = listenDrillItemsForChapter(chapter.id, slot);
  if (items.length < LISTEN_DRILL_MIN_ITEMS) return null;
  return {
    id: listenDrillNodeId(chapter.id, slot),
    code: slot === 'mid' ? `${chapter.number}.L1` : `${chapter.number}.L`,
    order: 0,
    globalOrder: 0,
    titleEn: 'Listen Up',
    titleTh: 'ฝึกฟัง',
    type: 'listen_drill',
    beat: 'Listen',
    learningTarget:
      slot === 'mid'
        ? 'ฟังประโยคที่เพิ่งเรียน และทบทวนบทก่อน ๆ'
        : 'ฟังประโยคของบทนี้ให้คุ้นหู ก่อนไปคุยจริง',
    activity: 'ฟังประโยค แล้วแตะคำเรียงให้ถูก',
    examples: items.slice(0, 3).map((item) => item.text),
    estimatedMinutes: [2, 3],
    difficultyAxes: [1, 1, 1, 1, 1],
    contentRef: { poolId: listenDrillPoolId(chapter.id, slot) },
  };
}

/** Both drills of a chapter with where they go (`afterNodeId` null = before the talk block). */
export function listenDrillNodesForChapter(
  chapter: ChapterLike,
): Array<{ slot: ListenDrillSlot; node: FoundationV7Node; afterNodeId: string | null }> {
  const out: Array<{ slot: ListenDrillSlot; node: FoundationV7Node; afterNodeId: string | null }> = [];
  for (const slot of LISTEN_DRILL_SLOTS) {
    const node = listenDrillNodeForChapter(chapter, slot);
    if (!node) continue;
    const afterNodeId = slot === 'mid' ? listenDrillMidAfter(chapter.id) : null;
    if (slot === 'mid' && !afterNodeId) continue;
    out.push({ slot, node, afterNodeId });
  }
  return out;
}
