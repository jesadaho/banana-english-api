import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export type BananaOriginalsChapter = {
  id: string;
  label: string;
  fromIdx: number;
  toIdx: number;
};

export type BananaOriginalsStill = {
  id: string;
  imageUrl: string;
  fromIdx: number;
  toIdx: number;
  startMs: number;
  endMs: number;
};

export type BananaOriginalsSentence = {
  idx: number;
  startMs: number;
  endMs: number;
  text: string;
  textTh?: string;
  section?: string;
  /** Per-word karaoke times. Absent on clips that only have a line range. */
  words?: { text: string; startMs: number; endMs: number }[];
};

export type BananaOriginalsEpisode = {
  id: string;
  episode: number;
  title: string;
  titleTh?: string;
  level: string;
  category: string;
  credit: string;
  /** `audio` (mp3 in mediaUrl) or `video` (mp4). */
  source: string;
  sourceUrl: string;
  /** Preferred media URL for players. */
  videoUrl?: string;
  /** Legacy audio catalog field; used when videoUrl is absent. */
  audioUrl?: string;
  thumbnailUrl: string;
  durationSec: number;
  sortOrder: number;
  chapters: BananaOriginalsChapter[];
  stills?: BananaOriginalsStill[];
  sentences: BananaOriginalsSentence[];
};

export type BananaOriginalsCatalog = {
  series: string;
  season: number;
  episodes: BananaOriginalsEpisode[];
};

let cached: BananaOriginalsCatalog | null | undefined;

function mediaUrlOf(ep: BananaOriginalsEpisode): string {
  return (ep.videoUrl || ep.audioUrl || '').trim();
}

/** Load every series catalog under clips-cc/banana-originals/ and merge episodes. */
export function loadBananaOriginalsCatalog(
  root = process.env.CLIPS_CC_DIR ?? join(process.cwd(), 'clips-cc'),
): BananaOriginalsCatalog | null {
  if (cached !== undefined) return cached;
  const dir = join(root, 'banana-originals');
  if (!existsSync(dir)) {
    cached = null;
    return null;
  }
  const episodes: BananaOriginalsEpisode[] = [];
  let season = 1;
  const seriesNames: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const seriesDir = join(dir, name);
    if (!statSync(seriesDir).isDirectory()) continue;
    const path = join(seriesDir, 'catalog.json');
    if (!existsSync(path)) continue;
    try {
      const raw = JSON.parse(readFileSync(path, 'utf8')) as BananaOriginalsCatalog;
      if (!Array.isArray(raw.episodes) || raw.episodes.length === 0) continue;
      seriesNames.push(raw.series || name);
      if (typeof raw.season === 'number') season = Math.max(season, raw.season);
      for (const ep of raw.episodes) {
        const media = mediaUrlOf(ep);
        if (!ep.id || !media) continue;
        episodes.push({
          ...ep,
          videoUrl: media,
          audioUrl: ep.audioUrl || media,
          source: ep.source === 'video' ? 'video' : ep.source === 'audio' ? 'audio' : media.endsWith('.mp4') ? 'video' : 'audio',
        });
      }
    } catch {
      /* skip broken catalog */
    }
  }
  if (!episodes.length) {
    cached = null;
    return null;
  }
  cached = {
    series: seriesNames.join('+') || 'banana-originals',
    season,
    episodes,
  };
  return cached;
}

/** Clear cache (tests / after writing a new catalog in-process). */
export function resetBananaOriginalsCatalogCache() {
  cached = undefined;
}

export function bananaOriginalsChaptersFor(
  clipId: string,
): BananaOriginalsChapter[] {
  const cat = loadBananaOriginalsCatalog();
  const ep = cat?.episodes.find((e) => e.id === clipId);
  return ep?.chapters ?? [];
}

export function bananaOriginalsStillsFor(
  clipId: string,
): BananaOriginalsStill[] {
  const cat = loadBananaOriginalsCatalog();
  const ep = cat?.episodes.find((e) => e.id === clipId);
  return ep?.stills ?? [];
}
