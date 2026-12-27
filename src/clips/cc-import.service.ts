import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { GeminiChatService } from '../gemini/gemini-chat.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  cleanCues,
  cueStartIndexes,
  isChannelNameLine,
  limitSegments,
  needsPunctuation,
  parseCues,
  segmentsToWords,
  splitLongLines,
  splitPunctuated,
  isPromoLine,
  truncateAtSentenceEnd,
  findSecondPassStart,
} from './cc-import.rules';
import { CLIP_LEVELS, normalizeClipCategory, parseYoutubeId } from './clips.rules';
import { ClipsService } from './clips.service';
import { alignSentences } from './voa-import.rules';

const DEFAULT_MAX_SECONDS = 7 * 60;
const MIN_WORDS = 25;
/** Practice lines per clip: longer videos stop after this line (whole lines only). */
export const DEFAULT_MAX_LINES = 64;

/**
 * Caption file (.srt / .vtt) + YouTube id → timed clip, no human step:
 * clean auto-caption roll-up → AI punctuation (if missing) → align sentences
 * to caption times → Thai + dictation → draft / published YouTube clip.
 */
@Injectable()
export class CcImportService {
  private readonly logger = new Logger(CcImportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clips: ClipsService,
    private readonly chat: GeminiChatService,
  ) {}

  async importCaptions(body: {
    youtube?: unknown;
    title?: unknown;
    channel?: unknown;
    level?: unknown;
    category?: unknown;
    captions?: unknown;
    maxSeconds?: unknown;
    maxLines?: unknown;
    publish?: unknown;
    replace?: unknown;
    videoSeconds?: unknown;
  }) {
    const youtubeId = parseYoutubeId(String(body.youtube ?? ''));
    if (!youtubeId) throw new BadRequestException('youtube_invalid');
    const sourceUrl = `https://www.youtube.com/watch?v=${youtubeId}`;
    const existing = await this.prisma.clip.findFirst({ where: { sourceUrl } });
    if (existing && body.replace !== true) {
      return { skipped: true, ...(await this.clips.adminGet(existing.id)) };
    }

    const maxMs = Math.max(30, Math.min(30 * 60, Number(body.maxSeconds) || DEFAULT_MAX_SECONDS)) * 1000;
    const { segments: all, auto } = cleanCues(parseCues(String(body.captions ?? '')));
    // Drop lines that are just the channel's name (intro card / sign-off).
    const channelName = String(body.channel ?? '').trim();
    const limited = limitSegments(all, maxMs);
    const segments = limited.filter(
      (s) => !isChannelNameLine(s.text, channelName) && !isPromoLine(s.text),
    );
    const words = segmentsToWords(segments);
    if (words.length < MIN_WORDS) throw new BadRequestException('captions_too_short');

    const text = segments.map((s) => s.text).join(' ');
    // Long sentences (manual captions are often 20–45 words) are split at
    // natural breaks so each practice line is short enough to hear and rebuild.
    // Manual captions: cue boundaries are where the speaker pauses — prefer
    // them as split points. (Auto-caption cues are arbitrary roll-ups.)
    const manual = !needsPunctuation(segments);
    const sentences = manual
      ? splitLongLines(splitPunctuated(text), undefined, cueStartIndexes(segments))
      : splitLongLines(await this.chat.punctuateCaptions(text));
    if (sentences.length < 2) throw new BadRequestException('captions_no_sentences');
    const maxLines = Math.max(
      2,
      Math.min(200, Math.floor(Number(body.maxLines)) || DEFAULT_MAX_LINES),
    );
    const aligned0 = alignSentences(sentences, words);
    // Role-play videos play the whole dialogue twice: keep the first pass.
    // Songs repeat by nature, so they keep their choruses.
    const secondPass =
      normalizeClipCategory(body.category) === 'songs'
        ? null
        : findSecondPassStart(aligned0.map((l) => l.text));
    const aligned = secondPass != null ? aligned0.slice(0, secondPass) : aligned0;
    // Long videos: keep the first [maxLines] lines, ending on a sentence.
    const timed = truncateAtSentenceEnd(aligned, maxLines);
    const truncated = all.length > limited.length || aligned0.length > timed.length;
    this.logger.log(
      `CC ${youtubeId}: ${timed.length}/${sentences.length} lines (${auto ? 'auto' : 'manual'} captions${
        secondPass != null ? `, second pass cut at ${secondPass}` : ''
      }${truncated ? `, truncated to ${maxLines}` : ''})`,
    );

    const level = String(body.level ?? '').toUpperCase();
    const category = String(body.category ?? '').toLowerCase();
    const channel = String(body.channel ?? '').trim();
    const data = {
      source: 'youtube',
      youtubeId,
      videoUrl: '',
      sourceUrl,
      credit: channel ? `YouTube · ${channel}` : 'YouTube',
      title: String(body.title ?? '').trim().slice(0, 120) || youtubeId,
      thumbnailUrl: `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`,
      level: (CLIP_LEVELS as readonly string[]).includes(level) ? level : 'A2',
      category: normalizeClipCategory(category),
      durationSec: Math.ceil((timed.at(-1)?.endMs ?? 0) / 1000),
    };
    const clip = existing
      ? await this.prisma.clip.update({ where: { id: existing.id }, data })
      : await this.prisma.clip.create({ data });
    await this.clips.adminSaveSentences(clip.id, { sentences: timed });
    let prepared = false;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await this.clips.adminPrepare(clip.id, { force: true });
        prepared = true;
        break;
      } catch (err) {
        this.logger.warn(
          `CC prepare failed for ${clip.id} (attempt ${attempt}/3): ${String(err)}`,
        );
        if (attempt < 3) await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    }
    if (!prepared) {
      this.logger.warn(`CC prepare gave up for ${clip.id}; Thai backfill will retry on boot`);
    }
    if (body.publish === true) {
      try {
        await this.clips.adminUpdate(clip.id, { status: 'published' });
      } catch (err) {
        this.logger.warn(`CC publish failed for ${clip.id}: ${String(err)}`);
      }
    }
    // How much of the video the captions cover — many lesson videos caption
    // the first run only, then repeat without captions. The app stops at the
    // last line; the admin is warned so the clip can be swapped.
    const videoSeconds = Number(body.videoSeconds) || 0;
    const coverage = videoSeconds > 0 ? Math.min(1, data.durationSec / videoSeconds) : 1;
    return {
      skipped: false,
      auto,
      truncated,
      coverage,
      lowCoverage: coverage < 0.5,
      ...(await this.clips.adminGet(clip.id)),
    };
  }
}
