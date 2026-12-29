import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { HintOption } from '../common/api.types';
import { hitRateLimit, tooManyRequests } from '../common/rate-limit';
import { GeminiChatService } from '../gemini/gemini-chat.service';
import { PrismaService } from '../prisma/prisma.service';

const IDEAS_PER_USER_PER_HOUR = 40;
const CACHE_TTL_MS = 30 * 60 * 1000;
const CACHE_MAX = 300;

/** Used when Gemini fails, so the sheet never comes back empty. */
export const LIVE_TALK_FALLBACK_IDEAS: HintOption[] = [
  {
    id: 'idea_fallback_1',
    label: 'ขอเวลาคิด',
    sentenceEn: 'Good question! Let me think.',
    pronunciation: 'กู้ด เควสชั่น! เล็ท มี ธิงค์',
  },
  {
    id: 'idea_fallback_2',
    label: 'ขอให้พูดช้าลง',
    sentenceEn: 'Could you say that again more slowly?',
    pronunciation: 'คูด ยู เซ แดท อะเกน มอร์ สโลว์ลี?',
  },
  {
    id: 'idea_fallback_3',
    label: 'ตอบสั้น ๆ',
    sentenceEn: 'I think so, too.',
    pronunciation: 'ไอ ธิงค์ โซ ทู',
  },
];

/**
 * Live Talk "💡 ideas": answers for the host's question. Everyone in a room
 * taps the same question, so results are cached per room + question.
 */
@Injectable()
export class LiveTalkIdeasService {
  private readonly logger = new Logger(LiveTalkIdeasService.name);
  private readonly cache = new Map<string, { at: number; ideas: HintOption[] }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly chat: GeminiChatService,
  ) {}

  async answerIdeas(
    userId: string,
    roomId: string,
    body: { question?: unknown; context?: unknown },
  ): Promise<{ ideas: HintOption[]; cached: boolean }> {
    const question =
      typeof body.question === 'string' ? body.question.trim().slice(0, 300) : '';
    if (question.length < 3) throw new BadRequestException('question is required');
    const context = Array.isArray(body.context)
      ? body.context
          .filter((line): line is string => typeof line === 'string')
          .map((line) => line.trim().slice(0, 300))
          .filter(Boolean)
          .slice(-3)
      : [];

    const room = await this.prisma.liveTalkRoom.findUnique({
      where: { id: roomId },
      select: { id: true, status: true },
    });
    if (!room) throw new NotFoundException('room_not_found');

    const key = `${roomId}:${question.toLowerCase().replace(/[^a-z0-9' ]/g, '')}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
      return { ideas: hit.ideas, cached: true };
    }

    const wait = hitRateLimit(
      `live-talk-ideas:${userId}`,
      IDEAS_PER_USER_PER_HOUR,
      60 * 60_000,
    );
    if (wait > 0) throw tooManyRequests(wait);

    let ideas: HintOption[];
    try {
      ideas = await this.chat.generateLiveTalkAnswerIdeas({ question, context });
      if (ideas.length === 0) ideas = LIVE_TALK_FALLBACK_IDEAS;
    } catch (err) {
      this.logger.warn(`answer ideas failed: ${(err as Error)?.message ?? err}`);
      return { ideas: LIVE_TALK_FALLBACK_IDEAS, cached: false };
    }

    this.cache.set(key, { at: Date.now(), ideas });
    if (this.cache.size > CACHE_MAX) {
      this.cache.delete(this.cache.keys().next().value as string);
    }
    return { ideas, cached: false };
  }
}
