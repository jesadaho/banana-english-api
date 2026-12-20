import {
  BadRequestException,
  Body,
  Controller,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { User } from '@prisma/client';
import { RateLimit, RateLimitGuard } from '../common/rate-limit';
import { PrismaService } from '../prisma/prisma.service';
import { AnonymousUserGuard } from '../users/anonymous-user.guard';
import { parseSttWordAttempt } from './stt-word-attempt';

/**
 * One scored vocab take: expected word, what STT heard, and whether the app
 * accepted it. Fire-and-forget from Emoji Speak, New Words, and lesson emoji.
 */
@Controller('api/v2/stt')
@UseGuards(RateLimitGuard, AnonymousUserGuard)
@RateLimit({ name: 'stt-word', windowMs: 60_000, perUser: 120, perIp: 600 })
export class SttWordAttemptController {
  constructor(private readonly prisma: PrismaService) {}

  @Post('attempts')
  async record(
    @Req() req: { user: User },
    @Body()
    body: {
      activity?: unknown;
      contentId?: unknown;
      expected?: unknown;
      heard?: unknown;
      matched?: unknown;
      provider?: unknown;
      reason?: unknown;
    },
  ) {
    const parsed = parseSttWordAttempt(body ?? {});
    if (!parsed) throw new BadRequestException('bad_stt_attempt');
    await this.prisma.sttWordAttempt.create({
      data: {
        userId: req.user.id,
        activity: parsed.activity,
        contentId: parsed.contentId,
        expected: parsed.expected,
        heard: parsed.heard,
        matched: parsed.matched,
        provider: parsed.provider,
        reason: parsed.reason,
      },
    });
    return { ok: true };
  }
}
