import { BadRequestException, Body, Controller, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AnonymousUserGuard } from '../users/anonymous-user.guard';
import { RateLimit, RateLimitGuard } from '../common/rate-limit';
import { PrismaService } from '../prisma/prisma.service';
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
    @Body() body: { language?: string; prompt?: string }) {
    if (!file?.buffer?.length) throw new BadRequestException('Audio is required');
    let upload: ReturnType<typeof lessonAudioUpload>;
    try { upload = lessonAudioUpload(file.buffer, file.originalname, file.mimetype || 'application/octet-stream'); }
    catch { throw new BadRequestException('Invalid compressed audio'); }
    const started = performance.now();
    const { transcript } = await transcribeRailwayAudio(upload, body);
    const text = fixMisheardWord(transcript, body?.prompt);
    return { text, serverSttMs: Math.round(performance.now() - started) };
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
