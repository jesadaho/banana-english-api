import { BadRequestException, Body, Controller, Post, Req, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AnonymousUserGuard } from '../users/anonymous-user.guard';
import { RateLimit, RateLimitGuard } from '../common/rate-limit';
import { PrismaService } from '../prisma/prisma.service';
import type { User } from '@prisma/client';
import {
  acceptsHint, hintFor, lastMissedWord, retryHintEnabled, wordFromPrompt,
} from './expected-word';
import { fixMisheardWord } from './misheard-words';
import { lessonAudioUpload, transcribeRailwayAudio } from '../sessions/lesson-audio-upload';

@Controller('api/v2/stt')
@UseGuards(RateLimitGuard, AnonymousUserGuard)
@RateLimit({ name: 'audio-flow', windowMs: 60_000, perUser: 120, perIp: 600 })
export class AudioFlowController {
  constructor(private readonly prisma: PrismaService) {}

  @Post('railway-transcribe')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 4 * 1024 * 1024, files: 1 } }))
  async transcribe(@UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: { language?: string; prompt?: string }, @Req() req: { user?: User }) {
    if (!file?.buffer?.length) throw new BadRequestException('Audio is required');
    let upload: ReturnType<typeof lessonAudioUpload>;
    try { upload = lessonAudioUpload(file.buffer, file.originalname, file.mimetype || 'application/octet-stream'); }
    catch { throw new BadRequestException('Invalid compressed audio'); }
    const started = performance.now();
    const text = await this.hear(upload, body ?? {}, req?.user?.id);
    return { text, serverSttMs: Math.round(performance.now() - started) };
  }

  /** Hears the take with and without the awaited word, when one is known. */
  private async hear(
    upload: ReturnType<typeof lessonAudioUpload>,
    body: { language?: string; prompt?: string },
    userId: string | undefined,
  ): Promise<string> {
    const named = wordFromPrompt(body.prompt);
    const other = body.prompt?.trim() && !named;
    const expected = !retryHintEnabled() || other
      ? null
      : named
        ? { word: named, contentId: null }
        : userId
          ? await lastMissedWord(this.prisma, userId).catch(() => null)
          : null;
    if (!expected) {
      const { transcript } = await transcribeRailwayAudio(upload, body);
      return fixMisheardWord(transcript, body.prompt);
    }
    const [plain, hinted] = await Promise.all([
      transcribeRailwayAudio(upload, { language: body.language }),
      transcribeRailwayAudio(upload, { language: body.language, prompt: hintFor(expected.word) }, false, 4000)
        .catch(() => null),
    ]);
    if (hinted && acceptsHint(plain.transcript, hinted.transcript, expected)) {
      // The app may already be on its next word, so what was heard stays too.
      return named ? hinted.transcript : `${expected.word}, ${plain.transcript}`;
    }
    return fixMisheardWord(plain.transcript, undefined);
  }

  @Post('flow-metrics')
  async record(@Body() body: Record<string, unknown>) {
    const ms = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 120000;
    if (!body || typeof body.flow !== 'string' || !/^[a-z_]{1,48}$/.test(body.flow) ||
        !['railway', 'direct_fallback'].includes(String(body.route)) ||
        !['aac', 'wav', 'wav_gzip', 'opus', 'other'].includes(String(body.codec)) ||
        !['ok', 'error'].includes(String(body.outcome)) || !ms(body.latencyMs) ||
        (body.serverSttMs != null && !ms(body.serverSttMs)) ||
        (body.serverTurnMs != null && !ms(body.serverTurnMs))) throw new BadRequestException('Invalid metric');
    await this.prisma.audioFlowMeasurement.create({ data: {
      flow: body.flow, route: String(body.route), codec: String(body.codec), outcome: String(body.outcome),
      latencyMs: body.latencyMs, serverSttMs: ms(body.serverSttMs) ? body.serverSttMs : null,
      serverTurnMs: ms(body.serverTurnMs) ? body.serverTurnMs : null,
    } });
    return { ok: true };
  }
}
