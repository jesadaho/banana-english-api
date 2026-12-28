import { nameVoiceForThisApp } from '../common/request-app';
import { wavToMp3 } from './speech-mp3';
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
  ttsClipMp3Path,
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
  private readonly mp3 = new Map<string, Promise<string>>();
  private readonly store: ClipStore;

  constructor(
    prisma: PrismaService,
    private readonly gemini: GeminiTtsService,
    private readonly firebase: FirebaseAdminService,
  ) {
    this.store = (prisma as unknown as { ttsClip: ClipStore }).ttsClip;
  }

  /**
   * Ready file URL for this voice, prompt, and line. Pending, failed, and
   * missing rows are misses and do not start synthesis.
   */
  async readyUrlFor(
    text: string | null | undefined,
    voice: ClipVoice | null,
    excludeName?: string | null,
  ): Promise<string | null> {
    const spoken = cacheableClipText(text, voice, excludeName);
    if (!spoken || !voice) return null;
    const textKey = ttsClipKey(voice.voice, voice.prompt, spoken);
    const existing = await this.store.findUnique({ where: { textKey } });
    if (existing?.status === 'ready' && existing.audioUrl) {
      return this.playable(textKey, existing.audioUrl);
    }
    return null;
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
    if (existing?.status === 'ready' && existing.audioUrl) {
      return this.playable(textKey, existing.audioUrl);
    }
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

  /**
   * Installed apps misread the length of a WAV clip. Newer apps get the clip as
   * MP3, made once. The saved clip stays as it is for older apps.
   */
  private async playable(textKey: string, url: string): Promise<string | null> {
    if (!url.includes('.wav') || !nameVoiceForThisApp()) return url;
    let job = this.mp3.get(textKey);
    if (!job) {
      job = this.mp3Of(textKey, url);
      this.mp3.set(textKey, job);
    }
    return job.catch((error) => {
      this.mp3.delete(textKey);
      this.logger.warn(`TTS clip conversion failed: ${String(error).slice(0, 180)}`);
      return null;
    });
  }

  private async mp3Of(textKey: string, url: string): Promise<string> {
    const path = ttsClipMp3Path(textKey);
    const bucket = this.firebase.getStorageBucket();
    if (!bucket) throw new Error('no storage bucket');
    const mp3Url = ttsClipPublicUrl(bucket, path);
    const made = await fetch(mp3Url, { method: 'HEAD', signal: AbortSignal.timeout(3_000) });
    if (made.ok) return mp3Url;
    const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
    if (!response.ok) throw new Error(`download ${response.status}`);
    const audio = await wavToMp3(Buffer.from(await response.arrayBuffer()));
    if (!(await this.firebase.uploadPublicFile(path, audio, 'audio/mpeg'))) {
      throw new Error('upload failed');
    }
    return mp3Url;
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
          error: null,
        },
      });
    } catch (error) {
      await this.store
        .update({
          where: { textKey },
          data: { status: 'failed', error: clipErrorText(error) },
        })
        .catch(() => undefined);
      throw error;
    }
  }

  /** Clips created in the window, newest first. Status filter does not change the counts. */
  async listForAdmin(from: Date, to: Date, status?: string) {
    const createdAt = { gte: from, lte: to };
    const wanted = status === 'pending' || status === 'ready' || status === 'failed' ? status : undefined;
    const db = this.store as ClipStore & {
      findMany(args: {
        where: Record<string, unknown>;
        orderBy: { createdAt: 'desc' };
        take: number;
        select: Record<string, boolean>;
      }): Promise<AdminClipRow[]>;
      groupBy(args: {
        by: ['status'];
        where: { createdAt: { gte: Date; lte: Date } };
        _count: { _all: true };
      }): Promise<Array<{ status: string; _count: { _all: number } }>>;
    };
    const [grouped, clips] = await Promise.all([
      db.groupBy({
        by: ['status'],
        where: { createdAt },
        _count: { _all: true },
      }),
      db.findMany({
        where: { createdAt, ...(wanted ? { status: wanted } : {}) },
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: {
          text: true,
          voice: true,
          prompt: true,
          status: true,
          audioUrl: true,
          error: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
    ]);
    const counts = { pending: 0, ready: 0, failed: 0 };
    for (const row of grouped) {
      if (row.status === 'pending' || row.status === 'ready' || row.status === 'failed') {
        counts[row.status] = row._count._all;
      }
    }
    return {
      clips,
      total: counts.pending + counts.ready + counts.failed,
      counts,
    };
  }
}

function clipErrorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/\s+/g, ' ').trim().slice(0, 180);
}

type AdminClipRow = {
  text: string;
  voice: string;
  prompt: string;
  status: string;
  audioUrl: string | null;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
};

function isUnique(error: unknown): boolean {
  return (
    !!error &&
    typeof error === 'object' &&
    'code' in error &&
    (error as { code?: string }).code === 'P2002'
  );
}
