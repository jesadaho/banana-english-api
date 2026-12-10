import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { FirebaseAdminService } from '../firebase/firebase-admin.service';
import { GeminiTtsService } from '../gemini/gemini-tts.service';
import type { LessonSceneLine } from '../common/api.types';
import {
  cacheableClipText,
  pendingClipIsStale,
  sceneLineVoice,
  ttsClipKey,
  ttsClipObjectPath,
  ttsClipPublicUrl,
  type ClipVoice,
} from './tts-clip';

type ClipRow = {
  textKey: string;
  status: string;
  audioUrl: string | null;
  updatedAt: Date;
};

type ClipStore = {
  findUnique(args: { where: { textKey: string } }): Promise<ClipRow | null>;
  create(args: { data: Record<string, unknown> }): Promise<ClipRow>;
  update(args: {
    where: { textKey: string };
    data: Record<string, unknown>;
  }): Promise<ClipRow>;
  delete(args: { where: { textKey: string } }): Promise<unknown>;
};

@Injectable()
export class TtsClipCacheService {
  private readonly logger = new Logger(TtsClipCacheService.name);
  private readonly store: ClipStore;

  constructor(
    prisma: PrismaService,
    private readonly gemini: GeminiTtsService,
    private readonly firebase: FirebaseAdminService,
  ) {
    this.store = (prisma as unknown as { ttsClip: ClipStore }).ttsClip;
  }

  /**
   * Ready file URL, or null. A miss inserts pending and starts synthesis
   * without waiting, so the turn can respond immediately.
   */
  async urlFor(
    text: string | null | undefined,
    voice: ClipVoice | null,
    excludeName?: string | null,
  ): Promise<string | null> {
    const spoken = cacheableClipText(text, voice, excludeName);
    if (!spoken || !voice) return null;
    const textKey = ttsClipKey(voice.voice, voice.prompt, spoken);
    const existing = await this.store.findUnique({ where: { textKey } });
    if (existing?.status === 'ready' && existing.audioUrl) return existing.audioUrl;
    if (
      existing?.status === 'pending' &&
      !pendingClipIsStale(existing.updatedAt, Date.now())
    ) {
      return null;
    }
    if (existing) {
      await this.store.delete({ where: { textKey } }).catch(() => undefined);
    }
    try {
      await this.store.create({
        data: {
          textKey,
          text: spoken,
          voice: voice.voice,
          prompt: voice.prompt,
          objectPath: ttsClipObjectPath(textKey),
          status: 'pending',
        },
      });
    } catch (error) {
      if (isUnique(error)) return null;
      this.logger.warn(`TTS clip reserve failed: ${String(error).slice(0, 180)}`);
      return null;
    }
    void this.produce(textKey, spoken, voice).catch((error) => {
      this.logger.warn(`TTS clip failed: ${String(error).slice(0, 180)}`);
    });
    return null;
  }

  /** One file per scene line, in that speaker's voice. Ready lines gain audioUrl. */
  async rememberScene(
    lines: LessonSceneLine[] | null | undefined,
    teacher: ClipVoice | null,
    excludeName?: string | null,
  ): Promise<void> {
    if (!lines?.length) return;
    await Promise.all(
      lines.map(async (line) => {
        const url = await this.urlFor(
          line.textEn,
          sceneLineVoice(line, teacher),
          excludeName,
        );
        if (url) {
          (line as LessonSceneLine & { audioUrl?: string }).audioUrl = url;
        }
      }),
    );
  }

  private async produce(textKey: string, text: string, voice: ClipVoice): Promise<void> {
    try {
      const audio = await this.gemini.synthesizeClip(text, voice.voice, voice.prompt);
      if (!audio?.length) throw new Error('empty audio');
      const objectPath = ttsClipObjectPath(textKey);
      const uploaded = await this.firebase.uploadPublicFile(
        objectPath,
        audio,
        'audio/wav',
      );
      if (!uploaded) throw new Error('upload failed');
      await this.store.update({
        where: { textKey },
        data: {
          status: 'ready',
          audioUrl: ttsClipPublicUrl(uploaded.bucket, uploaded.path),
          objectPath: uploaded.path,
        },
      });
    } catch (error) {
      await this.store
        .update({ where: { textKey }, data: { status: 'failed' } })
        .catch(() => undefined);
      throw error;
    }
  }
}

function isUnique(error: unknown): boolean {
  return (
    !!error &&
    typeof error === 'object' &&
    'code' in error &&
    (error as { code?: string }).code === 'P2002'
  );
}
